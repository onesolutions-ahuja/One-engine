package engine

import (
	"context"
	"strings"
)

const (
	cashLedger  = "CashLedger"
	staffMember = "StaffMember"
)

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
		staff := session.StaffID()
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
