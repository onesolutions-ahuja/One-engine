// Hand-written binding interface for smart_widgets (owner-approved
// 2026-12-20). Saved properties stay on each widget constructor exactly
// as saved; the binding carries only host-resolved runtime state.
//
// One stable SmartBindingController per component instance, passed as
// the `binding:` named parameter on every widget. The shell builds one
// controller per component id from ui.json; Agent 3 generated code
// passes `binding: page.bindingFor('pay')` returning the same stable
// instance. Identical constructor call both sides.
//
// Rebuild rule (owner, 2026-12-20): a component rebuilds ONLY when its
// own binding changes. Each widget listens to its own controller only
// (SmartBoundBuilder / ValueListenableBuilder); updating one binding
// never rebuilds the page, siblings, or the cart. Hosts must therefore
// keep controller instances stable per component id and update the
// value inside the controller, never swap in a new controller or call
// setState on the page for a resolved-value change.

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';

import 'smart_report_api.dart';

/// One resolved choice for selector/lookup/tabs style components.
class SmartOption {
  const SmartOption({
    required this.value,
    required this.label,
    this.disabled = false,
    this.record,
  });

  /// The stored key value.
  final Object? value;

  /// The text shown for this choice.
  final String label;

  /// Per-item disabled (web itemDisabledWhen, resolved by the host
  /// against this option's record): shown, never selectable. In a
  /// multi-selector it is also left out of Select all, like the web.
  final bool disabled;

  /// The record this option came from. Selector change carries it
  /// ({index, value, label, record}) and lookup select carries it
  /// ({record, value}), exactly as the web events do.
  final Map<String, Object?>? record;

  @override
  bool operator ==(Object other) =>
      other is SmartOption &&
      other.value == value &&
      other.label == label &&
      other.disabled == disabled &&
      other.record == record;

  @override
  int get hashCode => Object.hash(value, label, disabled, record);
}

/// What the signed-in person may do with the field a box is linked to
/// (web useFieldRule).
class SmartFieldRule {
  const SmartFieldRule({
    this.label = '',
    this.hidden = false,
    this.locked = false,
    this.required = false,
  });

  final String label;

  /// No read right: the box shows dots.
  final bool hidden;

  /// No edit right: the box keeps its look but takes no taps.
  final bool locked;
  final bool required;

  @override
  bool operator ==(Object other) =>
      other is SmartFieldRule &&
      other.label == label &&
      other.hidden == hidden &&
      other.locked == locked &&
      other.required == required;

  @override
  int get hashCode => Object.hash(label, hidden, locked, required);
}

/// Host-resolved runtime state for one component instance. Every field
/// is optional; null means the host supplies nothing and the widget
/// renders exactly as it does with no binding (saved label /
/// defaultValue / defaultCheck, enabled, visible).
class SmartBinding {
  const SmartBinding({
    this.value,
    this.displayText,
    this.record,
    this.disabled,
    this.visible,
    this.readonly,
    this.working,
    this.error,
    this.options,
    this.rows,
    this.onChange,
    this.onPick,
    this.onTap,
    this.reportApi,
    this.timeZone,
    this.onUploadImage,
    this.onSortRequest,
    this.serverSortFields,
    this.totalRows,
    this.fieldRule,
    this.loading,
  });

  /// Resolved bound value: label/textbox text, toggle bool,
  /// selector/lookup selected key, multipage active page key.
  /// Object? at the boundary (JSON truth); each widget casts once
  /// internally with the web coercion rules.
  final Object? value;

  /// Formula-formatted text when it differs from [value].
  final String? displayText;

  /// Current record context, passed back as the click/change value
  /// like web fire(event, record).
  final Map<String, Object?>? record;

  /// Host-resolved disabled state (web p.disabled / Disable when).
  final bool? disabled;

  /// Show-when result. False keeps the layout box, invisible, like web.
  final bool? visible;

  /// Host-resolved readonly state (textbox).
  final bool? readonly;

  /// Working state: spinner + re-tap guard (button).
  final bool? working;

  /// Formula / field-rule message, shown as title/semantics like web.
  final String? error;

  /// Resolved choices for selector/lookup/tabs.
  final List<SmartOption>? options;

  /// Resolved collection rows for table/card-grid/cart.
  final List<Map<String, Object?>?>? rows;

  /// Value change the host must persist. Future so working/re-tap
  /// guard and error handling work. Existing saved-event callbacks
  /// still fire; the binding wins for the value.
  final Future<void> Function(Object? value)? onChange;

  /// A picked tab or choice with what it is called: {value, label,
  /// record}, told just before [onChange], which carries the value alone.
  final void Function(Map<String, Object?> pick)? onPick;

  /// Tap the host must handle (button). See [onChange].
  final Future<void> Function(Object? value)? onTap;

  /// The report routes for SmartReportBuilder (web reportApi, see
  /// smart_report_api.dart). Null renders the web no-api state.
  final SmartReportApi? reportApi;

  /// The business time zone (Company Settings Timezone, as every web
  /// formula uses): report run/preview/export send it, and the
  /// calendar falls back to it when calendarTimeZone is not saved.
  final String? timeZone;

  /// Image upload (web uploadImage): the host picks a file
  /// (png/jpeg/webp/gif), stores it as a tenant media asset and
  /// returns its `asset:<uuid>` reference, which becomes the value.
  /// Throwing shows the error message on the upload button, as web.
  /// Null keeps the exact web buttons but picking cannot happen.
  final Future<String> Function()? onUploadImage;

  /// Table server sort (web setListView): called with
  /// {sortField, sortDirection} when the sorted column is a stored
  /// field, and with {} when there is no server sort to apply, so the
  /// host re-reads the list in that order over every row. While a
  /// server sort applies the widget does not re-sort loaded rows.
  final Future<void> Function(Map<String, Object?> view)? onSortRequest;

  /// Which table columns are stored (non-formula) fields that may
  /// sort on the server. Null means every column without a formula
  /// source; a formula column always sorts the loaded rows, as web.
  final List<String>? serverSortFields;

  /// Total rows behind [rows] when the host loaded only some of them
  /// (web recordPagination.total): table footer / calendar cut note
  /// say so instead of presenting a partial list as the whole list.
  final int? totalRows;

  /// Rights on the linked field; null when the box has none.
  final SmartFieldRule? fieldRule;

  /// The page has not had its first answer: an empty list says nothing yet.
  final bool? loading;

  static const Object _unchanged = Object();

  SmartBinding copyWith({
    Object? value = _unchanged,
    Object? displayText = _unchanged,
    Object? record = _unchanged,
    Object? disabled = _unchanged,
    Object? visible = _unchanged,
    Object? readonly = _unchanged,
    Object? working = _unchanged,
    Object? error = _unchanged,
    Object? options = _unchanged,
    Object? rows = _unchanged,
    Object? onChange = _unchanged,
    Object? onPick = _unchanged,
    Object? onTap = _unchanged,
    Object? reportApi = _unchanged,
    Object? timeZone = _unchanged,
    Object? onUploadImage = _unchanged,
    Object? onSortRequest = _unchanged,
    Object? serverSortFields = _unchanged,
    Object? totalRows = _unchanged,
    Object? fieldRule = _unchanged,
    Object? loading = _unchanged,
  }) {
    return SmartBinding(
      value: identical(value, _unchanged) ? this.value : value,
      displayText: identical(displayText, _unchanged)
          ? this.displayText
          : displayText as String?,
      record: identical(record, _unchanged)
          ? this.record
          : record as Map<String, Object?>?,
      disabled:
          identical(disabled, _unchanged) ? this.disabled : disabled as bool?,
      visible: identical(visible, _unchanged) ? this.visible : visible as bool?,
      readonly:
          identical(readonly, _unchanged) ? this.readonly : readonly as bool?,
      working: identical(working, _unchanged) ? this.working : working as bool?,
      error: identical(error, _unchanged) ? this.error : error as String?,
      options: identical(options, _unchanged)
          ? this.options
          : options as List<SmartOption>?,
      rows: identical(rows, _unchanged)
          ? this.rows
          : rows as List<Map<String, Object?>?>?,
      onChange: identical(onChange, _unchanged)
          ? this.onChange
          : onChange as Future<void> Function(Object? value)?,
      onPick: identical(onPick, _unchanged)
          ? this.onPick
          : onPick as void Function(Map<String, Object?> pick)?,
      onTap: identical(onTap, _unchanged)
          ? this.onTap
          : onTap as Future<void> Function(Object? value)?,
      reportApi: identical(reportApi, _unchanged)
          ? this.reportApi
          : reportApi as SmartReportApi?,
      timeZone:
          identical(timeZone, _unchanged) ? this.timeZone : timeZone as String?,
      onUploadImage: identical(onUploadImage, _unchanged)
          ? this.onUploadImage
          : onUploadImage as Future<String> Function()?,
      onSortRequest: identical(onSortRequest, _unchanged)
          ? this.onSortRequest
          : onSortRequest as Future<void> Function(Map<String, Object?> view)?,
      serverSortFields: identical(serverSortFields, _unchanged)
          ? this.serverSortFields
          : serverSortFields as List<String>?,
      totalRows:
          identical(totalRows, _unchanged) ? this.totalRows : totalRows as int?,
      fieldRule: identical(fieldRule, _unchanged)
          ? this.fieldRule
          : fieldRule as SmartFieldRule?,
      loading: identical(loading, _unchanged) ? this.loading : loading as bool?,
    );
  }

  @override
  bool operator ==(Object other) =>
      other is SmartBinding &&
      other.value == value &&
      other.displayText == displayText &&
      other.record == record &&
      other.disabled == disabled &&
      other.visible == visible &&
      other.readonly == readonly &&
      other.working == working &&
      other.error == error &&
      listEquals(other.options, options) &&
      listEquals(other.rows, rows) &&
      other.onChange == onChange &&
      other.onPick == onPick &&
      other.onTap == onTap &&
      other.reportApi == reportApi &&
      other.timeZone == timeZone &&
      other.onUploadImage == onUploadImage &&
      other.onSortRequest == onSortRequest &&
      listEquals(other.serverSortFields, serverSortFields) &&
      other.totalRows == totalRows &&
      other.fieldRule == fieldRule &&
      other.loading == loading;

  @override
  int get hashCode => Object.hash(
        value,
        displayText,
        record,
        disabled,
        visible,
        readonly,
        working,
        error,
        options == null ? null : Object.hashAll(options!),
        rows == null ? null : Object.hashAll(rows!),
        Object.hash(onChange, onPick),
        onTap,
        reportApi,
        timeZone,
        onUploadImage,
        onSortRequest,
        serverSortFields == null ? null : Object.hashAll(serverSortFields!),
        totalRows,
        fieldRule,
        loading,
      );
}

/// The per-component listenable. One stable instance per component id;
/// the host updates [value] (or [update]/[setValue]) and only that
/// component rebuilds. Setting an equal binding does not notify.
class SmartBindingController extends ValueNotifier<SmartBinding> {
  SmartBindingController([super.initialValue = const SmartBinding()]);

  /// Replace the binding with a changed copy; no-op when unchanged.
  void update(SmartBinding Function(SmartBinding current) change) {
    final SmartBinding next = change(value);
    if (next != value) value = next;
  }

  /// Convenience for the common resolved-value update.
  void setValue(Object? newValue) =>
      update((SmartBinding current) => current.copyWith(value: newValue));
}

/// Builds one component from its own binding only. With no binding the
/// builder runs once with an empty [SmartBinding] (render as today);
/// with a binding, only this subtree rebuilds when that binding
/// changes - never the page or siblings.
class SmartBoundBuilder extends StatelessWidget {
  const SmartBoundBuilder({
    super.key,
    required this.binding,
    required this.builder,
  });

  final SmartBindingController? binding;
  final Widget Function(BuildContext context, SmartBinding binding) builder;

  @override
  Widget build(BuildContext context) {
    final SmartBindingController? controller = binding;
    if (controller == null) return builder(context, const SmartBinding());
    return ValueListenableBuilder<SmartBinding>(
      valueListenable: controller,
      builder: (BuildContext context, SmartBinding value, Widget? child) =>
          builder(context, value),
    );
  }
}

/// Common binding wrapper: visible=false keeps the layout box
/// invisible (web show-when), error becomes title/semantics (web
/// title / aria). Returns [child] untouched when neither applies, so
/// unbound rendering and goldens do not change.
Widget smartBindingWrap(SmartBinding binding, Widget child,
    {bool hiddenDots = true, bool canHide = true}) {
  Widget wrapped = child;
  final SmartFieldRule? rule = binding.fieldRule;
  if (rule != null && (rule.hidden || rule.locked || rule.required)) {
    final bool blocked = rule.hidden || rule.locked;
    wrapped = Semantics(
      container: true,
      label: rule.hidden
          ? "You don't have access to ${rule.label}"
          : rule.locked
              ? "You don't have permission to edit ${rule.label}"
              : null,
      child: Stack(
        fit: StackFit.passthrough,
        children: <Widget>[
          IgnorePointer(ignoring: blocked, child: wrapped),
          if (rule.hidden && hiddenDots)
            const Positioned(
              top: 0,
              bottom: 0,
              left: 12,
              child: IgnorePointer(
                child: Center(
                  widthFactor: 1,
                  child: Text('••••',
                      textDirection: TextDirection.ltr,
                      style: TextStyle(
                          color: Color(0xFF1D1D1F),
                          fontSize: 16,
                          letterSpacing: 2)),
                ),
              ),
            ),
          if (rule.required && !blocked)
            const Positioned(
              top: 2,
              right: 7,
              child: IgnorePointer(
                child: Text('*',
                    textDirection: TextDirection.ltr,
                    style: TextStyle(
                        color: Color(0xFFFF3B30),
                        fontSize: 15,
                        fontWeight: FontWeight.w700,
                        height: 1)),
              ),
            ),
          if (blocked)
            const Positioned(
              top: 0,
              bottom: 0,
              right: 10,
              child: IgnorePointer(
                child: Center(
                  widthFactor: 1,
                  child: Opacity(
                    opacity: 0.7,
                    child: Text('🔒',
                        textDirection: TextDirection.ltr,
                        style: TextStyle(fontSize: 13)),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
  final String? error = binding.error;
  if (error != null && error.isNotEmpty) {
    wrapped = Semantics(container: true, label: error, child: wrapped);
  }
  if (canHide && binding.visible == false) {
    wrapped = Visibility(
      visible: false,
      maintainState: true,
      maintainAnimation: true,
      maintainSize: true,
      child: wrapped,
    );
  }
  return wrapped;
}

/// Web text coercion for a bound value: null stays null (host supplied
/// nothing), everything else is its string form.
String? smartBindingText(SmartBinding binding) =>
    binding.displayText ?? binding.value?.toString();

/// Web boolean coercion: true / 'true' / 'True' / 1 are true.
bool? smartBindingBool(Object? value) {
  if (value == null) return null;
  return value == true || value == 'true' || value == 'True' || value == 1;
}
