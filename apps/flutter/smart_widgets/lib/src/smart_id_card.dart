// Hand-written rendering for Smart ID Card (`smart_id_card`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_id_card + smart/shared). The generator never overwrites this
// file; generated properties live in smart_id_card.props.g.dart.

import 'dart:convert';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:flutter/widgets.dart';

import 'smart_assets.dart';
import 'smart_binding.dart';
import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_types.dart';

part 'smart_id_card.props.g.dart';

/// Smart ID Card (`smart_id_card`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// Tenant asset: images and site-relative paths resolve against the
/// host SmartAssetsScope base; http(s)/data: load as-is, anything
/// unresolvable draws the web initials / no-image stripes. The
/// itemDisabledWhen formula is host-resolved (binding.disabled
/// disables the grid); per-row disabling needs a host flag in rows.
/// Description / value / card-button / footer / supporting parts are
/// not drawn on an ID card on the web either (details are
/// grid && !idCard), so they are not drawn here.
/// in smart_id_card.props.g.dart; see README.md for the full API.
class SmartIdCard extends SmartIdCardProps {
  const SmartIdCard({
    super.key,
    super.binding,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
    super.badgeBodyColorGradient,
    super.borderWidth,
    super.imageBackgroundColorGradient,
    super.selectedCardColorGradient,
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
    super.cardBodyHeight,
    super.cardBodyWidth,
    super.cardButtonBorderColor,
    super.cardButtonFill,
    super.cardButtonShape,
    super.cardButtonText,
    super.cardButtonTextColor,
    super.cardButtonTextSize,
    super.cardDescription,
    super.cardMinWidth,
    super.cardPadding,
    super.cardValue,
    super.cardWidth,
    super.cardsPerColumn,
    super.cardsPerRow,
    super.collectionFormula,
    super.contextApiName,
    super.defaultValueColor,
    super.field10Alignment,
    super.field10BackgroundColor,
    super.field10Bold,
    super.field10BorderColor,
    super.field10Label,
    super.field10Source,
    super.field10TextColor,
    super.field10TextSize,
    super.field10WrapText,
    super.field1Alignment,
    super.field1BackgroundColor,
    super.field1Bold,
    super.field1BorderColor,
    super.field1Label,
    super.field1Source,
    super.field1TextColor,
    super.field1TextSize,
    super.field1WrapText,
    super.field2Alignment,
    super.field2BackgroundColor,
    super.field2Bold,
    super.field2BorderColor,
    super.field2Label,
    super.field2Source,
    super.field2TextColor,
    super.field2TextSize,
    super.field2WrapText,
    super.field3Alignment,
    super.field3BackgroundColor,
    super.field3Bold,
    super.field3BorderColor,
    super.field3Label,
    super.field3Source,
    super.field3TextColor,
    super.field3TextSize,
    super.field3WrapText,
    super.field4Alignment,
    super.field4BackgroundColor,
    super.field4Bold,
    super.field4BorderColor,
    super.field4Label,
    super.field4Source,
    super.field4TextColor,
    super.field4TextSize,
    super.field4WrapText,
    super.field5Alignment,
    super.field5BackgroundColor,
    super.field5Bold,
    super.field5BorderColor,
    super.field5Label,
    super.field5Source,
    super.field5TextColor,
    super.field5TextSize,
    super.field5WrapText,
    super.field6Alignment,
    super.field6BackgroundColor,
    super.field6Bold,
    super.field6BorderColor,
    super.field6Label,
    super.field6Source,
    super.field6TextColor,
    super.field6TextSize,
    super.field6WrapText,
    super.field7Alignment,
    super.field7BackgroundColor,
    super.field7Bold,
    super.field7BorderColor,
    super.field7Label,
    super.field7Source,
    super.field7TextColor,
    super.field7TextSize,
    super.field7WrapText,
    super.field8Alignment,
    super.field8BackgroundColor,
    super.field8Bold,
    super.field8BorderColor,
    super.field8Label,
    super.field8Source,
    super.field8TextColor,
    super.field8TextSize,
    super.field8WrapText,
    super.field9Alignment,
    super.field9BackgroundColor,
    super.field9Bold,
    super.field9BorderColor,
    super.field9Label,
    super.field9Source,
    super.field9TextColor,
    super.field9TextSize,
    super.field9WrapText,
    super.focusedCardBorderColor,
    super.focusedCardHeight,
    super.focusedCardShadow,
    super.focusedCardWidth,
    super.focusedTextBold,
    super.focusedTextColor,
    super.focusedTextSize,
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
    super.headerRadius,
    super.headerShadow,
    super.headerTextColor,
    super.headerTextSize,
    super.headerWrapText,
    super.height,
    super.idCardFieldColumns,
    super.idCardFieldCount,
    super.idCardFieldLayout,
    super.idCardLabelColor,
    super.idCardLabelSize,
    super.imageBackgroundColor,
    super.imageBorderColor,
    super.imageFill,
    super.imageHeight,
    super.imageIcon,
    super.imageIconColor,
    super.imageIconSize,
    super.imagePlacement,
    super.imageRadius,
    super.imageShadow,
    super.imageShape,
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
    super.onClick,
  });

  @override
  Widget build(BuildContext context) {
    if (visible == false) return const SizedBox.shrink();
    return SmartBoundBuilder(
      binding: binding,
      builder: (BuildContext context, SmartBinding bound) =>
          smartBindingWrap(bound, _SmartIdCardGrid(card: this, bound: bound)),
    );
  }

  /// The ten field slots as saved (field1..field10), in order.
  List<_SmartIdField> get _fields => <_SmartIdField>[
        _SmartIdField(
            field1Label,
            field1Source,
            field1Alignment,
            field1BackgroundColor,
            field1Bold,
            field1BorderColor,
            field1TextColor,
            field1TextSize,
            field1WrapText),
        _SmartIdField(
            field2Label,
            field2Source,
            field2Alignment,
            field2BackgroundColor,
            field2Bold,
            field2BorderColor,
            field2TextColor,
            field2TextSize,
            field2WrapText),
        _SmartIdField(
            field3Label,
            field3Source,
            field3Alignment,
            field3BackgroundColor,
            field3Bold,
            field3BorderColor,
            field3TextColor,
            field3TextSize,
            field3WrapText),
        _SmartIdField(
            field4Label,
            field4Source,
            field4Alignment,
            field4BackgroundColor,
            field4Bold,
            field4BorderColor,
            field4TextColor,
            field4TextSize,
            field4WrapText),
        _SmartIdField(
            field5Label,
            field5Source,
            field5Alignment,
            field5BackgroundColor,
            field5Bold,
            field5BorderColor,
            field5TextColor,
            field5TextSize,
            field5WrapText),
        _SmartIdField(
            field6Label,
            field6Source,
            field6Alignment,
            field6BackgroundColor,
            field6Bold,
            field6BorderColor,
            field6TextColor,
            field6TextSize,
            field6WrapText),
        _SmartIdField(
            field7Label,
            field7Source,
            field7Alignment,
            field7BackgroundColor,
            field7Bold,
            field7BorderColor,
            field7TextColor,
            field7TextSize,
            field7WrapText),
        _SmartIdField(
            field8Label,
            field8Source,
            field8Alignment,
            field8BackgroundColor,
            field8Bold,
            field8BorderColor,
            field8TextColor,
            field8TextSize,
            field8WrapText),
        _SmartIdField(
            field9Label,
            field9Source,
            field9Alignment,
            field9BackgroundColor,
            field9Bold,
            field9BorderColor,
            field9TextColor,
            field9TextSize,
            field9WrapText),
        _SmartIdField(
            field10Label,
            field10Source,
            field10Alignment,
            field10BackgroundColor,
            field10Bold,
            field10BorderColor,
            field10TextColor,
            field10TextSize,
            field10WrapText),
      ];
}

class _SmartIdField {
  const _SmartIdField(
    this.label,
    this.source,
    this.alignment,
    this.backgroundColor,
    this.bold,
    this.borderColor,
    this.textColor,
    this.textSize,
    this.wrapText,
  );

  final String label;
  final String source;
  final String alignment;
  final String backgroundColor;
  final bool bold;
  final String borderColor;
  final String textColor;
  final SmartNumber? textSize;
  final bool wrapText;
}

class _SmartIdCardGrid extends StatefulWidget {
  const _SmartIdCardGrid({required this.card, required this.bound});

  final SmartIdCard card;
  final SmartBinding bound;

  @override
  State<_SmartIdCardGrid> createState() => _SmartIdCardGridState();
}

class _SmartIdCardGridState extends State<_SmartIdCardGrid> {
  final Set<String> _selectedIds = <String>{};

  SmartIdCard get card => widget.card;
  SmartBinding get bound => widget.bound;

  List<Map<String, Object?>> get _rows {
    final List<Map<String, Object?>?>? rows = bound.rows;
    if (rows != null) {
      return rows
          .map((Map<String, Object?>? row) => row ?? <String, Object?>{})
          .toList();
    }
    if (bound.record != null) return <Map<String, Object?>>[bound.record!];
    return const <Map<String, Object?>>[];
  }

  bool get _selectable =>
      card.selectionMode == 'single' || card.selectionMode == 'multiple';

  bool get _actionable =>
      card.onClick != null || bound.onTap != null || _selectable;

  String? _recordKey(Map<String, Object?> record, int index) {
    final Object? id = record['Id'] ?? record['id'];
    return id?.toString();
  }

  bool _isSelected(Map<String, Object?> record, int index) {
    final String? key = _recordKey(record, index);
    if (_selectable && key != null) {
      if (_selectedIds.contains(key)) return true;
      if (_selectedIds.isNotEmpty || card.selectionMode != 'single') {
        return false;
      }
    }
    // Host-selected card: bound value is the selected record id.
    final Object? value = bound.value;
    return value != null && key != null && value.toString() == key;
  }

  void _tap(Map<String, Object?> record, int index) {
    if (bound.disabled == true) return;
    final Object? recordId = record['Id'] ?? record['id'];
    final Map<String, Object?> payload = <String, Object?>{
      'record': record,
      'recordId': recordId,
    };
    if (_selectable) {
      final String? key = _recordKey(record, index);
      if (key != null) {
        setState(() {
          if (card.selectionMode == 'multiple') {
            if (!_selectedIds.remove(key)) _selectedIds.add(key);
          } else {
            _selectedIds
              ..clear()
              ..add(key);
          }
        });
        final Map<String, Object?> changePayload = <String, Object?>{
          ...payload,
          'selectedRecordIds': _selectedIds.toList(),
        };
        bound.onChange?.call(changePayload);
        card.onChange?.call(changePayload);
      }
    }
    if (card.onClick != null || bound.onTap != null) {
      bound.onTap?.call(payload);
      card.onClick?.call(payload);
    }
  }

  @override
  Widget build(BuildContext context) {
    final List<Map<String, Object?>> rows = _rows;
    final int columns =
        smartNumber(card.cardsPerRow, 3, minimum: 1, maximum: 12).floor();
    final int rowsPerColumn =
        smartNumber(card.cardsPerColumn, 3, minimum: 1, maximum: 40).floor();
    final double gap = smartNumber(card.gap, 12, maximum: 160);
    // Web gridCardWidth/Height: typed card body size, else the default
    // 720x420 footprint split by columns/rows, with the card minimum.
    final double minimumWidth =
        smartNumber(card.cardMinWidth, 180, minimum: 96, maximum: 1200);
    final double cardWidth = smartNumberIsTyped(card.cardBodyWidth)
        ? smartNumber(card.cardBodyWidth, 180, minimum: 96, maximum: 1200)
        : math.max(minimumWidth,
            ((720 - 8 - (columns - 1) * gap) / columns).floorToDouble());
    final double cardHeight = smartNumberIsTyped(card.cardBodyHeight)
        ? smartNumber(card.cardBodyHeight, 96, minimum: 24, maximum: 1200)
        : math.max(
            rowsPerColumn == 1 ? 24 : 96,
            ((420 - 8 - (rowsPerColumn - 1) * gap) / rowsPerColumn)
                .floorToDouble());
    final fill = smartFill(card.gridBackgroundColor);
    final Color? gridBorder = smartColor(card.gridBorderColor);
    final double gridRadius = smartNumber(card.gridRadius, 0, maximum: 600);
    Widget content;
    if (rows.isEmpty) {
      // Web published empty grid: quiet status text, centred.
      content = Center(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          child: Opacity(
            opacity: 0.85,
            child: WebText(
              'Nothing to show yet',
              textAlign: TextAlign.center,
              style: smartTextStyle(
                fontSize: 14,
                color: smartColor(card.supportingTextColor) ??
                    smartColor(card.headerTextColor ?? card.labelColor) ??
                    const Color(0xFF1D1D1F),
              ),
            ),
          ),
        ),
      );
      content = Semantics(
        container: true,
        label: 'Nothing to show yet',
        child: content,
      );
    } else {
      content = LayoutBuilder(
        builder: (BuildContext context, BoxConstraints constraints) {
          final double viewportWidth =
              constraints.hasBoundedWidth ? constraints.maxWidth : 720;
          final double viewportHeight =
              constraints.hasBoundedHeight ? constraints.maxHeight : 420;
          final double contentWidth = math.max(
              viewportWidth, columns * cardWidth + (columns - 1) * gap + 8);
          // Fixed card tracks with scroll on both axes (web grid), and
          // a lazy builder so off-screen cards are not built.
          return SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: SizedBox(
              width: contentWidth,
              height: viewportHeight,
              child: GridView.builder(
                // A wider component shows more room, never wider cards.
 padding: EdgeInsets.fromLTRB(4, 4,
 4 + contentWidth - (columns * cardWidth + (columns - 1) * gap + 8), 4),
                gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                  crossAxisCount: columns,
                  mainAxisSpacing: gap,
                  crossAxisSpacing: gap,
                  mainAxisExtent: cardHeight,
                ),
                itemCount: rows.length,
                itemBuilder: (BuildContext context, int index) {
                  final Map<String, Object?> record = rows[index];
                  final bool selected = _isSelected(record, index);
                  final bool itemDisabled = bound.disabled == true ||
                      smartHasRowProperty(record, 'itemDisabledWhen') &&
                          smartRowPropertyTruth(record, 'itemDisabledWhen') ||
                      card.itemDisabledWhen.trim().toUpperCase() == 'TRUE';
                  Widget item = SmartLayerOrigin(child: _SmartIdCardItem(
                    card: card,
                    record: record,
                    selected: selected,
                    disabled: itemDisabled,
                    onTap: _actionable && !itemDisabled
                        ? () => _tap(record, index)
                        : null,
                  ));
                  if (itemDisabled) {
                    item = Opacity(opacity: 0.5, child: item);
                  }
                  // Web focusedCardWidth/Height: the selected card takes
                  // this size, never above its cell, centred.
                  final double focusedWidth =
                      smartNumber(card.focusedCardWidth, 0, maximum: 1200);
                  final double focusedHeight =
                      smartNumber(card.focusedCardHeight, 0, maximum: 1200);
                  if (selected && (focusedWidth > 0 || focusedHeight > 0)) {
                    item = Center(
                      child: SizedBox(
                        width: focusedWidth > 0 ? focusedWidth : null,
                        height: focusedHeight > 0 ? focusedHeight : null,
                        child: item,
                      ),
                    );
                  }
                  return item;
                },
              ),
            ),
          );
        },
      );
    }
    return Semantics(
      container: true,
      label: 'Record cards',
      child: Container(
        decoration: SmartDecoration(
          color: fill.color,
          gradient: fill.gradient,
          border: gridBorder == null ? null : Border.all(color: gridBorder),
          borderRadius: BorderRadius.circular(gridRadius),
        ),
        child: _SmartOuterShadow(
          shadows: smartShadow(card.gridShadow),
          radius: gridRadius,
          child: ClipRRect(
            borderRadius: BorderRadius.circular(gridRadius),
            child: content,
          ),
        ),
      ),
    );
  }
}

/// One ID card: photo/initials beside (or above/below) the title and
/// up to ten metadata fields, with an optional badge.
class _SmartIdCardItem extends StatelessWidget {
  const _SmartIdCardItem({
    required this.card,
    required this.record,
    required this.selected,
    required this.disabled,
    required this.onTap,
  });

  final SmartIdCard card;
  final Map<String, Object?> record;
  final bool selected;
  final bool disabled;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final String header = card.textSource.isNotEmpty
        ? _resolve(card.textSource, record, 'textSource')
        : card.label ?? '';
    final String image = _resolve(card.imageSource, record, 'imageSource');
    final String badge = _resolve(card.badgeText, record, 'badgeText');
    final String placement =
        card.imagePlacement.isEmpty ? 'left' : card.imagePlacement;
    final bool horizontal = placement == 'left' || placement == 'right';
    final bool imageAfter = placement == 'right' || placement == 'bottom';
    final double cardRadius = smartNumber(card.radius, 12);
    final double textSize = smartNumber(card.textSize, 16, minimum: 8);
    final bool focused = selected;
    final String? focusedTextColor = focused ? card.focusedTextColor : null;
    final Color? focusedText = smartColor(focusedTextColor);
    final double focusedSize =
        focused && smartNumberIsTyped(card.focusedTextSize)
            ? smartNumber(card.focusedTextSize, 16, minimum: 8)
            : textSize;
    // Card padding: the generated default (10) is the web unset value,
    // which keeps the historic 4px/10px part padding.
    final double? cardPadding = smartNumberIsTyped(card.cardPadding) &&
            smartNumber(card.cardPadding, 10, maximum: 160) != 10
        ? smartNumber(card.cardPadding, 10, maximum: 160)
        : null;
    final Widget? headerNode = header.isNotEmpty && _headerHeight > 0
        ? _header(header, focusedText, focusedSize, cardPadding)
        : null;
    final Widget fields = _fields(focusedText, textSize, cardPadding);
    final Widget body = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (headerNode != null) headerNode,
        Expanded(
          child: SingleChildScrollView(child: SmartLayerOrigin(child: fields)),
        ),
      ],
    );
    final Widget? imageNode = _imageVisible(horizontal)
        ? _image(image, header, horizontal, cardPadding)
        : null;
    final Widget content;
    if (horizontal) {
      content = LayoutBuilder(
        builder: (BuildContext context, BoxConstraints constraints) {
          final double available =
              constraints.hasBoundedWidth ? constraints.maxWidth : 229;
          final double imageWidthPx = imageNode == null
              ? 0
              : smartNumberIsTyped(card.imageWidth)
                  ? math.min(smartNumber(card.imageWidth, 0, maximum: 1200),
                      math.max(0, available - 96))
                  : available * 0.34;
          // A shaped picture keeps its own size beside the text.
          final Widget imageBox = imageNode != null &&
                  card.imageShape.startsWith('shape:')
              ? imageNode
              : SizedBox(
                  width: imageWidthPx, child: imageNode ?? const SizedBox());
          return Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: imageAfter
                ? [Expanded(child: body), imageBox]
                : [imageBox, Expanded(child: body)],
          );
        },
      );
    } else {
      // CSS flex column: the text takes what it needs, and picture and text
      // share the rest evenly, the picture up to its own height.
      final double imageHeightPx =
          smartNumber(card.imageHeight, 220, maximum: 1200);
      content = imageNode == null
          ? body
          : CustomMultiChildLayout(
              delegate: _PictureAndText(
                height: imageHeightPx,
                fixed: smartNumberIsTyped(card.imageHeight) ||
                    card.imageShape.startsWith('shape:'),
                pictureLast: imageAfter,
              ),
              children: [
                LayoutId(id: 'picture', child: imageNode),
                LayoutId(
                  id: 'text',
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [if (headerNode != null) headerNode, fields],
                  ),
                ),
              ],
            );
    }
    final fill = selected && card.selectedCardColor != null
        ? smartFillWithCompanion(
            card.selectedCardColor, card.selectedCardColorGradient)
        : smartFill(card.backgroundColor);
    final Color? border = focused && card.focusedCardBorderColor != null
        ? smartColor(card.focusedCardBorderColor)
        : smartColor(card.borderColor);
    final double stroke = border == null
        ? 0
        : smartAppearanceNumber(card.borderWidth, 0, 24) ?? 1;
    Widget item = Container(
      decoration: SmartDecoration(
        color: fill.color ?? const Color(0xFFFFFFFF),
        gradient: fill.gradient,
        border: border == null
            ? null
            : Border.all(
                color: border,
                width: smartAppearanceNumber(card.borderWidth, 0, 24) ?? 1),
        borderRadius: BorderRadius.circular(cardRadius),
        boxShadow: smartShadow(focused && card.focusedCardShadow != null
            ? card.focusedCardShadow!
            : card.shadow),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(math.max(0, cardRadius - stroke)),
        child: Stack(
          children: [
            Positioned.fill(child: content),
            if (badge.isNotEmpty) _badge(badge),
          ],
        ),
      ),
    );
    if (onTap != null) {
      item = MouseRegion(
        cursor: SystemMouseCursors.click,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: onTap,
          child: item,
        ),
      );
    }
    return Semantics(
      container: true,
      explicitChildNodes: true,
      button: onTap != null ? true : null,
      selected: selected ? true : null,
      enabled: disabled ? false : null,
      label: header.isNotEmpty ? header : null,
      child: item,
    );
  }

  double get _headerHeight =>
      smartNumber(card.headerBoxHeight, 44, maximum: 1200);

  bool _imageVisible(bool horizontal) {
    if (horizontal) {
      return !smartNumberIsTyped(card.imageWidth) ||
          smartNumber(card.imageWidth, 0, maximum: 1200) != 0;
    }
    return smartNumber(card.imageHeight, 220, maximum: 1200) > 0;
  }

  Widget _header(String header, Color? focusedText, double focusedSize,
      double? cardPadding) {
    final String alignment = card.headerAlignment ?? card.labelAlignment;
    final double fontSize = card.headerTextSize == null
        ? focusedSize
        : smartNumber(card.headerTextSize, 16, minimum: 8, maximum: 96);
    final fill = smartFill(card.headerBodyColor);
    final Color? border = smartColor(card.headerBorderColor);
    final bool wrap = card.headerWrapText ?? card.wrapText;
    final bool fixedHeight = smartNumberIsTyped(card.headerBoxHeight);
    Widget node = DecoratedBox(
      decoration: SmartDecoration(
        color: fill.color,
        gradient: fill.gradient,
        border: border == null ? null : Border.all(color: border),
        borderRadius: BorderRadius.circular(
            smartNumber(card.headerRadius, 0, maximum: 600)),
        boxShadow: smartShadow(card.headerShadow),
      ),
      child: Padding(
        padding: EdgeInsets.symmetric(
          horizontal: cardPadding ?? 10,
          // A set height keeps room for one line of the name.
          vertical: fixedHeight
              ? math.min(
                  cardPadding ?? 4,
                  math.max(
                      0,
                      ((_headerHeight - (focusedSize * 1.2).ceilToDouble()) /
                              2)
                          .floorToDouble()))
              : cardPadding ?? 4,
        ),
        child: _placed(fixedHeight, alignment,
          WebText(
            header,
            breakWords: true,
            textAlign: smartTextAlign(alignment),
            softWrap: wrap,
            maxLines: wrap ? null : 1,
            overflow: TextOverflow.clip,
            style: smartTextStyle(tight: true, height: 1.5, 
              fontSize: fontSize,
              color: focusedText ??
                  smartColor(card.headerTextColor) ??
                  smartColor(card.defaultValueColor) ??
                  smartColor(card.labelColor) ??
                  const Color(0xFF1D1D1F),
              fontWeight: selected && card.focusedTextBold != null
                  ? (card.focusedTextBold! ? FontWeight.w700 : FontWeight.w400)
                  : card.headerBold
                      ? FontWeight.w700
                      : FontWeight.w400,
            ),
          ),
        ),
      ),
    );
    node = fixedHeight
        ? SizedBox(height: _headerHeight, child: node)
        : ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44),
            child: node,
          );
    if (smartNumberIsTyped(card.headerBoxWidth)) {
      node = Align(
        alignment: Alignment.centerLeft,
        child: SizedBox(
          width: smartNumber(card.headerBoxWidth, 0, maximum: 1200),
          child: node,
        ),
      );
    }
    return node;
  }

  static Widget _placed(bool fixed, String alignment, Widget text) => fixed
      ? SmartSafeCenter(alignment: alignment, child: text)
      : Align(
          alignment: switch (alignment) {
            'center' => Alignment.center,
            'right' => Alignment.centerRight,
            _ => Alignment.centerLeft,
          },
          child: text,
        );

  Widget _fields(Color? focusedText, double textSize, double? cardPadding) {
    final int count =
        smartNumber(card.idCardFieldCount, 4, minimum: 0, maximum: 10)
            .truncate();
    final int columns =
        smartNumber(card.idCardFieldColumns, 1, minimum: 1, maximum: 3)
            .truncate();
    final bool stacked = card.idCardFieldLayout == 'stacked';
    final double fieldsFontSize = textSize * 0.875;
    final List<Widget> nodes = <Widget>[];
    for (int index = 0; index < count && index < card._fields.length; index++) {
      final _SmartIdField field = card._fields[index];
      if (field.label.isEmpty && field.source.isEmpty) continue;
      final String label =
          field.label.isEmpty ? '' : _resolve(field.label, record, 'field${index + 1}Label');
      final String value =
          field.source.isEmpty ? '' : _resolve(field.source, record, 'field${index + 1}Source');
      // A field with no value is left out on a published card.
      if (value.trim().isEmpty) continue;
      final fill = smartFill(field.backgroundColor);
      final Color? border = smartColor(field.borderColor);
      final double valueFontSize = field.textSize == null
          ? fieldsFontSize
          : smartNumber(field.textSize, 14, minimum: 8, maximum: 96);
      final double labelFontSize = smartNumberIsTyped(card.idCardLabelSize)
          ? smartNumber(card.idCardLabelSize, 12, minimum: 8, maximum: 96)
          : valueFontSize * 0.85;
      final Widget labelNode = WebText(
        label,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: smartTextStyle(tight: true, height: 1.5, 
          fontSize: labelFontSize,
          color: smartColor(card.idCardLabelColor) ?? const Color(0xFF6B7280),
        ),
      );
      // Web .smart-id-card-value is white-space:pre-line +
      // overflow-wrap:anywhere: a role/value always wraps onto the
      // next line, never one clipped line, whatever wrapText says.
      final Widget valueNode = WebText(
        value,
        breakWords: true,
        textAlign: smartTextAlign(field.alignment),
        softWrap: true,
        overflow: TextOverflow.clip,
        style: smartTextStyle(tight: true, 
          fontSize: valueFontSize,
          color: focusedText ??
              smartColor(field.textColor) ??
              const Color(0xFF1D1D1F),
          fontWeight: field.bold ? FontWeight.w700 : FontWeight.w400,
          height: 1.5,
        ),
      );
      nodes.add(
        Container(
          decoration: SmartDecoration(
            color: fill.color,
            gradient: fill.gradient,
            border: border == null ? null : Border.all(color: border),
            borderRadius: BorderRadius.circular(6),
          ),
          child: Padding(
            // Web .smart-id-card-field padding 2px 4px.
            padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 2),
            child: stacked
                ? Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (label.isNotEmpty) labelNode,
                      if (label.isNotEmpty) const SizedBox(height: 2),
                      valueNode,
                    ],
                  )
                : LayoutBuilder(
                    builder:
                        (BuildContext context, BoxConstraints constraints) {
                      // Web inline field grid: label max-content (capped
                      // at half), value takes the rest.
                      return Row(
                        crossAxisAlignment: CrossAxisAlignment.baseline,
                        textBaseline: TextBaseline.alphabetic,
                        children: [
                          if (label.isNotEmpty) ...[
                            ConstrainedBox(
                              constraints: BoxConstraints(
                                  maxWidth: constraints.hasBoundedWidth
                                      ? constraints.maxWidth / 2
                                      : double.infinity),
                              child: labelNode,
                            ),
                            const SizedBox(width: 8),
                          ],
                          Expanded(child: valueNode),
                        ],
                      );
                    },
                  ),
          ),
        ),
      );
    }
    if (nodes.isEmpty) return const SizedBox.shrink();
    // Web fields grid: gap 4px 12px, padding 2px 10px 10px (or the
    // picked card padding all round).
    final EdgeInsets padding = cardPadding == null
        ? const EdgeInsets.fromLTRB(10, 2, 10, 10)
        : EdgeInsets.all(cardPadding);
    if (columns == 1) {
      return Padding(
        padding: padding,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (int i = 0; i < nodes.length; i++) ...[
              if (i > 0) const SizedBox(height: 4),
              nodes[i],
            ],
          ],
        ),
      );
    }
    return Padding(
      padding: padding,
      child: LayoutBuilder(
        builder: (BuildContext context, BoxConstraints constraints) {
          final double available =
              constraints.hasBoundedWidth ? constraints.maxWidth : 300;
          final double cellWidth = (available - (columns - 1) * 12) / columns;
          return Wrap(
            spacing: 12,
            runSpacing: 4,
            children: [
              for (final Widget node in nodes)
                SizedBox(width: cellWidth, child: node),
            ],
          );
        },
      ),
    );
  }

  Widget _image(
      String image, String header, bool horizontal, double? cardPadding) {
    final bool shaped = card.imageShape.startsWith('shape:');
    final Color? border = smartColor(card.imageBorderColor);
    final double corner = smartNumber(card.imageRadius, 0, maximum: 600);
    Widget picture;
    final String iconId = card.imageIcon.trim();
    if (image.isEmpty && iconId.isNotEmpty && iconId != 'none') {
      // Image icon: with no photo the area shows this library icon
      // centred; a photo always replaces it.
      final double iconSize = smartNumberIsTyped(card.imageIconSize)
          ? smartNumber(card.imageIconSize, 48, minimum: 4, maximum: 1200)
          : -1;
      picture = LayoutBuilder(
        builder: (BuildContext context, BoxConstraints constraints) {
          final double side = iconSize > 0
              ? iconSize
              : math.min(constraints.maxWidth, constraints.maxHeight) / 2;
          return Center(
            child: SizedBox(
              width: side,
              height: side,
              child: SmartIconGlyph(
                iconId: iconId,
                color:
                    smartColor(card.imageIconColor) ?? const Color(0xFFFFFFFF),
                customColor: card.imageIconColor.isNotEmpty,
              ),
            ),
          );
        },
      );
    } else {
      picture = _SmartIdPicture(
        source: image,
        alt: header,
        fit: switch (card.imageFill) {
          'fit' => BoxFit.contain,
          'stretch' => BoxFit.fill,
          _ => BoxFit.cover,
        },
        initials: true,
      );
    }
    final fill = smartFillWithCompanion(card.imageBackgroundColor, card.imageBackgroundColorGradient);
    Widget node = DecoratedBox(
      decoration: SmartDecoration(
        color: fill.color,
        gradient: fill.gradient,
        border: border == null ? null : Border.all(color: border),
        borderRadius: BorderRadius.circular(corner),
        boxShadow: smartShadow(card.imageShadow),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(corner),
        child: picture,
      ),
    );
    if (shaped) {
      final double gap = cardPadding ?? 10;
      final double? typedWidth = smartNumberIsTyped(card.imageWidth)
          ? smartNumber(card.imageWidth, 0, maximum: 1200)
          : null;
      final double? typedHeight = smartNumberIsTyped(card.imageHeight)
          ? smartNumber(card.imageHeight, 220, maximum: 1200)
          : null;
      final double shapeWidth =
          typedWidth ?? (horizontal ? 120 : typedHeight ?? 120);
      final double shapeHeight = typedHeight ?? shapeWidth;
      node = Padding(
        padding: horizontal
            ? EdgeInsets.symmetric(horizontal: gap)
            : EdgeInsets.symmetric(vertical: gap),
        child: Center(
          child: SizedBox(
            width: shapeWidth,
            height: shapeHeight,
            child: SmartShapeMask(
              shapeId: card.imageShape,
              child: ClipRRect(
                borderRadius: smartShapeRadius(card.imageShape,
                    smartNumber(card.imageRadius, 12, maximum: 600)),
                child: node,
              ),
            ),
          ),
        ),
      );
    }
    return node;
  }

  Widget _badge(String badge) {
    final fill = smartFillWithCompanion(card.badgeBodyColor, card.badgeBodyColorGradient);
    final Color? border = smartColor(card.badgeBorderColor);
    final Widget node = smartPartOffset(
        card.badgeOffsetX,
        card.badgeOffsetY,
        DecoratedBox(
          decoration: SmartDecoration(
            color: fill.color ?? const Color(0xFF007AFF),
            gradient: fill.gradient,
            border: border == null ? null : Border.all(color: border),
            borderRadius: BorderRadius.circular(
                smartNumber(card.badgeRadius, 999, maximum: 200)),
            boxShadow: smartShadow(card.badgeShadow),
          ),
          child: Container(
            width: smartNumberIsTyped(card.badgeWidth)
                ? smartNumber(card.badgeWidth, 0, maximum: 1200)
                : null,
            height: smartNumberIsTyped(card.badgeHeight)
                ? smartNumber(card.badgeHeight, 0, maximum: 1200)
                : null,
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
            child: Align(widthFactor: 1, heightFactor: 1, alignment: Alignment.centerLeft, child: WebText(
              badge,
              textAlign: smartTextAlign(card.badgeTextAlignment),
              softWrap: card.badgeWrapText,
              maxLines: card.badgeWrapText ? null : 1,
              overflow: TextOverflow.clip,
              style: smartTextStyle(tight: true, height: 1.5, 
                fontSize: smartNumber(card.badgeTextSize, 12),
                color: smartReadableText(
                    fill.color ?? const Color(0xFF007AFF),
                    smartColor(card.badgeTextColor)),
                fontWeight: card.badgeBold ? FontWeight.w700 : FontWeight.w400,
              ),
            )),
          ),
        ));
    return switch (card.badgeAlignment) {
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

  static String _resolve(String source, Map<String, Object?> row,
      [String? property]) {
    if (property != null && smartHasRowProperty(row, property)) {
      return smartRowPropertyText(row, property)!;
    }
    final String text = source.trim();
    if (text.isEmpty) return '';
    final RegExpMatch? field =
        RegExp(r'^=?\s*@((?:[A-Za-z][A-Za-z0-9_]*\.)*[A-Za-z][A-Za-z0-9_]*)$')
            .firstMatch(text);
    if (field != null) {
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
}

/// Photo, initials circle (ID card with no photo), or the web
/// no-image stripes when there is no photo and no name.
class _SmartIdPicture extends StatefulWidget {
  const _SmartIdPicture({
    required this.source,
    required this.alt,
    required this.fit,
    required this.initials,
  });

  final String source;
  final String alt;
  final BoxFit fit;
  final bool initials;

  @override
  State<_SmartIdPicture> createState() => _SmartIdPictureState();
}

class _SmartIdPictureState extends State<_SmartIdPicture> {
  bool _failed = false;

  @override
  void didUpdateWidget(_SmartIdPicture oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.source != widget.source) _failed = false;
  }

  String get _initials => widget.alt
      .trim()
      .split(RegExp(r'\s+'))
      .where((String word) => word.isNotEmpty)
      .take(2)
      .map((String word) => word[0].toUpperCase())
      .join();

  @override
  Widget build(BuildContext context) {
    // asset:<uuid> / package / site-relative sources resolve against
    // the host SmartAssetsScope; unresolvable draws the stripes.
    final String source = smartResolveImageSource(
            widget.source, SmartAssetsScope.maybeOf(context)) ??
        '';
    Widget? image;
    if (source.isNotEmpty && !_failed) {
      // The web app's own pictures have an address on the same site: /api/...
      if (RegExp(r'^(https?://|/)', caseSensitive: false).hasMatch(source)) {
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
            return _fallback();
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
                      _fallback(),
            );
          } on FormatException {
            image = null;
          }
        }
      }
    }
    return SizedBox.expand(child: image ?? _fallback());
  }

  Widget _fallback() {
    if (widget.initials && _initials.isNotEmpty) {
      // Web .smart-image-initials: circle min(72px, 80%), #E5F0FF fill,
      // blue bold initials.
      return Semantics(
        image: true,
        label: widget.alt,
        child: LayoutBuilder(
          builder: (BuildContext context, BoxConstraints constraints) {
            // clamp(16px, 2.2vw, 26px)
            final double size = (MediaQuery.sizeOf(context).width * 0.022)
                .clamp(16, 26)
                .toDouble();
            final TextStyle style = smartTextStyle(
              fontSize: size,
              color: const Color(0xFF007AFF),
              fontWeight: FontWeight.w700,
            ).copyWith(letterSpacing: 0.02 * size);
            // A picture box is never narrower than the letters, nor the
            // circle lower than their line.
            final double room = math.max(constraints.maxWidth,
                smartTextWidth(context, _initials, style));
            final double across = math.min(72, room * 0.8);
            final double down = math.max(across, size * 1.5);
            // A circle taller than its room starts at the top.
            return OverflowBox(
              alignment: down > constraints.maxHeight
                  ? Alignment.topLeft
                  : Alignment.centerLeft,
              minWidth: room,
              maxWidth: room,
              minHeight: 0,
              maxHeight: double.infinity,
              child: Center(
                heightFactor: 1,
                child: Container(
                  width: across,
                  height: down,
                  alignment: Alignment.center,
                  decoration: SmartDecoration(
                    color: const Color(0xFFE5F0FF),
                    borderRadius: BorderRadius.all(
                        Radius.elliptical(across / 2, down / 2)),
                  ),
                  child: WebText(_initials,
                      maxLines: 1, softWrap: false, style: style),
                ),
              ),
            );
          },
        ),
      );
    }
    return Semantics(
      image: true,
      label: widget.alt.isNotEmpty ? '${widget.alt}: no image' : 'No image',
      child: const CustomPaint(
        painter: SmartStripesPainter(),
        size: Size.infinite,
      ),
    );
  }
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

class _PictureAndText extends MultiChildLayoutDelegate {
  _PictureAndText({
    required this.height,
    required this.fixed,
    required this.pictureLast,
  });

  final double height;
  final bool fixed;
  final bool pictureLast;

  @override
  void performLayout(Size size) {
    final double text = layoutChild(
            'text', BoxConstraints(minWidth: size.width, maxWidth: size.width))
        .height;
    final double room = math.max(0, size.height - text);
    final double picture = math.min(height, fixed ? room : room / 2);
    layoutChild(
        'picture', BoxConstraints.tight(Size(size.width, picture)));
    positionChild(
        'picture', Offset(0, pictureLast ? size.height - picture : 0));
    positionChild('text', Offset(0, pictureLast ? 0 : picture));
  }

  @override
  bool shouldRelayout(_PictureAndText old) => true;
}
