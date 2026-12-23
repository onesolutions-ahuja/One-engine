// Hand-written rendering for Smart QR (`smart_qr`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_qr + smart/shared). The generator never overwrites this
// file; generated properties live in smart_qr.props.g.dart.

import 'dart:convert';
import 'dart:math' as math;

import 'package:flutter/widgets.dart';

import 'smart_binding.dart';
import 'smart_render_helpers.dart';
import 'smart_types.dart';

part 'smart_qr.props.g.dart';

/// Smart QR (`smart_qr`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_qr.props.g.dart; see README.md for the full API.
class SmartQr extends SmartQrProps {
  const SmartQr({
    super.key,
    super.binding,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.autoRecordScope,
    super.backgroundColor,
    super.borderColor,
    super.collectionFormula,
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
      builder: (BuildContext context, SmartBinding bound) =>
          smartBindingWrap(bound, _buildBound(bound)),
    );
  }

  Widget _buildBound(SmartBinding bound) {
    // Web text: the host-resolved Text Source formula (bound value /
    // displayText, or a field of the bound record/row). Unbound, a
    // literal Text Source is the text; a formula (=... / @Object.Field
    // with no record to read) has nothing to encode yet.
    final String text = _resolvedText(bound);
    final List<List<bool>>? matrix = _matrixFor(text);
    // Nothing to encode (or too long): hidden at runtime, like the web
    // (the "QR: set Text Source" hint is builder-only).
    if (matrix == null) return const SizedBox.shrink();
    final Color dark = smartColor(labelColor) ?? const Color(0xFF1D1D1F);
    // Web light colour is backgroundColor, else white. The generated
    // default backgroundColor is the generic inherited text colour
    // (#1d1d1f, smartDefault for a colour with no kind rule), which the
    // web renderer never sees for an unset QR (its fallback is white),
    // so that exact value reads as unset here: a dark-on-dark code
    // would not scan.
    final Color light =
        backgroundColor.isEmpty || backgroundColor.toLowerCase() == '#1d1d1f'
            ? const Color(0xFFFFFFFF)
            : smartFill(backgroundColor).color ?? const Color(0xFFFFFFFF);
    final String caption = label ?? '';
    final Color? border = smartColor(borderColor);
    // Web borderRadius is the raw saved radius: unset is square.
    final double cornerRadius =
        smartNumberIsTyped(radius) ? smartNumber(radius, 0, maximum: 600) : 0;
    final double captionSize = headerTextSize == null
        ? 13
        : smartNumber(headerTextSize, 13, minimum: 8, maximum: 96);
    return Semantics(
      image: true,
      label: caption.isNotEmpty ? caption : 'QR code',
      child: ExcludeSemantics(
        child: DecoratedBox(
          decoration: SmartDecoration(
            color: light,
            border: border == null ? null : Border.all(color: border),
            borderRadius: BorderRadius.circular(cornerRadius),
            boxShadow: smartShadow(shadow),
          ),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(cornerRadius),
            child: Padding(
              // Web .smart-qr: padding 8, gap 6, centred column.
              padding: const EdgeInsets.all(8),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Expanded(
                    child: LayoutBuilder(
                      builder:
                          (BuildContext context, BoxConstraints constraints) {
                        final double side = math.min(
                            constraints.hasBoundedWidth
                                ? constraints.maxWidth
                                : 220,
                            constraints.hasBoundedHeight
                                ? constraints.maxHeight
                                : 220);
                        return Center(
                          child: SizedBox(
                            width: side,
                            height: side,
                            child: CustomPaint(
                              painter: _SmartQrPainter(matrix, dark, light),
                            ),
                          ),
                        );
                      },
                    ),
                  ),
                  if (caption.isNotEmpty) ...[
                    const SizedBox(height: 6),
                    SmartText(
                      caption,
                      textAlign: TextAlign.center,
                      style: smartTextStyle(
                        fontSize: captionSize,
                        color: smartColor(headerTextColor) ?? dark,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  String _resolvedText(SmartBinding bound) {
    final String? boundText = smartBindingText(bound);
    if (boundText != null) return boundText;
    final Map<String, Object?>? row = bound.record ??
        (bound.rows != null && bound.rows!.isNotEmpty
            ? bound.rows!.first
            : null);
    final String source = textSource.trim();
    final RegExpMatch? field =
        RegExp(r'^=?\s*@((?:[A-Za-z][A-Za-z0-9_]*\.)*[A-Za-z][A-Za-z0-9_]*)$')
            .firstMatch(source);
    if (field != null) {
      if (row == null) return '';
      final String path = field.group(1)!;
      final Object? mentions = row['__mentionValues'];
      if (mentions is Map && mentions['@$path'] != null) {
        return mentions['@$path'].toString();
      }
      final Object? value = row[path.split('.').last];
      return value?.toString() ?? '';
    }
    // A formula the host has not resolved encodes nothing yet.
    if (source.startsWith('=') || source.contains('@')) return '';
    return textSource;
  }

  // Small cache like the web: re-renders with the same value never
  // re-encode.
  static final Map<String, List<List<bool>>?> _cache =
      <String, List<List<bool>>?>{};

  static List<List<bool>>? _matrixFor(String text) {
    if (text.isEmpty) return null;
    if (_cache.containsKey(text)) return _cache[text];
    List<List<bool>>? matrix;
    try {
      matrix = smartQrMatrix(text);
    } on ArgumentError {
      matrix = null;
    }
    if (_cache.length > 20) _cache.clear();
    _cache[text] = matrix;
    return matrix;
  }
}

/// Paints the module matrix with the web quiet zone of 4 modules,
/// crisp edges (no anti-aliasing), dark on light.
class _SmartQrPainter extends CustomPainter {
  const _SmartQrPainter(this.matrix, this.dark, this.light);

  final List<List<bool>> matrix;
  final Color dark;
  final Color light;

  @override
  void paint(Canvas canvas, Size size) {
    final int modules = matrix.length;
    final int view = modules + 8;
    final double cell = size.width / view;
    canvas.drawRect(
        Offset.zero & size,
        Paint()
          ..color = light
          ..isAntiAlias = false);
    final Paint paint = Paint()
      ..color = dark
      ..isAntiAlias = false;
    for (int y = 0; y < modules; y++) {
      for (int x = 0; x < modules; x++) {
        if (matrix[y][x]) {
          canvas.drawRect(
            Rect.fromLTWH((x + 4) * cell, (y + 4) * cell, cell, cell),
            paint,
          );
        }
      }
    }
  }

  @override
  bool shouldRepaint(_SmartQrPainter oldDelegate) =>
      oldDelegate.matrix != matrix ||
      oldDelegate.dark != dark ||
      oldDelegate.light != light;
}

/// QR encoder, a line-for-line port of the web qrEncode.mjs
/// (ISO/IEC 18004): byte mode, error correction M, versions 1-40,
/// automatic mask. Returns a square matrix, true = dark module.
/// Throws [ArgumentError] when the text is too long for version 40-M.
List<List<bool>> smartQrMatrix(String text) {
  const List<int> eccPerBlockM = <int>[
    -1,
    10,
    16,
    26,
    18,
    24,
    16,
    18,
    22,
    22,
    26,
    30,
    22,
    22,
    24,
    24,
    28,
    28,
    26,
    26,
    26,
    26,
    28,
    28,
    28,
    28,
    28,
    28,
    28,
    28,
    28,
    28,
    28,
    28,
    28,
    28,
    28,
    28,
    28,
    28,
    28
  ];
  const List<int> blocksM = <int>[
    -1,
    1,
    1,
    1,
    2,
    2,
    4,
    4,
    4,
    5,
    5,
    5,
    8,
    9,
    9,
    10,
    10,
    11,
    13,
    14,
    16,
    17,
    17,
    18,
    20,
    21,
    23,
    25,
    26,
    28,
    29,
    31,
    33,
    35,
    37,
    38,
    40,
    43,
    45,
    47,
    49
  ];

  int rawModules(int version) {
    int result = (16 * version + 128) * version + 64;
    if (version >= 2) {
      final int align = version ~/ 7 + 2;
      result -= (25 * align - 10) * align - 55;
      if (version >= 7) result -= 36;
    }
    return result;
  }

  int dataCodewords(int version) =>
      rawModules(version) ~/ 8 - eccPerBlockM[version] * blocksM[version];

  int multiply(int x, int y) {
    int z = 0;
    for (int i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >> 7) * 0x11d);
      z ^= ((y >> i) & 1) * x;
    }
    return z & 0xff;
  }

  List<int> divisor(int degree) {
    final List<int> result = List<int>.filled(degree, 0);
    result[degree - 1] = 1;
    int root = 1;
    for (int i = 0; i < degree; i++) {
      for (int j = 0; j < degree; j++) {
        result[j] = multiply(result[j], root);
        if (j + 1 < degree) result[j] ^= result[j + 1];
      }
      root = multiply(root, 0x02);
    }
    return result;
  }

  List<int> remainder(List<int> data, List<int> div) {
    final List<int> result = List<int>.generate(div.length, (_) => 0);
    for (final int byte in data) {
      final int factor = byte ^ result.removeAt(0);
      result.add(0);
      for (int i = 0; i < div.length; i++) {
        result[i] ^= multiply(div[i], factor);
      }
    }
    return result;
  }

  final List<int> bytes = utf8.encode(text);
  int version = 1;
  for (; version <= 40; version++) {
    final int countBits = version <= 9 ? 8 : 16;
    if (4 + countBits + bytes.length * 8 <= dataCodewords(version) * 8) {
      break;
    }
  }
  if (version > 40) {
    throw ArgumentError('Text is too long for a QR code');
  }
  final int capacity = dataCodewords(version) * 8;
  final List<int> bits = <int>[];
  void push(int value, int length) {
    for (int i = length - 1; i >= 0; i--) {
      bits.add((value >> i) & 1);
    }
  }

  push(4, 4);
  push(bytes.length, version <= 9 ? 8 : 16);
  for (final int byte in bytes) {
    push(byte, 8);
  }
  push(0, math.min(4, capacity - bits.length));
  push(0, (8 - bits.length % 8) % 8);
  for (int pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) {
    push(pad, 8);
  }
  final List<int> data = <int>[];
  for (int i = 0; i < bits.length; i += 8) {
    int codeword = 0;
    for (int j = 0; j < 8; j++) {
      codeword = codeword << 1 | bits[i + j];
    }
    data.add(codeword);
  }
  // Split into blocks, add Reed-Solomon codewords, interleave.
  final int blocks = blocksM[version];
  final int eccLength = eccPerBlockM[version];
  final int raw = rawModules(version) ~/ 8;
  final int shortBlocks = blocks - raw % blocks;
  final int shortLength = raw ~/ blocks;
  final List<int> div = divisor(eccLength);
  final List<List<int>> all = <List<int>>[];
  int offset = 0;
  for (int i = 0; i < blocks; i++) {
    final int blockLength = shortLength - eccLength + (i < shortBlocks ? 0 : 1);
    final List<int> block = data.sublist(offset, offset + blockLength);
    offset += block.length;
    final List<int> ecc = remainder(block, div);
    if (i < shortBlocks) block.add(0);
    all.add(<int>[...block, ...ecc]);
  }
  final List<int> codewords = <int>[];
  for (int i = 0; i < all[0].length; i++) {
    for (int j = 0; j < all.length; j++) {
      if (i != shortLength - eccLength || j >= shortBlocks) {
        codewords.add(all[j][i]);
      }
    }
  }
  final int size = version * 4 + 17;
  final List<List<bool>> modules =
      List<List<bool>>.generate(size, (_) => List<bool>.filled(size, false));
  final List<List<bool>> fixed =
      List<List<bool>>.generate(size, (_) => List<bool>.filled(size, false));
  void setModule(int x, int y, bool dark) {
    modules[y][x] = dark;
    fixed[y][x] = true;
  }

  for (int i = 0; i < size; i++) {
    setModule(6, i, i % 2 == 0);
    setModule(i, 6, i % 2 == 0);
  }
  void finder(int cx, int cy) {
    for (int dy = -4; dy <= 4; dy++) {
      for (int dx = -4; dx <= 4; dx++) {
        final int x = cx + dx;
        final int y = cy + dy;
        final int dist = math.max(dx.abs(), dy.abs());
        if (x >= 0 && x < size && y >= 0 && y < size) {
          setModule(x, y, dist != 2 && dist != 4);
        }
      }
    }
  }

  finder(3, 3);
  finder(size - 4, 3);
  finder(3, size - 4);
  final List<int> align = <int>[];
  if (version > 1) {
    final int count = version ~/ 7 + 2;
    final int step =
        version == 32 ? 26 : ((version * 4 + 4) / (count * 2 - 2)).ceil() * 2;
    align.add(6);
    for (int pos = size - 7; align.length < count; pos -= step) {
      align.insert(1, pos);
    }
  }
  for (int i = 0; i < align.length; i++) {
    for (int j = 0; j < align.length; j++) {
      if ((i == 0 && j == 0) ||
          (i == 0 && j == align.length - 1) ||
          (i == align.length - 1 && j == 0)) {
        continue;
      }
      for (int dy = -2; dy <= 2; dy++) {
        for (int dx = -2; dx <= 2; dx++) {
          setModule(
              align[i] + dx, align[j] + dy, math.max(dx.abs(), dy.abs()) != 1);
        }
      }
    }
  }
  bool bit(int value, int i) => ((value >> i) & 1) != 0;
  void format(int mask) {
    // Error correction M is format value 0.
    final int value = mask;
    int rem = value;
    for (int i = 0; i < 10; i++) {
      rem = (rem << 1) ^ ((rem >> 9) * 0x537);
    }
    final int out = (value << 10 | rem) ^ 0x5412;
    for (int i = 0; i <= 5; i++) {
      setModule(8, i, bit(out, i));
    }
    setModule(8, 7, bit(out, 6));
    setModule(8, 8, bit(out, 7));
    setModule(7, 8, bit(out, 8));
    for (int i = 9; i < 15; i++) {
      setModule(14 - i, 8, bit(out, i));
    }
    for (int i = 0; i < 8; i++) {
      setModule(size - 1 - i, 8, bit(out, i));
    }
    for (int i = 8; i < 15; i++) {
      setModule(8, size - 15 + i, bit(out, i));
    }
    setModule(8, size - 8, true);
  }

  format(0);
  if (version >= 7) {
    int rem = version;
    for (int i = 0; i < 12; i++) {
      rem = (rem << 1) ^ ((rem >> 11) * 0x1f25);
    }
    final int out = version << 12 | rem;
    for (int i = 0; i < 18; i++) {
      final int a = size - 11 + i % 3;
      final int b = i ~/ 3;
      setModule(a, b, bit(out, i));
      setModule(b, a, bit(out, i));
    }
  }
  int index = 0;
  for (int right = size - 1; right >= 1; right -= 2) {
    if (right == 6) right = 5;
    for (int vert = 0; vert < size; vert++) {
      for (int j = 0; j < 2; j++) {
        final int x = right - j;
        final bool upward = ((right + 1) & 2) == 0;
        final int y = upward ? size - 1 - vert : vert;
        if (!fixed[y][x] && index < codewords.length * 8) {
          modules[y][x] = bit(codewords[index >> 3], 7 - (index & 7));
          index++;
        }
      }
    }
  }
  final List<bool Function(int x, int y)> masks = <bool Function(int x, int y)>[
    (int x, int y) => (x + y) % 2 == 0,
    (int x, int y) => y % 2 == 0,
    (int x, int y) => x % 3 == 0,
    (int x, int y) => (x + y) % 3 == 0,
    (int x, int y) => (x ~/ 3 + y ~/ 2) % 2 == 0,
    (int x, int y) => x * y % 2 + x * y % 3 == 0,
    (int x, int y) => (x * y % 2 + x * y % 3) % 2 == 0,
    (int x, int y) => ((x + y) % 2 + x * y % 3) % 2 == 0,
  ];
  void apply(int mask) {
    for (int y = 0; y < size; y++) {
      for (int x = 0; x < size; x++) {
        if (!fixed[y][x] && masks[mask](x, y)) {
          modules[y][x] = !modules[y][x];
        }
      }
    }
  }

  int penalty() {
    int score = 0;
    int dark = 0;
    for (int a = 0; a < size; a++) {
      int rowRun = 1;
      int colRun = 1;
      for (int b = 0; b < size; b++) {
        if (modules[a][b]) dark++;
        if (b > 0) {
          if (modules[a][b] == modules[a][b - 1]) {
            rowRun++;
            if (rowRun == 5) {
              score += 3;
            } else if (rowRun > 5) {
              score++;
            }
          } else {
            rowRun = 1;
          }
          if (modules[b][a] == modules[b - 1][a]) {
            colRun++;
            if (colRun == 5) {
              score += 3;
            } else if (colRun > 5) {
              score++;
            }
          } else {
            colRun = 1;
          }
        }
        if (a > 0 && b > 0) {
          final bool cell = modules[a][b];
          if (cell == modules[a - 1][b] &&
              cell == modules[a][b - 1] &&
              cell == modules[a - 1][b - 1]) {
            score += 3;
          }
        }
      }
    }
    return score + ((dark * 20 - size * size * 10).abs() ~/ (size * size)) * 10;
  }

  int best = 0;
  // Not 1 << 62: that is 0 in a browser, and no pattern would ever win.
  int lowest = 0x3FFFFFFF;
  for (int mask = 0; mask < 8; mask++) {
    apply(mask);
    format(mask);
    final int score = penalty();
    if (score < lowest) {
      lowest = score;
      best = mask;
    }
    apply(mask);
  }
  apply(best);
  format(best);
  return modules;
}
