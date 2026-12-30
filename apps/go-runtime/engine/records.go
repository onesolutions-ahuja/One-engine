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
// fieldrules.go; record-triggered flows in triggers.go; rollups in
// rollups.go; cascade delete/restore in cascade.go; audit in
// audit.go, all copying the main record engine. Save order: create
// defaults -> before-save flows -> validation -> insert -> rollups
// -> after-save flows; update before-save (merged) -> validation ->
// write -> history -> rollups old+new parents -> after-save; delete
// cascade -> rollups -> after-save deleted flows. The whole write
// is one transaction. Automatic numbers, owners, encrypted text, duplicate
// rules and the rest of a save are in savefields.go.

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

// withWriteTransaction runs one record write atomically: Postgres
// transaction (nested = savepoint), memory snapshot/restore. The
// callback receives a core bound to the transaction so triggers,
// rollups and cascade join it.
func (core *engineCore) withWriteTransaction(ctx context.Context, run func(txCore *engineCore) error) error {
	if core.postgres() {
		return core.querierFor(ctx).transaction(ctx, func(tx querier) error {
			// Inside an action it is marked already.
			if core.txFrame == nil {
				markClient(ctx, tx)
			}
			txCore := *core
			txCore.database = tx
			if txCore.outer == nil {
				txCore.outer = core
			}
			txCore.services = txCore.buildServices()
			return run(&txCore)
		})
	}
	snapshot := core.memory.snapshot()
	if err := run(core); err != nil {
		core.memory.restore(snapshot)
		return err
	}
	return nil
}

func (service *recordService) Create(ctx context.Context, session Session, object string, values map[string]Value) (Record, error) {
	if service.core.isSetupObject(object) {
		return service.core.createSetup(ctx, session, object, values)
	}
	if err := service.core.guardedSave(ctx, session, object, "", values); err != nil {
		return nil, err
	}
	// A write invalidates shared-query reuse in this request.
	invalidateRequestCache(ctx)
	noteWrittenObject(ctx, object)
	values, pin, _ := takeStaffPIN(object, values)
	var created Record
	err := service.core.withWriteTransaction(ctx, func(txCore *engineCore) error {
		record, err := (&recordService{core: txCore}).createInternal(ctx, session, object, values)
		created = record
		if err == nil && object == staffMember && txCore.postgres() {
			err = txCore.needStaffPIN(ctx, session, toText(record["Id"]))
		}
		if err == nil && pin != "" {
			if err = txCore.guardStaffPIN(ctx, session, toText(record["Id"])); err == nil {
				err = txCore.setStaffPIN(ctx, session, toText(record["Id"]), pin)
			}
		}
		if err == nil {
			noteWrittenRecord(ctx, object, toText(record["Id"]), "create")
		}
		return err
	})
	return created, err
}

func (service *recordService) createInternal(ctx context.Context, session Session, object string, values map[string]Value) (Record, error) {
	if err := service.checkWriteFields(ctx, session, object, values, PermissionCreate); err != nil {
		return nil, err
	}
	values = cloneRecord(values)
	rules, err := service.core.loadObjectRules(ctx, session, object, true)
	if err != nil {
		return nil, err
	}
	if err := service.core.lockObject(ctx, session, object); err != nil {
		return nil, err
	}
	if object == "Company" && service.core.postgres() {
		// The company's own details: exactly one record, checked under the lock.
		found, err := service.core.querierFor(ctx).query(ctx, `
SELECT 1 AS found FROM md_records WHERE tenant_id = $1 AND object_api = 'Company' AND is_deleted = false LIMIT 1`, session.tenantID)
		if err != nil {
			return nil, err
		}
		if len(found) > 0 {
			return nil, &Error{Code: CodeConflict, Message: "There is only one Company record: edit it instead"}
		}
	}
	if rules != nil {
		if err := service.core.applyDefaults(ctx, session, object, rules, values); err != nil {
			return nil, err
		}
	}
	// Before-save flows mutate the pending record; mutations merge
	// whole on create and are re-validated below.
	mutated, err := service.core.runBeforeSaveTriggers(ctx, session, object, "created", values, nil)
	if err != nil {
		return nil, err
	}
	values = mutated
	if rules != nil {
		if err := service.core.validateRecordWrite(ctx, session, object, rules, values, nil, true); err != nil {
			return nil, err
		}
	}
	var duplicates []duplicateMatch
	if service.core.postgres() && rules != nil {
		if duplicates, err = service.core.findDuplicates(ctx, session, object, "", values); err != nil {
			return nil, err
		}
		if err := service.core.giveNumbers(ctx, session, object, rules, values); err != nil {
			return nil, err
		}
	}
	var record Record
	if service.core.postgres() {
		record, err = service.createPostgres(ctx, session, object, values)
		if err == nil {
			err = service.core.keepDuplicates(ctx, session, object, toText(record["Id"]), duplicates)
		}
		if err == nil && rules != nil && len(rules.rollupFields()) > 0 {
			initial := map[string]Value{}
			initialiseRollups(rules, initial)
			if err := service.core.writeRollupValues(ctx, session,
				rollupParent{object: object, id: fmt.Sprint(record["Id"])}, initial); err != nil {
				return nil, err
			}
		}
		if err != nil {
			return nil, err
		}
	} else {
		record = cloneRecord(values)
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
		if rules != nil {
			initialiseRollups(rules, record)
		}
		service.core.memory.putRecord(session.tenantID, object, record)
	}
	raw, err := service.core.rawRecord(ctx, session, object, fmt.Sprint(record["Id"]))
	if err != nil {
		return nil, err
	}
	if raw == nil {
		raw = record
	}
	parents, err := service.core.rollupParentsForChild(ctx, session, object, raw)
	if err != nil {
		return nil, err
	}
	if err := service.core.refreshRollups(ctx, session, parents, 0); err != nil {
		return nil, err
	}
	if err := service.core.runAfterSaveTriggers(ctx, session, object, "created", raw, nil); err != nil {
		return nil, err
	}
	if service.core.postgres() {
		return service.Get(ctx, session, object, fmt.Sprint(record["Id"]))
	}
	return service.withFormulaFields(ctx, session, object, rules, cloneRecord(record))
}

func (service *recordService) Get(ctx context.Context, session Session, object string, recordID string) (Record, error) {
	if service.core.isSetupObject(object) {
		return service.core.getSetup(ctx, session, object, recordID)
	}
	if service.core.postgres() {
		native, err := service.core.nativeMetadata(ctx, session.tenantID, object)
		if err != nil {
			return nil, err
		}
		builder := &sqlBuilder{}
		tenantParam := builder.bind(session.tenantID)
		objectParam := builder.bind(object)
		idParam := builder.bind(recordID)
		access, err := service.core.recordAccess(ctx, builder, session, object)
		if err != nil {
			return nil, err
		}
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
	if err := service.core.showEncrypted(ctx, session, object, rules, record); err != nil {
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
	if service.core.isSetupObject(object) {
		return service.core.updateSetup(ctx, session, object, recordID, values)
	}
	if err := service.core.guardedSave(ctx, session, object, recordID, values); err != nil {
		return nil, err
	}
	// A write invalidates shared-query reuse in this request.
	invalidateRequestCache(ctx)
	noteWrittenObject(ctx, object)
	values, pin, clear := takeStaffPIN(object, values)
	var updated Record
	err := service.core.withWriteTransaction(ctx, func(txCore *engineCore) error {
		if pin != "" || clear && txCore.postgres() {
			if err := (&recordService{core: txCore}).checkWriteFields(ctx, session, object, values, PermissionEdit); err != nil {
				return err
			}
			if err := txCore.guardStaffPIN(ctx, session, recordID); err != nil {
				return err
			}
			var err error
			if clear {
				err = txCore.clearStaffPIN(ctx, session, recordID)
			} else {
				err = txCore.setStaffPIN(ctx, session, recordID, pin)
			}
			if err != nil {
				return err
			}
		}
		record, err := (&recordService{core: txCore}).updateInternal(ctx, session, object, recordID, values, options)
		updated = record
		if err == nil {
			noteWrittenRecord(ctx, object, recordID, "update")
		}
		return err
	})
	return updated, err
}

// requireRecord also says when there is no such record, instead of only "no".
func (service *recordService) requireRecord(ctx context.Context, session Session, object, recordID string, action PermissionAction) error {
	err := service.core.services.Permissions.RequireRecord(ctx, session, object, recordID, action)
	if err == nil || !service.core.postgres() {
		return err
	}
	rows, findErr := service.core.querierFor(ctx).query(ctx, `
SELECT 1 AS found FROM md_records WHERE tenant_id = $1 AND object_api = $2 AND id = $3 AND is_deleted = false`,
		session.tenantID, object, recordID)
	if findErr == nil && len(rows) == 0 {
		return ErrNotFound
	}
	return err
}

func (service *recordService) updateInternal(ctx context.Context, session Session, object string, recordID string, values map[string]Value, options UpdateOptions) (Record, error) {
	if err := service.checkWriteFields(ctx, session, object, values, PermissionEdit); err != nil {
		return nil, err
	}
	if err := service.requireRecord(ctx, session, object, recordID, PermissionEdit); err != nil {
		return nil, err
	}
	values = cloneRecord(values)
	rules, err := service.core.loadObjectRules(ctx, session, object, true)
	if err != nil {
		return nil, err
	}
	if err := service.core.lockObject(ctx, session, object); err != nil {
		return nil, err
	}
	prior, err := service.priorRecord(ctx, session, object, recordID)
	if err != nil {
		if err == ErrNotFound || rules != nil {
			return nil, err
		}
		// No native metadata and no rules: update proceeds as
		// before, triggers see the pending values only.
		prior = Record{"Id": recordID}
	}
	// Before-save flows see prior merged with the pending values;
	// only diffs (excluding system fields) merge back.
	merged := cloneRecord(prior)
	for field, value := range values {
		merged[field] = value
	}
	mutated, err := service.core.runBeforeSaveTriggers(ctx, session, object, "updated", merged, prior)
	if err != nil {
		return nil, err
	}
	for field, value := range mutated {
		switch field {
		case "Id", "CreatedAt", "LastModifiedDate", "OwnerId", "RecordTypeId":
			continue
		}
		if fmt.Sprint(prior[field]) != fmt.Sprint(value) {
			values[field] = value
		}
	}
	if rules != nil {
		if err := service.core.validateRecordWrite(ctx, session, object, rules, values, prior, false); err != nil {
			return nil, err
		}
	}
	var record Record
	if service.core.postgres() {
		var duplicates []duplicateMatch
		if rules != nil {
			proposed := cloneRecord(prior)
			for field, value := range values {
				proposed[field] = value
			}
			if duplicates, err = service.core.findDuplicates(ctx, session, object, recordID, proposed); err != nil {
				return nil, err
			}
		}
		record, err = service.updatePostgres(ctx, session, object, recordID, values, options)
		if err != nil {
			return nil, err
		}
		if rules != nil {
			if err := service.core.dropUnusedFiles(ctx, session, object, recordID, rules, values); err != nil {
				return nil, err
			}
		}
		if err := service.core.keepDuplicates(ctx, session, object, recordID, duplicates); err != nil {
			return nil, err
		}
		if err := service.core.refreshFormulaRollups(ctx, session, object, recordID); err != nil {
			return nil, err
		}
	} else {
		stored, found := service.core.memory.getRecord(session.tenantID, object, recordID)
		if !found {
			return nil, ErrNotFound
		}
		if options.IfUnmodifiedSince != nil {
			if modified, ok := stored["LastModifiedDate"].(string); ok {
				if parsed, err := time.Parse(time.RFC3339, modified); err == nil {
					if parsed.After(options.IfUnmodifiedSince.Add(999 * time.Millisecond)) {
						return nil, ErrConflict
					}
				}
			}
		}
		for field, value := range values {
			if value == nil || value == "" {
				delete(stored, field)
			} else {
				stored[field] = value
			}
		}
		stored["LastModifiedDate"] = time.Now().UTC().Format(time.RFC3339)
		service.core.memory.putRecord(session.tenantID, object, stored)
		record = stored
	}
	if err := service.core.writeFieldHistory(ctx, session, object, recordID, changedFields(prior, values)); err != nil {
		return nil, err
	}
	raw, err := service.core.rawRecord(ctx, session, object, recordID)
	if err != nil {
		return nil, err
	}
	if raw == nil {
		raw = record
	}
	parents, err := service.core.rollupParentsForChild(ctx, session, object, prior, raw)
	if err != nil {
		return nil, err
	}
	if err := service.core.refreshRollups(ctx, session, parents, 0); err != nil {
		return nil, err
	}
	if err := service.core.runAfterSaveTriggers(ctx, session, object, "updated", raw, prior); err != nil {
		return nil, err
	}
	if service.core.postgres() {
		return service.Get(ctx, session, object, recordID)
	}
	return service.withFormulaFields(ctx, session, object, rules, cloneRecord(record))
}

func (service *recordService) Delete(ctx context.Context, session Session, object string, recordID string) error {
	if object == cashLedger {
		return uiInvalid("CashLedger entries cannot be deleted; post a reversal")
	}
	if service.core.isSetupObject(object) {
		return service.core.deleteSetup(ctx, session, object, recordID)
	}
	// A write invalidates shared-query reuse in this request.
	invalidateRequestCache(ctx)
	noteWrittenObject(ctx, object)
	return service.core.withWriteTransaction(ctx, func(txCore *engineCore) error {
		err := (&recordService{core: txCore}).deleteInternal(ctx, session, object, recordID)
		if err == nil {
			noteWrittenRecord(ctx, object, recordID, "delete")
		}
		return err
	})
}

func (service *recordService) deleteInternal(ctx context.Context, session Session, object string, recordID string) error {
	if err := service.core.services.Permissions.Require(ctx, session, object, PermissionDelete); err != nil {
		return err
	}
	if err := service.requireRecord(ctx, session, object, recordID, PermissionDelete); err != nil {
		return err
	}
	if err := service.core.lockObject(ctx, session, object); err != nil {
		return err
	}
	groupID, snapshot, err := service.core.deleteRecordTree(ctx, session, object, recordID)
	if err != nil {
		return err
	}
	if err := service.core.writeLifecycleAudit(ctx, session, object, recordID, groupID, "delete"); err != nil {
		return err
	}
	// Delete triggers: root only, after the cascade, record and
	// prior both the pre-delete snapshot.
	return service.core.runAfterSaveTriggers(ctx, session, object, "deleted", snapshot, snapshot)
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
		var ownerID, queueID any = session.userID, nil
		if _, supplied := values["OwnerId"]; supplied {
			owner, err := service.core.checkOwner(ctx, session, object, values["OwnerId"], PermissionCreate)
			if err != nil {
				return err
			}
			if ownerID = owner.id; owner.queue {
				ownerID, queueID = nil, owner.id
			}
		}
		recordType, _ := values["RecordTypeId"].(string)
		if recordType == "" {
			var err error
			if recordType, err = service.defaultRecordType(ctx, tx, session, object); err != nil {
				return err
			}
		}
		var recordTypeParam any
		if recordType != "" {
			recordTypeParam = recordType
		}
		rows, err := tx.query(ctx, `
INSERT INTO md_records (tenant_id, object_api, record_type_id, owner_id, owner_queue_id, is_clone)
VALUES ($1, $2, $3, $4, $5, false) RETURNING id`,
			session.tenantID, object, recordTypeParam, ownerID, queueID)
		if err != nil {
			return err
		}
		recordID = rowString(rows[0], "id")
		if err := service.writeNativeFields(ctx, tx, native, session.tenantID, recordID, values); err != nil {
			return err
		}
		return service.core.tillSaved(ctx, tx, session, object, recordID, values)
	})
	if err != nil {
		return nil, err
	}
	return service.Get(ctx, session, object, recordID)
}

// defaultRecordType is the object's own type for a record made without one,
// needing the same right to it as in the main server (record-engine.ts).
func (service *recordService) defaultRecordType(ctx context.Context, tx querier, session Session, object string) (string, error) {
	rows, err := tx.query(ctx, `
SELECT record_type_id FROM md_object_record_types
WHERE tenant_id = $1 AND object_api = $2 AND active = true AND is_default = true
ORDER BY sort_order LIMIT 1`, session.tenantID, object)
	if err != nil || len(rows) == 0 {
		return "", err
	}
	recordType := rowString(rows[0], "record_type_id")
	return recordType, service.core.services.Permissions.Require(ctx, session, "RecordType:"+object+"."+recordType, PermissionRead)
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
		if value, supplied := values["OwnerId"]; supplied {
			owner, err := service.core.checkOwner(ctx, session, object, value, PermissionEdit)
			if err != nil {
				return err
			}
			var ownerID, queueID any = owner.id, nil
			if owner.queue {
				ownerID, queueID = nil, owner.id
			}
			if _, err := tx.exec(ctx, `
UPDATE md_records SET owner_id = $4, owner_queue_id = $5 WHERE tenant_id = $1 AND object_api = $2 AND id = $3`,
				session.tenantID, object, recordID, ownerID, queueID); err != nil {
				return err
			}
		}
		if _, err := tx.exec(ctx, `
UPDATE md_records SET updated_at = now(), record_type_id = COALESCE($4, record_type_id)
WHERE tenant_id = $1 AND object_api = $2 AND id = $3`,
			session.tenantID, object, recordID, values["RecordTypeId"]); err != nil {
			return err
		}
		if err := service.writeNativeFields(ctx, tx, native, session.tenantID, recordID, values); err != nil {
			return err
		}
		return service.core.tillSaved(ctx, tx, session, object, recordID, values)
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
			if err := native.skippedFieldError(field); err != nil {
				return err
			}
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

// txFrame is one InTransaction segment's flow-start savepoint:
// Rollback (Roll Back Records) rolls back to it and re-arms it, so
// execution continues in a fresh segment, variables surviving.
type txFrame struct {
	savepoint string         // Postgres savepoint name
	snapshot  memorySnapshot // memory-mode segment start
}

func (service *transactionService) InTransaction(ctx context.Context, session Session, options TransactionOptions, run func(services Services) error) error {
	return service.core.inTransactionWith(ctx, session, func(txCore *engineCore) error { return run(txCore.services) })
}

// inTransactionWith is InTransaction for code that also reads the database itself.
func (core *engineCore) inTransactionWith(ctx context.Context, session Session, run func(txCore *engineCore) error) error {
	service := &transactionService{core: core}
	if service.core.postgres() {
		return service.core.querierFor(ctx).transaction(ctx, func(tx querier) error {
			// A core copy bound to this transaction: every service
			// call through it joins the transaction (nested calls
			// become savepoints), whatever ctx the caller passes.
			txCore := *service.core
			txCore.database = tx
			if txCore.outer == nil {
				txCore.outer = service.core
			}
			id, err := newUUID()
			if err != nil {
				return err
			}
			markClient(ctx, tx)
			savepoint := "flow_start_" + strings.ReplaceAll(id, "-", "")
			if _, err := tx.exec(ctx, "SAVEPOINT "+savepoint); err != nil {
				return err
			}
			txCore.txFrame = &txFrame{savepoint: savepoint}
			txCore.services = txCore.buildServices()
			return run(&txCore)
		})
	}
	txCore := *service.core
	snapshot := service.core.memory.snapshot()
	txCore.txFrame = &txFrame{snapshot: snapshot}
	txCore.services = txCore.buildServices()
	if err := run(&txCore); err != nil {
		service.core.memory.restore(snapshot)
		return err
	}
	return nil
}

// Rollback copies Roll Back Records: ROLLBACK TO SAVEPOINT
// flow_start_<runId>, then RELEASE and re-arm, so later writes
// commit normally. Outside a transaction it is a clear error.
func (service *transactionService) Rollback(ctx context.Context, session Session) error {
	frame := service.core.txFrame
	if frame == nil {
		return &Error{Code: CodeUnavailable,
			Message: "Roll Back Records requires an active transaction"}
	}
	if service.core.postgres() {
		querier := service.core.querierFor(ctx)
		if _, err := querier.exec(ctx, "ROLLBACK TO SAVEPOINT "+frame.savepoint); err != nil {
			return err
		}
		if _, err := querier.exec(ctx, "RELEASE SAVEPOINT "+frame.savepoint); err != nil {
			return err
		}
		if _, err := querier.exec(ctx, "SAVEPOINT "+frame.savepoint); err != nil {
			return err
		}
		return nil
	}
	service.core.memory.restore(frame.snapshot)
	frame.snapshot = service.core.memory.snapshot()
	return nil
}
