// Hand-written rendering for Smart Calendar (`smart_calendar`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_calendar + smart/shared). The generator never overwrites this
// file; generated properties live in smart_calendar.props.g.dart.

import 'dart:math' as math;

import 'package:flutter/widgets.dart';
import 'package:timezone/data/latest.dart' as tz_data;
import 'package:timezone/timezone.dart' as tz;

import 'smart_binding.dart';
import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_types.dart';

part 'smart_calendar.props.g.dart';

/// Smart Calendar (`smart_calendar`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_calendar.props.g.dart; see README.md for the full API.
class SmartCalendar extends SmartCalendarProps {
  const SmartCalendar({
    super.key,
    super.binding,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.backgroundColor,
    super.borderColor,
    super.calendarBlockedColor,
    super.calendarEndHour,
    super.calendarEndSource,
    super.calendarEventColor,
    super.calendarFreeColor,
    super.calendarShadowColor,
    super.calendarShowDateStrip,
    super.calendarShowEvents,
    super.calendarShowHeader,
    super.calendarSlotMinutes,
    super.calendarStartHour,
    super.calendarStartSource,
    super.calendarStatusSource,
    super.calendarTimeZone,
    super.calendarTitleSource,
    super.calendarView,
    super.defaultValue,
    super.defaultValueColor,
    super.firstDay,
    super.headerBodyColor,
    super.headerBold,
    super.headerBorderColor,
    super.headerTextColor,
    super.headerTextSize,
    super.height,
    super.labelColor,
    super.objectApiName,
    super.objectApiName2,
    super.objectApiName3,
    super.pageIcon,
    super.radius,
    super.selectedDate,
    super.shadow,
    super.showDays,
    super.textSize,
    super.visualStyle,
    super.width,
    super.onClick,
    super.onChange,
  });

  @override
  Widget build(BuildContext context) {
    if (visible == false) return const SizedBox.shrink();
    return SmartBoundBuilder(
      binding: binding,
      builder: (BuildContext context, SmartBinding bound) => smartBindingWrap(
          bound, _SmartCalendarSurface(calendar: this, bound: bound)),
    );
  }
}

// Presentation calendar copied from SmartScheduleCalendar.jsx: month /
// week / day views, header step + Today, date strip, 34px slots,
// appointment blocks, blocked statuses. Rows are host-resolved records;
// calendarStartSource/calendarEndSource/calendarTitleSource/
// calendarStatusSource as a direct @Field read that row key, blank
// sources use the web fallback keys (StartAt..., Name/Title/Subject/
// label, Status/status). Formula sources must be host-resolved into
// the rows. Zoned date-times are read in the device zone: the SDK has
// no time-zone database, so calendarTimeZone cannot be honoured here
// (flagged gap; naive date-times keep their written day/time exactly
// like web).
const List<String> _weekdays = [
  'sun',
  'mon',
  'tue',
  'wed',
  'thu',
  'fri',
  'sat'
];
const List<String> _monthNames = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December'
];
const List<String> _monthShort = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec'
];
const List<String> _weekdayShort = [
  'Sun',
  'Mon',
  'Tue',
  'Wed',
  'Thu',
  'Fri',
  'Sat'
];

String _two(int value) => value.toString().padLeft(2, '0');
String _iso(DateTime date) =>
    '${date.year}-${_two(date.month)}-${_two(date.day)}';
String _timeLabel(int minute) =>
    '${_two((minute ~/ 60) % 24)}:${_two(minute % 60)}';
DateTime _dayDate(int year, int month, int day) =>
    DateTime(year, month, day, 12);

DateTime _dateFrom(Object? value) {
  final String source = (value?.toString() ?? '').trim();
  final RegExpMatch? match =
      RegExp(r'^(\d{4})-(\d{2})-(\d{2})').firstMatch(source);
  if (match != null) {
    final DateTime date = _dayDate(int.parse(match.group(1)!),
        int.parse(match.group(2)!), int.parse(match.group(3)!));
    if (_iso(date) == match.group(0)) return date;
  }
  final DateTime now = DateTime.now();
  return _dayDate(now.year, now.month, now.day);
}

String? _directField(String source) {
  final RegExpMatch? match =
      RegExp(r'^=?\s*@(?:[A-Za-z][A-Za-z0-9_]*\.)?([A-Za-z][A-Za-z0-9_]*)$')
          .firstMatch(source.trim());
  return match?.group(1);
}

class _CalendarEvent {
  const _CalendarEvent({
    required this.day,
    required this.minute,
    required this.duration,
    required this.title,
    required this.status,
    required this.record,
    required this.id,
  });
  final String day;
  final int minute;
  final int duration;
  final String title;
  final String status;
  final Map<String, Object?> record;
  final Object? id;
}

bool _timeZonesReady = false;

/// The day/minute an instant falls on in [timeZone] (an IANA name such
/// as Europe/London), or null when the zone is unknown - the web
/// Intl.DateTimeFormat throw that drops the event.
({String day, int minute})? smartCalendarZonedDayMinute(
    DateTime instant, String timeZone) {
  try {
    if (!_timeZonesReady) {
      tz_data.initializeTimeZones();
      _timeZonesReady = true;
    }
    final tz.TZDateTime zoned =
        tz.TZDateTime.from(instant.toUtc(), tz.getLocation(timeZone));
    return (
      day: _iso(zoned),
      minute: zoned.hour * 60 + zoned.minute,
    );
  } catch (_) {
    return null;
  }
}

({String day, int minute, DateTime? instant})? _parseEventTime(
    Object? source, String timeZone) {
  final String value = (source?.toString() ?? '').trim();
  final RegExpMatch? match =
      RegExp(r'^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})').firstMatch(value);
  if (match == null) return null;
  final bool hasZone = RegExp(r'[zZ]$|[+\-]\d{2}:?\d{2}$').hasMatch(value);
  final DateTime? instant = DateTime.tryParse(value);
  if (!hasZone) {
    final int minute =
        int.parse(match.group(2)!) * 60 + int.parse(match.group(3)!);
    if (minute >= 1440) return null;
    return (day: match.group(1)!, minute: minute, instant: instant);
  }
  if (instant == null) return null;
  if (timeZone.isEmpty) {
    final DateTime local = instant.toLocal();
    return (
      day: _iso(local),
      minute: local.hour * 60 + local.minute,
      instant: instant,
    );
  }
  final ({String day, int minute})? zoned =
      smartCalendarZonedDayMinute(instant, timeZone);
  if (zoned == null) return null;
  return (day: zoned.day, minute: zoned.minute, instant: instant);
}

class _SmartCalendarSurface extends StatefulWidget {
  const _SmartCalendarSurface({required this.calendar, required this.bound});

  final SmartCalendar calendar;
  final SmartBinding bound;

  @override
  State<_SmartCalendarSurface> createState() => _SmartCalendarSurfaceState();
}

class _SmartCalendarSurfaceState extends State<_SmartCalendarSurface> {
  late DateTime _selected;
  String _sourceKey = '';

  String get _view =>
      const ['month', 'week', 'day'].contains(widget.calendar.calendarView)
          ? widget.calendar.calendarView
          : 'month';

  Object? get _dateSource =>
      widget.bound.value ??
      (widget.calendar.selectedDate.isNotEmpty
          ? widget.calendar.selectedDate
          : widget.calendar.defaultValue);

  @override
  void initState() {
    super.initState();
    _sourceKey = _dateSource?.toString() ?? '';
    _selected = _dateFrom(_dateSource);
  }

  @override
  void didUpdateWidget(_SmartCalendarSurface oldWidget) {
    super.didUpdateWidget(oldWidget);
    final String next = _dateSource?.toString() ?? '';
    // Web: follow a changed source unless it is "today".
    if (next != _sourceKey) {
      _sourceKey = next;
      if (next.isNotEmpty && next != 'today') {
        _selected = _dateFrom(_dateSource);
      }
    }
  }

  void _setDate(DateTime date) {
    setState(() => _selected = _dayDate(date.year, date.month, date.day));
    widget.bound.onChange?.call(_iso(_selected));
    widget.calendar.onChange?.call(_iso(_selected));
  }

  void _step(int direction) {
    if (_view == 'month') {
      _setDate(DateTime(
          _selected.year, _selected.month + direction, _selected.day, 12));
    } else {
      _setDate(_dayDate(_selected.year, _selected.month,
          _selected.day + direction * (_view == 'week' ? 7 : 1)));
    }
  }

  List<_CalendarEvent> _events(int slotMinutes) {
    final SmartCalendar calendar = widget.calendar;
    final String timeZone = calendar.calendarTimeZone.trim().isNotEmpty
        ? calendar.calendarTimeZone.trim()
        : (widget.bound.timeZone?.trim() ?? '');
    final List<Map<String, Object?>?> rows = widget.bound.rows ?? const [];
    final List<_CalendarEvent> events = [];
    Object? read(
        Map<String, Object?> record, String property, String source,
        List<String> fallbackKeys) {
      if (source.trim().isNotEmpty && smartHasRowProperty(record, property)) {
        return smartRowProperty(record, property);
      }
      final String? field = _directField(source);
      if (field != null) return record[field];
      if (source.trim().isNotEmpty) return null;
      for (final String key in fallbackKeys) {
        if (record[key] != null) return record[key];
      }
      return null;
    }

    for (int index = 0; index < math.min(500, rows.length); index++) {
      final Map<String, Object?>? record = rows[index];
      if (record == null) continue;
      final start = _parseEventTime(
          read(record, 'calendarStartSource', calendar.calendarStartSource, const [
            'StartAt',
            'StartDateTime',
            'StartTime',
            'startAt',
            'start',
            'startTime',
            'AppointmentStart'
          ]),
          timeZone);
      if (start == null) continue;
      final finish = _parseEventTime(
          read(record, 'calendarEndSource', calendar.calendarEndSource, const [
            'EndAt',
            'EndDateTime',
            'EndTime',
            'endAt',
            'end',
            'endTime',
            'AppointmentEnd'
          ]),
          timeZone);
      final int duration = finish != null &&
              start.instant != null &&
              finish.instant != null &&
              finish.instant!.isAfter(start.instant!)
          ? (finish.instant!.difference(start.instant!).inMinutes)
          : finish != null &&
                  finish.day == start.day &&
                  finish.minute > start.minute
              ? finish.minute - start.minute
              : slotMinutes;
      final Object? title = read(record, 'calendarTitleSource', calendar.calendarTitleSource,
          const ['Name', 'Title', 'Subject', 'label']);
      final Object? status = read(
          record, 'calendarStatusSource', calendar.calendarStatusSource,
          const ['Status', 'status']);
      events.add(_CalendarEvent(
        day: start.day,
        minute: start.minute,
        duration: duration.clamp(slotMinutes, 1440).toInt(),
        title: title?.toString() ?? 'Appointment',
        status: status?.toString() ?? '',
        record: record,
        id: record['Id'] ?? record['id'] ?? index,
      ));
    }
    return events;
  }

  @override
  Widget build(BuildContext context) {
    final SmartCalendar calendar = widget.calendar;
    final String view = _view;
    final int first =
        // Not chosen (or no such day): the week starts on Monday / Sunday,
        // as the published calendar does.
        const ['', 'none'].contains(calendar.firstDay)
            ? 1
            : math.max(0, _weekdays.indexOf(calendar.firstDay.toLowerCase()));
    final Set<String> showDays = calendar.showDays is List
        ? (calendar.showDays as List)
            .map((Object? value) => value.toString().toLowerCase())
            .toSet()
        : _weekdays.toSet();
    final String selectedIso = _iso(_selected);
    final String todayIso = _iso(DateTime.now());
    final int startHour =
        smartNumber(calendar.calendarStartHour, 8, maximum: 23).truncate();
    final int endHour = smartNumber(calendar.calendarEndHour, 18,
            minimum: (startHour + 1).toDouble(), maximum: 24)
        .truncate();
    final int slotMinutes =
        const [15, 30, 60].contains(int.tryParse(calendar.calendarSlotMinutes))
            ? int.parse(calendar.calendarSlotMinutes)
            : 30;
    final List<Map<String, Object?>?> rows = widget.bound.rows ?? const [];
    final int shownRows = math.min(500, rows.length);
    final int totalRows = math.max(rows.length, widget.bound.totalRows ?? 0);
    final List<_CalendarEvent> events = _events(slotMinutes);
    final Map<String, List<_CalendarEvent>> eventsByDay = {};
    for (final _CalendarEvent event in events) {
      eventsByDay.putIfAbsent(event.day, () => []).add(event);
    }
    // Generated colour defaults are all '#1d1d1f' (generic
    // smartDefault); renderer fallbacks are the intended defaults, so
    // that exact generated value reads as unset (flagged gap, as chart).
    Color calendarColour(String saved, Color fallback) =>
        saved.trim().toLowerCase() == '#1d1d1f'
            ? fallback
            : smartColor(saved) ?? fallback;
    final Color appointmentColor =
        calendarColour(calendar.calendarEventColor, const Color(0xFF2563EB));
    final Color blockedColor =
        calendarColour(calendar.calendarBlockedColor, const Color(0xFF64748B));
    final Color freeColor =
        calendarColour(calendar.calendarFreeColor, const Color(0xFFF8FBFF));
    final Color focusedColor =
        smartColor(calendar.defaultValueColor) ?? const Color(0xFF2563EB);
    final Color labelColour =
        smartColor(calendar.labelColor) ?? const Color(0xFF263B56);
    final double fontSize =
        smartNumber(calendar.textSize, 14, minimum: 9, maximum: 36);
    final TextStyle base =
        smartTextStyle(fontSize: fontSize, color: labelColour, height: 1.5);

    final DateTime monthStart = _dayDate(_selected.year, _selected.month, 1);
    final int offset = (monthStart.weekday % 7 - first + 7) % 7;
    final int daysInMonth =
        DateTime(_selected.year, _selected.month + 1, 0).day;
    final int monthWeeks = ((offset + daysInMonth) / 7).ceil();
    final List<int> visibleMonthWeekdays = [
      for (int i = 0; i < 7; i++)
        if (showDays.contains(_weekdays[(first + i) % 7])) (first + i) % 7,
    ];
    final DateTime weekStart = _dayDate(_selected.year, _selected.month,
        _selected.day - ((_selected.weekday % 7) - first + 7) % 7);
    final List<DateTime> week = [
      for (int i = 0; i < 7; i++)
        _dayDate(weekStart.year, weekStart.month, weekStart.day + i),
    ];
    final List<DateTime> shownDays = view == 'day'
        ? [_selected]
        : week
            .where(
                (DateTime day) => showDays.contains(_weekdays[day.weekday % 7]))
            .toList();
    final List<DateTime> dateStrip = calendar.calendarShowDateStrip &&
            view != 'month'
        ? week
            .where(
                (DateTime day) => showDays.contains(_weekdays[day.weekday % 7]))
            .toList()
        : const [];

    final String currentPeriod = view == 'month'
        ? '${_monthNames[_selected.month - 1]} ${_selected.year}'
        : view == 'day'
            ? '${_selected.day} ${_monthNames[_selected.month - 1]} ${_selected.year}'
            : '${week[0].day} ${_monthShort[week[0].month - 1]} – '
                '${week[6].day} ${_monthShort[week[6].month - 1]} ${week[6].year}';

    final double headerSize =
        smartNumber(calendar.headerTextSize, 16, minimum: 10, maximum: 40);
    Widget headerButton(String label, VoidCallback onTap,
        {bool today = false}) {
      return Semantics(
        button: true,
        explicitChildNodes: true,
        label: label,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: onTap,
          child: Container(
            constraints: BoxConstraints(minWidth: today ? 44 : 27),
            height: 28,
            padding: EdgeInsets.symmetric(horizontal: today ? 12 : 6),
            decoration: SmartDecoration(
              color: const Color.fromRGBO(118, 118, 128, 0.12),
              borderRadius: BorderRadius.circular(today ? 999 : 8),
            ),
            // As wide as its caption, never the whole header.
            child: Center(
              widthFactor: 1,
              child: WebText(
                today ? 'Today' : label,
                style: base.copyWith(
                  fontSize: today ? headerSize * 0.82 : headerSize,
                  color: const Color(0xFF007AFF),
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ),
        ),
      );
    }

    Widget monthGrid() {
      if (visibleMonthWeekdays.isEmpty) {
        return Padding(
            padding: const EdgeInsets.all(12),
            child: WebText('No days enabled.', style: base));
      }
      // One even grid with 2px between: the day names take a full row.
      return Padding(
        padding: const EdgeInsets.only(top: 10),
        child: Column(
          children: [
            for (int row = 0; row <= monthWeeks; row++) ...[
              if (row > 0) const SizedBox(height: 2),
              Expanded(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    for (int column = 0;
                        column < visibleMonthWeekdays.length;
                        column++) ...[
                      if (column > 0) const SizedBox(width: 2),
                      Expanded(
                        child: row == 0
                            ? Padding(
                                padding:
                                    const EdgeInsets.fromLTRB(3, 7, 3, 0),
                                child: WebText(
                                  _weekdays[visibleMonthWeekdays[column]]
                                      .substring(0, 3)
                                      .toUpperCase(),
                                  textAlign: TextAlign.center,
                                  maxLines: 1,
                                  style: base.copyWith(
                                    fontSize: fontSize * 0.72,
                                    fontWeight: FontWeight.w600,
                                    color: const Color(0xFF8E8E93),
                                    letterSpacing: fontSize * 0.72 * 0.02,
                                  ),
                                ),
                              )
                            : _monthCell(
                                weekIndex: row - 1,
                                dayIndex: visibleMonthWeekdays[column],
                                first: first,
                                offset: offset,
                                daysInMonth: daysInMonth,
                                selectedIso: selectedIso,
                                todayIso: todayIso,
                                eventsByDay: eventsByDay,
                                focusedColor: focusedColor,
                                base: base,
                              ),
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ],
        ),
      );
    }

    Widget schedule() {
      if (shownDays.isEmpty) {
        return Padding(
            padding: const EdgeInsets.all(12),
            child: WebText('No days enabled.', style: base));
      }
      final List<int> slots = [
        for (int minute = startHour * 60;
            minute < endHour * 60;
            minute += slotMinutes)
          minute,
      ];
      final double dayWidth = view == 'week' ? 94 : 180;
      return LayoutBuilder(
        builder: (BuildContext context, BoxConstraints constraints) {
          final double contentWidth =
              math.max(constraints.maxWidth, 56 + dayWidth * shownDays.length);
          final double columnWidth = (contentWidth - 56) / shownDays.length;
          return SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: SizedBox(
              width: contentWidth,
              child: Column(
                children: [
                  Row(
                    children: [
                      _dayHeading('Time', 56, base),
                      for (final DateTime day in shownDays)
                        _dayHeading(
                            '${_weekdayShort[day.weekday % 7]} ${day.day}',
                            columnWidth,
                            base),
                    ],
                  ),
                  Expanded(
                    child: ListView.builder(
                      itemCount: 1,
                      itemBuilder: (BuildContext context, int _) => SmartLayerOrigin(child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          SizedBox(
                            width: 56,
                            child: Column(
                              children: [
                                for (final int minute in slots)
                                  Container(
                                    height: 34,
                                    padding:
                                        const EdgeInsets.fromLTRB(1, 4, 1, 0),
                                    decoration: const SmartDecoration(
                                      border: Border(
                                          bottom: BorderSide(
                                              color: Color.fromRGBO(60, 60, 67, 0.14))),
                                    ),
                                    alignment: Alignment.topCenter,
                                    child: WebText(_timeLabel(minute),
                                        style: base.copyWith(
                                            fontSize: fontSize * 0.76,
                                            color: const Color(0xFF8E8E93))),
                                  ),
                              ],
                            ),
                          ),
                          for (final DateTime day in shownDays)
                            SizedBox(
                              width: columnWidth,
                              height: slots.length * 34.0,
                              child: _daySlots(
                                day: day,
                                slots: slots,
                                slotMinutes: slotMinutes,
                                startHour: startHour,
                                endHour: endHour,
                                dayEvents: eventsByDay[_iso(day)] ?? const [],
                                freeColor: freeColor,
                                appointmentColor: appointmentColor,
                                blockedColor: blockedColor,
                                base: base,
                              ),
                            ),
                        ],
                      )),
                    ),
                  ),
                ],
              ),
            ),
          );
        },
      );
    }

    final fill = smartFill(calendar.backgroundColor);
    Widget root = Container(
      decoration: SmartDecoration(
        color: fill.color ?? const Color(0xFFFFFFFF),
        gradient: fill.gradient,
        border: Border.all(
            color: smartColor(calendar.borderColor) ?? const Color(0xFFE2E8F0)),
        borderRadius: BorderRadius.circular(
            smartNumber(calendar.radius, 12, maximum: 100)),
        boxShadow: smartColor(calendar.calendarShadowColor) != null
            ? [
                BoxShadow(
                    color: smartColor(calendar.calendarShadowColor)!,
                    offset: const Offset(0, 4),
                    blurRadius: 10)
              ]
            : smartPageShadow(calendar.shadow),
      ),
      padding: const EdgeInsets.all(10),
      child: ClipRect(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (calendar.calendarShowHeader)
              Container(
                constraints: const BoxConstraints(minHeight: 40),
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 5),
                decoration: SmartDecoration(
                  color: smartColor(calendar.headerBodyColor) ??
                      const Color(0x00000000),
                  border: Border(
                      bottom: BorderSide(
                          color: smartColor(calendar.headerBorderColor) ??
                              const Color(0x00000000))),
                ),
                child: Row(
                  children: [
                    headerButton('‹', () => _step(-1)),
                    const SizedBox(width: 6),
                    Expanded(
                      child: WebText(
                        currentPeriod,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: smartTextStyle(
                          tight: true,
                          height: 1.5,
                          fontSize: headerSize * 1.05,
                          color: smartColor(calendar.headerTextColor) ??
                              smartColor(calendar.labelColor) ??
                              const Color(0xFF172A45),
                          fontWeight: calendar.headerBold
                              ? FontWeight.w700
                              : FontWeight.w600,
                        ),
                      ),
                    ),
                    const SizedBox(width: 6),
                    headerButton('›', () => _step(1)),
                    const SizedBox(width: 6),
                    headerButton('Today', () => _setDate(DateTime.now()),
                        today: true),
                  ],
                ),
              ),
            if (totalRows > shownRows)
              Padding(
                padding: const EdgeInsets.fromLTRB(10, 6, 10, 0),
                child: WebText('Showing $shownRows of $totalRows appointments',
                    style: base.copyWith(fontSize: 12)),
              ),
            if (widget.bound.error != null && widget.bound.error!.isNotEmpty)
              Padding(
                padding: const EdgeInsets.fromLTRB(10, 6, 10, 0),
                child: WebText(widget.bound.error!,
                    style: smartTextStyle(
                        fontSize: 12, color: const Color(0xFFC4161C))),
              ),
            if (dateStrip.isNotEmpty)
              Padding(
                padding: const EdgeInsets.fromLTRB(6, 5, 6, 5),
                child: Row(
                  children: [
                    for (final DateTime day in dateStrip) ...[
                      if (day != dateStrip.first) const SizedBox(width: 3),
                      Expanded(
                        child: Semantics(
                          button: true,
                          explicitChildNodes: true,
                          selected: _iso(day) == selectedIso,
                          label: 'Select ${_iso(day)}',
                          child: GestureDetector(
                            behavior: HitTestBehavior.opaque,
                            onTap: () => _setDate(day),
                            child: Container(
                              constraints: const BoxConstraints(minWidth: 42),
                              padding: const EdgeInsets.all(3),
                              decoration: SmartDecoration(
                                color: _iso(day) == selectedIso
                                    ? focusedColor
                                    : const Color(0xFFF2F2F7),
                                borderRadius: BorderRadius.circular(12),
                              ),
                              child: Column(
                                children: [
                                  WebText(_weekdayShort[day.weekday % 7],
                                      style: base.copyWith(
                                        fontSize: fontSize * 0.75,
                                        color: _iso(day) == selectedIso
                                            ? const Color(0xFFFFFFFF)
                                            : labelColour,
                                      )),
                                  const SizedBox(height: 2),
                                  WebText('${day.day}',
                                      style: base.copyWith(
                                        color: _iso(day) == selectedIso
                                            ? const Color(0xFFFFFFFF)
                                            : labelColour,
                                      )),
                                ],
                              ),
                            ),
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            Expanded(child: view == 'month' ? monthGrid() : schedule()),
          ],
        ),
      ),
    );
    if (widget.bound.working == true) {
      root = Stack(
        children: [
          Positioned.fill(child: root),
          const Positioned.fill(child: ColoredBox(color: Color(0x99FFFFFF))),
          const Center(
            child: SizedBox(
              width: 28,
              height: 28,
              child:
                  SmartIconGlyph(iconId: 'spinner', color: Color(0xFF8E8E93)),
            ),
          ),
        ],
      );
    }
    return Semantics(container: true, label: 'Smart Calendar', child: root);
  }

  Widget _dayHeading(String text, double width, TextStyle base) {
    return Container(
      width: width,
      height: 32,
      alignment: Alignment.center,
      decoration: SmartDecoration(
        color: const Color(0xFFF9F9FB),
        border: Border.all(color: const Color.fromRGBO(60, 60, 67, 0.14)),
      ),
      child: WebText(text,
          maxLines: 1,
          style: base.copyWith(
              fontSize: (base.fontSize ?? 14) * 0.84,
              fontWeight: FontWeight.w600)),
    );
  }

  Widget _monthCell({
    required int weekIndex,
    required int dayIndex,
    required int first,
    required int offset,
    required int daysInMonth,
    required String selectedIso,
    required String todayIso,
    required Map<String, List<_CalendarEvent>> eventsByDay,
    required Color focusedColor,
    required TextStyle base,
  }) {
    final int relative = (dayIndex - first + 7) % 7;
    final int day = weekIndex * 7 + relative - offset + 1;
    if (day < 1 || day > daysInMonth) return const SizedBox.shrink();
    final DateTime date = _dayDate(_selected.year, _selected.month, day);
    final String key = _iso(date);
    final int count = eventsByDay[key]?.length ?? 0;
    final bool chosen = key == selectedIso;
    final bool isToday = key == todayIso;
    return Semantics(
      button: true,
      explicitChildNodes: true,
      selected: chosen,
      label: 'Select $key${count > 0 ? ' · $count appointments' : ''}',
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () => _setDate(date),
        child: Container(
          constraints: const BoxConstraints(minHeight: 26),
          padding: const EdgeInsets.symmetric(horizontal: 3, vertical: 2),
          decoration: SmartDecoration(
            color: chosen ? focusedColor : null,
            // Today is a 1.5px ring in 55% of the accent colour.
            border: isToday && !chosen
                ? Border.all(color: const Color(0x8C007AFF), width: 1.5)
                : null,
            boxShadow: chosen
                ? const <BoxShadow>[
                    BoxShadow(
                        color: Color(0x4D007AFF),
                        offset: Offset(0, 2),
                        blurRadius: 6)
                  ]
                : null,
            borderRadius: BorderRadius.circular(10),
          ),
          child: FittedBox(
            fit: BoxFit.scaleDown,
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                WebText('$day',
                    style: base.copyWith(
                      color: chosen
                          ? const Color(0xFFFFFFFF)
                          : isToday
                              ? const Color(0xFF007AFF)
                              : base.color,
                      fontWeight:
                          chosen || isToday ? FontWeight.w700 : FontWeight.w400,
                    )),
                if (widget.calendar.calendarShowEvents && count > 0) ...[
                  const SizedBox(height: 2),
                  Container(
                    constraints: const BoxConstraints(minWidth: 17),
                    padding:
                        const EdgeInsets.symmetric(horizontal: 4, vertical: 1),
                    decoration: SmartDecoration(
                      color: const Color(0xFFDBEAFE),
                      borderRadius: BorderRadius.circular(999),
                    ),
                    child: WebText('$count',
                        textAlign: TextAlign.center,
                        style: smartTextStyle(
                            fontSize: 10, color: const Color(0xFF1D4ED8))),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _daySlots({
    required DateTime day,
    required List<int> slots,
    required int slotMinutes,
    required int startHour,
    required int endHour,
    required List<_CalendarEvent> dayEvents,
    required Color freeColor,
    required Color appointmentColor,
    required Color blockedColor,
    required TextStyle base,
  }) {
    final String key = _iso(day);
    return Stack(
      children: [
        for (int index = 0; index < slots.length; index++)
          Positioned(
            left: 0,
            right: 0,
            top: index * 34.0,
            height: 34,
            child: Builder(
              builder: (BuildContext context) {
                final int minute = slots[index];
                final bool occupied = dayEvents.any((_CalendarEvent event) =>
                    event.minute < minute + slotMinutes &&
                    event.minute + event.duration > minute);
                return Semantics(
                  button: true,
                  explicitChildNodes: true,
                  enabled: !occupied,
                  label:
                      '${occupied ? 'Booked' : 'Unbooked'} $key ${_timeLabel(minute)}',
                  child: GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: occupied
                        ? null
                        : () {
                            _setDate(day);
                            widget.calendar.onClick?.call({
                              'kind': 'slot',
                              'date': key,
                              'time': _timeLabel(minute),
                              'start': '${key}T${_timeLabel(minute)}',
                              'minutes': slotMinutes,
                            });
                          },
                    child: Opacity(
                      opacity: occupied ? 0.75 : 1,
                      child: DecoratedBox(
                        decoration: SmartDecoration(
                          color: freeColor,
                          border: const Border(
                            top: BorderSide(color: Color.fromRGBO(60, 60, 67, 0.14)),
                            right: BorderSide(color: Color.fromRGBO(60, 60, 67, 0.14)),
                          ),
                        ),
                      ),
                    ),
                  ),
                );
              },
            ),
          ),
        if (widget.calendar.calendarShowEvents)
          for (final _CalendarEvent event in dayEvents)
            Builder(
              builder: (BuildContext context) {
                final int begin = math.max(startHour * 60, event.minute);
                final int finish =
                    math.min(endHour * 60, event.minute + event.duration);
                if (finish <= begin) return const SizedBox.shrink();
                final bool blocked = RegExp(
                        r'^(blocked|break|closed|unavailable)$',
                        caseSensitive: false)
                    .hasMatch(event.status);
                return Positioned(
                  left: 3,
                  right: 3,
                  top: (begin - startHour * 60) / slotMinutes * 34 + 2,
                  height: math.max(28, (finish - begin) / slotMinutes * 34 - 4),
                  child: Semantics(
                    button: true,
                    explicitChildNodes: true,
                    label: '${_timeLabel(event.minute)} ${event.title}',
                    child: GestureDetector(
                      behavior: HitTestBehavior.opaque,
                      onTap: () => widget.calendar.onClick?.call({
                        'kind': 'appointment',
                        'record': event.record,
                        'recordId': event.id,
                        'date': event.day,
                        'time': _timeLabel(event.minute),
                      }),
                      child: DecoratedBox(
                        decoration: SmartDecoration(
                          color: blocked ? blockedColor : appointmentColor,
                          borderRadius: BorderRadius.circular(8),
                          boxShadow: const [
                            BoxShadow(
                                color: Color(0x24000000),
                                offset: Offset(0, 2),
                                blurRadius: 6),
                          ],
                        ),
                        child: Padding(
                          padding: const EdgeInsets.fromLTRB(6, 4, 6, 4),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              WebText(event.title,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: smartTextStyle(
                                      fontSize: 11,
                                      color: const Color(0xFFFFFFFF),
                                      fontWeight: FontWeight.w700,
                                      height: 1.2)),
                              WebText(
                                  '${_timeLabel(event.minute)}'
                                  '${event.status.isNotEmpty ? ' · ${event.status}' : ''}',
                                  maxLines: 1,
                                  style: smartTextStyle(
                                      fontSize: 10,
                                      color: const Color(0xFFFFFFFF),
                                      height: 1.2)),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ),
                );
              },
            ),
      ],
    );
  }
}
