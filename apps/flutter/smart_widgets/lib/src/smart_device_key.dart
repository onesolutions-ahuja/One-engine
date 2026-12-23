import 'dart:math';

/// A key for this device. Not a secret: it only says which till a device
/// asks for (@ThisPage.Device.Key); the server decides whether it gets it.
String newSmartDeviceKey([Random? random]) {
  final Random source = random ?? Random.secure();
  return <String>[
    for (int index = 0; index < 16; index++)
      source.nextInt(256).toRadixString(16).padLeft(2, '0'),
  ].join();
}

/// The browser's own key, made once and kept; blank outside a browser,
/// where the app keeps the key itself.
String smartBrowserDeviceKey() => '';
