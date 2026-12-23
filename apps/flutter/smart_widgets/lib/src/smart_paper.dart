// Print templates: a page drawn on paper instead of on the screen (web
// printTemplate.ts, printTemplateFlow.ts, printPaper.ts). It is drawn out
// of sight at its designed size, its lists take the height of their rows,
// and what comes out is a picture for the printer, the print window or a
// PDF. No app or page is named here.
import 'dart:async';
import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/rendering.dart';
import 'package:flutter/widgets.dart';

import 'smart_page_session.dart';
import 'smart_render_helpers.dart';

/// Templates up to this designed width (CSS px) are receipts on a roll.
const double smartRollWidth = 400;

/// Around everything drawn on paper; buttons do not print.
class SmartPaperScope extends InheritedWidget {
  const SmartPaperScope({super.key, required this.sheet, required super.child});

  final SmartPaperSheet sheet;

  static SmartPaperSheet? of(BuildContext context) =>
      context.getInheritedWidgetOfExactType<SmartPaperScope>()?.sheet;

  static bool isPaper(BuildContext context) => of(context) != null;

  @override
  bool updateShouldNotify(SmartPaperScope oldWidget) => false;
}

/// How far one component moves and grows on paper.
class SmartPaperBox {
  const SmartPaperBox(this.top, this.height, [this.change = 0]);
  final double top;
  final double height;

  /// How much taller (or shorter) its longest list must be.
  final double change;
}

/// New places: a list takes the height of its rows, and everything that
/// starts at or below its authored bottom moves with it.
List<SmartPaperBox> smartPaperFlow(List<SmartPaperBox> boxes) {
  final List<int> order = List<int>.generate(boxes.length, (int i) => i)
    ..sort((int a, int b) {
      final int byTop = boxes[a].top.compareTo(boxes[b].top);
      return byTop != 0 ? byTop : a.compareTo(b);
    });
  final List<double> tops =
      boxes.map((SmartPaperBox box) => box.top).toList();
  final List<double> heights =
      boxes.map((SmartPaperBox box) => box.height).toList();
  for (final int index in order) {
    final SmartPaperBox box = boxes[index];
    if (box.change == 0) continue;
    heights[index] = math.max(24, box.height + box.change);
    final double moved = heights[index] - box.height;
    for (int other = 0; other < boxes.length; other++) {
      if (other != index && boxes[other].top >= box.top + box.height - 1) {
        tops[other] += moved;
      }
    }
  }
  return <SmartPaperBox>[
    for (int index = 0; index < boxes.length; index++)
      SmartPaperBox(tops[index], heights[index]),
  ];
}

/// The page ends just under its lowest component.
double smartPaperHeight(Iterable<SmartPaperBox> boxes) =>
    (boxes.fold<double>(
                0,
                (double most, SmartPaperBox box) =>
                    math.max(most, box.top + box.height)) +
            20)
        .ceilToDouble();

/// The page of a print template.
class SmartPaperCanvas extends StatefulWidget {
  const SmartPaperCanvas({
    super.key,
    required this.canvasWidth,
    required this.canvasHeight,
    required this.session,
    this.canvasFillColor,
    this.children = const <Widget>[],
  });

  final double canvasWidth;
  final double canvasHeight;
  final SmartPageSession session;
  final String? canvasFillColor;

  /// Positioned widgets, in drawing order.
  final List<Widget> children;

  @override
  State<SmartPaperCanvas> createState() => _SmartPaperCanvasState();
}

class _SmartPaperCanvasState extends State<SmartPaperCanvas> {
  final Map<int, GlobalKey> _keys = <int, GlobalKey>{};
  // The height each list had at its designed place.
  final Map<ScrollableState, double> _authored = <ScrollableState, double>{};
  List<SmartPaperBox>? _placed;

  List<SmartPaperBox> get _boxes => <SmartPaperBox>[
        for (final Widget child in widget.children)
          child is Positioned
              ? SmartPaperBox(child.top ?? 0, child.height ?? 0)
              : const SmartPaperBox(0, 0),
      ];

  double get height => smartPaperHeight(_placed ?? _boxes);

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    SmartPaperScope.of(context)?._canvas = this;
  }

  static double? _content(RenderObject viewport) {
    if (viewport is RenderViewportBase) {
      double total = 0;
      viewport.visitChildren((RenderObject child) {
        if (child is RenderSliver) total += child.geometry?.scrollExtent ?? 0;
      });
      return total;
    }
    if (viewport is RenderObjectWithChildMixin<RenderBox>) {
      final RenderBox? child = viewport.child;
      return child != null && child.hasSize ? child.size.height : 0;
    }
    return null;
  }

  double? _changeOf(StatefulElement element, ScrollableState list, double grown) {
    RenderObject? viewport;
    void look(RenderObject object) {
      if (viewport != null) return;
      if (object is RenderAbstractViewport) {
        viewport = object;
        return;
      }
      object.visitChildren(look);
    }

    final RenderObject? root = element.renderObject;
    if (root != null) look(root);
    final RenderObject? found = viewport;
    if (found is! RenderBox || !found.hasSize) return null;
    final double high = found.size.height;
    final double shown = _authored.putIfAbsent(list, () => high - grown);
    if (shown < 8) return null;
    final double? content = _content(found);
    return content == null ? null : content - shown;
  }

  double _change(int index, double grown) {
    final BuildContext? box = _keys[index]?.currentContext;
    if (box is! Element) return 0;
    double? change;
    void visit(Element element) {
      if (element is StatefulElement) {
        final State<StatefulWidget> state = element.state;
        if (state is ScrollableState &&
            axisDirectionToAxis(state.axisDirection) == Axis.vertical) {
          final double? own = _changeOf(element, state, grown);
          if (own != null) change = math.max(change ?? own, own);
        }
      }
      element.visitChildren(visit);
    }

    visit(box);
    return change ?? 0;
  }

  /// Fits the page to its rows. True when nothing moved any more.
  bool settle() {
    if (!mounted) return false;
    final List<SmartPaperBox> authored = _boxes;
    final List<SmartPaperBox> now = _placed ?? authored;
    final List<SmartPaperBox> next = smartPaperFlow(<SmartPaperBox>[
      for (int index = 0; index < authored.length; index++)
        SmartPaperBox(
          authored[index].top,
          authored[index].height,
          _change(index, now[index].height - authored[index].height),
        ),
    ]);
    bool same = true;
    for (int index = 0; index < next.length; index++) {
      same = same &&
          (next[index].top - now[index].top).abs() < 0.5 &&
          (next[index].height - now[index].height).abs() < 0.5;
    }
    if (!same) setState(() => _placed = next);
    return same;
  }

  @override
  Widget build(BuildContext context) {
    final List<SmartPaperBox>? placed = _placed;
    return SizedBox(
      width: widget.canvasWidth,
      height: height,
      child: ColoredBox(
        color: smartColor(widget.canvasFillColor) ?? const Color(0xFFFFFFFF),
        child: Stack(
          clipBehavior: Clip.hardEdge,
          children: <Widget>[
            for (int index = 0; index < widget.children.length; index++)
              if (widget.children[index] case final Positioned box)
                Positioned(
                  left: box.left,
                  right: box.right,
                  width: box.width,
                  top: placed?[index].top ?? box.top,
                  bottom: box.bottom,
                  height: box.height == null
                      ? null
                      : placed?[index].height ?? box.height,
                  child: KeyedSubtree(
                    key: _keys.putIfAbsent(index, GlobalKey.new),
                    child: box.child,
                  ),
                )
              else
                widget.children[index],
          ],
        ),
      ),
    );
  }
}

class _PaperBoundary extends SingleChildRenderObjectWidget {
  const _PaperBoundary({super.key, super.child});

  @override
  RenderObject createRenderObject(BuildContext context) =>
      _RenderPaperBoundary();
}

class _RenderPaperBoundary extends RenderRepaintBoundary {
  Future<ui.Image> picture(Rect part, double ratio) =>
      (layer! as OffsetLayer).toImage(part, pixelRatio: ratio);
}

/// One picture of the paper: PNG, base64 is up to who sends it.
class SmartPaperPicture {
  const SmartPaperPicture(this.png, this.height);
  final Uint8List png;

  /// In CSS pixels.
  final double height;
}

/// Black and white dots for a receipt printer, 1 = black.
class SmartPaperDots {
  const SmartPaperDots(this.bits, this.width, this.rows);
  final Uint8List bits;
  final int width;
  final int rows;
  int get rowBytes => (width + 7) ~/ 8;
}

/// A drawn print template.
class SmartPaperSheet {
  _SmartPaperCanvasState? _canvas;
  final GlobalKey _boundary = GlobalKey();

  double get width => _canvas!.widget.canvasWidth;
  double get fullHeight => _canvas!.height;
  bool get roll => width.round() <= smartRollWidth;

  /// A roll is one page as long as the receipt; other paper keeps its
  /// designed height and runs onto more pages.
  double get pageHeight =>
      roll ? fullHeight : _canvas!.widget.canvasHeight.roundToDouble();

  int get pages =>
      roll ? 1 : math.max(1, ((fullHeight - 0.5) / pageHeight).ceil());

  _RenderPaperBoundary get _paper =>
      _boundary.currentContext!.findRenderObject()! as _RenderPaperBoundary;

  /// The whole paper from the top, one page after another. A long receipt
  /// comes in pieces: graphics cards cannot draw it at once.
  Future<List<SmartPaperPicture>> pictures({double ratio = 2}) async {
    if (pages > 100) {
      throw const SmartPageError('Print Template exceeds 100 pages');
    }
    final List<SmartPaperPicture> out = <SmartPaperPicture>[];
    final double end = pageHeight * pages;
    final double step = roll ? 1500 : pageHeight;
    for (double top = 0; top < end - 0.5; top += step) {
      final double height = math.min(step, end - top);
      final ui.Image image =
          await _paper.picture(Rect.fromLTWH(0, top, width, height), ratio);
      try {
        final ByteData? png =
            await image.toByteData(format: ui.ImageByteFormat.png);
        if (png == null) {
          throw const SmartPageError('Unable to capture receipt image');
        }
        out.add(SmartPaperPicture(png.buffer.asUint8List(), height));
      } finally {
        image.dispose();
      }
    }
    return out;
  }

  /// The receipt as printer dots, at the size it was designed.
  Future<SmartPaperDots> dots() async {
    final int across = smartPrinterDots(width);
    final double ratio = across / width;
    final int rowBytes = across ~/ 8;
    final int rows = (fullHeight * ratio).ceil();
    if (rows > 30000) {
      throw const SmartPageError('Print Template is too long to print');
    }
    final Uint8List bits = Uint8List(rowBytes * rows);
    const int step = 2000;
    for (int from = 0; from < rows; from += step) {
      final int count = math.min(step, rows - from);
      final ui.Image image = await _paper.picture(
          Rect.fromLTWH(0, from / ratio, width, count / ratio), ratio);
      try {
        final ByteData? pixels = await image.toByteData();
        if (pixels == null) {
          throw const SmartPageError('Unable to capture receipt image');
        }
        smartPaperBits(pixels.buffer.asUint8List(), image.width, image.height,
            bits, rowBytes, from, count);
      } finally {
        image.dispose();
      }
    }
    return SmartPaperDots(bits, across, rows);
  }
}

/// Printer dots for a designed width: 203 per inch, at most 576 (80 mm).
int smartPrinterDots(double width) {
  final int dots = (math.max(8.0, width) * 203 / 96).round();
  return math.min(576, (dots / 8).ceil() * 8);
}

/// Dark pixels print; see-through ones are paper.
void smartPaperBits(Uint8List rgba, int width, int height, Uint8List bits,
    int rowBytes, int firstRow, int rows) {
  final int across = math.min(width, rowBytes * 8);
  for (int y = 0; y < math.min(rows, height); y++) {
    for (int x = 0; x < across; x++) {
      final int at = (y * width + x) * 4;
      // Flutter's pixels are already multiplied by their alpha.
      final double light = 0.299 * rgba[at] +
          0.587 * rgba[at + 1] +
          0.114 * rgba[at + 2] +
          255 -
          rgba[at + 3];
      if (light < 160) {
        bits[(firstRow + y) * rowBytes + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }
}

/// Draws [page] out of sight, waits for its data and pictures, and gives
/// the finished paper to [use].
Future<T> drawSmartPaper<T>(
  BuildContext context, {
  required WidgetBuilder page,
  required Future<T> Function(SmartPaperSheet sheet) use,
  Duration patience = const Duration(seconds: 12),
}) async {
  final OverlayState? overlay =
      Navigator.of(context, rootNavigator: true).overlay;
  if (overlay == null) {
    throw const SmartPageError('This page has no print preview host');
  }
  final SmartPaperSheet sheet = SmartPaperSheet();
  final OverlayEntry entry = OverlayEntry(
    builder: (BuildContext context) => Positioned(
      left: -20000,
      top: 0,
      child: IgnorePointer(
        child: ExcludeSemantics(
          child: ExcludeFocus(
            child: SmartPaperScope(
              sheet: sheet,
              child: _PaperBoundary(
                key: sheet._boundary,
                child: DefaultTextStyle(
                  style: DefaultTextStyle.of(context)
                      .style
                      .copyWith(decoration: TextDecoration.none),
                  child: Builder(builder: page),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );
  overlay.insert(entry);
  const Duration beat = Duration(milliseconds: 50);
  try {
    int still = 0;
    for (Duration waited = Duration.zero; still < 4; waited += beat) {
      if (waited > patience) {
        throw const SmartPageError(
            'Print Template data did not finish loading');
      }
      await Future<void>.delayed(beat);
      final _SmartPaperCanvasState? canvas = sheet._canvas;
      if (canvas == null || !canvas.widget.session.quiet) continue;
      final String error = canvas.widget.session.loadError;
      if (error.isNotEmpty) throw SmartPageError(error);
      final bool pictures =
          PaintingBinding.instance.imageCache.pendingImageCount == 0 ||
              waited > patience * 0.5;
      still = canvas.settle() && pictures ? still + 1 : 0;
    }
    return await use(sheet);
  } finally {
    entry.remove();
  }
}
