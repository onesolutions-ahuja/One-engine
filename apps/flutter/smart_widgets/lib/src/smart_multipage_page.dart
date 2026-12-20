// Hand-written page type for SmartMultipage. Not generated.
import 'package:flutter/widgets.dart';

/// One tab page of a SmartMultipage. On the web each direct child of the
/// MultiPage is one page, keyed by the child's page key, with its label and
/// tab icon beside it.
class SmartMultipagePage {
  const SmartMultipagePage({
    required this.pageKey,
    required this.child,
    this.label,
    this.icon = '',
    this.selected = false,
    this.requested = '',
  });

  /// The page key (web: data-page-key; the child's "Page key" property, or
  /// its name when blank). The change event reports this key.
  final String pageKey;

  /// The tab label (web: data-page-label). Null shows the page key.
  final String? label;

  /// The tab icon id (web: data-page-icon). '' shows no icon.
  final String icon;

  /// Designer-selected page (web: data-page-selected).
  final bool selected;

  /// A SCREEN() request to open this page (web: data-page-requested).
  final String requested;

  /// The page content, usually a SmartContainer.
  final Widget child;
}
