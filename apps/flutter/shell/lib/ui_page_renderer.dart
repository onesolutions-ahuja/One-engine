// Renders one page of a GO Publish ui.json (Agent 1 contract) with
// smart_widgets. Minimal part B start: the five rendered components
// (smart_container, smart_label, smart_button, smart_textbox, smart_toggle)
// draw for real; every other component is a clear placeholder. Bindings
// ({kind: binding}) are not resolved yet - there is no data engine in the
// shell yet - so a bound text shows the component label instead of a value.
// No login, fetching, offline cache or sync here; the caller supplies the
// already-decoded ui.json map.
import 'package:flutter/widgets.dart';
import 'package:smart_widgets/smart_widgets.dart';

/// A component event, as the web onAction({event, value}) plus the id of
/// the component that fired it, so the shell can route it to the server.
typedef ShellActionCallback = void Function(
    String componentId, String event, Object? value);

/// One ui.json page as a widget tree.
class UiPageRenderer extends StatelessWidget {
  const UiPageRenderer({
    super.key,
    required this.uiPackage,
    this.pageApiName,
    this.onAction,
  });

  /// The decoded ui.json object.
  final Map<String, dynamic> uiPackage;

  /// Page to render; defaults to the package homePageApiName, then the
  /// first page.
  final String? pageApiName;

  final ShellActionCallback? onAction;

  @override
  Widget build(BuildContext context) {
    final List<dynamic> pages =
        uiPackage['pages'] as List<dynamic>? ?? const [];
    Map<String, dynamic>? page;
    final String wanted =
        pageApiName ?? uiPackage['homePageApiName'] as String? ?? '';
    for (final dynamic candidate in pages) {
      if (candidate is Map<String, dynamic> && candidate['apiName'] == wanted) {
        page = candidate;
        break;
      }
    }
    page ??= pages.isNotEmpty && pages.first is Map<String, dynamic>
        ? pages.first as Map<String, dynamic>
        : null;
    if (page == null) {
      return const _Placeholder(label: 'No page in ui.json');
    }
    final List<dynamic> components =
        page['components'] as List<dynamic>? ?? const [];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final dynamic component in components)
          if (component is Map<String, dynamic>)
            _ComponentRenderer(component: component, onAction: onAction),
      ],
    );
  }
}

class _ComponentRenderer extends StatelessWidget {
  const _ComponentRenderer({required this.component, this.onAction});

  final Map<String, dynamic> component;
  final ShellActionCallback? onAction;

  String get _id => component['id'] as String? ?? '';
  String get _type => component['type'] as String? ?? '';
  String get _label => component['label'] as String? ?? '';
  Map<String, dynamic> get _properties =>
      component['properties'] as Map<String, dynamic>? ?? const {};

  String _text(String name, [String fallback = '']) {
    final Object? value = _properties[name];
    return value is String ? value : fallback;
  }

  bool _flag(String name, [bool fallback = false]) {
    final Object? value = _properties[name];
    return value is bool ? value : fallback;
  }

  Object _number(String name, Object fallback) {
    final Object? value = _properties[name];
    return value is num || value is String ? value! : fallback;
  }

  /// A bound property ({kind: binding}) has no value until the data engine
  /// resolves it; show the component label as the placeholder text.
  String _boundText(String name) {
    final Object? value = _properties[name];
    if (value is String) return value;
    return _label;
  }

  void _fire(String event, Object? value) => onAction?.call(_id, event, value);

  @override
  Widget build(BuildContext context) {
    if (component['visible'] == false) return const SizedBox.shrink();
    final Widget rendered = switch (_type) {
      'smart_container' => SmartContainer(
          id: _id,
          label: _text('label', _label).isEmpty ? null : _text('label', _label),
          visible: component['visible'] as bool?,
          position: (component['position'] as Map?)?.cast<String, Object?>(),
          region: component['region'] as String?,
          backgroundColor: _properties['backgroundColor'] as String?,
          borderColor: _text('borderColor', 'none'),
          imageBackgroundColor: _text('imageBackgroundColor', 'transparent'),
          radius: _number('radius', ''),
          shadow: _text('shadow', 'none'),
          shapeId: _text('shapeId', 'none'),
          children: [
            for (final dynamic child
                in component['children'] as List<dynamic>? ?? const [])
              if (child is Map<String, dynamic>)
                _ComponentRenderer(component: child, onAction: onAction),
          ],
        ),
      'smart_label' => SmartLabel(
          id: _id,
          label: _text('label', _label).isEmpty ? null : _text('label', _label),
          visible: component['visible'] as bool?,
          position: (component['position'] as Map?)?.cast<String, Object?>(),
          region: component['region'] as String?,
          textSource: _boundText('textSource'),
          defaultValue: _text('defaultValue'),
          labelAlignment: _text('labelAlignment', 'left'),
          labelColor: _text('labelColor', '#1d1d1f'),
          backgroundColor: _text('backgroundColor', 'transparent'),
          borderColor: _text('borderColor', 'transparent'),
          headerBold: _flag('headerBold'),
          radius: _number('radius', ''),
          shadow: _text('shadow', 'none'),
          shapeId: _text('shapeId', 'none'),
          textSize: _number('textSize', ''),
          wrapText: _flag('wrapText'),
        ),
      'smart_button' => SmartButton(
          id: _id,
          label: _text('label', _label).isEmpty ? null : _text('label', _label),
          visible: component['visible'] as bool?,
          position: (component['position'] as Map?)?.cast<String, Object?>(),
          region: component['region'] as String?,
          disabled: _flag('disabled'),
          backgroundColor: _text('backgroundColor', '#007aff'),
          borderColor: _text('borderColor', 'transparent'),
          headerBold: _flag('headerBold'),
          labelAlignment: _properties['labelAlignment'] as String?,
          labelColor: _text('labelColor', '#ffffff'),
          radius: _number('radius', ''),
          shadow: _text('shadow', 'none'),
          shapeId: _text('shapeId', 'none'),
          textSize: _number('textSize', ''),
          wrapText: _flag('wrapText'),
          onClick: (Object? value) => _fire('click', value),
        ),
      'smart_textbox' => SmartTextbox(
          id: _id,
          label: _text('label', _label).isEmpty ? null : _text('label', _label),
          visible: component['visible'] as bool?,
          position: (component['position'] as Map?)?.cast<String, Object?>(),
          region: component['region'] as String?,
          textSource: _boundText('textSource'),
          backgroundColor: _text('backgroundColor', '#f1f5f9'),
          borderColor: _text('borderColor', '#d2dbe5'),
          labelAlignment: _text('labelAlignment', 'left'),
          labelColor: _text('labelColor', '#334155'),
          headerAlignment: _text('headerAlignment', 'left'),
          headerBodyColor: _text('headerBodyColor', '#ffffff'),
          headerBold: _flag('headerBold'),
          headerTextColor: _text('headerTextColor', '#1e293b'),
          radius: _number('radius', ''),
          shadow: _text('shadow', 'none'),
          textSize: _number('textSize', ''),
          wrapText: _flag('wrapText'),
        ),
      'smart_toggle' => SmartToggle(
          id: _id,
          label: _text('label', _label).isEmpty ? null : _text('label', _label),
          visible: component['visible'] as bool?,
          position: (component['position'] as Map?)?.cast<String, Object?>(),
          region: component['region'] as String?,
          backgroundColor: _text('backgroundColor', '#34c759'),
          borderColor: _text('borderColor', 'none'),
          defaultCheck: _properties['defaultCheck'] ?? false,
          defaultValue: _text('defaultValue'),
          radius: _number('radius', ''),
          shadow: _text('shadow', 'none'),
          shapeId: _text('shapeId', 'none'),
          onChange: (Object? value) => _fire('change', value),
          onClick: (Object? value) => _fire('click', value),
        ),
      _ => _Placeholder(label: '$_type${_label.isEmpty ? '' : ' - $_label'}'),
    };
    // Default footprints from component.json until page layout/position
    // sizing is wired; containers fill the space they are given.
    final double? height = switch (_type) {
      'smart_label' => 40,
      'smart_button' => 48,
      'smart_textbox' => 46,
      'smart_toggle' => 40,
      'smart_container' => null,
      _ => 64,
    };
    return height == null
        ? Expanded(child: rendered)
        : SizedBox(height: height, child: rendered);
  }
}

/// Clear stand-in for a component whose rendering is not built yet.
class _Placeholder extends StatelessWidget {
  const _Placeholder({required this.label});

  final String label;

  @override
  Widget build(BuildContext context) {
    return DecoratedBox(
      decoration: BoxDecoration(
        color: const Color(0xFFF2F2F7),
        border: Border.all(color: const Color(0xFFD2DBE5)),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Center(
        child: Text(
          label,
          style: const TextStyle(fontSize: 14, color: Color(0xFF6E6E73)),
        ),
      ),
    );
  }
}
