// @dart=3.3
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'smart_device_key.dart' as shared;

String newSmartDeviceKey() => shared.newSmartDeviceKey();

// The published web app keeps the same key under the same name, so a till
// that was set up there is still that till here.
const String _name = 'md.device.key';
final RegExp _pattern = RegExp(r'^[A-Za-z0-9_-]{16,128}$');

String smartBrowserDeviceKey() {
  try {
    final JSObject? store =
        globalContext.getProperty<JSObject?>('localStorage'.toJS);
    if (store == null) return '';
    final String? saved = store
        .callMethod<JSString?>('getItem'.toJS, _name.toJS)
        ?.toDart;
    if (saved != null && _pattern.hasMatch(saved)) return saved;
    final String made = shared.newSmartDeviceKey();
    store.callMethod<JSAny?>('setItem'.toJS, _name.toJS, made.toJS);
    return made;
  } catch (_) {
    // Storage is blocked in this browser: the device has no till.
    return '';
  }
}
