package engine

import (
	"context"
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
		return core.guardStaffRights(ctx, session, recordID, values)
	}
	return nil
}
