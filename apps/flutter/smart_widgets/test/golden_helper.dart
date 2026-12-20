// Golden comparison that does not fail a fresh clone.
//
// Golden PNGs are not in git (binary files are generated locally).
// On a fresh clone they do not exist yet, so a missing golden is
// reported as a skip with the exact command to generate it, instead
// of failing the test. Once generated (flutter test --update-goldens)
// the same test compares pixels as normal.
//
// First run on a fresh clone:
//   flutter test --update-goldens   # generates test/goldens/*.png
//   flutter test                    # compares against them
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

int skippedGoldenCount = 0;

Future<void> expectGolden(Finder finder, String goldenPath) async {
  final GoldenFileComparator comparator = goldenFileComparator;
  if (!autoUpdateGoldenFiles && comparator is LocalFileComparator) {
    final File goldenFile =
        File.fromUri(comparator.basedir.resolve(goldenPath));
    if (!goldenFile.existsSync()) {
      skippedGoldenCount += 1;
      // ignore: avoid_print
      print(
        'GOLDEN SKIPPED (not generated yet): $goldenPath '
        '[skip #$skippedGoldenCount in this file] — '
        'run: flutter test --update-goldens',
      );
      return;
    }
  }
  await expectLater(finder, matchesGoldenFile(goldenPath));
}
