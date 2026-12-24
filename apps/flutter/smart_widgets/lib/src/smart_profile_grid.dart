// Hand-written rendering for Smart Profile Grid (`smart_profile_grid`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_profile_grid + smart/shared). The generator never overwrites this
// file; generated properties live in smart_profile_grid.props.g.dart.

import 'dart:convert';
import 'dart:math' as math;

import 'package:flutter/widgets.dart';

import 'smart_assets.dart';
import 'smart_binding.dart';
import 'smart_icon_library.g.dart';
import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_types.dart';

part 'smart_profile_grid.props.g.dart';

/// Smart Profile Grid (`smart_profile_grid`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_profile_grid.props.g.dart; see README.md for the full API.
class SmartProfileGrid extends SmartProfileGridProps {
  const SmartProfileGrid({
    super.key,
    super.binding,
    super.id,
    super.label,
    super.visible,
    super.position,
    super.region,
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
    super.cardDescription,
    super.cardMinWidth,
    super.cardPadding,
    super.cardWidth,
    super.cardsPerColumn,
    super.cardsPerRow,
    super.collectionFormula,
    super.contextApiName,
    super.defaultValueColor,
    super.detailsReveal,
    super.focusedCardBorderColor,
    super.focusedCardHeight,
    super.focusedCardShadow,
    super.focusedCardWidth,
    super.focusedTextBold,
    super.focusedTextColor,
    super.focusedTextSize,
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
    super.overlayBlur,
    super.overlayFrosted,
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
  Widget build(BuildContext context) => SmartBoundBuilder(
        binding: binding,
        builder: (BuildContext context, SmartBinding bound) {
          if (visible == false) return const SizedBox.shrink();
          return smartBindingWrap(
              bound, _SmartProfileGridBody(grid: this, bound: bound));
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

bool _truthy(Object? value) =>
    value == true ||
    value == 1 ||
    (value is String &&
        const ['true', 'yes', '1'].contains(value.trim().toLowerCase()));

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

bool _resolveBool(String source, Map<String, Object?> row, {String? propKey}) {
  if (propKey != null && smartHasRowProperty(row, propKey)) {
    return _truthy(smartRowProperty(row, propKey));
  }
  if (source.trim().isEmpty) return false;
  final RegExpMatch? simple =
      RegExp(r'^=?\s*@(?:[A-Za-z][A-Za-z0-9_]*\.)?([A-Za-z][A-Za-z0-9_]*)$')
          .firstMatch(source.trim());
  if (simple != null && row.containsKey(simple.group(1))) {
    return _truthy(row[simple.group(1)]);
  }
  return _truthy(_resolve(source, row));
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

class _SmartProfileGridBody extends StatefulWidget {
  const _SmartProfileGridBody({required this.grid, required this.bound});
  final SmartProfileGrid grid;
  final SmartBinding bound;

  @override
  State<_SmartProfileGridBody> createState() => _SmartProfileGridBodyState();
}

class _SmartProfileGridBodyState extends State<_SmartProfileGridBody> {
  final Set<String> _selectedIds = {};

  SmartProfileGrid get grid => widget.grid;
  SmartBinding get bound => widget.bound;

  List<Map<String, Object?>> get _rows => [
        for (final Map<String, Object?>? row in bound.rows ?? const [])
          if (row != null) row,
      ];

  bool get _selectable =>
      grid.selectionMode == 'single' || grid.selectionMode == 'multiple';

  Set<String> get _effectiveSelected {
    final Object? value = bound.value;
    if (value is List) return {for (final Object? item in value) '$item'};
    if (value != null && '$value'.isNotEmpty) return {'$value'};
    return _selectedIds;
  }

  void _selectRecord(Map<String, Object?> row) {
    final Object? recordId = row['Id'] ?? row['id'];
    final Map<String, Object?> payload = {'record': row, 'recordId': recordId};
    if (_selectable && recordId != null) {
      final String key = '$recordId';
      setState(() {
        if (grid.selectionMode == 'multiple') {
          if (!_selectedIds.remove(key)) _selectedIds.add(key);
        } else {
          _selectedIds
            ..clear()
            ..add(key);
        }
      });
      final List<String> next = _selectedIds.toList();
      bound.onChange?.call(grid.selectionMode == 'multiple' ? next : recordId);
      grid.onChange?.call({...payload, 'selectedRecordIds': next});
    }
    grid.onClick?.call(payload);
  }

  @override
  Widget build(BuildContext context) {
    final List<Map<String, Object?>> rows = _rows;
    final int columns =
        smartNumber(grid.cardsPerRow, 3, minimum: 1, maximum: 12).floor();
    final int rowCount =
        smartNumber(grid.cardsPerColumn, 3, minimum: 1, maximum: 40).floor();
    final double gap = smartNumber(grid.gap, 12, maximum: 160);
    // Web gridCardWidth/Height: typed card body size, else the default
    // 600x350 footprint split by columns/rows, at least the card minimum.
    final double cardWidth = smartNumberIsTyped(grid.cardBodyWidth)
        ? smartNumber(grid.cardBodyWidth, 180, minimum: 96, maximum: 1200)
        : math.max(
            smartNumber(grid.cardMinWidth, 180, minimum: 96, maximum: 1200),
            ((600 - 8 - (columns - 1) * gap) / columns).floorToDouble());
    final double cardHeight = smartNumberIsTyped(grid.cardBodyHeight)
        ? smartNumber(grid.cardBodyHeight, 96, minimum: 24, maximum: 1200)
        : math.max(rowCount == 1 ? 24 : 96,
            ((350 - 8 - (rowCount - 1) * gap) / rowCount).floorToDouble());
    final fill = smartFill(grid.gridBackgroundColor);

    Widget content;
    if (rows.isEmpty) {
      if (bound.working == true) {
        content = _loadingState('Loading cards');
      } else if (bound.error != null && bound.error!.isNotEmpty) {
        content = Center(
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            child: WebText(
              bound.error!,
              textAlign: TextAlign.center,
              style:
                  smartTextStyle(fontSize: 14, color: const Color(0xFFDC2626)),
            ),
          ),
        );
      } else {
        content = Center(
          child: Semantics(
            container: true,
            liveRegion: true,
            label: 'Nothing to show yet',
            child: Opacity(
              opacity: 0.85,
              child: Padding(
                padding:
                    const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                child: WebText(
                  'Nothing to show yet',
                  textAlign: TextAlign.center,
                  style: smartTextStyle(
                    fontSize: 14,
                    color: smartColor(grid.supportingTextColor) ??
                        smartColor(grid.headerTextColor) ??
                        smartColor(grid.labelColor) ??
                        const Color(0xFF1D1D1F),
                  ),
                ),
              ),
            ),
          ),
        );
      }
    } else {
      final Set<String> selected = _effectiveSelected;
      content = LayoutBuilder(
        builder: (BuildContext context, BoxConstraints constraints) {
          final double totalWidth =
              columns * cardWidth + (columns - 1) * gap + 8;
          final Widget gridView = GridView.builder(
            // A wider component shows more room, never wider cards.
 padding: EdgeInsets.fromLTRB(4, 4,
 4 + math.max(0, constraints.maxWidth - totalWidth), 4),
            gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
              crossAxisCount: columns,
              mainAxisSpacing: gap,
              crossAxisSpacing: gap,
              mainAxisExtent: cardHeight,
            ),
            itemCount: rows.length,
            itemBuilder: (BuildContext context, int index) {
              final Map<String, Object?> row = rows[index];
              final Object? recordId = row['Id'] ?? row['id'];
              final bool isSelected =
                  recordId != null && selected.contains('$recordId');
              return SmartLayerOrigin(child: _card(row, isSelected));
            },
          );
          // Fixed card tracks like the web: a narrower component scrolls
          // sideways instead of shrinking the cards.
          if (constraints.maxWidth >= totalWidth) return gridView;
          return SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: SizedBox(
              width: totalWidth,
              height: constraints.maxHeight,
              child: gridView,
            ),
          );
        },
      );
    }

    return Semantics(
      container: true,
      label: 'Product cards',
      child: Container(
        decoration: SmartDecoration(
          color: fill.color,
          gradient: fill.gradient,
          border: smartColor(grid.gridBorderColor) == null
              ? null
              : Border.all(color: smartColor(grid.gridBorderColor)!),
          borderRadius: BorderRadius.circular(
              smartNumber(grid.gridRadius, 0, maximum: 600)),
          boxShadow: smartShadow(grid.gridShadow),
        ),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(
              smartNumber(grid.gridRadius, 0, maximum: 600)),
          child: content,
        ),
      ),
    );
  }

  /// A card that is one big button gives its text a button's spacing.
  bool get _tight => !(grid.onClick != null && !_selectable);

  Widget _card(Map<String, Object?> row, bool selected) {
    final bool disabled =
        bound.disabled == true || _resolveBool(grid.itemDisabledWhen, row,
            propKey: 'itemDisabledWhen');
    final String header = _resolve(grid.textSource, row, propKey: 'textSource')
        .ifEmpty(grid.textSource.trim().isEmpty ? (grid.label ?? '') : '');
    final String description =
        _resolve(grid.cardDescription, row, propKey: 'cardDescription');
    final String badge = _resolve(grid.badgeText, row, propKey: 'badgeText');
    final String image =
        _resolve(grid.imageSource, row, propKey: 'imageSource');
    final bool actionable = grid.onClick != null;
    final bool cardTappable = !disabled && (_selectable || actionable);
    final bool detailsHidden = grid.detailsReveal == 'selected' && !selected;
    final double padding = smartNumber(grid.cardPadding, 10, maximum: 160);
    final double radius = smartNumber(grid.radius, 12);
    final bool focused = selected;
    final Color? focusedText =
        focused ? smartColor(grid.focusedTextColor) : null;
    final FontWeight? focusedWeight = focused && grid.focusedTextBold != null
        ? (grid.focusedTextBold! ? FontWeight.w700 : FontWeight.w400)
        : null;
    final double textSize = focused && smartNumberIsTyped(grid.focusedTextSize)
        ? smartNumber(grid.focusedTextSize, 16, minimum: 8)
        : smartNumber(grid.textSize, 16, minimum: 8);

    Widget? headerNode;
    if (header.isNotEmpty &&
        smartNumber(grid.headerBoxHeight, 44, maximum: 1200) > 0) {
      final bool fixedHeader = smartNumberIsTyped(grid.headerBoxHeight);
      final double headerHeight =
          smartNumber(grid.headerBoxHeight, 44, maximum: 1200);
      headerNode = Container(
        height: fixedHeader || !(grid.headerWrapText ?? grid.wrapText)
            ? headerHeight
            : null,
        constraints: BoxConstraints(minHeight: headerHeight),
        width: smartNumberIsTyped(grid.headerBoxWidth)
            ? smartNumber(grid.headerBoxWidth, 0, maximum: 1200)
            : null,
        padding: EdgeInsets.symmetric(
            horizontal: padding,
            vertical: fixedHeader
                ? math.min(
                    padding == 10 ? 4 : padding,
                    math.max(
                        0,
                        ((headerHeight - (textSize * 1.2).ceilToDouble()) / 2)
                            .floorToDouble()))
                : padding == 10
                    ? 4
                    : padding),
        decoration: SmartDecoration(
          color: smartFill(grid.headerBodyColor).color,
          gradient: smartFill(grid.headerBodyColor).gradient,
          border: smartColor(grid.headerBorderColor) == null
              ? null
              : Border.all(color: smartColor(grid.headerBorderColor)!),
          borderRadius: BorderRadius.circular(
              smartNumber(grid.headerRadius, 0, maximum: 600)),
          boxShadow: smartShadow(grid.headerShadow),
        ),
        alignment: fixedHeader
            ? null
            : switch (grid.headerAlignment ?? grid.labelAlignment) {
          'center' => Alignment.center,
          'right' => Alignment.centerRight,
          _ => Alignment.centerLeft,
        },
        child: _placed(fixedHeader, grid.headerAlignment ?? grid.labelAlignment,
            WebText(
          header,
          breakWords: true,
          textAlign:
              smartTextAlign(grid.headerAlignment ?? grid.labelAlignment),
          softWrap: (grid.headerWrapText ?? grid.wrapText),
          overflow: TextOverflow.clip,
          style: smartTextStyle(
            tight: _tight,
            height: 1.5,
            fontSize: smartNumberIsTyped(grid.headerTextSize)
                ? smartNumber(grid.headerTextSize, 16, minimum: 8, maximum: 96)
                : textSize,
            color: focusedText ??
                smartColor(grid.headerTextColor) ??
                smartColor(grid.defaultValueColor) ??
                smartColor(grid.labelColor) ??
                const Color(0xFF1D1D1F),
            fontWeight: focusedWeight ??
                (grid.headerBold ? FontWeight.w700 : FontWeight.w400),
          ),
        )),
      );
    }

    // Profile cards carry one supporting line under the name (the web
    // card description); there is no value/button footer on this kind.
    if (headerNode != null && smartNumberIsTyped(grid.headerBoxWidth)) {
      headerNode = Align(
          alignment: Alignment.centerLeft, heightFactor: 1, child: headerNode);
    }

    Widget? detailsNode;
    final bool showDescription = description.isNotEmpty && !detailsHidden;
    if (showDescription) {
      detailsNode = Padding(
        // Web .smart-card-details padding 4px 10px 10px until Card
        // Padding is set (the filled default 10 means unset, as in
        // smart_id_card); all-round 10 pushed the role line down
        // into the card edge.
        padding: padding == 10
            ? const EdgeInsets.fromLTRB(10, 4, 10, 10)
            : EdgeInsets.all(padding),
        child: Align(
          alignment: Alignment.centerLeft,
          heightFactor: 1,
          child: SizedBox(
          width: smartNumberIsTyped(grid.supportingBoxWidth)
              ? null
              : double.infinity,
          child: Container(
          width: smartNumberIsTyped(grid.supportingBoxWidth)
              ? smartNumber(grid.supportingBoxWidth, 0, maximum: 1200)
              : null,
          constraints: BoxConstraints(
            minHeight: smartNumberIsTyped(grid.supportingBoxHeight)
                ? smartNumber(grid.supportingBoxHeight, 0, maximum: 1200)
                : 0,
          ),
          decoration: SmartDecoration(
            color: smartFill(grid.supportingBackgroundColor).color,
            gradient: smartFill(grid.supportingBackgroundColor).gradient,
            border: smartColor(grid.supportingBorderColor) == null
                ? null
                : Border.all(color: smartColor(grid.supportingBorderColor)!),
            borderRadius: BorderRadius.circular(
                smartNumber(grid.supportingRadius, 0, maximum: 600)),
            boxShadow: smartShadow(grid.supportingShadow),
          ),
          child: WebText(
            description,
            breakWords: true,
            textAlign: smartTextAlign(grid.supportingAlignment),
            softWrap: grid.supportingWrapText,
            overflow: TextOverflow.clip,
            style: smartTextStyle(tight: _tight, 
              fontSize: smartNumberIsTyped(grid.supportingTextSize)
                  ? smartNumber(grid.supportingTextSize, 14,
                      minimum: 8, maximum: 96)
                  : textSize * 0.85,
              color: focusedText ??
                  smartColor(grid.supportingTextColor) ??
                  const Color(0xFF667085),
              fontWeight: focusedWeight ??
                  (grid.supportingBold ? FontWeight.w700 : FontWeight.w400),
              height: 1.35,
            ),
          ),
        ))),
      );
    }

    final String placement = grid.imagePlacement;
    final bool horizontal = placement == 'left' || placement == 'right';
    final bool overlay = placement == 'overlay';
    final bool shaped = !overlay && grid.imageShape.startsWith('shape:');
    final Widget? imageNode =
        _image(image, header, horizontal, shaped, padding);

    Widget body;
    if (overlay) {
      final double inset = padding;
      body = Stack(
        fit: StackFit.expand,
        children: [
          if (imageNode != null) Positioned.fill(child: imageNode),
          Positioned(
            left: inset,
            right: inset,
            bottom: inset,
            child: smartOverlayBox(
              frosted: grid.overlayFrosted,
              blur: grid.overlayBlur,
              radius: math.max(0, radius - (inset / 2).round()),
              color: (selected && grid.selectedCardColor != null
                      ? smartColor(grid.selectedCardColor)
                      : smartFill(grid.backgroundColor).color) ??
                  const Color(0xFFFFFFFF),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (headerNode != null) headerNode,
                  if (detailsNode != null) detailsNode,
                ],
              ),
            ),
          ),
        ],
      );
    } else if (horizontal) {
      // CSS flex row: the title has half the card, the details are as wide as
      // they need, and the picture gets what is left (or its own width).
      final bool ownWidth = shaped || smartNumberIsTyped(grid.imageWidth);
      final Widget? picture = imageNode == null
          ? null
          : ownWidth
              ? imageNode
              : Expanded(child: imageNode);
      body = LayoutBuilder(
        builder: (BuildContext context, BoxConstraints box) => Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (placement == 'left' && picture != null) picture,
            if (headerNode != null)
              if (picture != null && !ownWidth)
                SizedBox(
                    width: box.maxWidth / 2, child: Center(child: headerNode))
              else
                Expanded(child: Center(child: headerNode)),
            if (placement == 'right' && picture != null) picture,
            if (detailsNode != null)
              Align(
                alignment: Alignment.topLeft,
                widthFactor: 1,
                child: IntrinsicWidth(child: detailsNode),
              ),
          ],
        ),
      );
    } else if (shaped) {
      // Web card overflow-y is auto: a tall shaped image scrolls.
      body = SingleChildScrollView(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (imageNode != null)
              Padding(
                // Web shaped image margin: gap above AND below the
                // avatar; top-only left it offset against the name.
                padding: EdgeInsets.symmetric(vertical: padding),
                child: Center(child: imageNode),
              ),
            if (headerNode != null) headerNode,
            if (detailsNode != null) detailsNode,
          ],
        ),
      );
    } else if (placement == 'bottom') {
      body = Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (headerNode != null) headerNode,
          if (imageNode != null) _roomForImage(imageNode),
          if (detailsNode != null) detailsNode,
        ],
      );
    } else {
      body = Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (imageNode != null) _roomForImage(imageNode),
          if (headerNode != null) headerNode,
          if (detailsNode != null) detailsNode,
        ],
      );
    }

    final Color cardFill = (selected && grid.selectedCardColor != null
            ? smartColor(grid.selectedCardColor)
            : smartFill(grid.backgroundColor).color) ??
        const Color(0xFFFFFFFF);
    final double stroke =
        smartAppearanceNumber(null, 0, 24) ?? 1;
    Widget card = Container(
      decoration: SmartDecoration(
        color: cardFill,
        gradient: selected ? null : smartFill(grid.backgroundColor).gradient,
        border: Border.all(
          color: (focused ? smartColor(grid.focusedCardBorderColor) : null) ??
              smartColor(grid.borderColor) ??
              const Color(0xFFE2E8F0),
        ),
        borderRadius: BorderRadius.circular(radius),
        boxShadow: smartShadow(focused && grid.focusedCardShadow != null
            ? grid.focusedCardShadow!
            : grid.shadow),
      ),
      child: ClipRRect(
        borderRadius:
            BorderRadius.circular(math.max(0, radius - stroke)),
        child: Stack(
          fit: StackFit.expand,
          children: [
            body,
            if (badge.isNotEmpty) _badge(badge),
          ],
        ),
      ),
    );
    if (focused &&
        (smartNumberIsTyped(grid.focusedCardWidth) ||
            smartNumberIsTyped(grid.focusedCardHeight))) {
      card = Center(
        child: SizedBox(
          width: smartNumberIsTyped(grid.focusedCardWidth)
              ? smartNumber(grid.focusedCardWidth, 0, maximum: 1200)
              : null,
          height: smartNumberIsTyped(grid.focusedCardHeight)
              ? smartNumber(grid.focusedCardHeight, 0, maximum: 1200)
              : null,
          child: card,
        ),
      );
    }
    return Semantics(
      button: cardTappable,
      selected: selected,
      enabled: !disabled,
      label: [header, description, badge]
          .where((String part) => part.isNotEmpty)
          .join(', '),
      onTap: cardTappable ? () => _selectRecord(row) : null,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: cardTappable ? () => _selectRecord(row) : null,
        child: Opacity(opacity: disabled ? 0.5 : 1, child: card),
      ),
    );
  }

  /// The picture takes the room the text leaves, up to its own height.
  Widget _roomForImage(Widget image) => Flexible(
        child: ConstrainedBox(
          constraints: BoxConstraints(
              maxHeight: smartNumber(grid.imageHeight, 220, maximum: 1200)),
          child: image,
        ),
      );

  static Widget _placed(bool fixed, String? alignment, Widget text) => fixed
      ? SmartSafeCenter(alignment: alignment ?? 'left', child: text)
      : text;

  Widget? _image(String image, String header, bool horizontal, bool shaped,
      double padding) {
    final bool hasImageHeight = smartNumberIsTyped(grid.imageHeight);
    final double imageHeight =
        smartNumber(grid.imageHeight, 220, maximum: 1200);
    final double? imageWidth = smartNumberIsTyped(grid.imageWidth)
        ? smartNumber(grid.imageWidth, 0, maximum: 1200)
        : null;
    if (horizontal && !shaped && imageWidth == 0) return null;
    if (!horizontal && !shaped && imageHeight == 0 && hasImageHeight) {
      return null;
    }

    Widget picture;
    final String resolvedImage =
        smartResolveImageSource(image, SmartAssetsScope.maybeOf(context)) ?? '';
    if (resolvedImage.isNotEmpty) {
      final String image = resolvedImage;
      final BoxFit fit = switch (grid.imageFill) {
        'fit' => BoxFit.contain,
        'stretch' => BoxFit.fill,
        _ => BoxFit.cover,
      };
      if (image.startsWith('data:image/') && image.contains(',')) {
        try {
          picture = Image.memory(
            base64Decode(image.substring(image.indexOf(',') + 1)),
            fit: fit,
            errorBuilder:
                (BuildContext context, Object error, StackTrace? stackTrace) =>
                    _imagePlaceholder(header),
          );
        } catch (_) {
          picture = _imagePlaceholder(header);
        }
      } else if (RegExp(r'^(https?://|/)', caseSensitive: false)
          .hasMatch(image)) {
        // The web app's own pictures are on the same site: /api/...
        picture = Image.network(
          image,
          headers: SmartAssetsScope.maybeOf(context)?.headers.isEmpty ?? true
              ? null
              : SmartAssetsScope.maybeOf(context)!.headers,
          fit: fit,
          errorBuilder:
              (BuildContext context, Object error, StackTrace? stackTrace) =>
                  _imagePlaceholder(header),
        );
      } else {
        picture = _imagePlaceholder(header);
      }
    } else if (grid.imageIcon.trim().isNotEmpty &&
        !grid.imageIcon.startsWith('shape:') &&
        !smartIcons.containsKey(grid.imageIcon.trim())) {
      // An icon that is not in the library leaves the picture area empty.
      picture = const SizedBox.expand();
    } else if (grid.imageIcon.trim().isNotEmpty &&
        !grid.imageIcon.startsWith('shape:')) {
      picture = LayoutBuilder(
        builder: (BuildContext context, BoxConstraints constraints) {
          final double size = smartNumberIsTyped(grid.imageIconSize)
              ? smartNumber(grid.imageIconSize, 48, minimum: 4, maximum: 1200)
              : math.min(constraints.maxWidth, constraints.maxHeight) / 2;
          return Center(
            child: SizedBox(
              width: size,
              height: size,
              child: SmartIconGlyph(
                iconId: grid.imageIcon.trim(),
                color:
                    smartColor(grid.imageIconColor) ?? const Color(0xFFFFFFFF),
              ),
            ),
          );
        },
      );
    } else {
      picture = _imagePlaceholder(header);
    }

    Widget box = Container(
      decoration: SmartDecoration(
        color: smartFill(grid.imageBackgroundColor).color,
        gradient: smartFill(grid.imageBackgroundColor).gradient,
        border: smartColor(grid.imageBorderColor) == null
            ? null
            : Border.all(color: smartColor(grid.imageBorderColor)!),
        borderRadius: BorderRadius.circular(
            smartNumber(grid.imageRadius, 0, maximum: 600)),
        boxShadow: smartShadow(grid.imageShadow),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(
            smartNumber(grid.imageRadius, 0, maximum: 600)),
        child: SizedBox.expand(child: picture),
      ),
    );
    if (shaped) {
      final double shapeWidth = horizontal
          ? (imageWidth ?? 120)
          : (imageWidth ?? (hasImageHeight ? imageHeight : 120));
      final double shapeHeight = horizontal
          ? (hasImageHeight ? imageHeight : shapeWidth)
          : (hasImageHeight ? imageHeight : shapeWidth);
      return Padding(
        padding: horizontal
            ? EdgeInsets.symmetric(horizontal: padding)
            : EdgeInsets.zero,
        child: Center(
          child: SizedBox(
            width: shapeWidth,
            height: shapeHeight,
            child: SmartShapeMask(
              shapeId: grid.imageShape,
              child: ClipRRect(
                borderRadius: smartShapeRadius(grid.imageShape,
                    smartNumber(grid.imageRadius, 12, maximum: 600)),
                child: box,
              ),
            ),
          ),
        ),
      );
    }
    if (horizontal) {
      // Typed width is fixed; untyped the web splits the card 50/50, which
      // the Row in _card does with two Expanded children.
      return imageWidth == null ? box : SizedBox(width: imageWidth, child: box);
    }
    if (hasImageHeight) {
      return SizedBox(height: imageHeight, child: box);
    }
    return box;
  }

  Widget _imagePlaceholder(String header) {
    return Semantics(
      image: true,
      label: header.isEmpty ? 'No image' : '$header: no image',
      child: const CustomPaint(painter: SmartStripesPainter()),
    );
  }

  Widget _badge(String badge) {
    final Color fill =
        smartColor(grid.badgeBodyColor) ?? const Color(0xFF007AFF);
    final Alignment alignment = switch (grid.badgeAlignment) {
      'image-top-left' => Alignment.topLeft,
      'image-bottom-left' || 'text-left' => Alignment.bottomLeft,
      'image-bottom-right' ||
      'text-right' ||
      'text-bottom' =>
        Alignment.bottomRight,
      'image-center' => Alignment.center,
      'image-top-center' => Alignment.topCenter,
      'image-bottom-center' || 'text-center' => Alignment.bottomCenter,
      _ => Alignment.topRight,
    };
    return Positioned.fill(
      child: Padding(
        padding: const EdgeInsets.all(8),
        child: Align(
          alignment: alignment,
          child: smartPartOffset(
            grid.badgeOffsetX,
            grid.badgeOffsetY,
            Container(
              width: smartNumberIsTyped(grid.badgeWidth)
                  ? smartNumber(grid.badgeWidth, 0, maximum: 1200)
                  : null,
              height: smartNumberIsTyped(grid.badgeHeight)
                  ? smartNumber(grid.badgeHeight, 0, maximum: 1200)
                  : null,
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
              decoration: SmartDecoration(
                color: fill,
                border: smartColor(grid.badgeBorderColor) == null
                    ? null
                    : Border.all(color: smartColor(grid.badgeBorderColor)!),
                borderRadius: BorderRadius.circular(
                    smartNumber(grid.badgeRadius, 999, maximum: 600)),
                boxShadow: smartShadow(grid.badgeShadow),
              ),
              child: Align(widthFactor: 1, heightFactor: 1, alignment: Alignment.centerLeft, child: WebText(
                badge,
                textAlign: smartTextAlign(grid.badgeTextAlignment),
                softWrap: grid.badgeWrapText,
                overflow: TextOverflow.clip,
                style: smartTextStyle(tight: _tight, height: 1.5, 
                  fontSize: smartNumber(grid.badgeTextSize, 12, maximum: 96),
                  color: smartReadableText(fill, smartColor(grid.badgeTextColor)),
                  fontWeight:
                      grid.badgeBold ? FontWeight.w700 : FontWeight.w400,
                ),
              )),
            ),
          ),
        ),
      ),
    );
  }
}

extension on String {
  String ifEmpty(String fallback) => isEmpty ? fallback : this;
}

