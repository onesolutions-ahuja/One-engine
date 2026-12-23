// Hand-written rendering for Smart Paired Screens
// (`smart_paired_screens`), matching the web runtime
// (smart_paired_screens/SmartComponent.jsx + css): a section (padding
// 12x14, gap 8, 14px) titled by label (default "Screens") with a blue
// "+ Add display" button, an add form (host/display help, 4-digit code,
// optional name, Cancel/Pair), the "Open on this computer's second
// screen" checkbox, and the paired screens with online dot, name, status
// ("Online" / "Offline · N min" / "Not opened yet"), Rename and Unpair.
// Text Source names the page those screens show. The web asks Core over a
// window event; here the host supplies binding.rows ({id, name, online,
// lastSeenAt}), binding.value/record for auto-open and host, and handles
// binding.onTap actions {action: add|rename|revoke|autoOpen:set, ...}
// (auto-open also fires binding.onChange). With no host handler the web's
// no-listener message shows. The filled #1d1d1f background default is the
// web's unset (transparent), so that exact value paints nothing.
// The generator never overwrites this file.

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

import 'smart_binding.dart';
import 'smart_render_helpers.dart';
import 'smart_types.dart';

part 'smart_paired_screens.props.g.dart';

/// Smart Paired Screens (`smart_paired_screens`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_paired_screens.props.g.dart; see README.md for the full API.
class SmartPairedScreens extends SmartPairedScreensProps {
  const SmartPairedScreens({
    super.key,
    super.binding,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.backgroundColor,
    super.borderColor,
    super.headerTextColor,
    super.headerTextSize,
    super.height,
    super.labelColor,
    super.objectApiName,
    super.pageIcon,
    super.radius,
    super.shadow,
    super.textSource,
    super.width,
  });

  @override
  Widget build(BuildContext context) {
    if (visible == false) return const SizedBox.shrink();
    return SmartBoundBuilder(
      binding: binding,
      builder: (BuildContext context, SmartBinding bound) => smartBindingWrap(
          bound, _SmartPairedScreensView(screens: this, bound: bound)),
    );
  }
}

class _Screen {
  const _Screen(
      {required this.id,
      required this.name,
      required this.online,
      this.lastSeenAt});
  final String id;
  final String name;
  final bool online;
  final String? lastSeenAt;
}

class _SmartPairedScreensView extends StatefulWidget {
  const _SmartPairedScreensView({required this.screens, required this.bound});
  final SmartPairedScreens screens;
  final SmartBinding bound;
  @override
  State<_SmartPairedScreensView> createState() =>
      _SmartPairedScreensViewState();
}

class _SmartPairedScreensViewState extends State<_SmartPairedScreensView> {
  final TextEditingController _code = TextEditingController();
  final TextEditingController _name = TextEditingController();
  final TextEditingController _rename = TextEditingController();
  final FocusNode _codeFocus = FocusNode();
  final FocusNode _nameFocus = FocusNode();
  final FocusNode _renameFocus = FocusNode();
  bool _adding = false;
  String _renaming = '';
  String _message = '';
  bool _busy = false;
  bool? _autoOpenLocal;

  @override
  void dispose() {
    _code.dispose();
    _name.dispose();
    _rename.dispose();
    _codeFocus.dispose();
    _nameFocus.dispose();
    _renameFocus.dispose();
    super.dispose();
  }

  String get _page {
    final String source = widget.screens.textSource.trim();
    final String value =
        source.startsWith('=') ? (widget.bound.displayText ?? '') : source;
    return value.replaceAll(RegExp(r'^=?"?|"?$'), '').trim();
  }

  String get _host => (widget.bound.record?['host'] ?? '').toString();

  bool get _autoOpen {
    final Object? value =
        widget.bound.record?['autoOpen'] ?? widget.bound.value;
    return _autoOpenLocal ?? (value == true || value == 'true');
  }

  List<_Screen> get _screens => [
        for (final Map<String, Object?>? row in widget.bound.rows ?? const [])
          if (row != null)
            _Screen(
              id: (row['id'] ?? row['Id'] ?? '').toString(),
              name: (row['name'] ?? row['Name'] ?? '').toString(),
              online: row['online'] == true || row['online'] == 'true',
              lastSeenAt: row['lastSeenAt']?.toString(),
            ),
      ];

  String _ago(String? iso) {
    if (iso == null || iso.isEmpty) return 'Not opened yet';
    final DateTime? seen = DateTime.tryParse(iso);
    if (seen == null) return 'Not opened yet';
    final int minutes =
        ((DateTime.now().difference(seen).inMilliseconds) / 60000).round();
    final int shown = minutes < 1 ? 1 : minutes;
    if (shown < 60) return 'Offline · $shown min';
    return 'Offline · ${seen.day}/${seen.month}/${seen.year}';
  }

  Future<void> _act(Map<String, Object?> action,
      [void Function()? done]) async {
    if (_busy || widget.bound.disabled == true) return;
    final Future<void> Function(Object?)? handler = widget.bound.onTap;
    if (handler == null) {
      setState(() => _message = 'Open this page in the app to manage screens');
      return;
    }
    setState(() {
      _busy = true;
      _message = '';
    });
    try {
      await handler(action);
      done?.call();
    } catch (error) {
      if (mounted) setState(() => _message = error.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _pair() {
    if (!RegExp(r'^\d{4}$').hasMatch(_code.text)) {
      setState(() => _message = 'Type the 4 digits shown on the screen');
      return;
    }
    if (_page.isEmpty) {
      setState(() => _message = 'Set Text Source to the page the screen shows');
      return;
    }
    _act(
      {'action': 'add', 'code': _code.text, 'name': _name.text, 'page': _page},
      () {
        if (!mounted) return;
        setState(() {
          _adding = false;
          _code.clear();
          _name.clear();
          _message = 'Paired. The screen opens in a moment.';
        });
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final SmartPairedScreens props = widget.screens;
    final bool disabled = widget.bound.disabled == true;
    final String title =
        (props.label?.isNotEmpty ?? false) ? props.label! : 'Screens';
    final Color textColor =
        smartColor(props.labelColor) ?? const Color(0xFF1D1D1F);
    final Color? background =
        props.backgroundColor.trim().toLowerCase() == '#1d1d1f'
            ? null
            : smartFill(props.backgroundColor).color;
    final Gradient? gradient =
        props.backgroundColor.trim().toLowerCase() == '#1d1d1f'
            ? null
            : smartFill(props.backgroundColor).gradient;
    final List<_Screen> screens = _screens;
    final String message =
        _message.isNotEmpty ? _message : (widget.bound.error ?? '');

    TextStyle style(double size,
            {Color? color,
            FontWeight weight = FontWeight.w400,
            double height = 1.2}) =>
        smartTextStyle(
            fontSize: size,
            color: color ?? textColor,
            fontWeight: weight,
            height: height);

    Widget button(String label, VoidCallback? onTap,
        {bool primary = false, bool danger = false}) {
      final bool enabled = onTap != null && !disabled;
      return Semantics(
        button: true,
        enabled: enabled,
        label: label,
        onTap: enabled ? onTap : null,
        child: MouseRegion(
          cursor: enabled ? SystemMouseCursors.click : SystemMouseCursors.basic,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: enabled ? onTap : null,
            child: Opacity(
              opacity: enabled ? 1 : 0.5,
              child: Container(
                constraints: const BoxConstraints(minHeight: 32),
                padding: const EdgeInsets.symmetric(horizontal: 10),
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: primary ? const Color(0xFF007AFF) : null,
                  border: Border.all(
                    color: primary
                        ? const Color(0xFF007AFF)
                        : const Color(0x33603C43),
                  ),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: SmartText(
                  label,
                  style: style(14,
                      color: primary
                          ? const Color(0xFFFFFFFF)
                          : danger
                              ? const Color(0xFFB42318)
                              : textColor,
                      weight: primary ? FontWeight.w600 : FontWeight.w400),
                ),
              ),
            ),
          ),
        ),
      );
    }

    Widget input(
        TextEditingController controller, FocusNode focusNode, String label,
        {String? placeholder,
        bool code = false,
        int maxLength = 60,
        VoidCallback? onSubmit,
        VoidCallback? onEscape,
        ValueChanged<String>? onChanged}) {
      return Semantics(
        textField: true,
        label: label,
        child: Container(
          constraints: BoxConstraints(
              minHeight: 36, maxWidth: code ? 180 : double.infinity),
          padding: const EdgeInsets.symmetric(horizontal: 10),
          alignment: Alignment.centerLeft,
          decoration: BoxDecoration(
            color: const Color(0xFFFFFFFF),
            border: Border.all(color: const Color(0x4D603C43)),
            borderRadius: BorderRadius.circular(8),
          ),
          child: Focus(
            onKeyEvent: (FocusNode node, KeyEvent event) {
              if (event is KeyDownEvent &&
                  event.logicalKey == LogicalKeyboardKey.escape) {
                onEscape?.call();
                return KeyEventResult.handled;
              }
              return KeyEventResult.ignored;
            },
            child: ValueListenableBuilder<TextEditingValue>(
              valueListenable: controller,
              builder: (BuildContext context, TextEditingValue value,
                      Widget? child) =>
                  Stack(
                children: [
                  if (value.text.isEmpty && placeholder != null)
                    Positioned.fill(
                      child: Align(
                        alignment:
                            code ? Alignment.center : Alignment.centerLeft,
                        child: SmartText(
                          placeholder,
                          style: code
                              ? const TextStyle(
                                  fontSize: 24,
                                  fontWeight: FontWeight.w600,
                                  height: 1,
                                  letterSpacing: 7.2,
                                  color: Color(0xFFAEAEB2),
                                  fontFamily: 'monospace',
                                )
                              : style(14, color: const Color(0xFFAEAEB2)),
                        ),
                      ),
                    ),
                  child!,
                ],
              ),
              child: EditableText(
                controller: controller,
                focusNode: focusNode,
                style: smartInputStyle(context, code
                    ? const TextStyle(
                        fontSize: 24,
                        fontWeight: FontWeight.w600,
                        height: 1,
                        letterSpacing: 7.2,
                        color: Color(0xFF1D1D1F),
                        fontFamily: 'monospace',
                      )
                    : style(14, color: const Color(0xFF1D1D1F))),
                cursorColor: const Color(0xFF007AFF),
                backgroundCursorColor: const Color(0xFF8E8E93),
                textAlign: code ? TextAlign.center : TextAlign.left,
                keyboardType: code ? TextInputType.number : TextInputType.text,
                inputFormatters: [
                  LengthLimitingTextInputFormatter(maxLength),
                  if (code) FilteringTextInputFormatter.digitsOnly,
                ],
                onChanged: onChanged,
                onSubmitted: (_) => onSubmit?.call(),
              ),
            ),
          ),
        ),
      );
    }

    final Widget header = Row(
      children: [
        Expanded(
          child: SmartText(
            title,
            style: style(
              smartNumber(props.headerTextSize, 15),
              color: smartColor(props.headerTextColor) ?? textColor,
              weight: FontWeight.w600,
            ),
          ),
        ),
        if (!_adding) ...[
          const SizedBox(width: 8),
          button('+ Add display', () {
            setState(() {
              _adding = true;
              _message = '';
            });
          }, primary: true),
        ],
      ],
    );

    final Widget? form = !_adding
        ? null
        : Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text.rich(
                TextSpan(children: [
                  const TextSpan(text: 'On the screen open '),
                  TextSpan(
                      text: '$_host/display',
                      style: const TextStyle(fontWeight: FontWeight.w700)),
                  const TextSpan(text: ', then type the code it shows.'),
                ]),
                style: style(13, color: const Color(0xFF6E6E73)),
              ),
              const SizedBox(height: 8),
              Align(
                alignment: Alignment.centerLeft,
                child: input(_code, _codeFocus, '4-digit code from the screen',
                    placeholder: '0000',
                    code: true,
                    maxLength: 4,
                    onSubmit: _pair),
              ),
              const SizedBox(height: 8),
              input(_name, _nameFocus, 'Screen name (optional)',
                  placeholder: 'Name, e.g. Counter', onSubmit: _pair),
              const SizedBox(height: 8),
              Row(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  button('Cancel', () {
                    setState(() {
                      _adding = false;
                      _code.clear();
                      _name.clear();
                      _message = '';
                    });
                  }),
                  const SizedBox(width: 8),
                  button('Pair', _busy ? null : _pair, primary: true),
                ],
              ),
            ],
          );

    final bool autoEnabled = !disabled && _page.isNotEmpty;
    final Widget auto = Semantics(
      checked: _autoOpen,
      enabled: autoEnabled,
      label: "Open on this computer's second screen",
      onTap: autoEnabled
          ? () {
              final bool on = !_autoOpen;
              setState(() => _autoOpenLocal = on);
              widget.bound.onChange?.call(on);
              _act({'action': 'autoOpen:set', 'page': _page, 'on': on});
            }
          : null,
      child: MouseRegion(
        cursor:
            autoEnabled ? SystemMouseCursors.click : SystemMouseCursors.basic,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: autoEnabled
              ? () {
                  final bool on = !_autoOpen;
                  setState(() => _autoOpenLocal = on);
                  widget.bound.onChange?.call(on);
                  _act({'action': 'autoOpen:set', 'page': _page, 'on': on});
                }
              : null,
          child: Row(
            children: [
              Container(
                width: 18,
                height: 18,
                decoration: BoxDecoration(
                  color: _autoOpen
                      ? const Color(0xFF007AFF)
                      : const Color(0xFFFFFFFF),
                  border: Border.all(
                      color: _autoOpen
                          ? const Color(0xFF007AFF)
                          : const Color(0xFF8E8E93)),
                  borderRadius: BorderRadius.circular(4),
                ),
                child: _autoOpen ? CustomPaint(painter: _CheckPainter()) : null,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: SmartText("Open on this computer's second screen",
                    style: style(13)),
              ),
            ],
          ),
        ),
      ),
    );

    Widget screenRow(_Screen screen) {
      final bool renaming = _renaming == screen.id;
      return Container(
        constraints: const BoxConstraints(minHeight: 40),
        padding: const EdgeInsets.symmetric(vertical: 4),
        decoration: const BoxDecoration(
          border: Border(top: BorderSide(color: Color(0x1F603C43))),
        ),
        child: Row(
          children: [
            Container(
              width: 9,
              height: 9,
              decoration: BoxDecoration(
                color: screen.online
                    ? const Color(0xFF34C759)
                    : const Color(0xFFAEAEB2),
                shape: BoxShape.circle,
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: renaming
                  ? input(_rename, _renameFocus, 'New name for ${screen.name}',
                      onSubmit: () => _act(
                            {
                              'action': 'rename',
                              'id': screen.id,
                              'name': _rename.text,
                            },
                            () => setState(() => _renaming = ''),
                          ),
                      onEscape: () => setState(() => _renaming = ''))
                  : SmartText(
                      screen.name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: style(14, weight: FontWeight.w600),
                    ),
            ),
            const SizedBox(width: 8),
            Flexible(
              child: SmartText(
                screen.online ? 'Online' : _ago(screen.lastSeenAt),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: style(12, color: const Color(0xFF6E6E73)),
              ),
            ),
            const SizedBox(width: 8),
            if (renaming)
              button(
                  'Save',
                  () => _act(
                        {
                          'action': 'rename',
                          'id': screen.id,
                          'name': _rename.text
                        },
                        () => setState(() => _renaming = ''),
                      ))
            else
              button('Rename', () {
                setState(() {
                  _renaming = screen.id;
                  _rename.text = screen.name;
                });
              }),
            const SizedBox(width: 8),
            button(
              'Unpair',
              _busy
                  ? null
                  : () => _act(
                        {'action': 'revoke', 'id': screen.id},
                        () => setState(
                            () => _message = '${screen.name} unpaired.'),
                      ),
              danger: true,
            ),
          ],
        ),
      );
    }

    return Semantics(
      container: true,
      explicitChildNodes: true,
      label: title,
      child: DecoratedBox(
        decoration: SmartDecoration(
          color: background,
          gradient: gradient,
          border: smartColor(props.borderColor) == null
              ? null
              : Border.all(color: smartColor(props.borderColor)!),
          borderRadius: BorderRadius.circular(smartNumber(props.radius, 0)),
          boxShadow: smartShadow(props.shadow),
        ),
        child: CustomScrollView(
          slivers: [
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(14, 12, 14, 0),
              sliver: SliverToBoxAdapter(child: header),
            ),
            if (form != null)
              SliverPadding(
                padding: const EdgeInsets.fromLTRB(14, 8, 14, 0),
                sliver: SliverToBoxAdapter(child: form),
              ),
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(14, 8, 14, 0),
              sliver: SliverToBoxAdapter(child: auto),
            ),
            if (screens.isEmpty && !_adding)
              SliverPadding(
                padding: const EdgeInsets.fromLTRB(14, 8, 14, 0),
                sliver: SliverToBoxAdapter(
                  child: SmartText('No other screens yet.',
                      style: style(13, color: const Color(0xFF6E6E73))),
                ),
              ),
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(14, 2, 14, 0),
              sliver: SliverList.builder(
                itemCount: screens.length,
                itemBuilder: (BuildContext context, int index) =>
                    screenRow(screens[index]),
              ),
            ),
            if (message.isNotEmpty)
              SliverPadding(
                padding: const EdgeInsets.fromLTRB(14, 8, 14, 12),
                sliver: SliverToBoxAdapter(
                  child: Semantics(
                    liveRegion: true,
                    child: SmartText(message,
                        style: style(13, color: const Color(0xFF6E6E73))),
                  ),
                ),
              )
            else
              const SliverPadding(padding: EdgeInsets.only(bottom: 12)),
          ],
        ),
      ),
    );
  }
}

class _CheckPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final Paint paint = Paint()
      ..color = const Color(0xFFFFFFFF)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    canvas.drawPath(
      Path()
        ..moveTo(size.width * 0.22, size.height * 0.55)
        ..lineTo(size.width * 0.42, size.height * 0.75)
        ..lineTo(size.width * 0.8, size.height * 0.28),
      paint,
    );
  }

  @override
  bool shouldRepaint(_CheckPainter oldDelegate) => false;
}
