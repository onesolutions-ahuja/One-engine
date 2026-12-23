// GO Publish code generators: JSON package -> Go + Dart.
//
//   import { generate } from the go-codegen entry point (index.mjs).
//   const files = generate({ manifest, ui, functions, data, permissions });
//   // files: Map<relativePath, string> for the tenant folder, sorted.
//
// Deterministic: same package in, byte-identical files out (no
// timestamps, sorted bindings, stable name allocation). Anything the
// generator cannot represent exactly throws CodegenError with the
// binding/page and reason; it never emits a placeholder.
//
// NOT wired into the existing publish flow (publishGo) yet; see
// README.md in this folder for the proposed wiring.
import { generateDart } from './dart.mjs';
import { generateGo } from './go.mjs';
import { validatePackage } from './validate.mjs';

export { CodegenError } from './names.mjs';
export { validatePackage } from './validate.mjs';
export { generateGo, goModuleName } from './go.mjs';
export { generateDart, COMPONENT_WIDGETS, uiGaps } from './dart.mjs';
export { SUPPORTED_STEPS } from './steps.mjs';
export { PURE_FUNCTIONS, DATA_FUNCTIONS } from './expressions.mjs';

export function generate(pkg, options = {}) {
  validatePackage(pkg);
  const files = new Map();
  if (options.go !== false) {
    for (const [path, content] of generateGo(pkg, options)) files.set(path, content);
  }
  if (options.dart !== false) {
    for (const [path, content] of generateDart(pkg, options)) files.set(path, content);
  }
  return new Map([...files.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
