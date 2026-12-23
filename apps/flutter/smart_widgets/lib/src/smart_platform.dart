/// The browser's part of printers, cash drawers, the second screen and
/// location (go_device.js of the generated web app). Outside a browser
/// there is none: the phone app has its own.
bool get smartHasBrowserDevices => false;

/// JSON in, JSON out: {ok: ...} or {error: "words"}.
Future<String> smartBrowserDevice(String name, String input) async =>
    '{"error":"This device cannot do that"}';
