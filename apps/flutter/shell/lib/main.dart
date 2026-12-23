// GO Publish shell entry point.
//
// Run against a server:
//   flutter run --dart-define=SERVER_BASE=https://tenant.example
//   flutter run --dart-define=SERVER_BASE=https://go.example \
//     --dart-define=PLATFORM_BASE=https://platform.example \
//     --dart-define=CUSTOM_DOMAIN=till.tenant.example
// With no SERVER_BASE it renders a small built-in demo page (the
// part A start), so the shell still runs with no server.
import 'package:flutter/material.dart';

import 'secure_storage.dart';
import 'shell_app.dart';
import 'ui_page_renderer.dart';

const String _serverBase = String.fromEnvironment('SERVER_BASE');
const String _platformBase = String.fromEnvironment('PLATFORM_BASE');
const String _customDomain = String.fromEnvironment('CUSTOM_DOMAIN');
const String _timeZone = String.fromEnvironment('TIME_ZONE');

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // SQLCipher native library preparation (Android workaround) before
  // any offline database use; no-op on other platforms.
  await prepareSqlCipher();
  runApp(const GoPublishShellApp());
}

class GoPublishShellApp extends StatelessWidget {
  const GoPublishShellApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      debugShowCheckedModeBanner: false,
      home: _serverBase.isEmpty
          ? Scaffold(
              body: UiPageRenderer(
                uiPackage: _demoUiPackage,
                onAction: (String componentId, String event, Object? value) {
                  debugPrint('shell action: $componentId $event $value');
                },
              ),
            )
          : GoPublishShell(
              config: ShellConfig(
                serverBaseUrl: Uri.parse(_serverBase),
                platformBaseUrl:
                    _platformBase.isEmpty ? null : Uri.parse(_platformBase),
                customDomain: _customDomain.isEmpty ? null : _customDomain,
                timeZone: _timeZone.isEmpty ? null : _timeZone,
              ),
              live: true,
            ),
    );
  }
}

const Map<String, dynamic> _demoUiPackage = {
  'schemaVersion': 1,
  'kind': 'go-publish-ui-package',
  'homePageApiName': 'home',
  'pages': [
    {
      'apiName': 'home',
      'components': [
        {
          'id': 'root',
          'type': 'smart_container',
          'label': 'Root',
          'visible': true,
          'properties': {'backgroundColor': '#ffffff', 'gap': 12},
          'children': [
            {
              'id': 'title',
              'type': 'smart_label',
              'label': 'Title',
              'visible': true,
              'properties': {'textSource': 'GO Publish shell'},
              'children': [],
            },
            {
              'id': 'pay',
              'type': 'smart_button',
              'label': 'Pay',
              'visible': true,
              'properties': {'label': 'Pay'},
              'children': [],
            },
          ],
        },
      ],
    },
  ],
};
