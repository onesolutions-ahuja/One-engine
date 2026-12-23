/** Stripe Terminal Connector: install-time metadata only; never package API keys. */
// Fixed, so a new Stripe version on the shop's account never changes how payments work (allowed_payment_method_types
// replaced payment_method_types in September 2026).
const version="Stripe-Version: 2026-12-16.endive";
export default Object.freeze({
  "folder": "stripe",
  "appApi": "StripeConnector",
  "label": "Stripe Terminal Connector",
  "description": "Stripe Terminal: send card payments to a Stripe reader from the till (a test key uses the free simulated reader)",
  "providerType": "Card Terminal",
  "credential": "Stripe_API",
  "url": "https://api.stripe.com/",
  "auth": "Bearer",
  "header": "",
  "fields": [
    {"apiName":"public_testPath","label":"Connection test path (read-only)","required":true,"defaultValue":"v1/terminal/readers"},
    {"apiName":"public_locationId","label":"Terminal location ID (tml_...)","required":true,"defaultValue":""},
    {"apiName":"public_currency","label":"Payment currency ISO code","required":true,"defaultValue":"GBP"}
  ],
  "operations": {
    "PairReader":{"label":"Pair a reader","method":"POST","path":"v1/terminal/readers","headers":version,"bodyFormat":"form",
      "body":"{\"registration_code\":\"{!PairingCode}\",\"label\":\"{!Name}\",\"location\":\"{!public_locationId}\"}",
      "outputs":{"DeviceId":"id","Status":"status","Name":"label"}},
    "ListReaders":{"label":"List readers","method":"GET","path":"v1/terminal/readers","headers":version,
      "outputs":{"DeviceId":"data[0].id","Name":"data[0].label","Status":"data[0].status"}},
    "CreateIntent":{"label":"Create payment","method":"POST","path":"v1/payment_intents","headers":version,"bodyFormat":"form",
      "body":"{\"amount\":\"{!AmountMinor}\",\"currency\":\"{!public_currency}\",\"allowed_payment_method_types\":[\"card_present\"],\"capture_method\":\"automatic\",\"metadata\":{\"reference\":\"{!Reference}\"}}",
      "outputs":{"IntentId":"id","Status":"status"}},
    "StartPayment":{"label":"Send payment to reader","before":"CreateIntent",
      "refused":{"unsure":["terminal_reader_timeout"]},"method":"POST",
      "path":"v1/terminal/readers/{!DeviceId}/process_payment_intent","headers":version,"bodyFormat":"form",
      "body":"{\"payment_intent\":\"{!IntentId}\"}",
      "outputs":{"PaymentId":"action.process_payment_intent.payment_intent","Status":"action.status"}},
    "CheckStatus":{"label":"Check payment status","method":"GET","path":"v1/payment_intents/{!PaymentId}","headers":version,
      "outputs":{"Status":"status","Amount":"amount_received","DeclineCode":"last_payment_error.code"},
      "results":{"Paid":["succeeded"],"Failed":["canceled"]},"failedWhen":{"DeclineCode":[]}},
    "ClearReader":{"label":"Clear the reader screen","method":"POST","path":"v1/terminal/readers/{!DeviceId}/cancel_action","headers":version,
      "outputs":{"ReaderStatus":"status"}},
    "Cancel":{"label":"Cancel payment","before":"ClearReader","method":"POST","path":"v1/payment_intents/{!PaymentId}/cancel","headers":version,
      "outputs":{"Status":"status"}},
    "Refund":{"label":"Refund a payment","method":"POST","path":"v1/refunds","headers":version,"bodyFormat":"form",
      "body":"{\"payment_intent\":\"{!PaymentId}\",\"amount\":\"{!AmountMinor}\",\"metadata\":{\"reference\":\"{!Reference}\"}}",
      "outputs":{"RefundId":"id","Status":"status"},
      "results":{"Paid":["succeeded","pending"],"Failed":["failed","canceled"]}},
    "SimulateTap":{"label":"Test only: tap a good card","method":"POST",
      "path":"v1/test_helpers/terminal/readers/{!DeviceId}/present_payment_method","headers":version,
      "outputs":{"Status":"action.status"}},
    "SimulateDecline":{"label":"Test only: tap a declined card","method":"POST",
      "path":"v1/test_helpers/terminal/readers/{!DeviceId}/present_payment_method","headers":version,"bodyFormat":"form",
      "body":"{\"type\":\"card_present\",\"card_present\":{\"number\":\"4000000000000002\"}}",
      "outputs":{"Status":"action.status"}}
  },
  "docs": "https://docs.stripe.com/terminal",
  "notes": "Paste the Stripe secret key in Secret: sk_test_... for testing, sk_live_... for real payments. Create a Terminal location in the Stripe Dashboard and paste its ID in Location ID. Pair (Setup → Named Devices → Pair): use the code shown on the reader, or simulated-wpe with a test key for a simulated reader. Test without a machine: StartPayment, then SimulateTap or SimulateDecline, then CheckStatus. Result is Paid only when Stripe says succeeded. Offline payments are not used."
});
