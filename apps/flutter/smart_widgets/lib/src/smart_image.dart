// Hand-written rendering for Smart Image (`smart_image`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_image + smart/shared). The generator never overwrites this
// file; generated properties live in smart_image.props.g.dart.

import 'dart:convert';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:flutter/widgets.dart';

import 'smart_assets.dart';
import 'smart_binding.dart';
import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_types.dart';

part 'smart_image.props.g.dart';

/// Smart Image (`smart_image`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// Tenant asset: images and site-relative paths resolve against the
/// host SmartAssetsScope base (smart_assets.dart); http(s)/data:
/// load as-is, unresolvable draws the exact web no-image stripes.
/// Image upload uses the binding onUploadImage host callback; with
/// none, taps forward to binding.onTap. Description /
/// value / card-button / footer / supporting parts are grid-only on
/// the web (renderDetails is grid && !idCard), so a standalone image
/// does not draw them, exactly like the web.
/// in smart_image.props.g.dart; see README.md for the full API.
class SmartImage extends SmartImageProps {
  const SmartImage({
    super.key,
    super.binding,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.borderWidth,
    super.opacity,
    super.padding,
    super.allowImageUpload,
    super.autoRecordScope,
    super.backgroundColor,
    super.badgeAlignment,
    super.badgeBodyColor,
    super.badgeBold,
    super.badgeBorderColor,
    super.badgeHeight,
    super.badgeOffsetX,
    super.badgeOffsetY,
    super.badgeRadius,
    super.badgeShadow,
    super.badgeText,
    super.badgeTextAlignment,
    super.badgeTextColor,
    super.badgeTextSize,
    super.badgeVisible,
    super.badgeWidth,
    super.badgeWrapText,
    super.borderColor,
    super.cardButtonBorderColor,
    super.cardButtonFill,
    super.cardButtonShape,
    super.cardButtonText,
    super.cardButtonTextColor,
    super.cardButtonTextSize,
    super.cardDescription,
    super.cardValue,
    super.collectionFormula,
    super.contextApiName,
    super.defaultValueColor,
    super.footerAlignment,
    super.footerBackgroundColor,
    super.footerBold,
    super.footerBorderColor,
    super.footerHeight,
    super.footerRadius,
    super.footerShadow,
    super.footerTextColor,
    super.footerTextSize,
    super.footerWidth,
    super.footerWrapText,
    super.gap,
    super.gridBackgroundColor,
    super.gridBorderColor,
    super.gridRadius,
    super.gridShadow,
    super.headerAlignment,
    super.headerBodyColor,
    super.headerBold,
    super.headerBorderColor,
    super.headerBoxHeight,
    super.headerBoxWidth,
    super.headerShadow,
    super.headerTextColor,
    super.headerTextSize,
    super.headerWrapText,
    super.height,
    super.imageBackgroundColor,
    super.imageBorderColor,
    super.imageFill,
    super.imageHeight,
    super.imagePlacement,
    super.imageRadius,
    super.imageShadow,
    super.imageSource,
    super.imageSourceMode,
    super.imageWidth,
    super.itemDisabledWhen,
    super.labelAlignment,
    super.labelColor,
    super.objectApiName,
    super.objectApiName2,
    super.objectApiName3,
    super.pageIcon,
    super.radius,
    super.selectedCardColor,
    super.selectionMode,
    super.shadow,
    super.shapeId,
    super.supportingAlignment,
    super.supportingBackgroundColor,
    super.supportingBold,
    super.supportingBorderColor,
    super.supportingBoxHeight,
    super.supportingBoxWidth,
    super.supportingRadius,
    super.supportingShadow,
    super.supportingTextColor,
    super.supportingTextSize,
    super.supportingWrapText,
    super.textSize,
    super.textSource,
    super.visualStyle,
    super.width,
    super.wrapText,
    super.onChange,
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
    // Web image record: with a field source, the first of the first 20
    // rows that has an image; else the bound record / first row.
    Map<String, Object?>? row = bound.record ??
        (bound.rows != null && bound.rows!.isNotEmpty
            ? bound.rows!.first
            : null);
    if ((imageSourceMode == 'field' || imageSource.startsWith('@')) &&
        bound.rows != null) {
      for (final Map<String, Object?>? candidate in bound.rows!.take(20)) {
        if (candidate != null && _resolve(imageSource, candidate).isNotEmpty) {
          row = candidate;
          break;
        }
      }
    }
    final String? boundValue = bound.value?.toString();
    final bool boundValueIsImage =
        boundValue != null && _isImageSource(boundValue);
    final String image =
        boundValueIsImage ? boundValue : _resolve(imageSource, row);
    final bool formulaError = bound.error != null && bound.error!.isNotEmpty;
    String header = bound.displayText ??
        (boundValue != null && !boundValueIsImage ? boundValue : null) ??
        (textSource.isNotEmpty ? _resolve(textSource, row) : label ?? '');
    if (header.isEmpty && formulaError) header = 'FORMULAERROR';
    final String badge = _resolve(badgeText, row);
    final bool horizontal =
        imagePlacement == 'left' || imagePlacement == 'right';
    final bool imageAfter =
        imagePlacement == 'right' || imagePlacement == 'bottom';
    final double cardRadius = smartNumber(radius, 12);
    final double imageCorner = imageRadius == null
        ? cardRadius
        : smartNumber(imageRadius, 0, maximum: 600);
    final Color? imageBorder = smartColor(imageBorderColor ?? borderColor);
    final Widget photo = _SmartPicture(
      source: image,
      alt: header,
      fit: switch (imageFill) {
        'fit' => BoxFit.contain,
        'stretch' => BoxFit.fill,
        _ => BoxFit.cover,
      },
      border: imageBorder,
      cornerRadius: imageCorner,
      // Page appearance (image target, img only): borderWidth,
      // opacity and padding inset; caption/badge/placeholder keep
      // their own styling exactly like the web selectors.
      borderWidth: smartAppearanceNumber(borderWidth, 0, 24),
      opacity: smartAppearanceOpacity(opacity),
      padding: smartAppearanceNumber(padding, 0, 128),
    );
    // Web image box shadow: outside the picture, square unless the image
    // radius is set.
    final Widget picture = smartShadow(imageShadow) == null
        ? photo
        : _SmartOuterShadow(
            shadows: smartShadow(imageShadow),
            radius: imageRadius == null
                ? 0
                : smartNumber(imageRadius, 0, maximum: 600),
            child: photo);
    final Widget? headerNode =
        header.isNotEmpty ? _header(header, formulaError) : null;
    final Widget body;
    if (horizontal) {
      body = LayoutBuilder(
        builder: (BuildContext context, BoxConstraints constraints) {
          final double available =
              constraints.hasBoundedWidth ? constraints.maxWidth : 320;
          // Web: typed image width is the flex basis (leaving 96px for
          // the caption), untyped is a 50/50 split.
          final double imageWidthPx = smartNumberIsTyped(imageWidth)
              ? math.min(smartNumber(imageWidth, 0, maximum: 1200),
                  headerNode == null ? available : math.max(0, available - 96))
              : available / 2;
          final Widget imageBox = SizedBox(width: imageWidthPx, child: picture);
          return Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: imageAfter
                ? [
                    if (headerNode != null) Expanded(child: headerNode),
                    imageBox,
                  ]
                : [
                    imageBox,
                    if (headerNode != null) Expanded(child: headerNode),
                  ],
          );
        },
      );
    } else {
      final bool typedHeight = smartNumberIsTyped(imageHeight);
      // Web image area is flex 0 1 <imageHeight>px with minHeight 0:
      // the typed height is a shrinkable basis, so a short frame
      // (customer_display Custom variant) shrinks the picture to
      // leave room for the caption instead of overflowing.
      final Widget imageBox = headerNode == null
          ? Expanded(child: picture)
          : typedHeight
              ? Flexible(
                  child: ConstrainedBox(
                    constraints: BoxConstraints(
                        maxHeight:
                            smartNumber(imageHeight, 220, maximum: 1200)),
                    child: SizedBox(
                        height:
                            smartNumber(imageHeight, 220, maximum: 1200),
                        child: picture),
                  ),
                )
              : Expanded(child: picture);
      body = Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: imageAfter
            ? [if (headerNode != null) headerNode, imageBox]
            : [imageBox, if (headerNode != null) headerNode],
      );
    }
    final fill = smartFill(imageBackgroundColor ?? backgroundColor);
    Widget card = DecoratedBox(
      decoration: BoxDecoration(
        color: fill.color,
        gradient: fill.gradient,
        borderRadius: BorderRadius.circular(cardRadius),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(cardRadius),
        child: Stack(
          children: [
            Positioned.fill(child: body),
            if (badge.isNotEmpty) _badge(badge),
            if (bound.working == true)
              const Center(
                child: SizedBox(
                  width: 36,
                  height: 36,
                  child: SmartIconGlyph(
                      iconId: 'spinner', color: Color(0xFF007AFF)),
                ),
              ),
            if (allowImageUpload)
              Positioned(
                top: 8,
                right: 8,
                child: _SmartImageUploadButtons(
                  image: image,
                  bound: bound,
                  onChange: onChange,
                ),
              ),
          ],
        ),
      ),
    );
    card = _SmartOuterShadow(
        shadows: smartShadow(shadow), radius: cardRadius, child: card);
    if (bound.disabled == true) {
      card = Opacity(opacity: 0.5, child: card);
    }
    if (bound.onTap != null) {
      card = MouseRegion(
        cursor: bound.disabled == true
            ? SystemMouseCursors.forbidden
            : SystemMouseCursors.click,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: bound.disabled == true
              ? null
              : () => bound.onTap!.call(bound.record ?? bound.value),
          child: card,
        ),
      );
    }
    return Semantics(
      container: true,
      explicitChildNodes: true,
      button: bound.onTap != null ? true : null,
      enabled: bound.disabled == true ? false : null,
      label: header.isNotEmpty ? header : null,
      child: card,
    );
  }

  Widget _header(String header, bool formulaError) {
    // Web single-image caption alignment: labelAlignment wins, else
    // headerAlignment. The generated labelAlignment default (left) is
    // dropped by the web before drawing when unset, so a picked
    // headerAlignment still applies under the default.
    final String alignment = labelAlignment != 'left'
        ? labelAlignment
        : (headerAlignment ?? labelAlignment);
    final double fontSize = headerTextSize == null
        ? smartNumber(textSize, 16, minimum: 8)
        : smartNumber(headerTextSize, 16, minimum: 8, maximum: 96);
    final fill = smartFill(headerBodyColor);
    final Color? border = smartColor(headerBorderColor);
    final bool wrap = headerWrapText ?? wrapText;
    Widget node = DecoratedBox(
      decoration: BoxDecoration(
        color: fill.color,
        gradient: fill.gradient,
        border: border == null ? null : Border.all(color: border),
        boxShadow: smartShadow(headerShadow),
      ),
      child: Padding(
        // Web card caption padding 4px 10px, min height 44.
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
        child: Align(
          alignment: switch (alignment) {
            'center' => Alignment.center,
            'right' => Alignment.centerRight,
            _ => Alignment.centerLeft,
          },
          child: Text(
            header,
            textAlign: smartTextAlign(alignment),
            softWrap: wrap,
            maxLines: wrap ? null : 1,
            overflow: TextOverflow.clip,
            style: smartTextStyle(tight: true, 
              fontSize: fontSize,
              color: formulaError
                  ? const Color(0xFFDC2626)
                  : smartColor(headerTextColor ?? labelColor) ??
                      smartColor(defaultValueColor) ??
                      const Color(0xFF1D1D1F),
              fontWeight: headerBold ? FontWeight.w700 : FontWeight.w400,
            ),
          ),
        ),
      ),
    );
    final double boxHeight = smartNumberIsTyped(headerBoxHeight)
        ? smartNumber(headerBoxHeight, 44, maximum: 1200)
        : 44;
    node = ConstrainedBox(
      constraints: BoxConstraints(minHeight: boxHeight),
      child: node,
    );
    if (smartNumberIsTyped(headerBoxWidth)) {
      node = Align(
        alignment: Alignment.centerLeft,
        child: SizedBox(
          width: smartNumber(headerBoxWidth, 0, maximum: 1200),
          child: node,
        ),
      );
    }
    return node;
  }

  Widget _badge(String badge) {
    final fill = smartFill(badgeBodyColor);
    final Color? border = smartColor(badgeBorderColor);
    final Widget node = smartPartOffset(
        badgeOffsetX,
        badgeOffsetY,
        DecoratedBox(
          decoration: BoxDecoration(
            color: fill.color ?? const Color(0xFF007AFF),
            gradient: fill.gradient,
            border: border == null ? null : Border.all(color: border),
            borderRadius: BorderRadius.circular(
                smartNumber(badgeRadius, 999, maximum: 200)),
            boxShadow: smartShadow(badgeShadow),
          ),
          child: Container(
            width: smartNumberIsTyped(badgeWidth)
                ? smartNumber(badgeWidth, 0, maximum: 1200)
                : null,
            height: smartNumberIsTyped(badgeHeight)
                ? smartNumber(badgeHeight, 0, maximum: 1200)
                : null,
            // Web .smart-badge padding 3px 8px.
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
            alignment: Alignment.center,
            child: Text(
              badge,
              textAlign: smartTextAlign(badgeTextAlignment),
              softWrap: badgeWrapText,
              maxLines: badgeWrapText ? null : 1,
              overflow: TextOverflow.clip,
              style: smartTextStyle(tight: true, 
                fontSize: smartNumber(badgeTextSize, 12),
                color:
                    smartColor(badgeTextColor) ?? _readableText(badgeBodyColor),
                fontWeight: badgeBold ? FontWeight.w700 : FontWeight.w400,
                height: 1.2,
              ),
            ),
          ),
        ));
    // Web badge alignment classes, 8px insets.
    return switch (badgeAlignment) {
      'image-top-left' => Positioned(top: 8, left: 8, child: node),
      'image-bottom-left' => Positioned(bottom: 8, left: 8, child: node),
      'image-bottom-right' => Positioned(bottom: 8, right: 8, child: node),
      'image-center' => Center(child: node),
      'image-top-center' =>
        Positioned(top: 8, left: 0, right: 0, child: Center(child: node)),
      'image-bottom-center' ||
      'text-center' =>
        Positioned(bottom: 8, left: 0, right: 0, child: Center(child: node)),
      'text-left' => Positioned(bottom: 8, left: 8, child: node),
      'text-right' ||
      'text-bottom' =>
        Positioned(bottom: 8, right: 8, child: node),
      _ => Positioned(top: 8, right: 8, child: node),
    };
  }

  static bool _isImageSource(String value) {
    final String text = value.trim();
    return RegExp(r'^(https?://|data:image/|asset:|/)', caseSensitive: false)
        .hasMatch(text);
  }

  /// A saved source against a record: @Object.Field / @Field reads the
  /// record (mention values first, like the web), a formula the host
  /// has not resolved is blank, anything else is literal text.
  static String _resolve(String source, Map<String, Object?>? row) {
    final String text = source.trim();
    if (text.isEmpty) return '';
    final RegExpMatch? field =
        RegExp(r'^=?\s*@((?:[A-Za-z][A-Za-z0-9_]*\.)*[A-Za-z][A-Za-z0-9_]*)$')
            .firstMatch(text);
    if (field != null) {
      if (row == null) return '';
      final String path = field.group(1)!;
      final Object? mentions = row['__mentionValues'];
      if (mentions is Map && mentions['@$path'] != null) {
        return mentions['@$path'].toString();
      }
      if (path.contains('.') && mentions is Map) {
        final List<Object?> matches = mentions.entries
            .where((MapEntry<dynamic, dynamic> entry) =>
                entry.key.toString().endsWith('.$path'))
            .map((MapEntry<dynamic, dynamic> entry) => entry.value)
            .toList();
        if (matches.length == 1) return matches.single?.toString() ?? '';
      }
      return row[path.split('.').last]?.toString() ?? '';
    }
    if (text.startsWith('=') || text.contains('@')) return '';
    return source;
  }

  /// Web readableText: white or near-black, whichever contrasts more
  /// with the fill.
  static Color _readableText(String fill) {
    final Color? color = smartColor(fill);
    if (color == null) return const Color(0xFFFFFFFF);
    double luminance(Color value) {
      double channel(double component) {
        final double scaled = component;
        return scaled <= 0.04045
            ? scaled / 12.92
            : math.pow((scaled + 0.055) / 1.055, 2.4).toDouble();
      }

      return channel(value.r) * 0.2126 +
          channel(value.g) * 0.7152 +
          channel(value.b) * 0.0722;
    }

    final double background = luminance(color);
    final double whiteContrast = (1.05) / (background + 0.05);
    final double darkContrast =
        (background + 0.05) / (luminance(const Color(0xFF1D1D1F)) + 0.05);
    return whiteContrast >= darkContrast
        ? const Color(0xFFFFFFFF)
        : const Color(0xFF1D1D1F);
  }
}

/// The picture itself, or the web no-image stripes when there is no
/// picture or it fails to load (SmartPicture in SmartRuntime.jsx).
class _SmartPicture extends StatefulWidget {
  const _SmartPicture({
    required this.source,
    required this.alt,
    required this.fit,
    required this.border,
    required this.cornerRadius,
    this.borderWidth,
    this.opacity,
    this.padding,
  });

  final String source;
  final String alt;
  final BoxFit fit;
  final Color? border;
  final double cornerRadius;
  final double? borderWidth;
  final double? opacity;
  final double? padding;

  @override
  State<_SmartPicture> createState() => _SmartPictureState();
}

class _SmartPictureState extends State<_SmartPicture> {
  bool _failed = false;

  @override
  void didUpdateWidget(_SmartPicture oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.source != widget.source) _failed = false;
  }

  @override
  Widget build(BuildContext context) {
    // asset:<uuid> / package / site-relative sources resolve against
    // the host SmartAssetsScope; unresolvable draws the stripes.
    final String source = smartResolveImageSource(
            widget.source, SmartAssetsScope.maybeOf(context)) ??
        '';
    Widget? image;
    if (source.isNotEmpty && !_failed) {
      if (RegExp(r'^https?://', caseSensitive: false).hasMatch(source)) {
        image = Image.network(
          source,
          headers: SmartAssetsScope.maybeOf(context)?.headers.isEmpty ?? true
              ? null
              : SmartAssetsScope.maybeOf(context)!.headers,
          fit: widget.fit,
          semanticLabel: widget.alt.isNotEmpty ? widget.alt : null,
          errorBuilder:
              (BuildContext context, Object error, StackTrace? stack) {
            WidgetsBinding.instance.addPostFrameCallback((_) {
              if (mounted && !_failed) setState(() => _failed = true);
            });
            return _stripes();
          },
        );
      } else if (source.toLowerCase().startsWith('data:image/')) {
        final int comma = source.indexOf(',');
        if (comma > 0) {
          try {
            final Uint8List bytes = base64Decode(source.substring(comma + 1));
            image = Image.memory(
              bytes,
              fit: widget.fit,
              semanticLabel: widget.alt.isNotEmpty ? widget.alt : null,
              errorBuilder:
                  (BuildContext context, Object error, StackTrace? stack) =>
                      _stripes(),
            );
          } on FormatException {
            image = null;
          }
        }
      }
    }
    Widget? picture = image;
    if (picture != null && widget.padding != null) {
      picture = Padding(
          padding: EdgeInsets.all(widget.padding!), child: picture);
    }
    if (picture != null && widget.opacity != null) {
      picture = Opacity(opacity: widget.opacity!, child: picture);
    }
    final Widget content = picture ??
        Semantics(
          image: true,
          label: widget.alt.isNotEmpty ? '${widget.alt}: no image' : 'No image',
          child: _stripes(),
        );
    return DecoratedBox(
      decoration: BoxDecoration(
        border: widget.border == null
            ? null
            : Border.all(
                color: widget.border!, width: widget.borderWidth ?? 1),
        borderRadius: BorderRadius.circular(widget.cornerRadius),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(widget.cornerRadius),
        child: SizedBox.expand(child: content),
      ),
    );
  }

  /// Web .smart-image-none: repeating 135deg stripes #f1f5f9 / #e9eff6,
  /// 10px bands.
  Widget _stripes() => const CustomPaint(
        painter: _SmartStripesPainter(),
        size: Size.infinite,
      );
}

class _SmartStripesPainter extends CustomPainter {
  const _SmartStripesPainter();

  @override
  void paint(Canvas canvas, Size size) {
    canvas.drawRect(
        Offset.zero & size, Paint()..color = const Color(0xFFF1F5F9));
    final Paint stripe = Paint()..color = const Color(0xFFE9EFF6);
    // 135deg bands: diagonal stripes 10px wide along the gradient axis.
    const double band = 10;
    final double diagonal = size.width + size.height;
    for (double start = -size.height; start < diagonal; start += band * 2) {
      final Path path = Path()
        ..moveTo(start, 0)
        ..lineTo(start + band, 0)
        ..lineTo(start + band + size.height, size.height)
        ..lineTo(start + size.height, size.height)
        ..close();
      canvas.drawPath(path, stripe);
    }
  }

  @override
  bool shouldRepaint(_SmartStripesPainter oldDelegate) => false;
}

/// CSS box-shadow is clipped out of the element's own box; Flutter's
/// BoxShadow paints behind the whole decoration and shows through a
/// transparent fill. This paints the same shadow outside only.
class _SmartOuterShadow extends StatelessWidget {
  const _SmartOuterShadow({
    required this.shadows,
    required this.radius,
    required this.child,
  });

  final List<BoxShadow>? shadows;
  final double radius;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    if (shadows == null || shadows!.isEmpty) return child;
    return CustomPaint(
      painter: _SmartOuterShadowPainter(shadows!, radius),
      child: child,
    );
  }
}

class _SmartOuterShadowPainter extends CustomPainter {
  const _SmartOuterShadowPainter(this.shadows, this.radius);

  final List<BoxShadow> shadows;
  final double radius;

  @override
  void paint(Canvas canvas, Size size) {
    final Rect rect = Offset.zero & size;
    for (final BoxShadow shadow in shadows) {
      canvas.saveLayer(rect.inflate(shadow.blurRadius + 24), Paint());
      canvas.drawRRect(
        RRect.fromRectAndRadius(
          rect.shift(shadow.offset).inflate(shadow.spreadRadius),
          Radius.circular(radius),
        ),
        Paint()
          ..color = shadow.color
          ..maskFilter = MaskFilter.blur(BlurStyle.normal, shadow.blurSigma),
      );
      canvas.drawRRect(
        RRect.fromRectAndRadius(rect, Radius.circular(radius)),
        Paint()..blendMode = BlendMode.clear,
      );
      canvas.restore();
    }
  }

  @override
  bool shouldRepaint(_SmartOuterShadowPainter oldDelegate) =>
      oldDelegate.shadows != shadows || oldDelegate.radius != radius;
}


/// Web SmartImageUpload buttons: remove (when a photo is set) and
/// upload/change, busy glyph …, error red. Upload goes through the
/// binding onUploadImage host callback, which returns asset:<uuid>;
/// with no callback the tap forwards to binding.onTap as before.
class _SmartImageUploadButtons extends StatefulWidget {
  const _SmartImageUploadButtons({
    required this.image,
    required this.bound,
    required this.onChange,
  });

  final String image;
  final SmartBinding bound;
  final void Function(Object? value)? onChange;

  @override
  State<_SmartImageUploadButtons> createState() =>
      _SmartImageUploadButtonsState();
}

class _SmartImageUploadButtonsState extends State<_SmartImageUploadButtons> {
  bool _busy = false;
  String _error = '';

  Future<void> _upload() async {
    final Future<String> Function()? upload = widget.bound.onUploadImage;
    if (upload == null) {
      widget.bound.onTap?.call('upload');
      return;
    }
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = '';
    });
    try {
      final String asset = await upload();
      if (!mounted) return;
      setState(() => _busy = false);
      widget.bound.onChange?.call(asset);
      widget.onChange?.call(asset);
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = '$error';
      });
    }
  }

  Widget _button(String label, String glyph, Color background, Color color,
      VoidCallback onTap) {
    return Semantics(
      button: true,
      label: label,
      child: MouseRegion(
        cursor: SystemMouseCursors.click,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: onTap,
          child: Container(
            width: 40,
            height: 40,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: background,
              borderRadius: BorderRadius.circular(10),
              boxShadow: const [
                BoxShadow(
                    color: Color(0x33000000),
                    offset: Offset(0, 1),
                    blurRadius: 4),
              ],
            ),
            child: ExcludeSemantics(
                child: Text(glyph,
                    style:
                        TextStyle(color: color, fontSize: 16, height: 1))),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final bool has = widget.image.trim().isNotEmpty;
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (has) ...[
          _button('Remove photo', '✕', const Color(0xFFFFEBEA),
              const Color(0xFFFF3B30), () {
            widget.bound.onChange?.call('');
            widget.onChange?.call('');
          }),
          const SizedBox(width: 6),
        ],
        _button(
          _error.isNotEmpty
              ? _error
              : has
                  ? 'Change photo'
                  : 'Upload image',
          _busy ? '…' : '⤒',
          _error.isNotEmpty
              ? const Color(0xFFFFEBEA)
              : const Color(0xFFE5F0FF),
          _error.isNotEmpty
              ? const Color(0xFFFF3B30)
              : const Color(0xFF007AFF),
          _upload,
        ),
      ],
    );
  }
}
