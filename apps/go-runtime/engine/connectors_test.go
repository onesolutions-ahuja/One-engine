package engine

// Connector registry: main runActionCallout semantics against local
// provider servers, one per connector family (Bearer card terminal,
// Authorization Scheme + version headers, OAuth Client Credentials
// QR, API Key, Basic). Operation definitions mirror
// apps/connectors install scripts.

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

type connectorHit struct {
	method, path, auth, version, partner, requestID, idempotency, body string
}

func connectorTestService(t *testing.T, handler http.HandlerFunc,
	providers map[string]map[string]Value, credentials map[string]MemoryCredential,
	devices []Record) (*credentialService, Session, *[]connectorHit) {
	t.Helper()
	var mu sync.Mutex
	hits := &[]connectorHit{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		mu.Lock()
		*hits = append(*hits, connectorHit{r.Method, r.URL.Path + "?" + r.URL.RawQuery,
			r.Header.Get("Authorization"), r.Header.Get("Version"),
			r.Header.Get("Software-House-Id"), r.Header.Get("PayPal-Request-Id"),
			r.Header.Get("Idempotency-Key"), string(body)})
		mu.Unlock()
		handler(w, r)
	}))
	t.Cleanup(server.Close)
	for name, credential := range credentials {
		credential.BaseURL = server.URL + "/"
		credentials[name] = credential
	}
	core := &engineCore{
		memory: newMemoryState(&MemoryConfig{
			Credentials: credentials, ConnectorProviders: providers,
		}),
		httpClient:            &http.Client{},
		allowInsecureCallouts: true,
	}
	core.services.Permissions = stepsFakePermissions{}
	core.services.Data = &stepsFakeData{records: devices}
	return &credentialService{core: core},
		Session{tenantID: "tnt_1", userID: "user-1"}, hits
}

func providerProperties(credential, providerType string, operations map[string]any) map[string]Value {
	properties := map[string]Value{"credentialName": credential, "operations": operations}
	if providerType != "" {
		properties["providerType"] = providerType
	}
	return properties
}

func TestConnectorSumUpCardFlow(t *testing.T) {
	service, session, hits := connectorTestService(t,
		func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			if strings.Contains(r.URL.Path, "checkout") {
				_, _ = w.Write([]byte(`{"data":{"client_transaction_id":"pay-1"}}`))
				return
			}
			_, _ = w.Write([]byte(`{"status":"SUCCESSFUL","transaction_code":"TX1","amount":12.5}`))
		},
		map[string]map[string]Value{"tnt_1/SumUpConnector": providerProperties("SumUp_API", "Card Terminal",
			map[string]any{
				"StartPayment": map[string]any{"method": "POST",
					"path":    "v0.1/merchants/{!public_merchantCode}/readers/{!DeviceId}/checkout",
					"body":    `{"total_amount":{"currency":"{!public_currency}","minor_unit":2,"value":"{!AmountMinor}"},"description":"{!Reference}","affiliate":{"foreign_transaction_id":"{!CalloutKey}"}}`,
					"outputs": map[string]any{"PaymentId": "data.client_transaction_id"}},
				"CheckStatus": map[string]any{"method": "GET",
					"path":    "v2.1/merchants/{!public_merchantCode}/transactions?client_transaction_id={!PaymentId}",
					"outputs": map[string]any{"Status": "status", "TransactionCode": "transaction_code"},
					"results": map[string]any{"Paid": []any{"SUCCESSFUL"}, "Failed": []any{"FAILED", "CANCELLED"}}},
			})},
		map[string]MemoryCredential{"SumUp_API": {AuthType: "Bearer", Secret: "sumup-secret",
			Configuration: map[string]string{"public_merchantCode": "M123", "public_currency": "GBP"}}},
		[]Record{{"Id": "d1", "Connector": "SumUpConnector", "DeviceType": "Card Reader",
			"Active": true, "IsDefault": true, "DeviceId": "reader-9"}},
	)
	// No hidden default: the provider and the machine are always given.
	if _, err := service.Callout(context.Background(), session, "Card.StartPayment",
		map[string]Value{"Amount": 12.5, "Reference": "Sale 1"}, "key-0"); err == nil ||
		!strings.Contains(err.Error(), "Connector Card is not installed") {
		t.Fatalf("Card is not a provider: %v", err)
	}
	if _, err := service.Callout(context.Background(), session, "SumUpConnector.StartPayment",
		map[string]Value{"Amount": 12.5, "Reference": "Sale 1"}, "key-0"); err == nil ||
		!strings.Contains(err.Error(), "needs the card machine") {
		t.Fatalf("a machine is needed: %v", err)
	}
	result, err := service.Callout(context.Background(), session, "SumUpConnector.StartPayment",
		map[string]Value{"Amount": 12.5, "Reference": "Sale 1", "DeviceId": "reader-9"}, "key-12345678")
	if err != nil {
		t.Fatal(err)
	}
	output, _ := result.Body.(Record)
	if output["PaymentId"] != "pay-1" || output["DeviceId"] != "reader-9" || output["HttpStatus"] != 200.0 {
		t.Fatalf("output %v", output)
	}
	hit := (*hits)[0]
	if hit.auth != "Bearer sumup-secret" || !strings.Contains(hit.path, "/merchants/M123/readers/reader-9/checkout") ||
		!strings.Contains(hit.body, `"value":1250`) || !strings.Contains(hit.body, "key-12345678") ||
		hit.idempotency != "key-12345678" {
		t.Fatalf("hit %+v", hit)
	}
	if strings.Contains(hit.body, "sumup-secret") {
		t.Fatal("secret leaked into body")
	}
	result, err = service.Callout(context.Background(), session, "SumUp.CheckStatus",
		map[string]Value{"PaymentId": "pay-1"}, "key-2")
	if err != nil {
		t.Fatal(err)
	}
	output, _ = result.Body.(Record)
	if output["Status"] != "SUCCESSFUL" || output["Result"] != "Paid" {
		t.Fatalf("check output %v", output)
	}
}

func TestConnectorDojoBeforeChainAndHeaders(t *testing.T) {
	service, session, hits := connectorTestService(t,
		func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			if strings.Contains(r.URL.Path, "payment-intents") && r.Method == "POST" &&
				!strings.Contains(r.URL.Path, "terminal-sessions") {
				_, _ = w.Write([]byte(`{"id":"intent-1","status":"Created"}`))
				return
			}
			_, _ = w.Write([]byte(`{"id":"session-1","status":"Successful"}`))
		},
		map[string]map[string]Value{"tnt_1/DojoConnector": providerProperties("Dojo_API", "Card Terminal",
			map[string]any{
				"CreateIntent": map[string]any{"method": "POST", "path": "payment-intents",
					"headers": "version: 2024-02-05\nsoftware-house-id: {!public_softwareHouseId}",
					"body":    `{"amount":{"value":"{!AmountMinor}","currencyCode":"GBP"},"reference":"{!Reference}"}`,
					"outputs": map[string]any{"IntentId": "id", "Status": "status"}},
				"StartPayment": map[string]any{"method": "POST", "before": "CreateIntent",
					"path":    "terminals/{!DeviceId}/terminal-sessions",
					"headers": "version: 2024-02-05",
					"body":    `{"paymentIntentId":"{!IntentId}"}`,
					"outputs": map[string]any{"PaymentId": "id", "Status": "status"},
					"results": map[string]any{"Paid": []any{"Successful"}, "Failed": []any{"Declined"}}},
			})},
		map[string]MemoryCredential{"Dojo_API": {AuthType: "Authorization Scheme", HeaderName: "Basic",
			Secret: "dojo-secret", Configuration: map[string]string{"public_softwareHouseId": "house-1"}}},
		[]Record{{"Id": "d1", "Connector": "DojoConnector", "Active": true, "DeviceId": "term-1"}},
	)
	result, err := service.Callout(context.Background(), session, "Dojo.StartPayment",
		map[string]Value{"Amount": 3.0, "Reference": "R1", "DeviceId": "term-1"}, "dojo-key-1")
	if err != nil {
		t.Fatal(err)
	}
	output, _ := result.Body.(Record)
	if output["PaymentId"] != "session-1" || output["Result"] != "Paid" || output["IntentId"] != "intent-1" {
		t.Fatalf("output %v", output)
	}
	if len(*hits) != 2 || (*hits)[0].version != "2024-02-05" || (*hits)[0].partner != "house-1" ||
		(*hits)[0].auth != "Basic dojo-secret" || (*hits)[0].idempotency != "dojo-key-1-0" ||
		(*hits)[1].idempotency != "dojo-key-1" || !strings.Contains((*hits)[1].body, "intent-1") {
		t.Fatalf("hits %+v", *hits)
	}
}

func TestConnectorPayPalOAuthQR(t *testing.T) {
	service, session, hits := connectorTestService(t,
		func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			if strings.Contains(r.URL.Path, "oauth2/token") {
				_, _ = w.Write([]byte(`{"access_token":"pp-token","token_type":"Bearer"}`))
				return
			}
			_, _ = w.Write([]byte(`{"id":"order-1","status":"CREATED","links":[{"href":"https://pay.example/qr","rel":"payer-action"}]}`))
		},
		map[string]map[string]Value{"tnt_1/PayPalConnector": providerProperties("PayPal_API", "QR Payment",
			map[string]any{
				"CreateOrder": map[string]any{"method": "POST", "path": "v2/checkout/orders",
					"headers": "PayPal-Request-Id: {!CalloutKey}",
					"body":    `{"intent":"CAPTURE","purchase_units":[{"amount":{"currency_code":"GBP","value":"{!AmountDecimal}"},"custom_id":"{!Reference}"}]}`,
					"outputs": map[string]any{"Id": "id", "Status": "status", "QrLink": "links[0].href"}},
			})},
		map[string]MemoryCredential{"PayPal_API": {AuthType: "OAuth Client Credentials",
			Secret: "pp-secret", Configuration: map[string]string{
				"clientId": "client-1", "tokenPath": "v1/oauth2/token"}}},
		nil,
	)
	result, err := service.Callout(context.Background(), session, "PayPal.CreateOrder",
		map[string]Value{"Amount": 9.99, "Reference": "Sale"}, "pp-key-123")
	if err != nil {
		t.Fatal(err)
	}
	output, _ := result.Body.(Record)
	if output["Id"] != "order-1" || output["QrLink"] != "https://pay.example/qr" {
		t.Fatalf("output %v", output)
	}
	last := (*hits)[len(*hits)-1]
	if last.auth != "Bearer pp-token" || last.requestID != "pp-key-123" ||
		!strings.Contains(last.body, `"value":"9.99"`) {
		t.Fatalf("hit %+v", last)
	}
}

func TestConnectorAPIKeyAndBasicFamilies(t *testing.T) {
	for _, family := range []struct {
		connector, credential, auth, header, secret, wantAuth string
	}{
		{"Brevo", "Brevo_API", "API Key", "api-key", "brevo-secret", ""},
		{"SmsGate", "SmsGate_API", "Basic", "", "user:pass", "Basic dXNlcjpwYXNz"},
		{"Square", "Square_API", "Bearer", "", "sq-secret", "Bearer sq-secret"},
		{"Revolut", "Revolut_API", "Bearer", "", "rev-secret", "Bearer rev-secret"},
		{"WhatsApp", "WhatsApp_Cloud_API", "Bearer", "", "wa-secret", "Bearer wa-secret"},
	} {
		t.Run(family.connector, func(t *testing.T) {
			service, session, hits := connectorTestService(t,
				func(w http.ResponseWriter, r *http.Request) {
					w.Header().Set("Content-Type", "application/json")
					if family.auth == "API Key" && r.Header.Get("api-key") != family.secret {
						w.WriteHeader(401)
						return
					}
					_, _ = w.Write([]byte(`{"id":"m1","status":"sent"}`))
				},
				map[string]map[string]Value{"tnt_1/" + family.connector + "Connector": providerProperties(
					family.credential, "", map[string]any{
						"Send": map[string]any{"method": "POST", "path": "send",
							"body":    `{"to":"{!To}"}`,
							"outputs": map[string]any{"Id": "id", "Status": "status"}},
					})},
				map[string]MemoryCredential{family.credential: {
					AuthType: family.auth, HeaderName: family.header, Secret: family.secret}},
				nil,
			)
			result, err := service.Callout(context.Background(), session, family.connector+".Send",
				map[string]Value{"To": "x@example.test"}, "k1")
			if err != nil {
				t.Fatal(err)
			}
			output, _ := result.Body.(Record)
			if output["Id"] != "m1" || (family.wantAuth != "" && (*hits)[0].auth != family.wantAuth) {
				t.Fatalf("output %v hit %+v", output, (*hits)[0])
			}
		})
	}
}

func TestConnectorErrorsCopyMain(t *testing.T) {
	service, session, _ := connectorTestService(t,
		func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(500) },
		map[string]map[string]Value{
			"tnt_1/ZellerConnector": providerProperties("Zeller_API", "Card Terminal", map[string]any{}),
			"tnt_1/SumUpConnector": providerProperties("Missing_API", "Card Terminal", map[string]any{
				"StartPayment": map[string]any{"method": "POST", "path": "checkout",
					"body": `{"amount":"{!Amount}"}`},
			}),
		},
		map[string]MemoryCredential{},
		nil,
	)
	cases := []struct{ operation, want string }{
		{"Nope.StartPayment", "Connector Nope is not installed. Install it from AppExchange."},
		{"PayPal.CreateOrder", "Connector PayPal is not installed. Install it from AppExchange."},
		{"Zeller.StartPayment", "Connector Zeller has no operation StartPayment"},
		{"SumUp.StartPayment", "The SumUp Named Credential is missing or switched off"},
		{"bad ref", "CALLOUT needs 'Connector.Operation', for example 'SumUp.StartPayment'"},
	}
	for _, entry := range cases {
		_, err := service.Callout(context.Background(), session, entry.operation,
			map[string]Value{"Amount": 1.0}, "k")
		if err == nil || err.Error() != entry.want {
			t.Fatalf("%s err %v want %q", entry.operation, err, entry.want)
		}
	}
	// Missing field + invalid field + provider failure.
	service2, session2, _ := connectorTestService(t,
		func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(502) },
		map[string]map[string]Value{"tnt_1/SumUpConnector": providerProperties("SumUp_API", "Card Terminal",
			map[string]any{"StartPayment": map[string]any{"method": "POST", "path": "checkout",
				"body": `{"amount":"{!Amount}"}`}})},
		map[string]MemoryCredential{"SumUp_API": {AuthType: "Bearer", Secret: "s"}},
		nil,
	)
	if _, err := service2.Callout(context.Background(), session2, "SumUp.StartPayment", nil, "k"); err == nil ||
		err.Error() != "CALLOUT SumUp.StartPayment needs the field Amount" {
		t.Fatalf("missing field err %v", err)
	}
	if _, err := service2.Callout(context.Background(), session2, "SumUp.StartPayment",
		map[string]Value{"public_x": "y"}, "k"); err == nil ||
		!strings.Contains(err.Error(), "Invalid CALLOUT field") {
		t.Fatalf("invalid field err %v", err)
	}
	result, err := service2.Callout(context.Background(), session2, "SumUp.StartPayment",
		map[string]Value{"Amount": 1.0}, "k")
	if err == nil || result.Status != 502 ||
		!strings.Contains(err.Error(), "HTTP Callout failed with status 502") {
		t.Fatalf("provider failure %v %+v", err, result)
	}
	encoded, _ := json.Marshal(result)
	if strings.Contains(string(encoded), `"s"`) {
		t.Fatal("secret in result")
	}
}

func TestConnectorFormBodyAndDecline(t *testing.T) {
	service, session, hits := connectorTestService(t,
		func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			// A long reply must still be read whole.
			_, _ = w.Write([]byte(`{"pad":"` + strings.Repeat("x", 6000) + `","id":"pi_1","status":"requires_payment_method","last_payment_error":{"code":"card_declined"}}`))
		},
		map[string]map[string]Value{"tnt_1/StripeConnector": providerProperties("Stripe_API", "Card Terminal",
			map[string]any{
				"CreateIntent": map[string]any{"method": "POST", "path": "v1/payment_intents", "bodyFormat": "form",
					"body":    `{"amount":"{!AmountMinor}","payment_method_types":["card_present"],"metadata":{"reference":"{!Reference}"}}`,
					"outputs": map[string]any{"IntentId": "id"}},
				"CheckStatus": map[string]any{"method": "GET", "path": "v1/payment_intents/{!PaymentId}",
					"outputs":    map[string]any{"Status": "status", "DeclineCode": "last_payment_error.code"},
					"results":    map[string]any{"Paid": []any{"succeeded"}, "Failed": []any{"canceled"}},
					"failedWhen": map[string]any{"DeclineCode": []any{}}},
			})},
		map[string]MemoryCredential{"Stripe_API": {AuthType: "Bearer", Secret: "stripe-secret"}},
		nil,
	)
	if _, err := service.Callout(context.Background(), session, "Stripe.CreateIntent",
		map[string]Value{"Amount": 12.5, "Reference": "A&B"}, "stripe-key-1"); err != nil {
		t.Fatal(err)
	}
	if body := (*hits)[0].body; body != "amount=1250&metadata%5Breference%5D=A%26B&payment_method_types%5B0%5D=card_present" {
		t.Fatalf("form body %q", body)
	}
	result, err := service.Callout(context.Background(), session, "Stripe.CheckStatus",
		map[string]Value{"PaymentId": "pi_1"}, "stripe-key-2")
	if err != nil {
		t.Fatal(err)
	}
	if output, _ := result.Body.(Record); output["Result"] != "Failed" {
		t.Fatalf("output %v", output)
	}
}

func TestConnectorRefusalIsAnsweredWithItsReason(t *testing.T) {
	status, reply, version := 400, `{"error":{"message":"Reader is offline","code":"terminal_reader_offline"}}`, ""
	service, session, _ := connectorTestService(t,
		func(w http.ResponseWriter, r *http.Request) {
			version = r.Header.Get("Stripe-Version")
			w.WriteHeader(status)
			_, _ = w.Write([]byte(reply))
		},
		map[string]map[string]Value{"tnt_1/StripeConnector": providerProperties("Stripe_API", "Card Terminal",
			map[string]any{
				"StartPayment": map[string]any{"method": "POST", "path": "v1/x", "headers": "Stripe-Version: 2026-12-16.endive",
					"refused": map[string]any{"unsure": []any{"terminal_reader_timeout"}},
					"outputs": map[string]any{"PaymentId": "id"}},
				"CheckStatus": map[string]any{"method": "GET", "path": "v1/x", "outputs": map[string]any{"Status": "status"}},
			})},
		map[string]MemoryCredential{"Stripe_API": {AuthType: "Bearer", Secret: "stripe-secret"}},
		nil,
	)
	call := func(operation string) (Record, error) {
		result, err := service.Callout(context.Background(), session, "Stripe."+operation, map[string]Value{}, "key")
		output, _ := result.Body.(Record)
		return output, err
	}
	output, err := call("StartPayment")
	if err != nil || output["Result"] != "Failed" || output["Error"] != "Reader is offline" || output["PaymentId"] != nil {
		t.Fatalf("refusal %v %v", output, err)
	}
	if version != "2026-12-16.endive" {
		t.Fatalf("version %q", version)
	}
	if _, err := call("CheckStatus"); err == nil || err.Error() != "Stripe: Reader is offline" {
		t.Fatalf("status check %v", err)
	}
	// The payment may be running on the machine: never answered as refused.
	reply = `{"error":{"message":"Timeout","code":"terminal_reader_timeout"}}`
	if _, err := call("StartPayment"); err == nil {
		t.Fatal("unsure answer taken as refused")
	}
	status, reply = 502, "{}"
	if _, err := call("StartPayment"); err == nil {
		t.Fatal("server error taken as refused")
	}
}

func TestCardMachineRefundIsNeverDoneTwice(t *testing.T) {
	status := 200
	service, session, hits := connectorTestService(t,
		func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("idempotencyKey") != "r-11111111-2222" {
				t.Errorf("Dojo key %q", r.Header.Get("idempotencyKey"))
			}
			w.WriteHeader(status)
			_, _ = w.Write([]byte(`{}`))
		},
		map[string]map[string]Value{"tnt_1/DojoConnector": providerProperties("Dojo_API", "Card Terminal",
			map[string]any{
				"Refund": map[string]any{"method": "POST", "path": "v1/x", "headers": "idempotencyKey: {!CalloutKey}",
					"body": `{"amount":"{!AmountMinor}"}`, "results": map[string]any{"Paid": []any{""}}},
			})},
		map[string]MemoryCredential{"Dojo_API": {AuthType: "Bearer", Secret: "dojo-secret"}},
		nil,
	)
	refund := func(reference, key string) (Record, error) {
		result, err := service.Callout(context.Background(), session, "Dojo.Refund",
			map[string]Value{"Amount": 1.5, "Reference": reference}, key)
		output, _ := result.Body.(Record)
		return output, err
	}
	for _, key := range []string{"first-key", "second-key"} {
		if output, err := refund("11111111-2222", key); err != nil || output["Result"] != "Paid" {
			t.Fatalf("refund %v %v", output, err)
		}
	}
	if len(*hits) != 2 || (*hits)[0].idempotency != "r-11111111-2222" || (*hits)[1].idempotency != "r-11111111-2222" ||
		(*hits)[0].body != `{"amount":150}` {
		t.Fatalf("asked again it must be the same request: %v", *hits)
	}
	if _, err := refund("", "k"); err == nil {
		t.Fatal("refund without its record Id")
	}
	status = 422
	if output, err := refund("11111111-2222", "k"); err != nil || output["Result"] != "Failed" {
		t.Fatalf("a clear no is an answer: %v %v", output, err)
	}
}

func TestConnectorRevolutPaidOnlyWhenPaymentSucceeded(t *testing.T) {
	intent, payment := `{"state":"processing"}`, `{"state":"declined"}`
	service, session, hits := connectorTestService(t,
		func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			if strings.Contains(r.URL.Path, "payment-intents") {
				_, _ = w.Write([]byte(intent))
				return
			}
			_, _ = w.Write([]byte(payment))
		},
		map[string]map[string]Value{"tnt_1/RevolutConnector": providerProperties("Revolut_API", "Card Terminal",
			map[string]any{
				"GetTerminalPayment": map[string]any{"method": "GET", "path": "api/payment-intents/{!PaymentId}",
					"outputs": map[string]any{"TerminalStatus": "state", "RevolutPaymentId": "payment_id"}},
				"CheckStatus": map[string]any{"method": "GET", "before": "GetTerminalPayment",
					"skipWhenBlank": "RevolutPaymentId", "path": "api/payments/{!RevolutPaymentId}",
					"outputs":    map[string]any{"Status": "state"},
					"results":    map[string]any{"Paid": []any{"captured", "completed"}, "Failed": []any{"declined"}},
					"failedWhen": map[string]any{"TerminalStatus": []any{"failed", "cancelled"}}},
			})},
		map[string]MemoryCredential{"Revolut_API": {AuthType: "Bearer", Secret: "revolut-secret"}},
		nil,
	)
	check := func(want string) {
		t.Helper()
		result, err := service.Callout(context.Background(), session, "Revolut.CheckStatus",
			map[string]Value{"PaymentId": "pi_1"}, "revolut-key")
		if err != nil {
			t.Fatal(err)
		}
		if output, _ := result.Body.(Record); output["Result"] != want {
			t.Fatalf("want %s, output %v", want, output)
		}
	}
	check("Pending")
	if len(*hits) != 1 {
		t.Fatalf("payment read too early: %d calls", len(*hits))
	}
	intent = `{"state":"cancelled"}`
	check("Failed")
	intent = `{"state":"completed"}`
	check("Pending")
	intent = `{"state":"completed","payment_id":"pay_1"}`
	check("Failed")
	payment = `{"state":"captured"}`
	check("Paid")
}
