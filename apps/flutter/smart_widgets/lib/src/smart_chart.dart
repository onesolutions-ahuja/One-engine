// Hand-written rendering for Smart Chart (`smart_chart`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_chart + smart/shared). The generator never overwrites this
// file; generated properties live in smart_chart.props.g.dart.

import 'dart:math' as math;

import 'package:flutter/widgets.dart';

import 'smart_binding.dart';
import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_types.dart';

part 'smart_chart.props.g.dart';

/// Smart Chart (`smart_chart`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_chart.props.g.dart; see README.md for the full API.
class SmartChart extends SmartChartProps {
  const SmartChart({
    super.key,
    super.binding,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.backgroundColor,
    super.borderColor,
    super.chartColor1,
    super.chartColor2,
    super.chartColor3,
    super.chartColor4,
    super.chartColor5,
    super.chartColor6,
    super.chartDays,
    super.chartDecimals,
    super.chartMaxItems,
    super.chartShowGrid,
    super.chartShowLegend,
    super.chartShowValues,
    super.chartSort,
    super.chartType,
    super.chartValuePrefix,
    super.collectionFormula,
    super.column2Source,
    super.gap,
    super.headerBold,
    super.headerTextColor,
    super.headerTextSize,
    super.height,
    super.labelColor,
    super.objectApiName,
    super.pageIcon,
    super.plotBackgroundColor,
    super.plotBorderColor,
    super.plotRadius,
    super.plotShadow,
    super.radius,
    super.rowRadius,
    super.shadow,
    super.summaryTextColor,
    super.summaryTextSize,
    super.summaryTextWeight,
    super.textSize,
    super.textSource,
    super.visualStyle,
    super.width,
  });

  @override
  Widget build(BuildContext context) {
    if (visible == false) return const SizedBox.shrink();
    return SmartBoundBuilder(
      binding: binding,
      builder: (BuildContext context, SmartBinding bound) => smartBindingWrap(
          bound, _SmartChartSurface(chart: this, bound: bound)),
    );
  }
}

// Chart data shaping copied from smart_chart/chartData.mjs (group by
// label summing values, sort, limit, last-N-days, signed nice axis,
// donut shares). Label = textSource, Value = column2Source; a direct
// @Field source reads that row key, blank sources fall back to
// Name/Label and Value (server rows label/value also accepted). Any
// other formula source must be host-resolved into the rows: formulas
// are not evaluated in the widget (same boundary as every component).
const List<String> _defaultColours = [
  '#007aff',
  '#34c759',
  '#ff9500',
  '#af52de',
  '#ff3b30',
  '#5ac8fa'
];

class _ChartPoint {
  const _ChartPoint(this.label, this.value, this.colour);
  final String label;
  final double value;
  final Color colour;
}

class _ChartSettings {
  const _ChartSettings({
    required this.type,
    required this.sort,
    required this.maxItems,
    required this.days,
    required this.decimals,
    required this.showValues,
    required this.showGrid,
    required this.showLegend,
    required this.prefix,
    required this.colours,
  });
  final String type;
  final String sort;
  final int maxItems;
  final int days;
  final int decimals;
  final bool showValues;
  final bool showGrid;
  final bool showLegend;
  final String prefix;
  final List<Color> colours;
}

int _bounded(Object? value, int fallback, int min, int max) {
  final double? parsed = value is num
      ? value.toDouble()
      : value is String && value.trim().isNotEmpty
          ? double.tryParse(value.trim())
          : null;
  if (parsed == null || !parsed.isFinite) return fallback;
  return parsed.round().clamp(min, max).toInt();
}

double _chartNumber(Object? value) {
  if (value is num) return value.isFinite ? value.toDouble() : 0;
  if (value is bool) return value ? 1 : 0;
  final String text =
      (value?.toString() ?? '').replaceAll(RegExp(r'[^0-9.\-]'), '');
  final double? parsed = double.tryParse(text);
  return text.isNotEmpty && parsed != null && parsed.isFinite ? parsed : 0;
}

String? _directField(String source) {
  final RegExpMatch? match =
      RegExp(r'^=?\s*@(?:[A-Za-z][A-Za-z0-9_]*\.)?([A-Za-z][A-Za-z0-9_]*)$')
          .firstMatch(source.trim());
  return match?.group(1);
}

String _grouped(double value, int decimals) {
  final String fixed = value.abs().toStringAsFixed(decimals);
  final List<String> parts = fixed.split('.');
  final StringBuffer whole = StringBuffer();
  final String digits = parts[0];
  for (int i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 == 0) whole.write(',');
    whole.write(digits[i]);
  }
  final String body = decimals > 0 ? '$whole.${parts[1]}' : whole.toString();
  return value < 0 ? '-$body' : body;
}

class _SmartChartSurface extends StatelessWidget {
  const _SmartChartSurface({required this.chart, required this.bound});

  final SmartChart chart;
  final SmartBinding bound;

  _ChartSettings get _settings {
    final String type =
        const ['bar', 'horizontal', 'line', 'donut'].contains(chart.chartType)
            ? chart.chartType
            : 'bar';
    final List<String> saved = [
      chart.chartColor1,
      chart.chartColor2,
      chart.chartColor3,
      chart.chartColor4,
      chart.chartColor5,
      chart.chartColor6,
    ];
    return _ChartSettings(
      type: type,
      sort: const ['none', 'desc', 'asc'].contains(chart.chartSort)
          ? chart.chartSort
          : 'none',
      maxItems: _bounded(chart.chartMaxItems, 12, 1, 50),
      days: _bounded(chart.chartDays, 0, 0, 60),
      decimals: _bounded(chart.chartDecimals, 0, 0, 4),
      // Web chartData flag(value, fallback): unset (null) is values
      // true, grid true unless donut, legend true only for donut; a
      // saved true/false is honoured exactly.
      showValues: chart.chartShowValues ?? true,
      showGrid: chart.chartShowGrid ?? type != 'donut',
      showLegend: chart.chartShowLegend ?? type == 'donut',
      prefix: chart.chartValuePrefix,
      colours: [
        for (int i = 0; i < 6; i++)
          smartColor(
                  saved[i].trim().isNotEmpty ? saved[i] : _defaultColours[i]) ??
              smartColor(_defaultColours[i])!,
      ],
    );
  }

  List<_ChartPoint> _points(_ChartSettings settings) {
    final String? labelField = _directField(chart.textSource);
    final String? valueField = _directField(chart.column2Source);
    final Map<String, double> groups = <String, double>{};
    for (final Map<String, Object?>? row in bound.rows ?? const []) {
      if (row == null) continue;
      final Object? rawLabel = smartHasRowProperty(row, 'textSource')
          ? smartRowProperty(row, 'textSource')
          : labelField != null
          ? row[labelField]
          : row['Name'] ?? row['Label'] ?? row['label'];
      final String label =
          rawLabel == null || rawLabel == '' ? '(blank)' : rawLabel.toString();
      final Object? rawValue = smartHasRowProperty(row, 'column2Source')
          ? smartRowProperty(row, 'column2Source')
          : valueField != null ? row[valueField] : row['Value'] ?? row['value'];
      groups[label] = (groups[label] ?? 0) + _chartNumber(rawValue);
    }
    if (settings.days > 0) {
      const List<String> months = [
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
      final DateTime now = DateTime.now();
      final Map<String, double> byDay = {
        for (final MapEntry<String, double> entry in groups.entries)
          entry.key.trim().toLowerCase(): entry.value,
      };
      return [
        for (int i = 0; i < settings.days; i++)
          () {
            final DateTime day = DateTime(
                now.year, now.month, now.day - (settings.days - 1 - i));
            final String label =
                '${day.day.toString().padLeft(2, '0')} ${months[day.month - 1]}';
            return _ChartPoint(
                label, byDay[label.toLowerCase()] ?? 0, settings.colours[0]);
          }(),
      ];
    }
    List<MapEntry<String, double>> entries = groups.entries.toList();
    if (settings.sort == 'desc') {
      entries.sort((a, b) => b.value.compareTo(a.value));
    }
    if (settings.sort == 'asc') {
      entries.sort((a, b) => a.value.compareTo(b.value));
    }
    entries = entries.take(settings.maxItems).toList();
    return [
      for (int i = 0; i < entries.length; i++)
        _ChartPoint(
          entries[i].key,
          entries[i].value,
          settings.type == 'donut'
              ? settings.colours[i % settings.colours.length]
              : settings.colours[0],
        ),
    ];
  }

  String _format(double value, _ChartSettings settings) =>
      '${settings.prefix}${_grouped(value, settings.decimals)}';

  @override
  Widget build(BuildContext context) {
    final _ChartSettings settings = _settings;
    final List<_ChartPoint> points = _points(settings);
    final _ChartAxis axis = _ChartAxis.of(points);
    final bool negatives = points.any((_ChartPoint point) => point.value < 0);
    final Color labelColour = chart.labelColor.trim().toLowerCase() == '#1d1d1f'
        ? const Color(0xFF8E8E93)
        : smartColor(chart.labelColor) ?? const Color(0xFF8E8E93);
    final double labelSize =
        smartNumber(chart.textSize, 12, minimum: 8, maximum: 48);
    final TextStyle text =
        smartTextStyle(fontSize: labelSize, color: labelColour);
    final TextStyle valueStyle = smartTextStyle(
      fontSize: smartNumber(chart.summaryTextSize, 12, minimum: 8, maximum: 72),
      color: smartColor(chart.summaryTextColor) ?? const Color(0xFF1D1D1F),
      fontWeight: chart.summaryTextWeight ? FontWeight.w600 : FontWeight.w500,
    ).copyWith(fontFeatures: const [FontFeature.tabularFigures()]);
    final String title = chart.label ?? '';
    // Same generated-default correction as the series colours:
    // background '#1d1d1f' is the generic default, renderer fallback
    // is white.
    final fill = smartFill(
        chart.backgroundColor.trim().toLowerCase() == '#1d1d1f'
            ? '#ffffff'
            : chart.backgroundColor);
    final double barRadius = smartNumber(chart.rowRadius, 6, maximum: 60);
    final double gap = smartNumber(chart.gap, 10, maximum: 80);

    Widget body;
    if (points.isEmpty) {
      body = Center(child: WebText('No data to chart', style: text));
    } else if (settings.type == 'horizontal') {
      body =
          _horizontal(points, settings, axis, text, valueStyle, barRadius, gap);
    } else if (settings.type == 'line') {
      body = _line(points, settings, axis, text);
    } else if (settings.type == 'donut') {
      body = _donut(points, settings, text, valueStyle);
    } else {
      body = _bars(points, settings, axis, text, valueStyle, barRadius, gap);
    }
    if (settings.showGrid &&
        (settings.type == 'bar' || settings.type == 'line') &&
        points.isNotEmpty) {
      body = Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SizedBox(
            width: 52,
            child: Padding(
              padding: const EdgeInsets.only(top: 20, bottom: 22),
              child: LayoutBuilder(
                builder: (BuildContext context, BoxConstraints constraints) =>
                    Stack(
                  clipBehavior: Clip.none,
                  children: [
                    for (final double fraction in const [1.0, 0.5, 0.0])
                      Positioned(
                        right: 6,
                        top: constraints.maxHeight * (1 - fraction) -
                            labelSize * 0.6,
                        child: WebText(
                          _format(axis.min + (axis.max - axis.min) * fraction,
                              settings),
                          maxLines: 1,
                          softWrap: false,
                          style: text.copyWith(fontFeatures: const [
                            FontFeature.tabularFigures()
                          ]),
                        ),
                      ),
                  ],
                ),
              ),
            ),
          ),
          Expanded(child: body),
        ],
      );
    }

    final plotFill = smartFill(chart.plotBackgroundColor);
    Widget root = Container(
      decoration: SmartDecoration(
        color: fill.color ?? const Color(0xFFFFFFFF),
        gradient: fill.gradient,
        border: Border.all(
            color: smartColor(chart.borderColor) ?? const Color(0x00000000)),
        borderRadius:
            BorderRadius.circular(smartNumber(chart.radius, 16, maximum: 100)),
        boxShadow: smartShadow(chart.shadow),
      ),
      child: ClipRRect(
        borderRadius:
            BorderRadius.circular(smartNumber(chart.radius, 16, maximum: 100)),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (title.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: WebText(
                    title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: smartTextStyle(
                      fontSize: smartNumber(chart.headerTextSize, 15,
                          minimum: 9, maximum: 72),
                      color: smartColor(chart.headerTextColor) ??
                          const Color(0xFF1D1D1F),
                      fontWeight:
                          chart.headerBold ? FontWeight.w700 : FontWeight.w500,
                      height: 1.25,
                    ),
                  ),
                ),
              Expanded(
                child: Container(
                  decoration: SmartDecoration(
                    color: plotFill.color,
                    gradient: plotFill.gradient,
                    border: smartColor(chart.plotBorderColor) == null
                        ? null
                        : Border.all(color: smartColor(chart.plotBorderColor)!),
                    borderRadius: BorderRadius.circular(
                        smartNumber(chart.plotRadius, 0, maximum: 600)),
                    boxShadow: smartShadow(chart.plotShadow),
                  ),
                  child: body,
                ),
              ),
              if (settings.type == 'donut' && negatives)
                Padding(
                  padding: const EdgeInsets.only(top: 6),
                  child: WebText(
                    'Values below 0 are not part of a donut; '
                    'use a bar chart to see them',
                    style: text,
                  ),
                ),
              if (bound.error != null && bound.error!.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 6),
                  child: WebText(bound.error!,
                      style: smartTextStyle(
                          fontSize: 12, color: const Color(0xFFC4161C))),
                ),
            ],
          ),
        ),
      ),
    );
    if (bound.working == true) {
      root = Stack(
        children: [
          Positioned.fill(child: root),
          const Positioned.fill(
            child: ColoredBox(color: Color(0x99FFFFFF)),
          ),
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
    return Semantics(
      container: true,
      label: title.isNotEmpty ? title : 'Smart Chart',
      value: points
          .map((_ChartPoint point) =>
              '${point.label}: ${_format(point.value, settings)}')
          .join(', '),
      child: root,
    );
  }

  Widget _bars(
      List<_ChartPoint> points,
      _ChartSettings settings,
      _ChartAxis axis,
      TextStyle text,
      TextStyle valueStyle,
      double barRadius,
      double gap) {
    return Column(
      children: [
        Expanded(
          child: Padding(
            padding: const EdgeInsets.only(top: 20),
            child: LayoutBuilder(
              builder: (BuildContext context, BoxConstraints constraints) {
                final double columnWidth = points.isEmpty
                    ? 0
                    : (constraints.maxWidth - gap * (points.length - 1)) /
                        points.length;
                return Stack(
                  children: [
                    Positioned.fill(
                      child: CustomPaint(
                        painter: _BarPainter(
                          points: points,
                          axis: axis,
                          gap: gap,
                          barRadius: barRadius,
                          showGrid: settings.showGrid,
                        ),
                      ),
                    ),
                    if (settings.showValues)
                      for (int i = 0; i < points.length; i++)
                        Positioned(
                          left: i * (columnWidth + gap),
                          width: columnWidth,
                          bottom:
                              math.max(axis.zero, axis.at(points[i].value)) *
                                      constraints.maxHeight +
                                  4,
                          child: WebText(
                            _format(points[i].value, settings),
                            textAlign: TextAlign.center,
                            maxLines: 1,
                            overflow: TextOverflow.visible,
                            softWrap: false,
                            style: valueStyle,
                          ),
                        ),
                  ],
                );
              },
            ),
          ),
        ),
        SizedBox(
          height: 22,
          child: Row(
            children: [
              for (int i = 0; i < points.length; i++) ...[
                if (i > 0) SizedBox(width: gap),
                Expanded(
                  child: WebText(points[i].label,
                      textAlign: TextAlign.center,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: text.copyWith(height: 22 / text.fontSize!)),
                ),
              ],
            ],
          ),
        ),
      ],
    );
  }

  Widget _horizontal(
      List<_ChartPoint> points,
      _ChartSettings settings,
      _ChartAxis axis,
      TextStyle text,
      TextStyle valueStyle,
      double barRadius,
      double gap) {
    // Rows sit in the middle; more rows than fit scroll.
    return LayoutBuilder(
        builder: (BuildContext context, BoxConstraints box) => Center(
            child: ListView.builder(
      shrinkWrap: true,
      itemCount: points.length,
      itemBuilder: (BuildContext context, int index) {
        final _ChartPoint point = points[index];
        return SmartLayerOrigin(child: Padding(
          padding:
              EdgeInsets.only(bottom: index == points.length - 1 ? 0 : gap),
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 18),
            child: Row(
              children: [
                SizedBox(
                  width: box.maxWidth * 0.32,
                  child: WebText(point.label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: text),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: SizedBox(
                    height: 20,
                    child: CustomPaint(
                      painter: _HorizontalBarPainter(
                          point: point, axis: axis, barRadius: barRadius),
                    ),
                  ),
                ),
                if (settings.showValues) ...[
                  const SizedBox(width: 10),
                  ConstrainedBox(
                    constraints: const BoxConstraints(minWidth: 56),
                    child: WebText(_format(point.value, settings),
                        textAlign: TextAlign.right,
                        maxLines: 1,
                        style: valueStyle),
                  ),
                ],
              ],
            ),
          ),
        ));
      },
    )));
  }

  Widget _line(List<_ChartPoint> points, _ChartSettings settings,
      _ChartAxis axis, TextStyle text) {
    return Column(
      children: [
        Expanded(
          child: Padding(
            padding: const EdgeInsets.only(top: 20),
            child: CustomPaint(
              size: Size.infinite,
              painter: _LinePainter(
                  points: points,
                  axis: axis,
                  colour: settings.colours[0],
                  showGrid: settings.showGrid),
            ),
          ),
        ),
        SizedBox(
          height: 22,
          child: Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              for (final _ChartPoint point in points)
                Flexible(
                  child: WebText(point.label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: text.copyWith(height: 22 / text.fontSize!)),
                ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _donut(List<_ChartPoint> points, _ChartSettings settings,
      TextStyle text, TextStyle valueStyle) {
    final double total = points.fold(
        0, (double sum, _ChartPoint point) => sum + math.max(0, point.value));
    return LayoutBuilder(
      builder: (BuildContext context, BoxConstraints constraints) {
        final double ring = math.min(
            220, math.min(constraints.maxHeight, constraints.maxWidth));
        return Row(
          children: [
            SizedBox(
              width: ring,
              height: ring,
              child: Stack(
                children: [
                  Positioned.fill(
                    child: CustomPaint(painter: _DonutPainter(points: points)),
                  ),
                  if (settings.showValues)
                    Center(
                        child:
                            WebText(_format(total, settings), style: valueStyle)),
                ],
              ),
            ),
            if (settings.showLegend) ...[
              const SizedBox(width: 18),
              Expanded(
                child: ListView.builder(
                  shrinkWrap: true,
                  clipBehavior: Clip.none,
                  itemCount: points.length,
                  itemBuilder: (BuildContext context, int index) {
                    final _ChartPoint point = points[index];
                    final double share =
                        total <= 0 ? 0 : math.max(0, point.value) / total;
                    final String percent = '${(share * 100).round()}%';
                    final TextStyle percentStyle = text.copyWith(
                        height: 1.5,
                        fontWeight: FontWeight.w600,
                        fontFeatures: const [FontFeature.tabularFigures()]);
                    return SmartLayerOrigin(child: Padding(
                      padding: EdgeInsets.only(
                          bottom: index == points.length - 1 ? 0 : 6),
                      // A long name is never cut: the share runs on after it.
                      child: SmartAtLeast(
                          width: (38 +
                                  smartTextWidth(context, point.label, text) +
                                  smartTextWidth(
                                      context, percent, percentStyle))
                              .ceilToDouble(),
                          child: Row(
                        children: [
                          Container(
                            width: 10,
                            height: 10,
                            decoration: SmartDecoration(
                                color: point.colour, shape: BoxShape.circle),
                          ),
                          const SizedBox(width: 8),
                          WebText(point.label, maxLines: 1, style: text),
                          const Spacer(),
                          const SizedBox(width: 18),
                          WebText(percent, maxLines: 1, style: percentStyle),
                        ],
                      )),
                    ));
                  },
                ),
              ),
            ],
          ],
        );
      },
    );
  }
}

/// Signed nice axis from chartData.mjs chartAxis/chartAxisMax.
class _ChartAxis {
  const _ChartAxis(this.max, this.min);
  final double max;
  final double min;

  factory _ChartAxis.of(List<_ChartPoint> points) {
    double axisMax(Iterable<double> values) {
      final double top = values.fold(0, math.max);
      if (top <= 0) return 1;
      final double power =
          math.pow(10, (math.log(top) / math.ln10).floor()).toDouble();
      for (final double step in const [1, 2, 2.5, 5, 10]) {
        if (step * power >= top) return step * power;
      }
      return 10 * power;
    }

    final double max = axisMax(points.map((_ChartPoint p) => p.value));
    final double lowest =
        points.fold(0.0, (double low, _ChartPoint p) => math.min(low, p.value));
    final double min =
        lowest < 0 ? -axisMax(points.map((_ChartPoint p) => -p.value)) : 0;
    return _ChartAxis(max, min);
  }

  double get _range => (max - min) == 0 ? 1 : max - min;
  double get zero => min < 0 ? -min / _range : 0;
  double at(double value) => (value - min) / _range;
  double size(double value) => value.abs() / _range;
}

void _paintGrid(Canvas canvas, Size size) {
  final Paint paint = Paint()..color = const Color(0xFFE5E5EA);
  // 1px lines whose bottom edge sits on 0, half and full height.
  for (final double fraction in const <double>[0, 0.5, 1]) {
    canvas.drawRect(
        Rect.fromLTWH(0, size.height * (1 - fraction) - 1, size.width, 1),
        paint);
  }
}

class _BarPainter extends CustomPainter {
  const _BarPainter({
    required this.points,
    required this.axis,
    required this.gap,
    required this.barRadius,
    required this.showGrid,
  });
  final List<_ChartPoint> points;
  final _ChartAxis axis;
  final double gap;
  final double barRadius;
  final bool showGrid;

  @override
  void paint(Canvas canvas, Size size) {
    if (showGrid) _paintGrid(canvas, size);
    if (points.isEmpty) return;
    final double columnWidth =
        (size.width - gap * (points.length - 1)) / points.length;
    for (int i = 0; i < points.length; i++) {
      final _ChartPoint point = points[i];
      final double height = math.max(2, axis.size(point.value) * size.height);
      final double bottomFraction =
          point.value < 0 ? axis.at(point.value) : axis.zero;
      final double bottom = size.height - bottomFraction * size.height;
      final Rect rect = Rect.fromLTWH(
          i * (columnWidth + gap), bottom - height, columnWidth, height);
      final Radius big = Radius.circular(barRadius);
      const Radius small = Radius.circular(2);
      canvas.drawRRect(
        RRect.fromRectAndCorners(
          rect,
          topLeft: point.value < 0 ? small : big,
          topRight: point.value < 0 ? small : big,
          bottomLeft: point.value < 0 ? big : small,
          bottomRight: point.value < 0 ? big : small,
        ),
        Paint()..color = point.colour,
      );
    }
  }

  @override
  bool shouldRepaint(_BarPainter old) =>
      old.points != points ||
      old.axis.max != axis.max ||
      old.axis.min != axis.min ||
      old.gap != gap ||
      old.barRadius != barRadius ||
      old.showGrid != showGrid;
}

class _HorizontalBarPainter extends CustomPainter {
  const _HorizontalBarPainter(
      {required this.point, required this.axis, required this.barRadius});
  final _ChartPoint point;
  final _ChartAxis axis;
  final double barRadius;

  @override
  void paint(Canvas canvas, Size size) {
    final RRect track =
        RRect.fromRectAndRadius(Offset.zero & size, const Radius.circular(6));
    canvas.drawRRect(track, Paint()..color = const Color(0xFFF2F2F7));
    canvas.save();
    canvas.clipRRect(track);
    final double leftFraction =
        point.value < 0 ? axis.at(point.value) : axis.zero;
    final double width = math.max(2, axis.size(point.value) * size.width);
    canvas.drawRRect(
      RRect.fromRectAndRadius(
        Rect.fromLTWH(leftFraction * size.width, 0, width, size.height),
        Radius.circular(barRadius),
      ),
      Paint()..color = point.colour,
    );
    canvas.restore();
  }

  @override
  bool shouldRepaint(_HorizontalBarPainter old) =>
      old.point != point ||
      old.axis.max != axis.max ||
      old.axis.min != axis.min ||
      old.barRadius != barRadius;
}

class _LinePainter extends CustomPainter {
  const _LinePainter({
    required this.points,
    required this.axis,
    required this.colour,
    required this.showGrid,
  });
  final List<_ChartPoint> points;
  final _ChartAxis axis;
  final Color colour;
  final bool showGrid;

  @override
  void paint(Canvas canvas, Size size) {
    if (showGrid) _paintGrid(canvas, size);
    if (points.isEmpty) return;
    final List<Offset> xy = [
      for (int i = 0; i < points.length; i++)
        Offset(
          points.length > 1
              ? size.width * i / (points.length - 1)
              : size.width / 2,
          size.height * (1 - axis.at(points[i].value)),
        ),
    ];
    if (xy.length > 1) {
      final Path area = Path()
        ..moveTo(0, size.height)
        ..lineTo(xy.first.dx, xy.first.dy);
      for (final Offset point in xy.skip(1)) {
        area.lineTo(point.dx, point.dy);
      }
      area
        ..lineTo(size.width, size.height)
        ..close();
      canvas.drawPath(area, Paint()..color = colour.withValues(alpha: 0.12));
    }
    final Path line = Path()..moveTo(xy.first.dx, xy.first.dy);
    for (final Offset point in xy.skip(1)) {
      line.lineTo(point.dx, point.dy);
    }
    canvas.drawPath(
      line,
      Paint()
        ..color = colour
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2.5
        ..strokeJoin = StrokeJoin.round
        ..strokeCap = StrokeCap.round,
    );
  }

  @override
  bool shouldRepaint(_LinePainter old) =>
      old.points != points ||
      old.axis.max != axis.max ||
      old.axis.min != axis.min ||
      old.colour != colour ||
      old.showGrid != showGrid;
}

class _DonutPainter extends CustomPainter {
  const _DonutPainter({required this.points});
  final List<_ChartPoint> points;

  @override
  void paint(Canvas canvas, Size size) {
    final double diameter = math.min(size.width, size.height);
    final double stroke = diameter * 6 / 42;
    final Rect rect = Rect.fromCenter(
      center: Offset(size.width / 2, size.height / 2),
      // Web ring: radius 15.9155 of a 42 wide drawing.
      width: diameter * 2 * 15.9155 / 42,
      height: diameter * 2 * 15.9155 / 42,
    );
    final Paint paint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = stroke;
    canvas.drawArc(
        rect, 0, math.pi * 2, false, paint..color = const Color(0xFFE5E5EA));
    final double total = points.fold(
        0, (double sum, _ChartPoint point) => sum + math.max(0, point.value));
    if (total <= 0) return;
    double start = 0;
    for (final _ChartPoint point in points) {
      final double share = math.max(0, point.value) / total;
      if (share > 0) {
        canvas.drawArc(
          rect,
          -math.pi / 2 + start * math.pi * 2,
          share * math.pi * 2,
          false,
          paint..color = point.colour,
        );
      }
      start += share;
    }
  }

  @override
  bool shouldRepaint(_DonutPainter old) => old.points != points;
}
