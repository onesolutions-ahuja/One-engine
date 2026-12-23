package engine

import (
	"context"
	"testing"
)

func TestChangedDataAndFingerprint(t *testing.T) {
	server, _ := sampleServer(t)
	session, err := server.services.Sessions.ValidateAccessToken(
		context.Background(), "cashier-access-token-0123456789abcdef")
	if err != nil {
		t.Fatal(err)
	}
	ctx := withRequestCache(context.Background())
	pkg := server.core.loader.all()[0]
	// No writes: empty changed set.
	ids, data, err := server.changedDataFor(ctx, session, pkg, "home", nil, nil)
	if err != nil || len(ids) != 0 || len(data) != 0 {
		t.Fatalf("no-write changed %v %v %v", ids, data, err)
	}
	// A Product write in the request: home preload q1 refreshes.
	// (Record writes call noteWrittenObject; sample Cashier has no
	// Product create right, so note it as the write path does.)
	noteWrittenObject(ctx, "Product")
	ids, data, err = server.changedDataFor(ctx, session, pkg, "home", nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(ids) != 1 || ids[0] != "q1" || len(data) == 0 {
		t.Fatalf("changed ids %v data %v", ids, data)
	}
	first := server.core.permissionsFingerprint(context.Background(), session)
	second := server.core.permissionsFingerprint(context.Background(), session)
	if first == "" || first != second {
		t.Fatalf("fingerprint stable %q %q", first, second)
	}
	other := session
	other.userID = "someone-else"
	if server.core.permissionsFingerprint(context.Background(), other) == first {
		t.Fatal("fingerprint must differ per user/permissions")
	}
}
