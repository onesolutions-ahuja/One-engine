package engine

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"
)

// Record writes. Permission is checked per object and per field,
// deny by default, before anything is stored. Postgres mode writes
// md_records plus the native row exactly as the record engine does,
// so the platform triggers (unique, reference, search index) apply.
//
// Field defaults, validation and formula fields live in
// fieldrules.go, copying the main record engine. Not yet ported,
// and reported to the owner rather than silently skipped:
// before/after-save flows, rollups, autonumber, encrypted-field
// masking, delete cascade trees and recycle bin. Until those land,
// Postgres writes must not replace the current runtime for objects
// that use them.

type recordService struct {
	core *engineCore
}

func (service *recordService) checkWriteFields(ctx context.Context, session Session, object string, values map[string]Value, action PermissionAction) error {
	checks := []PermissionCheck{{Resource: object, Action: action}}
	fields := make([]string, 0, len(values))
	for field := range values {
		if field == "OwnerId" || field == "RecordTypeId" {
			continue
		}
		fields = append(fields, field)
		checks = append(checks, PermissionCheck{Resource: object + "." + field, Action: action})
	}
	answers, err := service.core.services.Permissions.AllowedMany(ctx, session, checks)
	if err != nil {
		return err
	}
	if !answers[checks[0]] {
		return ErrPermissionDenied
	}
	for _, field := range fields {
		if !answers[PermissionCheck{Resource: object + "." + field, Action: action}] {
			return &Error{Code: CodePermissionDenied, Message: "Permission denied", Field: field}
		}
	}
	return nil
}

func (service *recordService) Create(ctx context.Context, session Session, object string, values map[string]Value) (Record, error) {
	if err := service.checkWriteFields(ctx, session, object, values, PermissionCreate); err != nil {
		return nil, err
	}
	values = cloneRecord(values)
	rules, err := service.core.loadObjectRules(ctx, session, object, true)
	if err != nil {
		return nil, err
	}
	if rules != nil {
		if err := service.core.applyDefaults(ctx, session, object, rules, values); err != nil {
			return nil, err
		}
		if err := service.core.validateRecordWrite(ctx, session, object, rules, values, nil, true); err != nil {
			return nil, err
		}
	}
	if service.core.postgres() {
		return service.createPostgres(ctx, session, object, values)
	}
	record := cloneRecord(values)
	record["Id"] = service.core.memory.nextID()
	now := time.Now().UTC().Format(time.RFC3339)
	record["CreatedAt"] = now
	record["LastModifiedDate"] = now
	if _, ok := record["OwnerId"]; !ok {
		record["OwnerId"] = session.userID
	}
	for field, value := range record {
		if value == nil || value == "" {
			if field != "Id" {
				delete(record, field)
			}
		}
	}
	service.core.memory.putRecord(session.tenantID, object, record)
	return service.withFormulaFields(ctx, session, object, rules, cloneRecord(record))
}

func (service *recordService) Get(ctx context.Context, session Session, object string, recordID string) (Record, error) {
	if service.core.postgres() {
		native, err := service.core.nativeMetadata(ctx, session.tenantID, object)
		if err != nil {
			return nil, err
		}
		builder := &sqlBuilder{}
		tenantParam := builder.bind(session.tenantID)
		objectParam := builder.bind(object)
		idParam := builder.bind(recordID)
		access := recordAccessPredicate(builder, session.tenantID, session.userID, object)
		sql := fmt.Sprintf(`
SELECT r.id, r.created_at, r.updated_at, COALESCE(r.owner_id, r.owner_queue_id) AS owner_id,
  r.record_type_id, nr.extras, nr.present_fields %s
FROM md_records r
JOIN %q nr ON nr.tenant_id = r.tenant_id AND nr.id = r.id
WHERE r.tenant_id = %s AND r.object_api = %s AND r.id = %s
  AND r.is_deleted = false AND (%s)`,
			native.selectColumns(), native.tableName, tenantParam, objectParam, idParam, access)
		rows, err := service.core.querierFor(ctx).query(ctx, sql, builder.args...)
		if err != nil {
			return nil, err
		}
		if len(rows) == 0 {
			return nil, ErrNotFound
		}
		record := native.assembleRecord(rows[0])
		return service.stripRecordWithFormulas(ctx, session, object, record)
	}
	record, found := service.core.memory.getRecord(session.tenantID, object, recordID)
	if !found || !service.core.memoryRecordAllowed(session, object, record, PermissionRead) {
		return nil, ErrNotFound
	}
	return service.stripRecordWithFormulas(ctx, session, object, record)
}

// stripRecordWithFormulas computes formula fields from the full
// record, then strips unreadable fields (an unreadable formula
// field is omitted; an unreadable dependency already read as null).
func (service *recordService) stripRecordWithFormulas(ctx context.Context, session Session, object string, record Record) (Record, error) {
	rules, err := service.core.loadObjectRules(ctx, session, object, false)
	if err != nil {
		return nil, err
	}
	if rules == nil || len(rules.formulaFields()) == 0 {
		return service.stripRecord(ctx, session, object, record)
	}
	fields := make([]string, 0, len(rules.order))
	fields = append(fields, rules.order...)
	readable, err := service.core.readableFields(ctx, session, object, fields)
	if err != nil {
		return nil, err
	}
	if err := service.core.computeFormulaFields(ctx, session, object, rules, record, nil, readable); err != nil {
		return nil, err
	}
	return stripUnreadableFields(record, readable), nil
}

// withFormulaFields computes formula fields for a write result,
// honouring field readability.
func (service *recordService) withFormulaFields(ctx context.Context, session Session, object string, rules *objectRules, record Record) (Record, error) {
	if rules == nil || len(rules.formulaFields()) == 0 {
		return record, nil
	}
	readable, err := service.core.readableFields(ctx, session, object, rules.order)
	if err != nil {
		return nil, err
	}
	if err := service.core.computeFormulaFields(ctx, session, object, rules, record, nil, readable); err != nil {
		return nil, err
	}
	for _, rule := range rules.formulaFields() {
		if !readable[rule.api] {
			delete(record, rule.api)
		}
	}
	return record, nil
}

// priorRecord reads the stored record before an update, unstripped,
// for validation rules, ISCHANGED/PRIORVALUE and reparenting.
func (service *recordService) priorRecord(ctx context.Context, session Session, object string, recordID string) (Record, error) {
	if !service.core.postgres() {
		record, found := service.core.memory.getRecord(session.tenantID, object, recordID)
		if !found {
			return nil, ErrNotFound
		}
		return record, nil
	}
	native, err := service.core.nativeMetadata(ctx, session.tenantID, object)
	if err != nil {
		return nil, err
	}
	builder := &sqlBuilder{}
	tenantParam := builder.bind(session.tenantID)
	objectParam := builder.bind(object)
	idParam := builder.bind(recordID)
	sql := fmt.Sprintf(`
SELECT r.id, r.created_at, r.updated_at, COALESCE(r.owner_id, r.owner_queue_id) AS owner_id,
  r.record_type_id, nr.extras, nr.present_fields %s
FROM md_records r
JOIN %q nr ON nr.tenant_id = r.tenant_id AND nr.id = r.id
WHERE r.tenant_id = %s AND r.object_api = %s AND r.id = %s
  AND r.is_deleted = false`,
		native.selectColumns(), native.tableName, tenantParam, objectParam, idParam)
	rows, err := service.core.querierFor(ctx).query(ctx, sql, builder.args...)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, ErrNotFound
	}
	return native.assembleRecord(rows[0]), nil
}

func (service *recordService) stripRecord(ctx context.Context, session Session, object string, record Record) (Record, error) {
	fields := make([]string, 0, len(record))
	for field := range record {
		fields = append(fields, field)
	}
	readable, err := service.core.readableFields(ctx, session, object, fields)
	if err != nil {
		return nil, err
	}
	return stripUnreadableFields(record, readable), nil
}

func (service *recordService) Update(ctx context.Context, session Session, object string, recordID string, values map[string]Value, options UpdateOptions) (Record, error) {
	if err := service.checkWriteFields(ctx, session, object, values, PermissionEdit); err != nil {
		return nil, err
	}
	if err := service.core.services.Permissions.RequireRecord(ctx, session, object, recordID, PermissionEdit); err != nil {
		return nil, err
	}
	values = cloneRecord(values)
	rules, err := service.core.loadObjectRules(ctx, session, object, true)
	if err != nil {
		return nil, err
	}
	if rules != nil {
		prior, err := service.priorRecord(ctx, session, object, recordID)
		if err != nil {
			return nil, err
		}
		if err := service.core.validateRecordWrite(ctx, session, object, rules, values, prior, false); err != nil {
			return nil, err
		}
	}
	if service.core.postgres() {
		return service.updatePostgres(ctx, session, object, recordID, values, options)
	}
	record, found := service.core.memory.getRecord(session.tenantID, object, recordID)
	if !found {
		return nil, ErrNotFound
	}
	if options.IfUnmodifiedSince != nil {
		if modified, ok := record["LastModifiedDate"].(string); ok {
			if parsed, err := time.Parse(time.RFC3339, modified); err == nil {
				if parsed.After(options.IfUnmodifiedSince.Add(999 * time.Millisecond)) {
					return nil, ErrConflict
				}
			}
		}
	}
	for field, value := range values {
		if value == nil || value == "" {
			delete(record, field)
		} else {
			record[field] = value
		}
	}
	record["LastModifiedDate"] = time.Now().UTC().Format(time.RFC3339)
	service.core.memory.putRecord(session.tenantID, object, record)
	return service.withFormulaFields(ctx, session, object, rules, cloneRecord(record))
}

func (service *recordService) Delete(ctx context.Context, session Session, object string, recordID string) error {
	if err := service.core.services.Permissions.Require(ctx, session, object, PermissionDelete); err != nil {
		return err
	}
	if err := service.core.services.Permissions.RequireRecord(ctx, session, object, recordID, PermissionDelete); err != nil {
		return err
	}
	if service.core.postgres() {
		groupID, err := newUUID()
		if err != nil {
			return err
		}
		affected, err := service.core.querierFor(ctx).exec(ctx, `
UPDATE md_records SET is_deleted = true, deleted_at = now(), deleted_by = $4,
  deletion_group_id = $5, deletion_root_id = $5, updated_at = now()
WHERE tenant_id = $1 AND object_api = $2 AND id = $3 AND is_deleted = false`,
			session.tenantID, object, recordID, session.userID, groupID)
		if err != nil {
			return err
		}
		if affected == 0 {
			return ErrNotFound
		}
		return nil
	}
	record, found := service.core.memory.getRecord(session.tenantID, object, recordID)
	if !found {
		return ErrNotFound
	}
	record["IsDeleted"] = true
	service.core.memory.putRecord(session.tenantID, object, record)
	return nil
}

func (service *recordService) CreateMany(ctx context.Context, session Session, object string, values []map[string]Value) ([]Record, error) {
	records := make([]Record, 0, len(values))
	err := service.core.services.Transactions.InTransaction(ctx, session, TransactionOptions{},
		func(tx Services) error {
			for _, value := range values {
				record, err := tx.Records.Create(ctx, session, object, value)
				if err != nil {
					return err
				}
				records = append(records, record)
			}
			return nil
		})
	return records, err
}

func (service *recordService) UpdateMany(ctx context.Context, session Session, object string, updates []RecordUpdate) ([]Record, error) {
	records := make([]Record, 0, len(updates))
	err := service.core.services.Transactions.InTransaction(ctx, session, TransactionOptions{},
		func(tx Services) error {
			for _, update := range updates {
				record, err := tx.Records.Update(ctx, session, object, update.ID, update.Values, UpdateOptions{})
				if err != nil {
					return err
				}
				records = append(records, record)
			}
			return nil
		})
	return records, err
}

func (service *recordService) DeleteMany(ctx context.Context, session Session, object string, recordIDs []string) error {
	return service.core.services.Transactions.InTransaction(ctx, session, TransactionOptions{},
		func(tx Services) error {
			for _, recordID := range recordIDs {
				if err := tx.Records.Delete(ctx, session, object, recordID); err != nil {
					return err
				}
			}
			return nil
		})
}

// --- Postgres writes ---

func (service *recordService) createPostgres(ctx context.Context, session Session, object string, values map[string]Value) (Record, error) {
	native, err := service.core.nativeMetadata(ctx, session.tenantID, object)
	if err != nil {
		return nil, err
	}
	var recordID string
	err = service.core.querierFor(ctx).transaction(ctx, func(tx querier) error {
		ownerID := session.userID
		if owner, ok := values["OwnerId"].(string); ok && owner != "" {
			ownerID = owner
		}
		recordType, _ := values["RecordTypeId"].(string)
		var recordTypeParam any
		if recordType != "" {
			recordTypeParam = recordType
		}
		rows, err := tx.query(ctx, `
INSERT INTO md_records (tenant_id, object_api, record_type_id, owner_id, owner_queue_id, is_clone)
VALUES ($1, $2, $3, $4, NULL, false) RETURNING id`,
			session.tenantID, object, recordTypeParam, ownerID)
		if err != nil {
			return err
		}
		recordID = rowString(rows[0], "id")
		return service.writeNativeFields(ctx, tx, native, session.tenantID, recordID, values)
	})
	if err != nil {
		return nil, err
	}
	return service.Get(ctx, session, object, recordID)
}

func (service *recordService) updatePostgres(ctx context.Context, session Session, object string, recordID string, values map[string]Value, options UpdateOptions) (Record, error) {
	native, err := service.core.nativeMetadata(ctx, session.tenantID, object)
	if err != nil {
		return nil, err
	}
	err = service.core.querierFor(ctx).transaction(ctx, func(tx querier) error {
		rows, err := tx.query(ctx, `
SELECT updated_at FROM md_records
WHERE tenant_id = $1 AND object_api = $2 AND id = $3 AND is_deleted = false FOR UPDATE`,
			session.tenantID, object, recordID)
		if err != nil {
			return err
		}
		if len(rows) == 0 {
			return ErrNotFound
		}
		if options.IfUnmodifiedSince != nil {
			if updatedAt, ok := rows[0]["updated_at"].(time.Time); ok {
				if updatedAt.After(options.IfUnmodifiedSince.Add(999 * time.Millisecond)) {
					return ErrConflict
				}
			}
		}
		if _, err := tx.exec(ctx, `
UPDATE md_records SET updated_at = now()
WHERE tenant_id = $1 AND object_api = $2 AND id = $3`,
			session.tenantID, object, recordID); err != nil {
			return err
		}
		return service.writeNativeFields(ctx, tx, native, session.tenantID, recordID, values)
	})
	if err != nil {
		return nil, err
	}
	return service.Get(ctx, session, object, recordID)
}

// writeNativeFields is the one atomic native update: typed columns,
// extras jsonb and present_fields move together; empty clears.
func (service *recordService) writeNativeFields(ctx context.Context, tx querier, native *nativeObject, tenantID, recordID string, values map[string]Value) error {
	fields := make([]string, 0, len(values))
	for field := range values {
		if field == "OwnerId" || field == "RecordTypeId" || field == "Id" {
			continue
		}
		fields = append(fields, field)
	}
	if len(fields) == 0 {
		return nil
	}
	sort.Strings(fields)
	builder := &sqlBuilder{}
	tenantParam := builder.bind(tenantID)
	idParam := builder.bind(recordID)
	var assignments []string
	var extrasParts []string
	var present []string
	multiValues := []map[string]any{}
	for _, field := range fields {
		meta, known := native.fields[field]
		if !known {
			return &Error{Code: CodeValidation, Message: "Unknown field " + field, Field: field}
		}
		value := values[field]
		empty := value == nil || value == ""
		if meta.columnName != "" {
			if empty {
				assignments = append(assignments, fmt.Sprintf(`%q = NULL`, meta.columnName))
			} else {
				assignments = append(assignments, fmt.Sprintf(`%q = %s`, meta.columnName,
					builder.bindTyped(value, meta)))
			}
		} else if !empty {
			extrasParts = append(extrasParts, fmt.Sprintf(
				"jsonb_build_object(%s::text, to_jsonb(%s))",
				builder.bind(field), builder.bindTyped(value, meta)))
		}
		if !empty {
			present = append(present, field)
			if meta.dataType == "multipicklist" {
				if text, ok := value.(string); ok {
					for index, part := range strings.Split(text, ";") {
						if part != "" {
							multiValues = append(multiValues, map[string]any{
								"field_api": field, "value": part, "sort_order": index,
							})
						}
					}
				}
			}
		}
	}
	changedParam := builder.bind(fields)
	extrasExpression := fmt.Sprintf("(COALESCE(extras, '{}'::jsonb) - %s::text[])", changedParam)
	if len(extrasParts) > 0 {
		extrasExpression += " || (" + strings.Join(extrasParts, " || ") + ")"
	}
	assignments = append(assignments, "extras = "+extrasExpression)
	presentParam := builder.bind(present)
	assignments = append(assignments, fmt.Sprintf(`present_fields = (
  ARRAY(SELECT previous.field FROM unnest(COALESCE(present_fields, ARRAY[]::text[])) AS previous(field)
        WHERE NOT (previous.field = ANY(%s::text[]))) || %s::text[])`, changedParam, presentParam))
	sql := fmt.Sprintf("UPDATE %q SET %s WHERE tenant_id = %s AND id = %s RETURNING id",
		native.tableName, strings.Join(assignments, ", "), tenantParam, idParam)
	rows, err := tx.query(ctx, sql, builder.args...)
	if err != nil {
		return err
	}
	if len(rows) == 0 {
		return &Error{Code: CodeNotFound, Message: "Native record not found"}
	}
	// Multipicklist mirror table, same transaction.
	if _, err := tx.exec(ctx, `
DELETE FROM md_record_multi_values
WHERE tenant_id = $1 AND record_id = $2 AND field_api = ANY($3::text[])`,
		tenantID, recordID, fields); err != nil {
		return err
	}
	if len(multiValues) > 0 {
		encoded, err := json.Marshal(multiValues)
		if err != nil {
			return err
		}
		// object_api is needed by the mirror table foreign key; it is
		// read back from the registry row inside the statement.
		if _, err := tx.exec(ctx, `
INSERT INTO md_record_multi_values (tenant_id, record_id, object_api, field_api, value, sort_order)
SELECT $1, $2, r.object_api, v.field_api, v.value, v.sort_order
FROM md_records r, jsonb_to_recordset($3::jsonb) AS v(field_api text, value text, sort_order integer)
WHERE r.tenant_id = $1 AND r.id = $2`, tenantID, recordID, string(encoded)); err != nil {
			return err
		}
	}
	return nil
}

// --- transactions ---

type transactionService struct {
	core *engineCore
}

func (service *transactionService) InTransaction(ctx context.Context, session Session, options TransactionOptions, run func(services Services) error) error {
	if service.core.postgres() {
		return service.core.querierFor(ctx).transaction(ctx, func(tx querier) error {
			// A core copy bound to this transaction: every service
			// call through it joins the transaction (nested calls
			// become savepoints), whatever ctx the caller passes.
			txCore := *service.core
			txCore.database = tx
			txCore.services = txCore.buildServices()
			return run(txCore.services)
		})
	}
	snapshot := service.core.memory.snapshot()
	if err := run(service.core.services); err != nil {
		service.core.memory.restore(snapshot)
		return err
	}
	return nil
}

// documentService renders PDFs. The browser renderer is the main
// runtime path; the server renderer needs the print-template service
// ported, so this returns a clear unavailable error instead of a
// wrong file. Reported to the owner.
type documentService struct {
	core *engineCore
}

func (service *documentService) CreatePDF(ctx context.Context, session Session, object string, recordID string) (string, error) {
	if err := service.core.services.Permissions.RequireRecord(ctx, session, object, recordID, PermissionRead); err != nil {
		return "", err
	}
	return "", &Error{Code: CodeUnavailable,
		Message: "CREATEPDF server rendering is not ported to GO Publish yet"}
}
