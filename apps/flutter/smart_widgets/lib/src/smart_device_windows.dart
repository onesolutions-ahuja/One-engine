// The app's own small windows about devices: PAIRDISPLAY / PAIRGUEST (web
// displayPairingScreen.ts) and "Which till is this?" (tillPickerScreen.ts).
import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

import 'smart_devices.dart';
import 'smart_page_session.dart';
import 'smart_render_helpers.dart';

const Color _ink = Color(0xFF1D1D1F);
const Color _quiet = Color(0xFF8E8E93);
const Color _blue = Color(0xFF007AFF);
const Color _line = Color(0x2E3C3C43);

TextStyle _style(double size,
        {Color color = _ink, FontWeight weight = FontWeight.w400}) =>
    smartTextStyle(
        fontSize: size, height: 1.45, color: color, fontWeight: weight);

class _Title extends StatelessWidget {
  const _Title(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.fromLTRB(48, 18, 48, 4),
        child: WebText(text,
            textAlign: TextAlign.center,
            style: _style(17, weight: FontWeight.w700)),
      );
}

class _Help extends StatelessWidget {
  const _Help(this.text, {this.error = false});
  final String text;
  final bool error;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 12),
        child: WebText(text,
            textAlign: TextAlign.center,
            style: _style(14,
                color: error
                    ? const Color(0xFFB42318)
                    : const Color(0xFF6E6E73))),
      );
}

class _Press extends StatelessWidget {
  const _Press({
    required this.label,
    required this.onTap,
    this.filled = false,
    this.color = _ink,
    this.size = 13,
    this.height = 32,
    this.align = Alignment.center,
    this.bare = false,
  });

  final String label;
  final VoidCallback? onTap;
  final bool filled;
  final bool bare;
  final Color color;
  final double size;
  final double height;
  final Alignment align;

  @override
  Widget build(BuildContext context) => Semantics(
        button: true,
        enabled: onTap != null,
        child: MouseRegion(
          cursor: onTap == null
              ? SystemMouseCursors.basic
              : SystemMouseCursors.click,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: onTap,
            child: Opacity(
              opacity: onTap == null ? 0.5 : 1,
              child: Container(
                constraints: BoxConstraints(minHeight: height),
                padding: EdgeInsets.symmetric(
                    horizontal: filled && height > 40 ? 16 : 10, vertical: 4),
                decoration: BoxDecoration(
                  color: filled ? _blue : const Color(0x00000000),
                  border: filled || bare ? null : Border.all(color: _line),
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Align(
                  alignment: align,
                  widthFactor: 1,
                  heightFactor: 1,
                  child: WebText(
                    label,
                    style: _style(size,
                        color: filled ? const Color(0xFFFFFFFF) : color,
                        weight: filled ? FontWeight.w600 : FontWeight.w400),
                  ),
                ),
              ),
            ),
          ),
        ),
      );
}

class _Entry extends StatefulWidget {
  const _Entry({
    required this.controller,
    required this.label,
    required this.hint,
    required this.onDone,
    this.code = false,
    this.focus = false,
  });

  final TextEditingController controller;
  final String label;
  final String hint;
  final VoidCallback onDone;
  final bool code;
  final bool focus;

  @override
  State<_Entry> createState() => _EntryState();
}

class _EntryState extends State<_Entry> {
  final FocusNode _focus = FocusNode();

  @override
  void initState() {
    super.initState();
    if (widget.focus) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _focus.requestFocus();
      });
    }
  }

  @override
  void dispose() {
    _focus.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final TextStyle style = widget.code
        ? const TextStyle(
            fontSize: 22,
            fontWeight: FontWeight.w600,
            height: 1,
            letterSpacing: 6.6,
            color: _ink,
            fontFamily: 'monospace',
          )
        : _style(14);
    return Semantics(
      textField: true,
      label: widget.label,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: _focus.requestFocus,
        child: Container(
          constraints: BoxConstraints(minHeight: widget.code ? 44 : 36),
          padding: const EdgeInsets.symmetric(horizontal: 10),
          alignment: widget.code ? Alignment.center : Alignment.centerLeft,
          decoration: BoxDecoration(
            color: const Color(0xFFFFFFFF),
            border: Border.all(color: const Color(0x4D3C3C43)),
            borderRadius: BorderRadius.circular(widget.code ? 10 : 8),
          ),
          child: ValueListenableBuilder<TextEditingValue>(
            valueListenable: widget.controller,
            builder:
                (BuildContext context, TextEditingValue value, Widget? child) =>
                    Stack(
              alignment:
                  widget.code ? Alignment.center : Alignment.centerLeft,
              children: <Widget>[
                if (value.text.isEmpty)
                  Text(widget.hint,
                      style: style.copyWith(color: const Color(0xFFAEAEB2))),
                child!,
              ],
            ),
            child: EditableText(
              controller: widget.controller,
              focusNode: _focus,
              style: style,
              cursorColor: _blue,
              backgroundCursorColor: _quiet,
              textAlign: widget.code ? TextAlign.center : TextAlign.left,
              keyboardType:
                  widget.code ? TextInputType.number : TextInputType.text,
              inputFormatters: <TextInputFormatter>[
                if (widget.code) FilteringTextInputFormatter.digitsOnly,
                LengthLimitingTextInputFormatter(widget.code ? 4 : 60),
              ],
              onSubmitted: (_) => widget.onDone(),
            ),
          ),
        ),
      ),
    );
  }
}

/// PAIRDISPLAY(Page): screens that follow this device. PAIRGUEST(App,
/// Record): a record's tablet, which signs in as that record's guest.
Future<void> showSmartPairing(
  BuildContext context,
  SmartDevices devices, {
  required String page,
  required String app,
  String? guestRecordId,
}) =>
    showSmartWindow(
      context,
      width: 520,
      builder: (BuildContext context) => _Pairing(
        devices: devices,
        page: page,
        app: app,
        guestRecordId: guestRecordId,
      ),
    );

class _Pairing extends StatefulWidget {
  const _Pairing({
    required this.devices,
    required this.page,
    required this.app,
    required this.guestRecordId,
  });

  final SmartDevices devices;
  final String page;
  final String app;
  final String? guestRecordId;

  @override
  State<_Pairing> createState() => _PairingState();
}

class _PairingState extends State<_Pairing> {
  final TextEditingController _code = TextEditingController();
  final TextEditingController _name = TextEditingController();
  final TextEditingController _newName = TextEditingController();
  List<Map<Object?, Object?>>? _screens;
  String _renaming = '';
  String _host = '';
  String _message = '';
  bool _error = false;
  bool _busy = false;
  bool? _auto;

  bool get _guest => widget.guestRecordId != null;

  Map<String, Object?> get _record => <String, Object?>{
        if (_guest) 'guestRecordId': widget.guestRecordId,
      };

  @override
  void initState() {
    super.initState();
    unawaited(_open());
  }

  @override
  void dispose() {
    _code.dispose();
    _name.dispose();
    _newName.dispose();
    super.dispose();
  }

  Future<void> _open() async {
    unawaited(_list());
    try {
      final Map<String, Object?> here = await widget.devices.host
          .device('host', const <String, Object?>{});
      if (mounted) setState(() => _host = '${here['host'] ?? ''}');
      if (_guest) return;
      final String page = await widget.devices.autoOpenPage();
      if (mounted) setState(() => _auto = page == widget.page);
    } on SmartPageError {
      // A phone has no second screen of its own.
    }
  }

  Future<void> _list() async {
    try {
      final Map<String, Object?> answer =
          await widget.devices.screens('list', _record);
      final Object? screens = answer['screens'];
      if (!mounted) return;
      setState(() {
        _renaming = '';
        _screens = <Map<Object?, Object?>>[
          if (screens is List)
            for (final Object? screen in screens)
              if (screen is Map) screen,
        ];
      });
    } on SmartPageError catch (error) {
      _say(error.message, error: true);
    }
  }

  void _say(String message, {bool error = false}) {
    if (!mounted) return;
    setState(() {
      _message = message;
      _error = error;
    });
  }

  Future<void> _do(String name, Map<String, Object?> body, String done) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await widget.devices.screens(name, body);
      if (done.isNotEmpty) _say(done);
      if (name == 'approve') {
        _code.clear();
        _name.clear();
      }
      await _list();
    } on SmartPageError catch (error) {
      _say(error.message, error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _pair() {
    if (!RegExp(r'^\d{4}$').hasMatch(_code.text)) {
      _say('Type the 4 digits shown on the screen', error: true);
      return;
    }
    unawaited(_do(
      'approve',
      <String, Object?>{
        'code': _code.text,
        'name': _name.text.trim(),
        'appId': widget.app,
        'pageApiName': widget.page,
        ..._record,
      },
      'Paired. The screen opens in a moment.',
    ));
  }

  static String _seen(Map<Object?, Object?> screen) {
    if (screen['online'] == true) return 'Online';
    final DateTime? seen =
        DateTime.tryParse('${screen['lastSeenAt'] ?? ''}')?.toLocal();
    if (seen == null) return 'not opened yet';
    final int minutes = DateTime.now().difference(seen).inMinutes;
    if (minutes < 2) return 'online';
    if (minutes < 60) return '$minutes min ago';
    String two(int number) => '$number'.padLeft(2, '0');
    return '${two(seen.day)}/${two(seen.month)}/${seen.year}, '
        '${two(seen.hour)}:${two(seen.minute)}';
  }

  Widget _row(Map<Object?, Object?> screen) {
    final String id = '${screen['id'] ?? ''}';
    final String name = '${screen['name'] ?? ''}';
    final bool renaming = _renaming == id;
    void save() => unawaited(_do('rename',
        <String, Object?>{'id': id, 'name': _newName.text}, ''));
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
      decoration: const BoxDecoration(
        border: Border(top: BorderSide(color: Color(0x1F3C3C43))),
      ),
      child: Row(children: <Widget>[
        Container(
          width: 8,
          height: 8,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            color: screen['online'] == true
                ? const Color(0xFF34C759)
                : const Color(0xFFC7C7CC),
          ),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: renaming
              ? _Entry(
                  controller: _newName,
                  label: 'New name for $name',
                  hint: '',
                  focus: true,
                  onDone: save,
                )
              : WebText(name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: _style(14)),
        ),
        const SizedBox(width: 8),
        WebText(_seen(screen), style: _style(12, color: _quiet)),
        const SizedBox(width: 8),
        _Press(
          label: renaming ? 'Save' : 'Rename',
          filled: renaming,
          onTap: _busy
              ? null
              : renaming
                  ? save
                  : () => setState(() {
                        _renaming = id;
                        _newName.text = name;
                      }),
        ),
        const SizedBox(width: 8),
        _Press(
          label: 'Unpair',
          color: const Color(0xFFD70015),
          onTap: _busy
              ? null
              : () => unawaited(_do('revoke', <String, Object?>{'id': id},
                  '$name unpaired. It shows a new code now.')),
        ),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    final List<Map<Object?, Object?>>? screens = _screens;
    final bool? auto = _auto;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        _Title(_guest ? 'Tablets for this table' : 'Customer displays'),
        _Help(
          _message.isNotEmpty
              ? _message
              : 'On the other screen open $_host/display, '
                  'then type the code it shows.',
          error: _error && _message.isNotEmpty,
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 10),
          child: Row(children: <Widget>[
            SizedBox(
              width: 120,
              child: _Entry(
                controller: _code,
                label: '4-digit code from the screen',
                hint: '0000',
                code: true,
                focus: true,
                onDone: _pair,
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: _Entry(
                controller: _name,
                label: 'Screen name (optional)',
                hint: _guest ? 'Name, e.g. Table 3 tablet' : 'Name, e.g. Counter',
                onDone: _pair,
              ),
            ),
            const SizedBox(width: 8),
            _Press(
                label: 'Pair',
                filled: true,
                size: 15,
                height: 44,
                onTap: _busy ? null : _pair),
          ]),
        ),
        if (auto != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 10),
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () {
                setState(() => _auto = !auto);
                unawaited(widget.devices
                    .setAutoOpen(auto ? '' : widget.page)
                    .catchError((Object error) => _say('$error', error: true),
                        test: (Object error) => error is SmartPageError));
              },
              child: Row(children: <Widget>[
                Container(
                  width: 13,
                  height: 13,
                  decoration: BoxDecoration(
                    color: auto
                        ? const Color(0xFF0075FF)
                        : const Color(0xFFFFFFFF),
                    border: Border.all(
                        color: auto
                            ? const Color(0xFF0075FF)
                            : const Color(0xFF767676)),
                    borderRadius: BorderRadius.circular(2.5),
                  ),
                  child: auto
                      ? const CustomPaint(painter: _TickPainter())
                      : null,
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: WebText("Open on this computer's second screen",
                      style: _style(14, color: const Color(0xFF3A3A3C))),
                ),
              ]),
            ),
          ),
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              if (screens != null && screens.isEmpty)
                Padding(
                  padding: const EdgeInsets.all(8),
                  child: WebText(
                    _guest
                        ? 'No tablets paired yet.'
                        : 'No displays paired yet.',
                    textAlign: TextAlign.center,
                    style: _style(14, color: _quiet),
                  ),
                ),
              if (screens != null) ...screens.map(_row),
            ],
          ),
        ),
      ],
    );
  }
}

class _TickPainter extends CustomPainter {
  const _TickPainter();

  @override
  void paint(Canvas canvas, Size size) {
    final Paint pen = Paint()
      ..color = const Color(0xFFFFFFFF)
      ..strokeWidth = 1.8
      ..style = PaintingStyle.stroke;
    canvas.drawPath(
        Path()
          ..moveTo(size.width * .2, size.height * .52)
          ..lineTo(size.width * .43, size.height * .75)
          ..lineTo(size.width * .82, size.height * .27),
        pen);
  }

  @override
  bool shouldRepaint(_TickPainter oldDelegate) => false;
}

/// "Which till is this?": asked once on a device that is no till yet.
Future<void> showSmartTillPicker(
        BuildContext context, SmartDevices devices, Object? tills) =>
    showSmartWindow(
      context,
      width: 420,
      builder: (BuildContext context) => _TillPicker(
        devices: devices,
        tills: <Map<Object?, Object?>>[
          if (tills is List)
            for (final Object? till in tills)
              if (till is Map) till,
        ],
      ),
    ).then((_) async {
      // Closed without a till counts as "Not now".
      if (!_TillPickerState.chosen) {
        await devices.remember('une.tillPicker.notNow', '1');
      }
    });

class _TillPicker extends StatefulWidget {
  const _TillPicker({required this.devices, required this.tills});
  final SmartDevices devices;
  final List<Map<Object?, Object?>> tills;

  @override
  State<_TillPicker> createState() => _TillPickerState();
}

class _TillPickerState extends State<_TillPicker> {
  static bool chosen = false;
  final TextEditingController _code = TextEditingController();
  String _message = '';
  String _asks = '';
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    chosen = false;
  }

  @override
  void dispose() {
    _code.dispose();
    super.dispose();
  }

  Future<void> _choose(String id) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await widget.devices.setTill(id, _asks == id ? _code.text : '');
      chosen = true;
      if (mounted) await Navigator.of(context).maybePop();
    } on SmartPageError catch (error) {
      if (!mounted) return;
      setState(() {
        if (error.message.contains('in use on another device')) {
          _asks = id;
          _message = '${error.message}.';
        } else {
          _message = '${error.message}. A manager can set it up on this device.';
        }
      });
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          const _Title('Which till is this?'),
          _Help(
            _message.isNotEmpty
                ? _message
                : widget.tills.isEmpty
                    ? 'There are no active tills yet. Ask a manager to add a '
                        'Named Device of type POS Terminal.'
                    : 'Set this device up once. Everyone who signs in here '
                        'then uses this till.',
            error: _message.isNotEmpty,
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: <Widget>[
                for (final Map<Object?, Object?> till
                    in widget.tills) ...<Widget>[
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: _Press(
                      label: '${till['Name'] ?? ''}'
                          '${'${till['Code'] ?? ''}'.isEmpty ? '' : ' (${till['Code']})'}',
                      size: 15,
                      height: 44,
                      align: Alignment.centerLeft,
                      onTap: _busy
                          ? null
                          : () => unawaited(_choose('${till['Id']}')),
                    ),
                  ),
                  if (_asks == '${till['Id']}')
                    Padding(
                      padding: const EdgeInsets.fromLTRB(8, 4, 8, 14),
                      child: _Entry(
                        controller: _code,
                        label: 'Code in the corner of '
                            "${till['Name']}'s customer display",
                        hint: '',
                        code: true,
                        focus: true,
                        onDone: () => unawaited(_choose('${till['Id']}')),
                      ),
                    ),
                ],
              ],
            ),
          ),
          Container(
            decoration: const BoxDecoration(
                border: Border(top: BorderSide(color: _line))),
            child: _Press(
              label: 'Not now',
              bare: true,
              color: _blue,
              size: 15,
              height: 44,
              onTap: () => unawaited(Navigator.of(context).maybePop()),
            ),
          ),
        ],
      );
}
