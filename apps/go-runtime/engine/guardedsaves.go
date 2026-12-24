package engine

import (
	"context"
	"strings"
)

const (
	cashLedger  = "CashLedger"
	staffMember = "StaffMember"
)

// limitedStaff is the Staff Member working on this sign-in when their own
// Permission Set limits it, else "" (audit-context.ts, staffRights).
func (core *engineCore) limitedStaff(ctx context.Context, session Session) (string, error) {
	if session.staffID == "" || !core.postgres() {
		return "", nil
	}
	rows, err := core.querierFor(ctx).query(ctx, `SELECT md_staff_permission_set($1, $2::uuid) IS NOT NULL AS limited`,
		session.tenantID, session.staffID)
	if err != nil || len(rows) == 0 || !rowBool(rows[0], "limited") {
		return "", err
	}
	return session.staffID, nil
}

// guardedSave holds the save rules that belong to an object by name, as the
// main server's record engine does (guardStaffRights, the cash ledger).
func (core *engineCore) guardedSave(ctx context.Context, session Session, object, recordID string, values map[string]Value) error {
	switch object {
	case cashLedger:
		if recordID != "" {
			return uiInvalid("CashLedger entries are immutable; post a reversal")
		}
	case staffMember:
		if !core.postgres() {
			return nil
		}
		changed := func(field string) bool {
			for name, value := range values {
				if name == field {
					return recordID != "" || recordIDText(value) != ""
				}
			}
			return false
		}
		set := changed("PermissionSet")
		// Only a Staff Member with a Permission Set is limited.
		staff, err := core.limitedStaff(ctx, session)
		if err != nil {
			return err
		}
		if (set || staff != "" && changed("User")) && recordID != "" {
			// The same value again is no change.
			prior, err := core.services.Records.Get(ctx, session.withoutStaff(), object, recordID)
			if err == nil {
				same := func(field string) bool {
					return strings.EqualFold(recordIDText(prior[field]), recordIDText(values[field]))
				}
				set = set && !same("PermissionSet")
				if !set && (staff == "" || !changed("User") || same("User")) {
					return nil
				}
			}
		}
		if set && staff != "" && staff == recordID {
			return &Error{Code: CodePermissionDenied, Message: "You cannot change your own permission set (Permission denied)"}
		}
		if set || staff != "" && (recordID == "" || changed("User")) {
			return core.services.Permissions.Require(ctx, session, "SystemPermission:ManageUsers", PermissionRead)
		}
	}
	return nil
}
