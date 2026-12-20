#!/usr/bin/env node
// GO Publish Flutter: generate the binary assets that are NOT in git.
//
// Run once on a fresh clone, before `flutter pub get` / build / test:
//   node apps/flutter/tool/setup_assets.mjs
//
// It creates (all gitignored, never commit them):
//   1. smart_widgets/assets/paypal.png
//      copied from apps/web/public/smart-icons/paypal.png (web source of
//      truth; PayPal payment button only, same use as the web app).
//   2. Shell app icons: Flutter default icons for Android
//      (mipmap-*/ic_launcher.png) and iOS (AppIcon.appiconset +
//      LaunchImage.imageset), copied from a temp `flutter create`
//      template when Flutter is available, otherwise generated as
//      plain Flutter-blue PNGs at the exact required sizes.
//      Replace with real Unesolutions artwork later; until then the
//      Flutter defaults are intentional.
//
// Idempotent: safe to run repeatedly. Existing files are refreshed.

import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const toolDirectory = dirname(fileURLToPath(import.meta.url));
const flutterDirectory = resolve(toolDirectory, '..');
const repositoryRoot = resolve(flutterDirectory, '..', '..');

function ensureDirectory(filePath) {
  mkdirSync(dirname(filePath), { recursive: true });
}

function copyAsset(sourcePath, destinationPath, description) {
  if (!existsSync(sourcePath)) {
    console.error(
      `setup_assets: missing ${description}\n  expected at: ${sourcePath}\n` +
        'Run this from a full One-engine clone (the web app must be present).',
    );
    process.exit(1);
  }
  ensureDirectory(destinationPath);
  copyFileSync(sourcePath, destinationPath);
  console.log(`setup_assets: ${description} -> ${destinationPath}`);
}

// 1. PayPal mark from the web app.
copyAsset(
  join(repositoryRoot, 'apps/web/public/smart-icons/paypal.png'),
  join(flutterDirectory, 'smart_widgets/assets/paypal.png'),
  'PayPal payment-button image',
);

// 2. Flutter default app icons.
const androidIconSizes = {
  'mipmap-mdpi': 48,
  'mipmap-hdpi': 72,
  'mipmap-xhdpi': 96,
  'mipmap-xxhdpi': 144,
  'mipmap-xxxhdpi': 192,
};
const shellDirectory = join(flutterDirectory, 'shell');
const androidResourceDirectory = join(
  shellDirectory,
  'android/app/src/main/res',
);
const iosIconDirectory = join(
  shellDirectory,
  'ios/Runner/Assets.xcassets/AppIcon.appiconset',
);
const iosLaunchDirectory = join(
  shellDirectory,
  'ios/Runner/Assets.xcassets/LaunchImage.imageset',
);

// iOS icon file names and pixel sizes come from Contents.json so this
// stays correct if the asset catalog changes.
function iosIconFiles() {
  const contentsPath = join(iosIconDirectory, 'Contents.json');
  const contents = JSON.parse(readFileSync(contentsPath, 'utf8'));
  const files = new Map();
  for (const image of contents.images) {
    if (!image.filename) continue;
    const points = Number.parseFloat(image.size.split('x')[0]);
    const scale = Number.parseFloat(image.scale);
    files.set(image.filename, Math.round(points * scale));
  }
  return files;
}
const launchImageSizes = {
  'LaunchImage.png': 168,
  'LaunchImage@2x.png': 336,
  'LaunchImage@3x.png': 504,
};

function findFlutter() {
  const candidates = [
    process.env.FLUTTER_BIN,
    join(process.env.HOME ?? '', 'workspace/tools/flutter/bin/flutter'),
    'flutter',
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      execFileSync(candidate, ['--version'], { stdio: 'ignore' });
      return candidate;
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

function copyIconsFromFlutterTemplate(flutterBinary) {
  const temporaryDirectory = mkdtempSync(join(tmpdir(), 'go-publish-icons-'));
  try {
    execFileSync(
      flutterBinary,
      [
        'create',
        '--platforms=android,ios',
        '--project-name',
        'icon_template',
        join(temporaryDirectory, 'icon_template'),
      ],
      { stdio: 'ignore' },
    );
    const template = join(temporaryDirectory, 'icon_template');
    for (const density of Object.keys(androidIconSizes)) {
      copyAsset(
        join(template, 'android/app/src/main/res', density, 'ic_launcher.png'),
        join(androidResourceDirectory, density, 'ic_launcher.png'),
        `Android ${density} icon (Flutter default)`,
      );
    }
    for (const fileName of iosIconFiles().keys()) {
      copyAsset(
        join(
          template,
          'ios/Runner/Assets.xcassets/AppIcon.appiconset',
          fileName,
        ),
        join(iosIconDirectory, fileName),
        `iOS ${fileName} (Flutter default)`,
      );
    }
    for (const fileName of Object.keys(launchImageSizes)) {
      copyAsset(
        join(
          template,
          'ios/Runner/Assets.xcassets/LaunchImage.imageset',
          fileName,
        ),
        join(iosLaunchDirectory, fileName),
        `iOS ${fileName} (Flutter default)`,
      );
    }
    return true;
  } catch (error) {
    console.error(
      `setup_assets: flutter create template failed (${error.message}); ` +
        'falling back to generated placeholder icons.',
    );
    return false;
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
}

// Minimal PNG writer (solid colour) for the no-Flutter fallback.
const crcTable = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return value >>> 0;
});
function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}
function solidPng(size, red, green, blue) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // colour type: RGB
  const row = Buffer.alloc(1 + size * 3);
  for (let pixel = 0; pixel < size; pixel += 1) {
    row[1 + pixel * 3] = red;
    row[2 + pixel * 3] = green;
    row[3 + pixel * 3] = blue;
  }
  const pixels = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(pixels)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}
function writeGeneratedIcon(destinationPath, size, description) {
  ensureDirectory(destinationPath);
  // Flutter blue (#02569B) placeholder until real artwork lands.
  writeFileSync(destinationPath, solidPng(size, 0x02, 0x56, 0x9b));
  console.log(`setup_assets: ${description} -> ${destinationPath}`);
}
function generatePlaceholderIcons() {
  for (const [density, size] of Object.entries(androidIconSizes)) {
    writeGeneratedIcon(
      join(androidResourceDirectory, density, 'ic_launcher.png'),
      size,
      `Android ${density} icon (generated placeholder)`,
    );
  }
  for (const [fileName, size] of iosIconFiles()) {
    writeGeneratedIcon(
      join(iosIconDirectory, fileName),
      size,
      `iOS ${fileName} (generated placeholder)`,
    );
  }
  for (const [fileName, size] of Object.entries(launchImageSizes)) {
    writeGeneratedIcon(
      join(iosLaunchDirectory, fileName),
      size,
      `iOS ${fileName} (generated placeholder)`,
    );
  }
}

const flutterBinary = findFlutter();
if (!flutterBinary || !copyIconsFromFlutterTemplate(flutterBinary)) {
  generatePlaceholderIcons();
}

console.log(
  'setup_assets: done. Generated PNGs are gitignored; do not commit them.',
);
