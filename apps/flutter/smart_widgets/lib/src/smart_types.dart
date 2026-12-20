// Hand-written shared types for the smart_widgets API. Not generated.

/// A saved number property, exactly as the saved JSON holds it: a [num], or a
/// [String] such as '' (not set), 'auto', '100%' or '50%'. The web runtime
/// coerces both forms (its number() helper); generated code copies the saved
/// value verbatim, so this type accepts both.
typedef SmartNumber = Object;

/// A smart component event. The web runtime fires onAction({event, value});
/// each event is a named callback here and [value] is that same value (a
/// record, a typed text, a page key, a scanned code, ... depending on the
/// event), or null when the event carries no value.
typedef SmartEventCallback = void Function(Object? value);
