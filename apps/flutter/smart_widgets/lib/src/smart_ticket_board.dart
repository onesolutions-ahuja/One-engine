// Hand-written rendering for Ticket Board (`smart_ticket_board`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_ticket_board + smart/shared). The generator never overwrites this
// file; generated properties live in smart_ticket_board.props.g.dart.

import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/widgets.dart';

import 'smart_binding.dart';
import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_scroll.dart';
import 'smart_types.dart';

part 'smart_ticket_board.props.g.dart';

/// Ticket Board (`smart_ticket_board`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_ticket_board.props.g.dart; see README.md for the full API.
class SmartTicketBoard extends SmartTicketBoardProps {
  const SmartTicketBoard({
    super.key,
    super.binding,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.backgroundColor,
    super.badgeBodyColor,
    super.badgeBold,
    super.badgeBorderColor,
    super.badgeRadius,
    super.badgeText,
    super.badgeTextColor,
    super.badgeTextSize,
    super.badgeVisible,
    super.borderColor,
    super.cardDescription,
    super.cardPadding,
    super.column2Source,
    super.column3Source,
    super.column4Source,
    super.customButton1Alignment,
    super.customButton1Bold,
    super.customButton1BorderColor,
    super.customButton1Fill,
    super.customButton1Height,
    super.customButton1Label,
    super.customButton1Radius,
    super.customButton1Shadow,
    super.customButton1Shape,
    super.customButton1TextColor,
    super.customButton1TextSize,
    super.customButton1Width,
    super.customButton1WrapText,
    super.customButton2Alignment,
    super.customButton2Bold,
    super.customButton2BorderColor,
    super.customButton2Fill,
    super.customButton2Height,
    super.customButton2Label,
    super.customButton2Radius,
    super.customButton2Shadow,
    super.customButton2Shape,
    super.customButton2TextColor,
    super.customButton2TextSize,
    super.customButton2Width,
    super.customButton2WrapText,
    super.emptyText,
    super.gap,
    super.headerBold,
    super.headerTextColor,
    super.headerTextSize,
    super.height,
    super.objectApiName,
    super.pageIcon,
    super.radius,
    super.rowBold,
    super.rowBorderColor,
    super.rowLabelColor,
    super.rowSupportingSource,
    super.rowSupportingTextColor,
    super.rowSupportingTextSize,
    super.rowTextSize,
    super.selectedRowColor,
    super.shadow,
    super.supportingTextColor,
    super.supportingTextSize,
    super.textSource,
    super.ticketAccent,
    super.ticketCardHeight,
    super.ticketColumnWidth,
    super.ticketGroupField,
    super.ticketHideDone,
    super.ticketLateMinutes,
    super.ticketLineTaps,
    super.ticketLineVisible,
    super.ticketLinesOnCard,
    super.ticketMaxHeight,
    super.ticketNewSeconds,
    super.ticketSection,
    super.ticketSelected,
    super.ticketTime,
    super.ticketTitle,
    super.ticketWarnMinutes,
    super.width,
    super.onClick,
    super.onChange,
    super.onLongPress,
    super.onCustomButton1,
    super.onCustomButton2,
  });

  @override
  Widget build(BuildContext context) => SmartBoundBuilder(
        binding: binding,
        builder: (BuildContext context, SmartBinding bound) {
          if (visible == false) return const SizedBox.shrink();
          return smartBindingWrap(
              bound, _SmartTicketBoardBody(board: this, bound: bound));
        },
      );
}

// --- Row value resolution -------------------------------------------------
// binding.rows are the web records (row map keys are the record fields).
// A saved source that is a plain field reference (@Object.Field, @Field,
// @Object.Lookup.Name) reads that field from the row, exactly like the web
// lookup-name rule (linked record map / Field__r / __mentionValues); a
// literal source shows as written, like the web expression literal rule.
// A complex formula cannot run in the widget: the host may pre-resolve it
// into the row under the property name (e.g. row['cardValue']); otherwise
// it renders blank rather than inventing a value.
String _plain(Object? value) {
  if (value == null) return '';
  if (value is Map) return _plain(value['Name']);
  return '$value';
}

String _mention(Map<String, Object?> row, String path) {
  final Object? mentions = row['__mentionValues'];
  if (mentions is Map) {
    if (mentions.containsKey('@$path')) return _plain(mentions['@$path']);
    final List<Object?> matches = mentions.keys
        .where((Object? key) => '$key'.endsWith('.$path'))
        .toList();
    if (matches.length == 1) return _plain(mentions[matches.single]);
  }
  return '';
}

String _resolve(String source, Map<String, Object?> row, {String? propKey}) {
  if (propKey != null && smartHasRowProperty(row, propKey)) return _plain(smartRowProperty(row, propKey));
  final String text = source.trim();
  if (text.isEmpty) return '';
  if (RegExp(r'^(?:https?:|asset:|data:image/)', caseSensitive: false)
          .hasMatch(text) ||
      RegExp(r'^[^\s@=(),"&]+@[^\s@]+\.[^\s@]+$').hasMatch(text) ||
      RegExp(r'^\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+Z?)?$').hasMatch(text)) {
    return text;
  }
  final RegExpMatch? simple =
      RegExp(r'^=?\s*@((?:[A-Za-z][A-Za-z0-9_]*\.)*[A-Za-z][A-Za-z0-9_]*)$')
          .firstMatch(text);
  if (simple != null) {
    final String path = simple.group(1)!;
    final List<String> parts = path.split('.');
    // @Object.Name is the record's own Name; @Object.Lookup.Name (or the
    // @Lookup.Name shorthand, when Lookup is a row field) is the linked
    // record's Name.
    if (parts.last == 'Name' &&
        parts.length == 2 &&
        !row.containsKey(parts.first) &&
        row.containsKey('Name')) {
      return _plain(row['Name']);
    }
    final String field = parts.last == 'Name' && parts.length > 1
        ? parts[parts.length - 2]
        : parts.last;
    if (row.containsKey(field)) {
      final Object? held = row[field];
      if (held is Map) return _plain(held['Name']);
      if (parts.last == 'Name' && parts.length > 1) {
        final Object? related = row['${field}__r'];
        if (related is Map) return _plain(related['Name']);
        final String mentioned = _mention(row, path);
        if (mentioned.isNotEmpty) return mentioned;
        return '';
      }
      return _plain(held);
    }
    final Object? related = row['${field}__r'];
    if (related is Map) return _plain(related['Name']);
    return _mention(row, path);
  }
  final RegExpMatch? quoted = RegExp(r'^=?"([^"]*)"$').firstMatch(text);
  if (quoted != null) return quoted.group(1)!;
  final bool formulaLike = text.startsWith('=') ||
      RegExp(r'@[A-Za-z]').hasMatch(text) ||
      text.startsWith('"') ||
      text.contains('(');
  return formulaLike ? '' : source;
}

/// Loading: the web marks the region aria-busy and hides the empty state;
/// here the spinner glyph (web iconPaint spinner) shows while working.
Widget _loadingState(String label) {
  return Semantics(
    container: true,
    liveRegion: true,
    label: label,
    child: const Center(
      child: SizedBox(
        width: 28,
        height: 28,
        child: SmartIconGlyph(iconId: 'spinner', color: Color(0xFF8E8E93)),
      ),
    ),
  );
}

class _TicketLine {
  const _TicketLine(this.row, this.id, this.text, this.qty, this.note,
      this.state, this.tag, this.section);
  final Map<String, Object?> row;
  final String id;
  final String text;
  final String qty;
  final String note;
  final String state;
  final String tag;
  final String section;
}

class _Ticket {
  const _Ticket(this.key, this.first, this.lines, this.title, this.subtitle,
      this.badge, this.accent, this.time, this.labels);
  final String key;
  final Map<String, Object?> first;
  final List<_TicketLine> lines;
  final String title;
  final String subtitle;
  final String badge;
  final String accent;
  final int? time;
  final Map<int, String> labels;
}

/// Web lineState: done/void/short/held synonyms.
String _lineState(String value) {
  final String text = value.trim().toLowerCase();
  if (const ['done', 'ready', 'served', 'complete', 'completed', 'true']
      .contains(text)) {
    return 'done';
  }
  if (const ['void', 'cancelled', 'canceled', '86', 'unavailable', 'rejected']
      .contains(text)) {
    return 'void';
  }
  if (text == 'short' || text.startsWith('short')) return 'short';
  if (const ['held', 'hold', 'on hold', 'waiting'].contains(text)) {
    return 'held';
  }
  return '';
}

String _formatAge(int milliseconds) {
  final int total = math.max(0, milliseconds ~/ 1000);
  final int hours = total ~/ 3600;
  final int minutes = (total % 3600) ~/ 60;
  final int seconds = total % 60;
  String two(int value) => '$value'.padLeft(2, '0');
  return hours > 0
      ? '$hours:${two(minutes)}:${two(seconds)}'
      : '$minutes:${two(seconds)}';
}

class _SmartTicketBoardBody extends StatefulWidget {
  const _SmartTicketBoardBody({required this.board, required this.bound});
  final SmartTicketBoard board;
  final SmartBinding bound;

  @override
  State<_SmartTicketBoardBody> createState() => _SmartTicketBoardBodyState();
}

class _SmartTicketBoardBodyState extends State<_SmartTicketBoardBody> {
  String _pressedLineId = '';
  int _now = DateTime.now().millisecondsSinceEpoch;
  Timer? _clock;

  SmartTicketBoard get board => widget.board;
  SmartBinding get bound => widget.bound;

  @override
  void initState() {
    super.initState();
    _syncClock();
  }

  @override
  void didUpdateWidget(_SmartTicketBoardBody oldWidget) {
    super.didUpdateWidget(oldWidget);
    _syncClock();
  }

  void _syncClock() {
    final bool timed = board.ticketTime.trim().isNotEmpty;
    if (timed && _clock == null) {
      _clock = Timer.periodic(const Duration(seconds: 15), (_) {
        if (mounted) {
          setState(() => _now = DateTime.now().millisecondsSinceEpoch);
        }
      });
    } else if (!timed) {
      _clock?.cancel();
      _clock = null;
    }
  }

  @override
  void dispose() {
    _clock?.cancel();
    super.dispose();
  }

  List<int> get _buttons => [
        if (board.onCustomButton1 != null ||
            board.customButton1Label.trim().isNotEmpty)
          1,
        if (board.onCustomButton2 != null ||
            board.customButton2Label.trim().isNotEmpty)
          2,
      ];

  int? _timeOf(Object? value) {
    if (value is DateTime) return value.millisecondsSinceEpoch;
    if (value is num) return value.isFinite ? value.toInt() : null;
    if (value is String && value.trim().isNotEmpty) {
      return DateTime.tryParse(value.trim())?.millisecondsSinceEpoch ??
          num.tryParse(value.trim())?.toInt();
    }
    return null;
  }

  List<_Ticket> get _tickets {
    final List<Map<String, Object?>> rows = [
      for (final Map<String, Object?>? row in bound.rows ?? const [])
        if (row != null) row,
    ];
    final String groupField = board.ticketGroupField
        .trim()
        .replaceFirst(RegExp(r'^='), '')
        .replaceFirst(RegExp(r'^@'), '')
        .split('.')
        .last;
    final Map<String, List<Map<String, Object?>>> groups = {};
    for (final Map<String, Object?> row in rows) {
      final Object? raw = groupField.isNotEmpty ? row[groupField] : row['Id'];
      final String key = raw == null ? '' : '$raw';
      if (key.isEmpty) continue;
      groups.putIfAbsent(key, () => []).add(row);
    }
    final String lineFilter = '${board.ticketLineVisible}'.trim();
    bool shows(Map<String, Object?> row) {
      if (lineFilter.isEmpty) return true;
      final String resolved =
          _resolve(lineFilter, row, propKey: 'ticketLineVisible')
              .trim()
              .toLowerCase();
      return !const ['false', '0', 'no'].contains(resolved);
    }

    final List<_Ticket> tickets = [];
    for (final MapEntry<String, List<Map<String, Object?>>> group
        in groups.entries) {
      final Map<String, Object?> first = group.value.first;
      final List<_TicketLine> lines = [
        for (final Map<String, Object?> row in group.value.where(shows))
          _TicketLine(
            row,
            '${row['Id'] ?? ''}',
            _resolve(board.textSource, row, propKey: 'textSource'),
            _resolve(board.column2Source, row, propKey: 'column2Source'),
            _resolve(board.rowSupportingSource, row,
                propKey: 'rowSupportingSource'),
            _lineState(
                _resolve(board.column3Source, row, propKey: 'column3Source')),
            _resolve(board.column4Source, row, propKey: 'column4Source'),
            _resolve(board.ticketSection, row, propKey: 'ticketSection'),
          ),
      ];
      if (lines.isEmpty) continue;
      final String title =
          _resolve(board.ticketTitle, first, propKey: 'ticketTitle');
      tickets.add(_Ticket(
        group.key,
        first,
        lines,
        title.isNotEmpty
            ? title
            : _resolve(board.textSource, first, propKey: 'textSource'),
        _resolve(board.cardDescription, first, propKey: 'cardDescription'),
        board.badgeVisible
            ? _resolve(board.badgeText, first, propKey: 'badgeText')
            : '',
        _resolve(board.ticketAccent, first, propKey: 'ticketAccent'),
        _timeOf(first['ticketTime'] ??
            _resolve(board.ticketTime, first, propKey: 'ticketTime')),
        {
          for (final int number in _buttons)
            number: _resolve(
              number == 1 ? board.customButton1Label : board.customButton2Label,
              first,
              propKey: 'customButton${number}Label',
            ),
        },
      ));
    }
    // Oldest first; untimed tickets keep their order after the timed ones.
    final List<(int, _Ticket)> indexed = [
      for (int i = 0; i < tickets.length; i++) (i, tickets[i]),
    ];
    indexed.sort(((int, _Ticket) a, (int, _Ticket) b) {
      final int? ta = a.$2.time;
      final int? tb = b.$2.time;
      if (ta == null && tb == null) return a.$1.compareTo(b.$1);
      if (ta == null) return 1;
      if (tb == null) return -1;
      final int byTime = ta.compareTo(tb);
      return byTime != 0 ? byTime : a.$1.compareTo(b.$1);
    });
    return [for (final (int, _Ticket) entry in indexed) entry.$2];
  }

  double _estimateHeight(_Ticket ticket, double maxHeight) {
    double body = 0;
    for (final _TicketLine line in ticket.lines) {
      body += 34 +
          (line.note.isNotEmpty ? 18 : 0) +
          (line.tag.isNotEmpty ? 20 : 0) +
          (line.section.isNotEmpty ? 24 : 0);
    }
    final double estimate = 64 +
        body +
        (_buttons.isNotEmpty ? 60 : 0) +
        (ticket.subtitle.isEmpty ? -14 : 0);
    return math.min(maxHeight, estimate);
  }

  @override
  Widget build(BuildContext context) {
    final List<_Ticket> tickets = _tickets;
    final double gap = smartNumber(board.gap, 14, maximum: 80);
    final double columnWidth =
        smartNumber(board.ticketColumnWidth, 280, minimum: 160, maximum: 900);
    final double maxHeight =
        smartNumber(board.ticketMaxHeight, 560, minimum: 160, maximum: 4000);
    final double fixedHeight =
        smartNumber(board.ticketCardHeight, 0, maximum: 2000);

    if (tickets.isEmpty) {
      return Semantics(
        container: true,
        liveRegion: true,
        label: board.emptyText.isNotEmpty ? board.emptyText : 'No open tickets',
        child: bound.working == true
            ? _loadingState('Loading tickets')
            : Center(
                child: WebText(
                  bound.error != null && bound.error!.isNotEmpty
                      ? bound.error!
                      : board.emptyText.isNotEmpty
                          ? board.emptyText
                          : 'No open tickets',
                  style: smartTextStyle(
                    fontSize: 15,
                    color: bound.error != null && bound.error!.isNotEmpty
                        ? const Color(0xFFDC2626)
                        : const Color(0xFF8E8E93),
                  ),
                ),
              ),
      );
    }

    // The whole board scrolls as one, never a column on its own; its columns
    // share the room beside the scrollbar.
    return SmartScrollArea(
      builder: (BuildContext context, ScrollController controller) =>
          LayoutBuilder(
        builder: (BuildContext context, BoxConstraints constraints) {
          final int columnCount = math.max(
              1, ((constraints.maxWidth + gap) / (columnWidth + gap)).floor());
          if (fixedHeight > 0) {
            return GridView.builder(
              controller: controller,
              padding: const EdgeInsets.all(4),
              gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                crossAxisCount: columnCount,
                mainAxisSpacing: gap,
                crossAxisSpacing: gap,
                mainAxisExtent: fixedHeight,
              ),
              itemCount: tickets.length,
              itemBuilder: (BuildContext context, int index) =>
                  _card(tickets[index], fixed: true),
            );
          }
          if (columnCount == 1) {
            return ListView.builder(
              controller: controller,
              padding: const EdgeInsets.all(4),
              itemCount: tickets.length,
              itemBuilder: (BuildContext context, int index) => Padding(
                padding: EdgeInsets.only(
                    bottom: index == tickets.length - 1 ? 0 : gap),
                child: _card(tickets[index], fixed: false),
              ),
            );
          }
          // Masonry pack: each ticket to the shortest column so far.
          final List<List<_Ticket>> columns =
              List.generate(columnCount, (_) => []);
          final List<double> heights = List.filled(columnCount, 0);
          for (final _Ticket ticket in tickets) {
            int target = 0;
            for (int i = 1; i < columnCount; i++) {
              if (heights[i] < heights[target]) target = i;
            }
            columns[target].add(ticket);
            heights[target] += _estimateHeight(ticket, maxHeight) + 12;
          }
          return SingleChildScrollView(
            controller: controller,
            padding: const EdgeInsets.all(4),
            child: SmartLayerOrigin(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  for (int column = 0; column < columnCount; column++) ...[
                    if (column > 0) SizedBox(width: gap),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          for (int index = 0;
                              index < columns[column].length;
                              index++) ...[
                            if (index > 0) SizedBox(height: gap),
                            _card(columns[column][index], fixed: false),
                          ],
                        ],
                      ),
                    ),
                  ],
                ],
              ),
            ),
          );
        },
      ),
    );
  }

  Widget _card(_Ticket ticket, {required bool fixed}) {
    final bool disabled = bound.disabled == true;
    final int? age =
        ticket.time == null ? null : math.max(0, _now - ticket.time!);
    double minutes(Object? value, double fallback) {
      final double parsed = smartNumber(value, fallback);
      return smartNumberIsTyped(value) && parsed >= 0 ? parsed : fallback;
    }

    final double lateAt = minutes(board.ticketLateMinutes, 15);
    final double warnAt =
        math.min(minutes(board.ticketWarnMinutes, 10), lateAt);
    final String level = age == null
        ? 'none'
        : age / 60000 >= lateAt
            ? 'late'
            : age / 60000 >= warnAt
                ? 'warn'
                : 'ok';
    final double newMs =
        smartNumber(board.ticketNewSeconds, 60, maximum: 3600) * 1000;
    final bool fresh = age != null && newMs > 0 && age < newMs;
    final int done =
        ticket.lines.where((_TicketLine line) => line.state == 'done').length;
    final int open =
        ticket.lines.where((_TicketLine line) => line.state != 'void').length;
    final List<_TicketLine> left = ticket.lines
        .where(
            (_TicketLine line) => line.state != 'done' && line.state != 'void')
        .toList();
    final bool hideDone = board.ticketHideDone;
    final List<_TicketLine> listed = hideDone ? left : ticket.lines;
    final int linesOnCard =
        smartNumber(board.ticketLinesOnCard, 0, maximum: 50).floor();
    final List<_TicketLine> shown =
        linesOnCard > 0 ? listed.take(linesOnCard).toList() : listed;
    final int more = listed.length - shown.length;
    final bool allDone = hideDone && left.isEmpty;
    final List<Map<String, Object?>> rows = [
      for (final Map<String, Object?>? row in bound.rows ?? const [])
        if (row != null) row,
    ];
    final String selectedKey = board.ticketSelected.trim().isEmpty
        ? ''
        : _resolve(board.ticketSelected, rows.isEmpty ? const {} : rows.first,
            propKey: 'ticketSelected');
    final bool selected = selectedKey.isNotEmpty && selectedKey == ticket.key;
    final double pad = smartNumber(board.cardPadding, 12, maximum: 60);
    final double radius = smartNumber(board.radius, 16, maximum: 60);
    final Color barColor = fresh
        ? const Color(0xFF0A84FF)
        : switch (level) {
            'ok' => const Color(0xFF30B158),
            'warn' => const Color(0xFFFF9F0A),
            'late' => const Color(0xFFFF3B30),
            _ => smartColor(ticket.accent) ?? const Color(0x00000000),
          };
    final Color ageColor = fresh
        ? const Color(0xFF0A6CE0)
        : switch (level) {
            'ok' => const Color(0xFF248A3D),
            'warn' => const Color(0xFFC77700),
            'late' => const Color(0xFFD70015),
            _ => const Color(0xFF8E8E93),
          };

    Map<String, Object?> ticketValue() => {
          'record': ticket.first,
          'recordId': ticket.key,
          'recordIds': [for (final _TicketLine line in ticket.lines) line.id],
        };
    void selectTicket() {
      if (disabled) return;
      bound.onChange?.call(ticket.key);
      board.onChange?.call(ticketValue());
    }

    // Lines with section headings, in shown order.
    final List<Widget> lineWidgets = [];
    String section = '';
    for (final _TicketLine line in shown) {
      if (line.section.isNotEmpty && line.section != section) {
        lineWidgets.add(Padding(
          padding: EdgeInsets.fromLTRB(pad, 8, pad, 2),
          child: WebText(
            line.section.toUpperCase(),
            style: smartTextStyle(height: 1.5, 
              fontSize: 11,
              color: const Color(0xFF8E8E93),
              fontWeight: FontWeight.w700,
            ).copyWith(letterSpacing: 0.6),
          ),
        ));
      }
      if (line.section.isNotEmpty) section = line.section;
      lineWidgets.add(_lineWidget(ticket, line, pad, disabled));
    }
    if (more > 0) {
      lineWidgets.add(Container(
        margin: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
        decoration: SmartDecoration(
          color: const Color(0xFFF2F2F5),
          borderRadius: BorderRadius.circular(9),
        ),
        child: WebText(
          '+$more more',
          textAlign: TextAlign.center,
          style: smartTextStyle(height: 1.5, 
            fontSize: 12.5,
            color: const Color(0xFF3A3A3C),
            fontWeight: FontWeight.w700,
          ),
        ),
      ));
    }

    final double maxHeight =
        smartNumber(board.ticketMaxHeight, 560, minimum: 160, maximum: 4000);
    final Widget linesArea = allDone
        ? Container(
            constraints: const BoxConstraints(minHeight: 64),
            alignment: Alignment.center,
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                SizedBox(
                  width: 22,
                  height: 22,
                  child: CustomPaint(
                      painter: _TickPainter(
                          color: const Color(0xFF30B158), strokeWidth: 2.6)),
                ),
                const SizedBox(width: 8),
                WebText(
                  'All done',
                  style: smartTextStyle(height: 1.5, 
                    fontSize: 18,
                    color: const Color(0xFF248A3D),
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ],
            ),
          )
        : ConstrainedBox(
            constraints: BoxConstraints(
              maxHeight: fixed
                  ? double.infinity
                  : math.max(0, maxHeight - (_buttons.isNotEmpty ? 118 : 64)),
            ),
            child: ListView.builder(
              shrinkWrap: true,
              physics: fixed ? const NeverScrollableScrollPhysics() : null,
              padding: const EdgeInsets.symmetric(vertical: 2),
              itemCount: lineWidgets.length,
              itemBuilder: (BuildContext context, int index) =>
                  lineWidgets[index],
            ),
          );

    final Widget card = Container(
      decoration: SmartDecoration(
        color:
            smartFill(board.backgroundColor).color ?? const Color(0xFFFFFFFF),
        gradient: smartFill(board.backgroundColor).gradient,
        border: Border.all(
          color: selected
              ? const Color(0xFF0A84FF)
              : smartColor(board.borderColor) ??
                  const Color.fromRGBO(0, 0, 0, 0.06),
          width: selected ? 3 : 1,
        ),
        borderRadius: BorderRadius.circular(radius),
        boxShadow: selected
            ? const [
                BoxShadow(
                    color: Color(0x330A84FF),
                    offset: Offset(0, 6),
                    blurRadius: 18)
              ]
            : board.shadow == '0 1px 2px rgba(0, 0, 0, 0.06)'
                ? const [
                    BoxShadow(
                        color: Color(0x0F000000),
                        offset: Offset(0, 1),
                        blurRadius: 2)
                  ]
                : smartShadow(board.shadow),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(radius),
        child: Column(
          mainAxisSize: fixed ? MainAxisSize.max : MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Container(height: 5, color: barColor),
            Padding(
              padding: EdgeInsets.fromLTRB(pad, pad, pad, math.max(6, pad - 4)),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        WebText(
                          ticket.title,
                          breakWords: true,
                          style: smartTextStyle(height: 1.5, 
                            fontSize: smartNumber(board.headerTextSize, 17,
                                minimum: 8, maximum: 96),
                            color: smartColor(board.headerTextColor) ??
                                const Color(0xFF1C1C1E),
                            fontWeight: board.headerBold
                                ? FontWeight.w700
                                : FontWeight.w500,
                          ).copyWith(letterSpacing: -0.2),
                        ),
                        if (ticket.subtitle.isNotEmpty) ...[
                          const SizedBox(height: 2),
                          WebText(
                            ticket.subtitle,
                            breakWords: true,
                            style: smartTextStyle(height: 1.5, 
                              fontSize: smartNumber(
                                  board.supportingTextSize, 13,
                                  minimum: 8, maximum: 96),
                              color: smartColor(board.supportingTextColor) ??
                                  const Color(0xFF8E8E93),
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                  const SizedBox(width: 10),
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      if (ticket.badge.isNotEmpty)
                        Container(
                          padding: const EdgeInsets.symmetric(
                              horizontal: 10, vertical: 3),
                          decoration: SmartDecoration(
                            color: smartColor(board.badgeBodyColor) ??
                                const Color(0xFF1C1C1E),
                            border: smartColor(board.badgeBorderColor) == null
                                ? null
                                : Border.all(
                                    color: smartColor(board.badgeBorderColor)!),
                            borderRadius: BorderRadius.circular(smartNumber(
                                board.badgeRadius, 999,
                                maximum: 600)),
                          ),
                          child: WebText(
                            ticket.badge,
                            style: smartTextStyle(height: 1.5, 
                              fontSize: smartNumber(board.badgeTextSize, 13,
                                  minimum: 8, maximum: 96),
                              color: smartColor(board.badgeTextColor) ??
                                  const Color(0xFFFFFFFF),
                              // Web .tb-badge weight is always 700.
                              fontWeight: FontWeight.w700,
                            ).copyWith(fontFeatures: const [
                              FontFeature.tabularFigures()
                            ]),
                          ),
                        ),
                      if (age != null) ...[
                        if (ticket.badge.isNotEmpty) const SizedBox(height: 5),
                        WebText(
                          fresh ? 'New' : _formatAge(age),
                          style: smartTextStyle(height: 1.5, 
                            fontSize: 13,
                            color: ageColor,
                            fontWeight: FontWeight.w700,
                          ).copyWith(fontFeatures: const [
                            FontFeature.tabularFigures()
                          ]),
                        ),
                      ],
                    ],
                  ),
                ],
              ),
            ),
            if (fixed)
              Expanded(child: _ruled(linesArea))
            else
              _ruled(linesArea),
            if (_buttons.isNotEmpty || open > 0)
              Container(
                padding: EdgeInsets.fromLTRB(pad, pad - 2, pad, pad),
                decoration: const SmartDecoration(
                  border: Border(top: BorderSide(color: Color(0xFFF0F0F3))),
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: WebText(
                        hideDone
                            ? (allDone
                                ? 'Ready to complete'
                                : '${left.length} to make · $done done')
                            : '$done of $open done',
                        maxLines: 1,
                        softWrap: false,
                        overflow: TextOverflow.clip,
                        style: smartTextStyle(height: 1.5, 
                          fontSize: 12.5,
                          color: const Color(0xFF8E8E93),
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                    for (final int number in _buttons.reversed)
                      if ((ticket.labels[number] ?? '').isNotEmpty) ...[
                        const SizedBox(width: 8),
                        _ticketButton(number, ticket, allDone, disabled),
                      ],
                  ],
                ),
              ),
          ],
        ),
      ),
    );

    return SmartLayerOrigin(child: Semantics(
      container: true,
      label: ticket.title.isEmpty ? 'Ticket' : ticket.title,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        // With line taps on, a tap on a line is the line's (its own
        // gesture wins the arena); anywhere else selects the ticket.
        onTap: disabled ? null : selectTicket,
        child: card,
      ),
    ));
  }

  /// The thin line above the ticket lines.
  static Widget _ruled(Widget child) => Container(
        decoration: const SmartDecoration(
          border: Border(top: BorderSide(color: Color(0xFFF0F0F3))),
        ),
        child: child,
      );

  Widget _lineWidget(
      _Ticket ticket, _TicketLine line, double pad, bool disabled) {
    final bool lineTaps = board.ticketLineTaps;
    final bool pressed = _pressedLineId == line.id && line.id.isNotEmpty;
    final Color nameColor = switch (line.state) {
      'done' || 'void' => const Color(0xFFAEAEB2),
      _ => smartColor(board.rowLabelColor) ?? const Color(0xFF1C1C1E),
    };
    final TextDecoration? strike = line.state == 'done' || line.state == 'void'
        ? TextDecoration.lineThrough
        : null;
    final String tagText = line.tag.isNotEmpty
        ? line.tag
        : line.state == 'void'
            ? 'Unavailable'
            : line.state == 'short'
                ? 'Short'
                : '';
    Map<String, Object?> lineValue() => {
          'record': line.row,
          'recordId': line.id,
          'ticketId': ticket.key,
          'ticket': ticket.first,
        };

    Widget content = Container(
      padding: EdgeInsets.symmetric(horizontal: pad, vertical: 7),
      decoration: SmartDecoration(
        color: pressed
            ? smartColor(board.selectedRowColor) ?? const Color(0xFFF3F8FF)
            : null,
        border: Border(
          bottom: BorderSide(
              color:
                  smartColor(board.rowBorderColor) ?? const Color(0x00000000)),
        ),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (line.qty.isNotEmpty) ...[
            Container(
              constraints: const BoxConstraints(minWidth: 30),
              height: 26,
              decoration: SmartDecoration(
                color: switch (line.state) {
                  'done' => const Color(0xFFE8F7ED),
                  'void' => const Color(0xFFFFE5E3),
                  'short' => const Color(0xFFFFF4E0),
                  _ => const Color(0xFFF2F2F5),
                },
                borderRadius: BorderRadius.circular(7),
              ),
              alignment: Alignment.center,
              child: WebText(
                line.qty,
                style: smartTextStyle(height: 1.5, 
                  fontSize: smartNumber(board.rowTextSize, 15,
                      minimum: 8, maximum: 96),
                  color: switch (line.state) {
                    'done' => const Color(0xFF248A3D),
                    'void' => const Color(0xFFD70015),
                    'short' => const Color(0xFFC77700),
                    _ => smartColor(board.rowLabelColor) ??
                        const Color(0xFF1C1C1E),
                  },
                  fontWeight: FontWeight.w700,
                ).copyWith(fontFeatures: const [FontFeature.tabularFigures()]),
              ),
            ),
            const SizedBox(width: 10),
          ],
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                WebText(
                  line.text,
                  breakWords: true,
                  style: smartTextStyle(
                    fontSize: smartNumber(board.rowTextSize, 15,
                        minimum: 8, maximum: 96),
                    color: nameColor,
                    fontWeight:
                        board.rowBold ? FontWeight.w600 : FontWeight.w500,
                    // The style sheet's fixed 26px line.
                    height: 26 /
                        smartNumber(board.rowTextSize, 15,
                            minimum: 8, maximum: 96),
                  ).copyWith(decoration: strike),
                ),
                if (line.note.isNotEmpty) ...[
                  const SizedBox(height: 2),
                  WebText(
                    line.note,
                    style: smartTextStyle(
                      fontSize: smartNumber(board.rowSupportingTextSize, 13,
                          minimum: 8, maximum: 96),
                      color: line.state == 'done'
                          ? const Color(0xFFAEAEB2)
                          : smartColor(board.rowSupportingTextColor) ??
                              const Color(0xFF6E6E73),
                      fontWeight: FontWeight.w500,
                      height: 1.35,
                    ).copyWith(decoration: strike),
                  ),
                ],
                if (tagText.isNotEmpty) ...[
                  const SizedBox(height: 2),
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 7, vertical: 1),
                    decoration: SmartDecoration(
                      color: switch (line.state) {
                        'void' => const Color(0xFFFFE5E3),
                        'short' => const Color(0xFFFFF4E0),
                        _ => const Color(0xFFEAF3FF),
                      },
                      borderRadius: BorderRadius.circular(6),
                    ),
                    child: WebText(
                      tagText,
                      style: smartTextStyle(
                        fontSize: 11.5,
                        color: switch (line.state) {
                          'void' => const Color(0xFFD70015),
                          'short' => const Color(0xFFB36B00),
                          _ => const Color(0xFF0A6CE0),
                        },
                        fontWeight: FontWeight.w700,
                        height: 1.5,
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
          if (line.state == 'done') ...[
            const SizedBox(width: 10),
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: SizedBox(
                width: 18,
                height: 18,
                child: CustomPaint(
                    painter: _TickPainter(
                        color: const Color(0xFF30B158), strokeWidth: 2.4)),
              ),
            ),
          ],
        ],
      ),
    );
    if (line.state == 'held') {
      content = Opacity(opacity: 0.5, child: content);
    }
    return SmartLayerOrigin(child: Semantics(
      button: lineTaps,
      enabled: !disabled,
      label:
          '${line.qty.isNotEmpty ? '${line.qty} × ' : ''}${line.text}${line.state.isNotEmpty ? ', ${line.state}' : ''}',
      onTap: lineTaps && !disabled
          ? () {
              bound.onTap?.call(lineValue());
              board.onClick?.call(lineValue());
            }
          : null,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTapDown: lineTaps && !disabled
            ? (_) => setState(() => _pressedLineId = line.id)
            : null,
        onTapUp: lineTaps && !disabled
            ? (_) => setState(() => _pressedLineId = '')
            : null,
        onTapCancel:
            lineTaps ? () => setState(() => _pressedLineId = '') : null,
        onTap: lineTaps && !disabled
            ? () {
                bound.onTap?.call(lineValue());
                board.onClick?.call(lineValue());
              }
            : null,
        onLongPress: lineTaps && !disabled
            ? () => board.onLongPress?.call(lineValue())
            : null,
        child: content,
      ),
    ));
  }

  Widget _ticketButton(
      int number, _Ticket ticket, bool allDone, bool disabled) {
    final bool first = number == 1;
    final String label = ticket.labels[number] ?? '';
    final SmartEventCallback? callback =
        first ? board.onCustomButton1 : board.onCustomButton2;
    final bool enabled = !disabled && callback != null;
    final String fillValue =
        first ? board.customButton1Fill : board.customButton2Fill;
    final String textValue =
        first ? board.customButton1TextColor : board.customButton2TextColor;
    // Web CSS: button 1 is the blue main action (green when all done),
    // button 2 grey; saved fill/text colours win when they differ from
    // the generated defaults.
    final bool defaultLook = fillValue == '#f2f2f5' && textValue == '#1c1c1e';
    final Color background = first && defaultLook
        ? (allDone ? const Color(0xFF30B158) : const Color(0xFF0A84FF))
        : smartFill(fillValue).color ?? const Color(0xFFF2F2F5);
    final Color foreground = first && defaultLook
        ? const Color(0xFFFFFFFF)
        : smartColor(textValue) ?? const Color(0xFF1C1C1E);
    return Semantics(
      button: true,
      enabled: enabled,
      label: label,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: enabled
            ? () => callback({
                  'record': ticket.first,
                  'recordId': ticket.key,
                  'recordIds': [
                    for (final _TicketLine line in ticket.lines) line.id
                  ],
                })
            : null,
        child: Opacity(
          opacity: disabled ? 0.5 : 1,
          child: Container(
            width: smartNumberIsTyped(
                    first ? board.customButton1Width : board.customButton2Width)
                ? smartNumber(
                    first ? board.customButton1Width : board.customButton2Width,
                    0,
                    maximum: 1200)
                : null,
            height: smartNumberIsTyped(first
                    ? board.customButton1Height
                    : board.customButton2Height)
                ? smartNumber(
                    first
                        ? board.customButton1Height
                        : board.customButton2Height,
                    0,
                    minimum: 24,
                    maximum: 1200)
                : null,
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
            decoration: SmartDecoration(
              color: background,
              gradient: defaultLook ? null : smartFill(fillValue).gradient,
              border: Border.all(
                  color: smartColor(first
                          ? board.customButton1BorderColor
                          : board.customButton2BorderColor) ??
                      const Color(0x00000000)),
              borderRadius: smartShapeRadius(
                first ? board.customButton1Shape : board.customButton2Shape,
                smartNumber(
                    first
                        ? board.customButton1Radius
                        : board.customButton2Radius,
                    11,
                    maximum: 600),
              ),
              boxShadow: smartShadow(first
                  ? board.customButton1Shadow
                  : board.customButton2Shadow),
            ),
            child: WebText(
              label,
              maxLines: (first
                      ? board.customButton1WrapText
                      : board.customButton2WrapText)
                  ? null
                  : 1,
              softWrap: first
                  ? board.customButton1WrapText
                  : board.customButton2WrapText,
              overflow: TextOverflow.clip,
              textAlign: smartTextAlign(first
                  ? board.customButton1Alignment
                  : board.customButton2Alignment),
              style: smartTextStyle(height: 1.5, 
                fontSize: smartNumber(
                    first
                        ? board.customButton1TextSize
                        : board.customButton2TextSize,
                    14,
                    minimum: 8,
                    maximum: 96),
                color: foreground,
                // Unset is the style sheet's 600.
                fontWeight: switch (first
                    ? board.customButton1Bold
                    : board.customButton2Bold) {
                  true => FontWeight.w700,
                  false => FontWeight.w400,
                  null => FontWeight.w600,
                },
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _TickPainter extends CustomPainter {
  const _TickPainter({required this.color, required this.strokeWidth});
  final Color color;
  final double strokeWidth;

  @override
  void paint(Canvas canvas, Size size) {
    final Paint paint = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = strokeWidth * size.width / 24
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    final double scale = size.width / 24;
    final Path path = Path()
      ..moveTo(5 * scale, 12 * scale)
      ..lineTo(10 * scale, 17 * scale)
      ..lineTo(20 * scale, 7 * scale);
    canvas.drawPath(path, paint);
  }

  @override
  bool shouldRepaint(_TickPainter oldDelegate) =>
      oldDelegate.color != color || oldDelegate.strokeWidth != strokeWidth;
}
