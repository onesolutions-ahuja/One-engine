// GO Publish shell entry point. Minimal part B start: renders a small
// built-in ui.json page so the shell runs; fetching the tenant package,
// platform login, offline cache and sync are later part B work.
import 'package:flutter/material.dart';

import 'ui_page_renderer.dart';

void main() {
  runApp(const GoPublishShellApp());
}

class GoPublishShellApp extends StatelessWidget {
  const GoPublishShellApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      debugShowCheckedModeBanner: false,
      home: Scaffold(
        body: SafeArea(
          child: UiPageRenderer(
            uiPackage: _demoUiPackage,
            onAction: (String componentId, String event, Object? value) {
              debugPrint('shell action: $componentId $event $value');
            },
          ),
        ),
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
