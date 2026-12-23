// Printers and paper on the phone app. A network printer is reached
// through the server, like everywhere; anything else prints with the
// phone's own print window. What a phone cannot do is said in words.
import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/widgets.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';
import 'package:smart_widgets/smart_widgets.dart';

import 'token_store.dart';

class ShellDevices implements SmartDeviceHost {
  ShellDevices({
    required this.server,
    required this.tokenStore,
    required this.serverHost,
    required this.appName,
    required this.context,
    required this.page,
  });

  @override
  final SmartPageServer server;
  final TokenStore tokenStore;
  final String serverHost;
  final String Function() appName;
  final BuildContext? Function() context;
  final WidgetBuilder? Function(String name, String recordId) page;

  @override
  String get app => appName();

  @override
  BuildContext? get overlay => context();

  @override
  WidgetBuilder? paper(String name, String recordId) => page(name, recordId);

  @override
  Future<Map<String, Object?>> device(
      String name, Map<String, Object?> input) async {
    switch (name) {
      case 'print':
        await _print(input);
        return const <String, Object?>{};
      case 'host':
        return <String, Object?>{'host': serverHost};
      case 'remember':
        final String key = 'note.${input['name']}';
        final Object? value = input['value'];
        if (value is String) await tokenStore.write(key, value);
        return <String, Object?>{'value': await tokenStore.read(key) ?? ''};
      case 'send':
        throw SmartPageError(
            '${input['name'] ?? 'This device'} is a ${input['connection']} '
            'device. The phone app reaches Network printers only.');
      case 'openSecond':
      case 'closeSecond':
        throw const SmartPageError('A phone has no second screen. '
            'Pair a customer display instead.');
      case 'openWindow':
        throw const SmartPageError('A phone has no second window.');
      case 'location':
        throw const SmartPageError(
            'LOCATION is not available in the phone app yet.');
    }
    throw SmartPageError('"$name" is not available on this phone');
  }

  /// The phone's own print window, at the designed size.
  static Future<void> _print(Map<String, Object?> job) async {
    final Uint8List document = await shellPaperDocument(job);
    await Printing.layoutPdf(
      name: 'Print',
      format: _format(job),
      onLayout: (_) async => document,
    );
  }

  static PdfPageFormat _format(Map<String, Object?> job) => PdfPageFormat(
        (job['width']! as num) * 0.75,
        (job['height']! as num) * 0.75,
      );
}

/// The drawn pictures as one PDF: a CSS pixel is three quarters of a point.
Future<Uint8List> shellPaperDocument(Map<String, Object?> job) async {
  final double width = (job['width']! as num).toDouble();
  final double height = (job['height']! as num).toDouble();
  final pw.Document document = pw.Document();
  List<pw.Widget> page = <pw.Widget>[];
  double used = 0;
  void finish() {
    if (page.isEmpty) return;
    final List<pw.Widget> parts = page;
    document.addPage(pw.Page(
      pageFormat: PdfPageFormat(width * 0.75, height * 0.75),
      margin: pw.EdgeInsets.zero,
      build: (_) => pw.Column(children: parts),
    ));
    page = <pw.Widget>[];
    used = 0;
  }

  for (final Object? item in job['pictures']! as List<Object?>) {
    final Map<Object?, Object?> picture = item! as Map<Object?, Object?>;
    final double high = (picture['height']! as num).toDouble();
    if (used + high > height + 1) finish();
    page.add(pw.Image(
      pw.MemoryImage(base64Decode(picture['png']! as String)),
      width: width * 0.75,
      // Rounding never pushes the last piece onto another page.
      height: (used + high > height ? height - used : high) * 0.75,
      fit: pw.BoxFit.fill,
    ));
    used += high;
  }
  finish();
  return document.save();
}
