// Hand-written host asset resolution for smart_widgets. Not generated.
//
// The GO Publish converter rewrites a saved `asset:<uuid>` reference in
// ui.json to its package path `assets/<uuid>.<ext>` (the package carries
// the file; the manifest keeps the id -> path mapping). A record value
// can still arrive at runtime as `asset:<uuid>` (a photo field), and a
// saved source can be a site-relative path (`/images/logo.png`). The
// host supplies where the package is served from, once per page:
//
//   SmartAssetsScope(
//     assets: SmartAssets(
//       baseUrl: 'https://host.example/tenants/<id>/apps/<app>/package/',
//       assetPaths: {'<uuid>': 'assets/<uuid>.png', ...}, // manifest
//     ),
//     child: page,
//   )
//
// The shell (part B) builds baseUrl from the Go server package path and
// assetPaths from the package manifest; generated code (Agent 3) wraps
// its page the same way. Resolution rules, exactly:
//   - http:// / https:// / data: sources are used unchanged;
//   - `asset:<uuid>` (or a bare uuid, as the web TenantImage idPattern
//     accepts) resolves through assetPaths against baseUrl; with no
//     mapping it is baseUrl + assets/<uuid>: a record's own picture,
//     which the server finds by its id;
//   - `asset:<uuid>.<ext>` resolves to baseUrl + assets/<uuid>.<ext>;
//   - a site-relative path (`/x.png`) resolves against the origin of
//     baseUrl (scheme + host + port), like a browser;
//   - any other relative path (`assets/<uuid>.png`, `images/x.png`)
//     resolves against baseUrl itself;
//   - anything else (blank, the masked '••••', other schemes such as
//     blob:/javascript:) is unresolvable: stripes, never a guess.
// With no SmartAssetsScope (or no baseUrl) only http(s)/data: resolve.

import 'dart:convert';

import 'package:flutter/widgets.dart';

/// Where the host serves this app's package files from.
class SmartAssets {
  const SmartAssets(
      {this.baseUrl, this.assetPaths = const {}, this.headers = const {}});

  /// Absolute URL of the package root, with or without a trailing
  /// slash, e.g. the Go server package path for this tenant app.
  final String? baseUrl;

  /// Manifest mapping of asset uuid (lowercase) to its package path
  /// (`assets/<uuid>.<ext>`), for runtime `asset:<uuid>` values.
  final Map<String, String> assetPaths;

  /// Headers sent with every network image load (part B shell: the Go
  /// server asset route needs the session Bearer token). Empty = no
  /// headers, exactly as before.
  final Map<String, String> headers;

  @override
  bool operator ==(Object other) =>
      other is SmartAssets &&
      other.baseUrl == baseUrl &&
      other.assetPaths.length == assetPaths.length &&
      other.assetPaths.entries.every((MapEntry<String, String> entry) =>
          assetPaths[entry.key] == entry.value) &&
      other.headers.length == headers.length &&
      other.headers.entries.every((MapEntry<String, String> entry) =>
          headers[entry.key] == entry.value);

  @override
  int get hashCode => Object.hash(
        baseUrl,
        Object.hashAllUnordered(assetPaths.entries.map(
            (MapEntry<String, String> entry) =>
                Object.hash(entry.key, entry.value))),
        Object.hashAllUnordered(headers.entries.map(
            (MapEntry<String, String> entry) =>
                Object.hash(entry.key, entry.value))),
      );
}

/// Supplies [SmartAssets] to every smart widget below it. One per page;
/// changing it rebuilds only the widgets that read it.
class SmartAssetsScope extends InheritedWidget {
  const SmartAssetsScope({
    super.key,
    required this.assets,
    required super.child,
  });

  final SmartAssets assets;

  static SmartAssets? maybeOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<SmartAssetsScope>()?.assets;

  @override
  bool updateShouldNotify(SmartAssetsScope oldWidget) =>
      assets != oldWidget.assets;
}

final RegExp _assetReference = RegExp(
  r'^(?:asset:)?([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})(?:\.([a-z0-9]{1,8}))?$',
  caseSensitive: false,
);

String _joinBase(String baseUrl, String path) {
  final String base = baseUrl.endsWith('/') ? baseUrl : '$baseUrl/';
  return '$base${path.startsWith('/') ? path.substring(1) : path}';
}

/// Resolve one saved/record image source to a loadable URL, or null
/// when it cannot resolve (the widget then draws the web stripes).
/// See the file header for the exact rules.
String? smartResolveImageSource(String? source, SmartAssets? assets) {
  final String value = (source ?? '').trim();
  if (value.isEmpty || value == '••••') return null;
  if (RegExp(r'^https?://', caseSensitive: false).hasMatch(value) ||
      value.toLowerCase().startsWith('data:')) {
    return value;
  }
  final String? baseUrl = assets?.baseUrl?.trim();
  final bool hasBase = baseUrl != null && baseUrl.isNotEmpty;
  final RegExpMatch? asset = _assetReference.firstMatch(value);
  if (asset != null &&
      (value.toLowerCase().startsWith('asset:') || asset.group(2) == null)) {
    if (!hasBase) return null;
    final String uuid = asset.group(1)!.toLowerCase();
    final String? mapped =
        assets!.assetPaths[uuid] ?? assets.assetPaths[asset.group(1)!];
    if (mapped != null && mapped.isNotEmpty) {
      return RegExp(r'^https?://', caseSensitive: false).hasMatch(mapped)
          ? mapped
          : _joinBase(baseUrl, mapped);
    }
    final String? extension = asset.group(2);
    if (extension != null) {
      return _joinBase(baseUrl, 'assets/$uuid.$extension');
    }
    // A record's own picture (a product photo): the server knows it by id.
    return _joinBase(baseUrl, 'assets/$uuid');
  }
  if (RegExp(r'^[a-z][a-z0-9+.-]*:', caseSensitive: false).hasMatch(value)) {
    return null;
  }
  if (!hasBase) return null;
  if (value.startsWith('//')) {
    final Uri? base = Uri.tryParse(baseUrl);
    return base != null && base.hasScheme ? '${base.scheme}:$value' : null;
  }
  if (value.startsWith('/')) {
    final Uri? base = Uri.tryParse(baseUrl);
    // The app is on the same site: the address is already whole.
    if (base == null || !base.hasAuthority) return value;
    return '${base.origin}$value';
  }
  return _joinBase(baseUrl, value);
}

/// A picture by its address. One on another site is asked for without the
/// app's own headers, and when that site keeps scripts from reading it the
/// browser shows it itself, as in the published app.
Widget smartNetworkPicture(
  BuildContext context,
  String source, {
  BoxFit? fit,
  String? alt,
  required ImageErrorWidgetBuilder errorBuilder,
}) {
  final SmartAssets? assets = SmartAssetsScope.maybeOf(context);
  final Uri? address = Uri.tryParse(source);
  final bool elsewhere = address != null &&
      address.hasAuthority &&
      address.host != Uri.tryParse(assets?.baseUrl ?? '')?.host &&
      address.host != Uri.base.host;
  return Image.network(
    source,
    headers: elsewhere || (assets?.headers.isEmpty ?? true)
        ? null
        : assets!.headers,
    webHtmlElementStrategy: elsewhere
        ? WebHtmlElementStrategy.fallback
        : WebHtmlElementStrategy.never,
    fit: fit,
    semanticLabel: alt,
    errorBuilder: errorBuilder,
  );
}

/// The [ImageProvider] for one source under the host [assets], or null
/// when unresolvable. data: images decode from base64 (web accepts
/// png/jpeg/webp/gif data URIs); everything else loads over the
/// network, so an asset:/relative source only loads once resolved.
ImageProvider? smartImageProvider(String? source, SmartAssets? assets) {
  final String? resolved = smartResolveImageSource(source, assets);
  if (resolved == null) return null;
  if (resolved.toLowerCase().startsWith('data:')) {
    final int comma = resolved.indexOf(',');
    if (comma < 0) return null;
    try {
      return MemoryImage(base64Decode(resolved.substring(comma + 1)));
    } on FormatException {
      return null;
    }
  }
  return NetworkImage(resolved,
      headers:
          assets == null || assets.headers.isEmpty ? null : assets.headers);
}

/// Web part offset (SmartPartPlacement.js smartPartOffsetStyle):
/// <prefix>OffsetX/Y in px from where the part normally sits, rounded
/// and clamped to +-2000; unset/non-numeric is no offset. Layout is
/// unchanged (CSS translate), so this wraps in Transform.translate and
/// returns [child] untouched when both offsets are zero.
Widget smartPartOffset(Object? offsetX, Object? offsetY, Widget child) {
  double read(Object? value) {
    final double? parsed =
        value is num ? value.toDouble() : double.tryParse('${value ?? ''}');
    if (parsed == null || !parsed.isFinite) return 0;
    return parsed.round().clamp(-2000, 2000).toDouble();
  }

  final double x = read(offsetX);
  final double y = read(offsetY);
  if (x == 0 && y == 0) return child;
  return Transform.translate(offset: Offset(x, y), child: child);
}
