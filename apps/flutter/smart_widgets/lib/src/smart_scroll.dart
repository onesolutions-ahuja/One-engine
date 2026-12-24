// Hand-written: the scrollbar of a list, as a desktop browser shows it in the
// published app. Not generated.
//
// On Windows and Linux a browser gives the bar its own strip beside the list
// (15px, or 11px for `scrollbar-width: thin`), so the list is that much
// narrower while it does not fit. Phones, tablets and the Mac draw the bar
// over the list only while scrolling: no strip there.
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';

/// The room a scrollbar takes beside a list that does not fit.
double smartScrollbarWidth({bool thin = false}) =>
    switch (defaultTargetPlatform) {
      TargetPlatform.windows || TargetPlatform.linux => thin ? 11 : 15,
      _ => 0,
    };

/// A list with its scrollbar beside it. [builder] gets the controller its
/// vertical scroll view must use.
class SmartScrollArea extends StatefulWidget {
  const SmartScrollArea({
    super.key,
    this.controller,
    this.thin = false,
    required this.builder,
  });

  final ScrollController? controller;
  final bool thin;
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
            child: list,
          ),
        ),
        if (_overflows) SmartScrollbar(controller: _controller, width: bar),
      ],
    );
  }
}

/// The strip itself: an arrow at each end and the thumb between them.
class SmartScrollbar extends StatelessWidget {
  const SmartScrollbar(
      {super.key, required this.controller, required this.width});

  final ScrollController controller;
  final double width;

  void _by(double distance) {
    if (!controller.hasClients) return;
    final ScrollPosition position = controller.position;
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
                  if (y < width) {
                    _by(-40);
                  } else if (y > height - width) {
                    _by(40);
                  } else if (controller.hasClients) {
                    final (double top, double length) =
                        _thumb(controller, width, height);
                    final double page =
                        controller.position.viewportDimension * 0.875;
                    if (y < top) _by(-page);
                    if (y > top + length) _by(page);
                  }
                },
                onVerticalDragUpdate: (DragUpdateDetails details) {
                  if (!controller.hasClients) return;
                  final (double _, double length) =
                      _thumb(controller, width, height);
                  final double room = height - 2 * width - length;
                  if (room <= 0) return;
                  _by(details.delta.dy *
                      controller.position.maxScrollExtent /
                      room);
                },
                child: CustomPaint(
                  size: Size(width, height),
                  painter: _ScrollbarPainter(controller, width),
                ),
              );
            },
          ),
        ),
      );
}

/// Where the thumb starts and how long it is.
(double, double) _thumb(
    ScrollController controller, double width, double height) {
  final ScrollPosition position = controller.position;
  final double track = math.max(0, height - 2 * width);
  if (!position.hasContentDimensions || !position.hasViewportDimension) {
    return (width, 0);
  }
  final double whole = position.viewportDimension + position.maxScrollExtent;
  if (whole <= 0) return (width, 0);
  final double length = math.min(
      track, math.max(17, track * position.viewportDimension / whole));
  final double done = position.maxScrollExtent <= 0
      ? 0
      : (position.pixels / position.maxScrollExtent).clamp(0, 1).toDouble();
  return (width + (track - length) * done, length);
}

class _ScrollbarPainter extends CustomPainter {
  _ScrollbarPainter(this.controller, this.width) : super(repaint: controller);

  final ScrollController controller;
  final double width;

  @override
  void paint(Canvas canvas, Size size) {
    if (!controller.hasClients) return;
    final Paint paint = Paint()..color = const Color(0xFFABB8C8);
    final double middle = size.width / 2;
    final double half = width >= 15 ? 4 : 3;
    void arrow(double y, double direction) {
      canvas.drawPath(
        Path()
          ..moveTo(middle - half, y - direction * half / 2)
          ..lineTo(middle + half, y - direction * half / 2)
          ..lineTo(middle, y + direction * half / 2)
          ..close(),
        paint,
      );
    }

    arrow(width / 2, -1);
    arrow(size.height - width / 2, 1);
    final (double top, double length) = _thumb(controller, width, size.height);
    canvas.drawRRect(
      RRect.fromRectAndRadius(
          Rect.fromLTWH(middle - half, top, half * 2, length),
          Radius.circular(half)),
      paint,
    );
  }

  @override
  bool shouldRepaint(_ScrollbarPainter oldDelegate) => true;
}
