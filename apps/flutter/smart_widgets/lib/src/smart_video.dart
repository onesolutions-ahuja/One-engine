// Hand-written rendering for Smart Video (`smart_video`),
// matching the web runtime (apps/web/src/component-libraries/
// smart_video + smart/shared). The generator never overwrites this
// file; generated properties live in smart_video.props.g.dart.

import 'package:flutter/widgets.dart';
import 'package:video_player/video_player.dart';

import 'smart_assets.dart';
import 'smart_binding.dart';
import 'smart_mask.dart';
import 'smart_render_helpers.dart';
import 'smart_types.dart';

part 'smart_video.props.g.dart';

/// Smart Video (`smart_video`), matching the web runtime in
/// look and behaviour. Constructor properties and defaults are generated
/// in smart_video.props.g.dart; see README.md for the full API.
/// Playback is the official video_player plugin behind this same API:
/// autoplay/muted/loop are on unless saved false (web off()), a
/// playlist (several URLs) advances on ended and does not loop,
/// imageFill maps fit=contain, stretch=fill, otherwise cover (web
/// objectFit), and there is no poster property - the black surface
/// shows until the first frame, as on the web. videoControls shows
/// play/pause, seek, time and mute; the browser's fullscreen button
/// has no equivalent here (the host owns fullscreen).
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
/// lines (http(s) or site paths only), exactly the web videoList rule,
/// plus the GO package forms the converter emits (assets/<uuid>.<ext>
/// and a runtime asset:<uuid>), resolved against SmartAssetsScope.
List<String> smartVideoList(Object? value) => (value?.toString() ?? '')
    .split(RegExp(r'[;\n]+'))
    .map((String item) => item.trim())
    .where((String item) =>
        RegExp(r'^(https?://|/|assets/|asset:)[^\s"<>]+$', caseSensitive: false)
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
  // changes, advance (wrapping) when a video ends.
  int _index = 0;
  String _listKey = '';
  VideoPlayerController? _controller;
  String _controllerSource = '';
  bool _completionHandled = false;
  bool? _mutedOverride;

  SmartVideo get video => widget.video;
  SmartBinding get bound => widget.bound;

  // Web off(): only false/'false'/0/'0' turn autoplay/muted/loop off;
  // unset (null here) is on.
  bool get _autoplay => video.videoAutoplay != false;
  bool get _muted => _mutedOverride ?? video.videoMuted != false;
  bool get _controls => video.videoControls == true;

  List<String> get _list {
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
  void dispose() {
    _controller?.removeListener(_onControllerValue);
    _controller?.dispose();
    super.dispose();
  }

  void _ensureController(String current, bool many, SmartAssets? assets) {
    final String? resolved = smartResolveImageSource(current, assets);
    if (resolved == null) {
      if (_controller != null) {
        _controller!.removeListener(_onControllerValue);
        _controller!.dispose();
        _controller = null;
        _controllerSource = '';
      }
      return;
    }
    if (_controller != null && _controllerSource == resolved) {
      _controller!.setLooping(!many && video.videoLoop != false);
      return;
    }
    _controller?.removeListener(_onControllerValue);
    _controller?.dispose();
    _completionHandled = false;
    final VideoPlayerController controller = VideoPlayerController.networkUrl(
        Uri.parse(resolved),
        httpHeaders: assets?.headers ?? const {});
    _controller = controller;
    _controllerSource = resolved;
    controller.addListener(_onControllerValue);
    controller.initialize().then((_) async {
      if (!mounted || _controller != controller) return;
      await controller.setLooping(!many && video.videoLoop != false);
      await controller.setVolume(_muted ? 0 : 1);
      if (_autoplay && bound.disabled != true) await controller.play();
      if (mounted) setState(() {});
    }).catchError((Object _) {
      // No player on this platform / unreachable source: the black
      // web surface stays, nothing is faked.
    });
  }

  void _onControllerValue() {
    final VideoPlayerController? controller = _controller;
    if (controller == null) return;
    final VideoPlayerValue value = controller.value;
    if (!value.isCompleted) {
      _completionHandled = false;
    } else if (!_completionHandled) {
      _completionHandled = true;
      final List<String> list = _list;
      if (list.isNotEmpty) {
        final String current = list[_index < list.length ? _index : 0];
        // Web ended(): fire ended with the finished URL, then advance.
        video.onEnded?.call(current);
        bound.onChange?.call(current);
        if (list.length > 1 && mounted) {
          setState(() => _index = (_index + 1) % list.length);
        }
      }
    }
    if (mounted) setState(() {});
  }

  String _timeText(Duration duration) {
    final int minutes = duration.inMinutes;
    final int seconds = duration.inSeconds % 60;
    return '$minutes:${seconds.toString().padLeft(2, '0')}';
  }

  Widget _controlsBar(VideoPlayerController? controller) {
    final VideoPlayerValue? value = controller?.value;
    final bool ready = value?.isInitialized == true;
    final bool playing = value?.isPlaying == true;
    final Duration position = value?.position ?? Duration.zero;
    final Duration duration = value?.duration ?? Duration.zero;
    final double fraction = duration.inMilliseconds > 0
        ? (position.inMilliseconds / duration.inMilliseconds).clamp(0, 1)
        : 0;
    Widget button(String label, String glyph, VoidCallback? onTap) {
      return Semantics(
        button: true,
        enabled: onTap != null,
        label: label,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: onTap,
          child: SizedBox(
            width: 40,
            height: 40,
            child: Center(
              child: WebText(glyph,
                  style: const TextStyle(
                      color: Color(0xFFFFFFFF), fontSize: 18, height: 1)),
            ),
          ),
        ),
      );
    }

    return Container(
      height: 44,
      padding: const EdgeInsets.symmetric(horizontal: 6),
      decoration: const SmartDecoration(color: Color(0x99000000)),
      child: Row(
        children: [
          button(
            playing ? 'Pause' : 'Play',
            playing ? '❚❚' : '▶',
            ready
                ? () => playing ? controller!.pause() : controller!.play()
                : null,
          ),
          Expanded(
            child: Semantics(
              label: 'Seek',
              value: '${_timeText(position)} of ${_timeText(duration)}',
              child: LayoutBuilder(
                builder: (BuildContext context, BoxConstraints constraints) {
                  void seek(Offset local) {
                    if (!ready || duration == Duration.zero) return;
                    final double at =
                        (local.dx / constraints.maxWidth).clamp(0, 1);
                    controller!.seekTo(Duration(
                        milliseconds: (duration.inMilliseconds * at).round()));
                  }

                  return GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTapDown: (TapDownDetails details) =>
                        seek(details.localPosition),
                    onHorizontalDragUpdate: (DragUpdateDetails details) =>
                        seek(details.localPosition),
                    child: SizedBox(
                      height: 40,
                      child: Center(
                        child: Stack(
                          children: [
                            Container(
                              height: 4,
                              decoration: SmartDecoration(
                                color: const Color(0x66FFFFFF),
                                borderRadius: BorderRadius.circular(2),
                              ),
                            ),
                            FractionallySizedBox(
                              widthFactor: fraction.toDouble(),
                              child: Container(
                                height: 4,
                                decoration: SmartDecoration(
                                  color: const Color(0xFFFFFFFF),
                                  borderRadius: BorderRadius.circular(2),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  );
                },
              ),
            ),
          ),
          const SizedBox(width: 8),
          WebText('${_timeText(position)} / ${_timeText(duration)}',
              style: const TextStyle(
                  color: Color(0xFFFFFFFF), fontSize: 12, height: 1)),
          button(
            _muted ? 'Unmute' : 'Mute',
            _muted ? '♪̸' : '♪',
            ready
                ? () {
                    setState(() => _mutedOverride = !_muted);
                    controller!.setVolume(_mutedOverride! ? 0 : 1);
                  }
                : null,
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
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
    _ensureController(
        current, list.length > 1, SmartAssetsScope.maybeOf(context));
    final VideoPlayerController? controller = _controller;
    final bool ready = controller?.value.isInitialized == true;
    final fill = smartFill(video.backgroundColor);
    final Color? border = smartColor(video.borderColor);
    // Web borderRadius is the raw saved radius: unset is square.
    final double cornerRadius = smartNumberIsTyped(video.radius)
        ? smartNumber(video.radius, 0, maximum: 600)
        : 0;
    final BoxFit fit = switch (video.imageFill) {
      'fit' => BoxFit.contain,
      'stretch' => BoxFit.fill,
      _ => BoxFit.cover,
    };
    Widget picture;
    if (ready) {
      final Size size = controller!.value.size;
      picture = FittedBox(
        fit: fit,
        clipBehavior: Clip.hardEdge,
        child: SizedBox(
          width: size.width > 0 ? size.width : 16,
          height: size.height > 0 ? size.height : 9,
          child: VideoPlayer(controller),
        ),
      );
    } else if (bound.working == true) {
      picture = const Center(
        child: SizedBox(
          width: 36,
          height: 36,
          child: SmartIconGlyph(iconId: 'spinner', color: Color(0xFFFFFFFF)),
        ),
      );
    } else {
      picture = const SizedBox.expand();
    }
    Widget surface = DecoratedBox(
      decoration: SmartDecoration(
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
        child: Stack(
          fit: StackFit.expand,
          children: [
            picture,
            if (_controls)
              Positioned(
                left: 0,
                right: 0,
                bottom: 0,
                child: _controlsBar(controller),
              ),
          ],
        ),
      ),
    );
    if (bound.onTap != null || _controls) {
      surface = MouseRegion(
        cursor: bound.disabled == true
            ? SystemMouseCursors.forbidden
            : SystemMouseCursors.click,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: bound.disabled == true
              ? null
              : bound.onTap != null
                  ? () => bound.onTap!.call(current)
                  : () {
                      if (!ready) return;
                      controller!.value.isPlaying
                          ? controller.pause()
                          : controller.play();
                    },
          child: surface,
        ),
      );
    }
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
