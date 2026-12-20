// Hand-written rendering for Smart Video (`smart_video`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_video + smart/shared). The generator never overwrites this
// file; generated properties live in smart_video.props.g.dart.

import 'package:flutter/widgets.dart';

import 'smart_binding.dart';
import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_types.dart';

part 'smart_video.props.g.dart';

/// Smart Video (`smart_video`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// GAP (Flutter SDK only, no new dependency): the SDK has no video
/// player, so this renders the exact web surface (black box, radius,
/// border, shadow, empty = hidden) and the playlist/source rules, but
/// cannot play, show controls, autoplay/mute/loop, or fire onEnded.
/// Proposed dependency: video_player (official Flutter plugin) behind
/// this same API; imageFill then maps fit=contain, stretch=fill,
/// otherwise cover, exactly like the web objectFit.
/// in smart_video.props.g.dart; see README.md for the full API.
class SmartVideo extends SmartVideoProps {
  const SmartVideo({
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
    super.height,
    super.imageFill,
    super.imageSource,
    super.objectApiName,
    super.pageIcon,
    super.radius,
    super.shadow,
    super.videoAutoplay,
    super.videoControls,
    super.videoLoop,
    super.videoMuted,
    super.width,
    super.onEnded,
  });

  @override
  Widget build(BuildContext context) {
    if (visible == false) return const SizedBox.shrink();
    return SmartBoundBuilder(
      binding: binding,
      builder: (BuildContext context, SmartBinding bound) => smartBindingWrap(
          bound, _SmartVideoSurface(video: this, bound: bound)),
    );
  }
}

/// The videos to play: one URL, or several separated by ";" or new
/// lines (http(s) or site paths only), exactly the web videoList rule.
List<String> smartVideoList(Object? value) => (value?.toString() ?? '')
    .split(RegExp(r'[;\n]+'))
    .map((String item) => item.trim())
    .where((String item) =>
        RegExp(r'^(https?://|/)[^\s"<>]+$', caseSensitive: false)
            .hasMatch(item))
    .toList();

class _SmartVideoSurface extends StatefulWidget {
  const _SmartVideoSurface({required this.video, required this.bound});

  final SmartVideo video;
  final SmartBinding bound;

  @override
  State<_SmartVideoSurface> createState() => _SmartVideoSurfaceState();
}

class _SmartVideoSurfaceState extends State<_SmartVideoSurface> {
  // Playlist position, as the web index state: reset when the list
  // changes, advance (wrapping) when a video ends. With no player in
  // the SDK nothing ends yet, so the first video stays current; the
  // state is kept so video_player drops in without an API change.
  int _index = 0;
  String _listKey = '';

  List<String> get _list {
    final SmartVideo video = widget.video;
    final SmartBinding bound = widget.bound;
    final String? boundText = smartBindingText(bound);
    if (boundText != null) return smartVideoList(boundText);
    final Map<String, Object?>? row = bound.record ??
        (bound.rows != null && bound.rows!.isNotEmpty
            ? bound.rows!.first
            : null);
    final String source = video.imageSource.trim();
    final RegExpMatch? field =
        RegExp(r'^=?\s*@((?:[A-Za-z][A-Za-z0-9_]*\.)*[A-Za-z][A-Za-z0-9_]*)$')
            .firstMatch(source);
    if (field != null) {
      if (row == null) return const <String>[];
      final String path = field.group(1)!;
      final Object? mentions = row['__mentionValues'];
      if (mentions is Map && mentions['@$path'] != null) {
        return smartVideoList(mentions['@$path']);
      }
      return smartVideoList(row[path.split('.').last]);
    }
    // A formula the host has not resolved plays nothing yet.
    if (source.startsWith('=') || source.contains('@')) {
      return const <String>[];
    }
    return smartVideoList(video.imageSource);
  }

  @override
  Widget build(BuildContext context) {
    final SmartVideo video = widget.video;
    final SmartBinding bound = widget.bound;
    final List<String> list = _list;
    final String key = list.join(';');
    if (key != _listKey) {
      _listKey = key;
      _index = 0;
    }
    // No playable source: hidden at runtime, like the web (the
    // "Video: set Image Source..." hint is builder-only).
    if (list.isEmpty) return const SizedBox.shrink();
    final String current = list[_index < list.length ? _index : 0];
    final fill = smartFill(video.backgroundColor);
    final Color? border = smartColor(video.borderColor);
    // Web borderRadius is the raw saved radius: unset is square.
    final double cornerRadius = smartNumberIsTyped(video.radius)
        ? smartNumber(video.radius, 0, maximum: 600)
        : 0;
    Widget surface = DecoratedBox(
      decoration: BoxDecoration(
        // Web .smart-video background is black; a picked
        // backgroundColor paints over it.
        color: fill.color ?? const Color(0xFF000000),
        gradient: fill.gradient,
        border: border == null ? null : Border.all(color: border),
        borderRadius: BorderRadius.circular(cornerRadius),
        boxShadow: smartShadow(video.shadow),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(cornerRadius),
        child: bound.working == true
            ? const Center(
                child: SizedBox(
                  width: 36,
                  height: 36,
                  child: SmartIconGlyph(
                      iconId: 'spinner', color: Color(0xFFFFFFFF)),
                ),
              )
            : const SizedBox.expand(),
      ),
    );
    if (bound.onTap != null) {
      surface = MouseRegion(
        cursor: bound.disabled == true
            ? SystemMouseCursors.forbidden
            : SystemMouseCursors.click,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap:
              bound.disabled == true ? null : () => bound.onTap!.call(current),
          child: surface,
        ),
      );
    }
    // The web <video> carries no label; its source is the accessible
    // value. Autoplay/muted/loop/controls/onEnded need a player (see
    // the class gap note) and are not faked here.
    return Semantics(
      container: true,
      explicitChildNodes: true,
      label: video.label?.isNotEmpty == true ? video.label : 'Video',
      value: current,
      enabled: bound.disabled == true ? false : null,
      child: surface,
    );
  }
}
