// @dart=3.3
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

JSObject? get _device =>
    globalContext.getProperty<JSObject?>('goDevice'.toJS);

bool get smartHasBrowserDevices => _device != null;

Future<String> smartBrowserDevice(String name, String input) async {
  final JSObject? device = _device;
  if (device == null) return '{"error":"This device cannot do that"}';
  final JSString answer = await device
      .callMethod<JSPromise<JSString>>('call'.toJS, name.toJS, input.toJS)
      .toDart;
  return answer.toDart;
}
