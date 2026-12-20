package engine

import (
	"context"
	"fmt"
	"sort"
	"strings"
)

// Cascade delete and restore, copying the main runtime: Master-Detail
// always cascades, Lookup Cascade cascades, Clear/Hierarchical null
// the lookup (remembered in md_deleted_lookup_links for restore),
// Restrict or a required non-cascade lookup blocks the delete. The
// tree is depth-first post-order with one deletion group for the
// whole tree; permissions are checked on the root only; delete
// triggers fire for the root only, after the cascade.

type incomingRelationship struct {
	childObject      string
	field            string
	relationshipType string
	deleteBehavior   string
	required         bool
}

// incomingRelationships lists fields on other objects pointing at
// this object.
func (core *engineCore) incomingRelationships(ctx context.Context, session Session, object string) ([]incomingRelationship, error) {
	if core.postgres() {
		columns, err := core.tableColumns(ctx, "md_field_definitions")
		if err != nil {
			return nil, err
		}
		deleteBehavior := "NULL AS delete_behavior"
		if columns["delete_behavior"] {
			deleteBehavior = "delete_behavior"
		}
		rows, err := core.querierFor(ctx).query(ctx, `
SELECT object_api, api_name, relationship_type, required, `+deleteBehavior+`
FROM md_field_definitions
WHERE tenant_id = $1 AND related_object = $2 AND deleted_at IS NULL
ORDER BY relationship_type, object_api, api_name`, session.tenantID, object)
		if err != nil {
			return nil, err
		}
		var relationships []incomingRelationship
		for _, row := range rows {
			relationships = append(relationships, incomingRelationship{
				childObject: rowString(row, "object_api"), field: rowString(row, "api_name"),
				relationshipType: rowString(row, "relationship_type"),
				deleteBehavior:   rowString(row, "delete_behavior"),
				required:         rowBool(row, "required"),
			})
		}
		return relationships, nil
	}
	var relationships []incomingRelationship
	seen := map[string]bool{}
	for _, pkg := range core.tenantPackages(session) {
		for childObject := range pkg.data.Schema.Objects {
			if seen[childObject] {
				continue
			}
			seen[childObject] = true
			rules := core.memoryObjectRules(session, childObject)
			if rules == nil {
				continue
			}
			for _, api := range rules.order {
				rule := rules.fields[api]
				if rule.relatedObject == object {
					relationships = append(relationships, incomingRelationship{
						childObject: childObject, field: rule.api,
						relationshipType: rule.relationshipType,
						deleteBehavior:   rule.deleteBehavior, required: rule.required,
					})
				}
			}
		}
	}
	sort.Slice(relationships, func(i, j int) bool {
		if relationships[i].relationshipType != relationships[j].relationshipType {
			return relationships[i].relationshipType < relationships[j].relationshipType
		}
		if relationships[i].childObject != relationships[j].childObject {
			return relationships[i].childObject < relationships[j].childObject
		}
		return relationships[i].field < relationships[j].field
	})
	return relationships, nil
}

// referencingRecords reads live records whose lookup field points at
// the target, ordered by id.
func (core *engineCore) referencingRecords(ctx context.Context, session Session, relationship incomingRelationship, targetID string) ([]Record, error) {
	if !core.postgres() {
		var records []Record
		for _, record := range core.memory.objectRecords(session.tenantID, relationship.childObject) {
			if record[relationship.field] == targetID {
				records = append(records, record)
			}
		}
		sort.Slice(records, func(i, j int) bool {
			return fmt.Sprint(records[i]["Id"]) < fmt.Sprint(records[j]["Id"])
		})
		return records, nil
	}
	native, err := core.nativeMetadata(ctx, session.tenantID, relationship.childObject)
	if err != nil {
		return nil, err
	}
	builder := &sqlBuilder{}
	tenantParam := builder.bind(session.tenantID)
	objectParam := builder.bind(relationship.childObject)
	targetParam := builder.bind(targetID)
	meta, known := native.fields[relationship.field]
	if !known {
		return nil, nil
	}
	var predicate string
	if meta.columnName != "" {
		predicate = fmt.Sprintf("nr.%q::text = %s", meta.columnName, targetParam)
	} else {
		predicate = fmt.Sprintf("nr.extras->>%s = %s", builder.bind(relationship.field), targetParam)
	}
	sql := fmt.Sprintf(`
SELECT r.id, r.created_at, r.updated_at, COALESCE(r.owner_id, r.owner_queue_id) AS owner_id,
  r.record_type_id, nr.extras, nr.present_fields %s
FROM md_records r
JOIN %q nr ON nr.tenant_id = r.tenant_id AND nr.id = r.id
WHERE r.tenant_id = %s AND r.object_api = %s AND r.is_deleted = false AND (%s)
ORDER BY r.id`,
		native.selectColumns(), native.tableName, tenantParam, objectParam, predicate)
	rows, err := core.querierFor(ctx).query(ctx, sql, builder.args...)
	if err != nil {
		return nil, err
	}
	records := make([]Record, 0, len(rows))
	for _, row := range rows {
		records = append(records, native.assembleRecord(row))
	}
	return records, nil
}

type deleteTree struct {
	core       *engineCore
	session    Session
	groupID    string
	rootID     string
	visiting   map[string]bool
	deleted    map[string]bool
	rollupFrom []rollupParent
}

// deleteRecordTree cascades from the root and soft-deletes the
// whole tree under one deletion group. Root permissions and delete
// triggers are the caller's job.
func (core *engineCore) deleteRecordTree(ctx context.Context, session Session, object, recordID string) (string, Record, error) {
	snapshot, err := core.rawRecord(ctx, session, object, recordID)
	if err != nil {
		return "", nil, err
	}
	if snapshot == nil {
		return "", nil, ErrNotFound
	}
	groupID, err := newUUID()
	if err != nil {
		return "", nil, err
	}
	tree := &deleteTree{
		core: core, session: session, groupID: groupID, rootID: recordID,
		visiting: map[string]bool{}, deleted: map[string]bool{},
	}
	if err := tree.deleteNode(ctx, object, snapshot); err != nil {
		return "", nil, err
	}
	if err := core.refreshRollups(ctx, session, tree.rollupFrom, 0); err != nil {
		return "", nil, err
	}
	return groupID, snapshot, nil
}

func (tree *deleteTree) deleteNode(ctx context.Context, object string, record Record) error {
	recordID, _ := record["Id"].(string)
	key := object + "/" + recordID
	if tree.deleted[key] {
		return nil
	}
	if tree.visiting[key] {
		return flowErrorf("Cascading relationship record cycle detected")
	}
	tree.visiting[key] = true
	defer delete(tree.visiting, key)

	rules, err := tree.core.loadObjectRules(ctx, tree.session, object, false)
	if err != nil {
		return err
	}
	if rules != nil && rules.preventDelete {
		return flowErrorf("This record cannot be deleted")
	}
	if tree.core.postgres() {
		// Lock the row for the rest of the transaction.
		if _, err := tree.core.querierFor(ctx).query(ctx, `
SELECT id FROM md_records
WHERE tenant_id = $1 AND object_api = $2 AND id = $3 AND is_deleted = false FOR UPDATE`,
			tree.session.tenantID, object, recordID); err != nil {
			return err
		}
	}
	// Capture rollup parents before anything changes.
	parents, err := tree.core.rollupParentsForChild(ctx, tree.session, object, record)
	if err != nil {
		return err
	}
	tree.rollupFrom = append(tree.rollupFrom, parents...)

	relationships, err := tree.core.incomingRelationships(ctx, tree.session, object)
	if err != nil {
		return err
	}
	type childRef struct {
		relationship incomingRelationship
		record       Record
	}
	var cascade []childRef
	var clear []childRef
	seenChild := map[string]bool{}
	for _, relationship := range relationships {
		children, err := tree.core.referencingRecords(ctx, tree.session, relationship, recordID)
		if err != nil {
			return err
		}
		if len(children) == 0 {
			continue
		}
		behavior := relationship.deleteBehavior
		switch {
		case relationship.relationshipType == "Master-Detail" || behavior == "Cascade":
			for _, child := range children {
				childKey := relationship.childObject + "/" + fmt.Sprint(child["Id"])
				if !seenChild[childKey] {
					seenChild[childKey] = true
					cascade = append(cascade, childRef{relationship, child})
				}
			}
		case behavior == "Restrict" || relationship.required:
			return flowErrorf("Record delete restricted by a lookup relationship")
		default: // Clear, Hierarchical, or unset lookup
			for _, child := range children {
				clear = append(clear, childRef{relationship, child})
			}
		}
	}
	for _, child := range cascade {
		if err := tree.deleteNode(ctx, child.relationship.childObject, child.record); err != nil {
			return err
		}
	}
	for _, child := range clear {
		childID, _ := child.record["Id"].(string)
		if tree.deleted[child.relationship.childObject+"/"+childID] {
			continue
		}
		if err := tree.core.clearLookup(ctx, tree.session, child.relationship, childID, recordID, tree.groupID); err != nil {
			return err
		}
	}
	if err := tree.core.softDeleteRecord(ctx, tree.session, object, recordID, tree.groupID, tree.rootID); err != nil {
		return err
	}
	tree.deleted[key] = true
	return nil
}

// clearLookup nulls one lookup, remembering it for restore and
// writing field history (old = target, new = null).
func (core *engineCore) clearLookup(ctx context.Context, session Session, relationship incomingRelationship, childID, targetID, groupID string) error {
	if !core.postgres() {
		record, found := core.memory.getRecord(session.tenantID, relationship.childObject, childID)
		if !found {
			return nil
		}
		delete(record, relationship.field)
		core.memory.putRecord(session.tenantID, relationship.childObject, record)
		core.memory.rememberClearedLink(session.tenantID, groupID, clearedLink{
			sourceObject: relationship.childObject, sourceID: childID,
			field: relationship.field, targetID: targetID,
		})
		return nil
	}
	if core.tableExists(ctx, "md_deleted_lookup_links") {
		if _, err := core.querierFor(ctx).exec(ctx, `
INSERT INTO md_deleted_lookup_links
  (tenant_id, deletion_group_id, source_record_id, source_object_api, field_api, target_record_id)
VALUES ($1, $2, $3, $4, $5, $6)
ON CONFLICT (tenant_id, deletion_group_id, source_record_id, field_api) DO NOTHING`,
			session.tenantID, groupID, childID, relationship.childObject, relationship.field, targetID); err != nil {
			return err
		}
	}
	native, err := core.nativeMetadata(ctx, session.tenantID, relationship.childObject)
	if err != nil {
		return err
	}
	service := &recordService{core: core}
	if err := core.querierFor(ctx).transaction(ctx, func(tx querier) error {
		return service.writeNativeFields(ctx, tx, native, session.tenantID, childID,
			map[string]Value{relationship.field: nil})
	}); err != nil {
		return err
	}
	return core.writeFieldHistory(ctx, session, relationship.childObject, childID,
		[]fieldChange{{field: relationship.field, oldValue: targetID, newValue: nil}})
}

func (core *engineCore) softDeleteRecord(ctx context.Context, session Session, object, recordID, groupID, rootID string) error {
	if !core.postgres() {
		record, found := core.memory.getRecord(session.tenantID, object, recordID)
		if !found {
			return ErrNotFound
		}
		record["IsDeleted"] = true
		record["DeletionGroupId"] = groupID
		record["DeletionRootId"] = rootID
		core.memory.putRecord(session.tenantID, object, record)
		return nil
	}
	affected, err := core.querierFor(ctx).exec(ctx, `
UPDATE md_records SET is_deleted = true, deleted_at = now(), deleted_by = $4,
  deletion_group_id = $5, deletion_root_id = $6, updated_at = now()
WHERE tenant_id = $1 AND object_api = $2 AND id = $3 AND is_deleted = false`,
		session.tenantID, object, recordID, session.userID, groupID, rootID)
	if err != nil {
		return err
	}
	if affected == 0 {
		return ErrNotFound
	}
	return nil
}

type clearedLink struct {
	sourceObject string
	sourceID     string
	field        string
	targetID     string
}

// restoreRecordTree restores a whole deletion group: records come
// back, cleared lookups are restored only when source and target
// are live, the actor may edit the field and it is still null.
// Rollups refresh; no triggers fire. Internal only (no api.go
// restore surface yet), as reported to the owner.
func (core *engineCore) restoreRecordTree(ctx context.Context, session Session, groupID string) error {
	if !core.postgres() {
		var restored []rollupParent
		for key, records := range core.memory.allRecords(session.tenantID) {
			object := strings.TrimPrefix(key, session.tenantID+"/")
			for _, record := range records {
				if record["DeletionGroupId"] != groupID || record["IsDeleted"] != true {
					continue
				}
				delete(record, "IsDeleted")
				delete(record, "DeletionGroupId")
				delete(record, "DeletionRootId")
				core.memory.putRecord(session.tenantID, object, record)
				parents, err := core.rollupParentsForChild(ctx, session, object, record)
				if err != nil {
					return err
				}
				restored = append(restored, parents...)
			}
		}
		for _, link := range core.memory.clearedLinksFor(session.tenantID, groupID) {
			source, found := core.memory.getRecord(session.tenantID, link.sourceObject, link.sourceID)
			if !found {
				continue
			}
			if _, occupied := source[link.field]; occupied {
				continue
			}
			if !core.memoryTargetLive(session.tenantID, link.targetID) {
				continue
			}
			allowed, err := core.services.Permissions.Allowed(ctx, session,
				link.sourceObject+"."+link.field, PermissionEdit)
			if err != nil {
				return err
			}
			if !allowed {
				continue
			}
			source[link.field] = link.targetID
			core.memory.putRecord(session.tenantID, link.sourceObject, source)
		}
		return core.refreshRollups(ctx, session, restored, 0)
	}
	rows, err := core.querierFor(ctx).query(ctx, `
SELECT id, object_api, deletion_root_id FROM md_records
WHERE tenant_id = $1 AND deletion_group_id = $2 AND is_deleted = true`,
		session.tenantID, groupID)
	if err != nil {
		return err
	}
	for _, row := range rows {
		if rowString(row, "id") == rowString(row, "deletion_root_id") {
			if err := core.writeLifecycleAudit(ctx, session, rowString(row, "object_api"),
				rowString(row, "id"), groupID, "restore"); err != nil {
				return err
			}
		}
	}
	if _, err := core.querierFor(ctx).exec(ctx, `
UPDATE md_records SET is_deleted = false, deleted_at = NULL, deleted_by = NULL,
  deletion_group_id = NULL, deletion_root_id = NULL, updated_at = now()
WHERE tenant_id = $1 AND deletion_group_id = $2 AND is_deleted = true`,
		session.tenantID, groupID); err != nil {
		return err
	}
	var restored []rollupParent
	for _, row := range rows {
		object := rowString(row, "object_api")
		record, err := core.rawRecord(ctx, session, object, rowString(row, "id"))
		if err != nil {
			return err
		}
		if record != nil {
			parents, err := core.rollupParentsForChild(ctx, session, object, record)
			if err != nil {
				return err
			}
			restored = append(restored, parents...)
		}
	}
	if core.tableExists(ctx, "md_deleted_lookup_links") {
		links, err := core.querierFor(ctx).query(ctx, `
SELECT source_record_id, source_object_api, field_api, target_record_id
FROM md_deleted_lookup_links
WHERE tenant_id = $1 AND deletion_group_id = $2`, session.tenantID, groupID)
		if err != nil {
			return err
		}
		for _, link := range links {
			sourceObject := rowString(link, "source_object_api")
			sourceID := rowString(link, "source_record_id")
			field := rowString(link, "field_api")
			targetID := rowString(link, "target_record_id")
			source, err := core.rawRecord(ctx, session, sourceObject, sourceID)
			if err != nil {
				return err
			}
			if source == nil {
				continue
			}
			if value, occupied := source[field]; occupied && value != nil && value != "" {
				continue
			}
			targetRows, err := core.querierFor(ctx).query(ctx, `
SELECT 1 AS found FROM md_records
WHERE tenant_id = $1 AND id = $2 AND is_deleted = false`, session.tenantID, targetID)
			if err != nil {
				return err
			}
			if len(targetRows) == 0 {
				continue
			}
			allowed, err := core.services.Permissions.Allowed(ctx, session,
				sourceObject+"."+field, PermissionEdit)
			if err != nil {
				return err
			}
			if !allowed {
				continue
			}
			native, err := core.nativeMetadata(ctx, session.tenantID, sourceObject)
			if err != nil {
				return err
			}
			service := &recordService{core: core}
			if err := core.querierFor(ctx).transaction(ctx, func(tx querier) error {
				return service.writeNativeFields(ctx, tx, native, session.tenantID, sourceID,
					map[string]Value{field: targetID})
			}); err != nil {
				return err
			}
		}
	}
	return core.refreshRollups(ctx, session, restored, 0)
}
