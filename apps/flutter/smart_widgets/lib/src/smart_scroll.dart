// Hand-written: the scrollbar of a list, as a desktop browser shows it in the
// published app. Not generated.
//
// On Windows and Linux a browser gives the bar its own strip beside the list
// (15px, or 10px for `scrollbar-width: thin`), so the list is that much
// narrower while it does not fit. Phones, tablets and the Mac draw the bar
// over the list only while scrolling: no strip there.
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';

/// The room a scrollbar takes beside a list that does not fit.
double smartScrollbarWidth({bool thin = false}) =>
    switch (defaultTargetPlatform) {
      TargetPlatform.windows || TargetPlatform.linux => thin ? 10 : 15,
      _ => 0,
    };

/// A row that scrolls sideways with its bar below it.
class SmartSideScroll extends StatefulWidget {
  const SmartSideScroll({super.key, this.thin = false, required this.child});

  final bool thin;
  final Widget child;

  @override
  State<SmartSideScroll> createState() => _SmartSideScrollState();
}

class _SmartSideScrollState extends State<SmartSideScroll> {
  final ScrollController _controller = ScrollController();
  bool _overflows = false;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  bool _measured(ScrollMetricsNotification notification) {
    if (notification.depth != 0) return false;
    final bool overflows = notification.metrics.maxScrollExtent > 0.5;
    if (overflows != _overflows) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) setState(() => _overflows = overflows);
      });
    }
    return false;
  }

  @override
  Widget build(BuildContext context) {
    final double bar = smartScrollbarWidth(thin: widget.thin);
    final Widget row = NotificationListener<ScrollMetricsNotification>(
      onNotification: _measured,
      child: SingleChildScrollView(
        controller: _controller,
        scrollDirection: Axis.horizontal,
        child: widget.child,
      ),
    );
    return Stack(
      children: <Widget>[
        Positioned.fill(
          bottom: _overflows ? bar : 0,
          child: _plain(context, bar, row),
        ),
        if (_overflows && bar > 0)
          Positioned(
            left: 0,
            right: 0,
            bottom: 0,
            height: bar,
            child: SmartScrollbar.lying(_controller, bar),
          ),
      ],
    );
  }
}

/// Leaves out Flutter's own scrollbar where [SmartScrollbar] stands.
Widget smartWithoutOwnBar(BuildContext context, Widget child) =>
    ScrollConfiguration(
      behavior: ScrollConfiguration.of(context).copyWith(scrollbars: false),
      child: child,
    );

/// A list with its scrollbar beside it. [builder] gets the controller its
/// vertical scroll view must use.
class SmartScrollArea extends StatefulWidget {
  const SmartScrollArea({
    super.key,
    this.controller,
    this.thin = false,
    this.page = false,
    required this.builder,
  });

  final ScrollController? controller;
  final bool thin;

  /// The bar of a whole page: the browser's own colours, there from the start.
  final bool page;
  final Widget Function(BuildContext context, ScrollController controller)
      builder;

  @override
  State<SmartScrollArea> createState() => _SmartScrollAreaState();
}

class _SmartScrollAreaState extends State<SmartScrollArea> {
  ScrollController? _own;
  bool _overflows = false;

  ScrollController get _controller =>
      widget.controller ?? (_own ??= ScrollController());

  @override
  void dispose() {
    _own?.dispose();
    super.dispose();
  }

  bool _measured(ScrollMetricsNotification notification) {
    if (notification.depth != 0 ||
        notification.metrics.axis != Axis.vertical) {
      return false;
    }
    final bool overflows = notification.metrics.maxScrollExtent > 0.5;
    if (overflows != _overflows) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) setState(() => _overflows = overflows);
      });
    }
    return false;
  }

  @override
  Widget build(BuildContext context) {
    final double bar = smartScrollbarWidth(thin: widget.thin);
    final Widget list = widget.builder(context, _controller);
    if (bar == 0) return list;
    return Row(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Expanded(
          child: NotificationListener<ScrollMetricsNotification>(
            onNotification: _measured,
            child: smartWithoutOwnBar(context, list),
          ),
        ),
        if (_overflows || widget.page)
          SmartScrollbar(
              controller: _controller, width: bar, page: widget.page),
      ],
    );
  }
}

Widget _plain(BuildContext context, double bar, Widget child) =>
    bar > 0 ? smartWithoutOwnBar(context, child) : child;

/// Cards of a fixed size that may be wider and higher than their component:
/// both scrollbars stay at its edges, as a browser's `overflow: auto`.
class SmartGridScroll extends StatefulWidget {
  const SmartGridScroll({
    super.key,
    required this.contentWidth,
    required this.contentHeight,
    this.thin = true,
    required this.builder,
  });

  final double contentWidth;
  final double contentHeight;
  final bool thin;

  /// Builds the vertical list, [width] wide.
  final Widget Function(
          BuildContext context, ScrollController controller, double width)
      builder;

  @override
  State<SmartGridScroll> createState() => _SmartGridScrollState();
}

class _SmartGridScrollState extends State<SmartGridScroll> {
  final ScrollController _down = ScrollController();
  final ScrollController _across = ScrollController();

  @override
  void dispose() {
    _down.dispose();
    _across.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => LayoutBuilder(
        builder: (BuildContext context, BoxConstraints constraints) {
          final double bar = smartScrollbarWidth(thin: widget.thin);
          final double wide = constraints.hasBoundedWidth
              ? constraints.maxWidth
              : widget.contentWidth;
          final double high = constraints.hasBoundedHeight
              ? constraints.maxHeight
              : widget.contentHeight;
          // One bar takes room, which can call for the other.
          bool down = widget.contentHeight > high + 0.5;
          final bool across =
              widget.contentWidth > wide - (down ? bar : 0) + 0.5;
          down = down || across && widget.contentHeight > high - bar + 0.5;
          final double width = math.max(0, wide - (down ? bar : 0));
          final double height = math.max(0, high - (across ? bar : 0));
          final double listWidth = math.max(width, widget.contentWidth);
          return SizedBox(
            width: wide,
            height: high,
            child: Stack(
              children: [
                Positioned(
                  left: 0,
                  top: 0,
                  width: width,
                  height: height,
                  child: _plain(
                    context,
                    bar,
                    SingleChildScrollView(
                      controller: _across,
                      scrollDirection: Axis.horizontal,
                      physics: across
                          ? null
                          : const NeverScrollableScrollPhysics(),
                      child: SizedBox(
                        width: listWidth,
                        height: height,
                        child: widget.builder(context, _down, listWidth),
                      ),
                    ),
                  ),
                ),
                if (down && bar > 0)
                  Positioned(
                    right: 0,
                    top: 0,
                    width: bar,
                    height: height,
                    child: SmartScrollbar(controller: _down, width: bar),
                  ),
                if (across && bar > 0)
                  Positioned(
                    left: 0,
                    bottom: 0,
                    width: width,
                    height: bar,
                    child: SmartScrollbar.lying(_across, bar),
                  ),
              ],
            ),
          );
        },
      );
}

/// The strip itself: an arrow at each end and the thumb between them.
class SmartScrollbar extends StatelessWidget {
  const SmartScrollbar(
      {super.key,
      required this.controller,
      required this.width,
      this.page = false});

  final ScrollController controller;
  final double width;
  final bool page;

  /// The same bar on its side: its top is the left end.
  static Widget lying(ScrollController controller, double width) =>
      Transform.flip(
        flipX: true,
        child: RotatedBox(
          quarterTurns: 1,
          child: SmartScrollbar(controller: controller, width: width),
        ),
      );

  void _by(double distance) {
    if (!controller.hasClients) return;
    final ScrollPosition position = _shown(controller);
    position.jumpTo((position.pixels + distance)
        .clamp(position.minScrollExtent, position.maxScrollExtent)
        .toDouble());
  }

  @override
  Widget build(BuildContext context) => SizedBox(
        width: width,
        child: ExcludeSemantics(
          child: LayoutBuilder(
            builder: (BuildContext context, BoxConstraints constraints) {
              final double height = constraints.maxHeight;
              return GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTapDown: (TapDownDetails details) {
                  final double y = details.localPosition.dy;
                  if (y < width * 1.2) {
                    _by(-40);
                  } else if (y > height - width * 1.2) {
                    _by(40);
                  } else if (controller.hasClients) {
                    final (double top, double length) =
                        _thumb(controller, width, height);
                    final double page =
                        _shown(controller).viewportDimension * 0.875;
                    if (y < top) _by(-page);
                    if (y > top + length) _by(page);
                  }
                },
                onVerticalDragUpdate: (DragUpdateDetails details) {
                  if (!controller.hasClients) return;
                  final (double _, double length) =
                      _thumb(controller, width, height);
                  final double room = height - 2.4 * width - length;
                  if (room <= 0) return;
                  _by(details.delta.dy *
                      _shown(controller).maxScrollExtent /
                      room);
                },
                child: CustomPaint(
                  size: Size(width, height),
                  painter: _ScrollbarPainter(controller, width, page),
                ),
              );
            },
          ),
        ),
      );
}

/// The list the bar belongs to. While one list takes the place of another both
/// hang on the controller for a moment: the new one counts.
ScrollPosition _shown(ScrollController controller) =>
    controller.positions.last;

/// Where the thumb starts and how long it is.
(double, double) _thumb(
    ScrollController controller, double width, double height) {
  final ScrollPosition position = _shown(controller);
  final double end = width * 1.2;
  final double track = math.max(0, height - 2 * end);
  if (!position.hasContentDimensions || !position.hasViewportDimension) {
    return (end, 0);
  }
  final double whole = position.viewportDimension + position.maxScrollExtent;
  if (whole <= 0) return (end, 0);
  final double length = math.min(
      track, math.max(17, track * position.viewportDimension / whole));
  final double done = position.maxScrollExtent <= 0
      ? 0
      : (position.pixels / position.maxScrollExtent).clamp(0, 1).toDouble();
  return (end + (track - length) * done, length);
}

class _ScrollbarPainter extends CustomPainter {
  _ScrollbarPainter(this.controller, this.width, this.page)
      : super(repaint: controller);

  final ScrollController controller;
  final double width;
  final bool page;

  @override
  void paint(Canvas canvas, Size size) {
    if (page) {
      canvas.drawRect(
          Offset.zero & size, Paint()..color = const Color(0xFFFCFCFC));
    }
    if (!controller.hasClients) return;
    final Paint paint = Paint()
      ..color = page ? const Color(0xFF8B8B8B) : const Color(0xFFABB8C8);
    final bool wide = width >= 15;
    final double middle = width / 2;
    // Chrome's arrows: one line of dots on the other.
    final int rows = wide ? 5 : 3;
    final double first = wide ? 6 : 4;
    for (int row = 0; row < rows; row++) {
      final double half = row + (wide ? 0.5 : 1);
      final double y = first + row;
      canvas.drawRect(Rect.fromLTWH(middle - half, y, half * 2, 1), paint);
      canvas.drawRect(
          Rect.fromLTWH(middle - half, size.height - y - 1, half * 2, 1),
          paint);
    }
    final (double top, double length) = _thumb(controller, width, size.height);
    final double half = wide ? 4.5 : 3;
    canvas.drawRRect(
      RRect.fromRectAndRadius(
          Rect.fromLTWH(middle - half, top.roundToDouble(), half * 2,
              length.roundToDouble()),
          Radius.circular(half)),
      paint,
    );
  }

  @override
  bool shouldRepaint(_ScrollbarPainter oldDelegate) => true;
}
