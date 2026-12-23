// Page data from the GO server, put into one component's binding. The
// published web app (generated shell.dart) and the phone shell both use
// these rules, so one answer always lands in the same place.
//
// Keys: page/component            the component's rows ({Records, Total})
//       page/component/property   the worked-out value of that setting
//       page/component/@text      the text the component shows
//       page/component/@value     the value the component holds
//       page/component/@field     rights on its linked field
import 'smart_binding.dart';
import 'smart_render_helpers.dart';

/// Web formula truth (pageFormulaTruth), with a failed formula false.
bool smartFormulaTruth(Object? value) {
  if (value is bool) return value;
  if (value == null) return false;
  if (value is num) return value != 0 && !value.isNaN;
  final String text = '$value'.trim();
  return text.isNotEmpty &&
      text != '0' &&
      text.toUpperCase() != 'FALSE' &&
      text != 'FORMULAERROR';
}

/// The component's rows, and the same rows as choices (selector, lookup,
/// tabs): label from its own caption formula, else the row's name.
SmartBinding smartBindingWithRows(SmartBinding current, Map<Object?, Object?> result) {
  final List<Map<String, Object?>> rows = <Map<String, Object?>>[
    for (final Object? record in result['Records'] as List<Object?>? ?? const [])
      if (record is Map) record.cast<String, Object?>(),
  ];
  Object? firstOf(Map<String, Object?> row, List<String> keys) {
    for (final String key in keys) {
      final Object? value = row[key];
      if (value != null && value != '') return value;
    }
    return null;
  }

  return current.copyWith(
    record: rows.isEmpty ? null : rows.first,
    rows: rows,
    totalRows: (result['Total'] as num?)?.toInt(),
    options: <SmartOption>[
      for (int index = 0; index < rows.length; index++)
        () {
          final Map<String, Object?> row = rows[index];
          final String caption = smartRowPropertyText(row, 'textSource') ?? '';
          return SmartOption(
            value: firstOf(row, const <String>['__collectionValue', 'value', 'Id', 'id']) ??
                index,
            label: caption.isNotEmpty
                ? caption
                : '${firstOf(row, const <String>['__collectionLabel', 'label', 'Name', 'name', 'Label', 'title', 'Id', 'id']) ?? ''}',
            disabled: smartHasRowProperty(row, 'itemDisabledWhen') &&
                smartRowPropertyTruth(row, 'itemDisabledWhen'),
            record: row,
          );
        }(),
    ],
  );
}

/// One answer into a component's binding, or null when [property] is an
/// ordinary setting the host passes to the widget itself. [property] is
/// blank for the component's rows.
SmartBinding? smartBindingWithResult(
    SmartBinding current, String property, Object? result) {
  switch (property) {
    case '':
      return result is Map && result['Records'] is List
          ? smartBindingWithRows(current, result)
          : null;
    case '@text':
      return current.copyWith(displayText: '${result ?? ''}');
    case '@value':
      return current.copyWith(value: result);
    case '@field':
      return result is Map
          ? current.copyWith(
              fieldRule: SmartFieldRule(
                label: '${result['label'] ?? ''}',
                hidden: result['hidden'] == true,
                locked: result['locked'] == true,
                required: result['required'] == true,
              ),
            )
          : null;
    case 'visibleFormula':
      return current.copyWith(visible: smartFormulaTruth(result));
    case 'disabledFormula':
      // A failed Disable when stays disabled, like the web.
      return current.copyWith(
          disabled: result == 'FORMULAERROR' || smartFormulaTruth(result));
  }
  // Rows sent under a setting's own name are the component's rows too.
  return result is Map && result['Records'] is List
      ? smartBindingWithRows(current, result)
      : null;
}
