package engine

import (
	"context"
	"fmt"
)

// Record audit, copying the main runtime: md_record_history rows for
// tracked fields only (object track-field-history on, field
// track_history on, never encrypted), changed fields only on update,
// none on create; md_record_lifecycle_audit for root delete and
// restore. Missing tables are skipped, memory mode is a no-op.

type fieldChange struct {
	field    string
	oldValue Value
	newValue Value
}

func auditValueText(value Value) any {
	if value == nil || value == "" {
		return nil
	}
	return rollupValueText(value)
}

// writeFieldHistory records tracked-field changes for one record.
func (core *engineCore) writeFieldHistory(ctx context.Context, session Session, object, recordID string, changes []fieldChange) error {
	if !core.postgres() || len(changes) == 0 {
		return nil
	}
	if !core.tableExists(ctx, "md_record_history") {
		return nil
	}
	rules, err := core.loadObjectRules(ctx, session, object, false)
	if err != nil {
		return err
	}
	if rules == nil || !rules.trackFieldHistory {
		return nil
	}
	for _, change := range changes {
		rule := rules.fields[change.field]
		if rule == nil || !rule.trackHistory || rule.dataType == "encryptedtext" {
			continue
		}
		if fmt.Sprint(change.oldValue) == fmt.Sprint(change.newValue) {
			continue
		}
		if _, err := core.querierFor(ctx).exec(ctx, `
INSERT INTO md_record_history
  (tenant_id, record_id, object_api, field_api, changed_by, old_value, new_value)
VALUES ($1, $2, $3, $4, $5, $6, $7)`,
			session.tenantID, recordID, object, change.field, session.userID,
			auditValueText(change.oldValue), auditValueText(change.newValue)); err != nil {
			return err
		}
	}
	return nil
}

// writeLifecycleAudit records a root delete/restore.
func (core *engineCore) writeLifecycleAudit(ctx context.Context, session Session, object, recordID, groupID, operation string) error {
	if !core.postgres() || !core.tableExists(ctx, "md_record_lifecycle_audit") {
		return nil
	}
	var group any
	if groupID != "" {
		group = groupID
	}
	_, err := core.querierFor(ctx).exec(ctx, `
INSERT INTO md_record_lifecycle_audit
  (tenant_id, record_id, object_api, deletion_group_id, actor_id, operation)
VALUES ($1, $2, $3, $4, $5, $6)`,
		session.tenantID, recordID, object, group, session.userID, operation)
	return err
}

// changedFields diffs prior against new values for history.
func changedFields(prior Record, values map[string]Value) []fieldChange {
	var changes []fieldChange
	for field, value := range values {
		if field == "Id" || field == "OwnerId" || field == "RecordTypeId" {
			continue
		}
		changes = append(changes, fieldChange{field: field, oldValue: prior[field], newValue: value})
	}
	return changes
}
