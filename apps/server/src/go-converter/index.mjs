// Go converter core entry point for the server (Publish GO).
// Ported from the standalone go-converter project; preview/gallery/
// renderer/dummy-data tooling intentionally not included.
// Real publish flow:
//   const bundle = await readBundle(client, { tenantId, appApi });
//   const check = validateBundle(bundle, { real: true });
//   if (!check.ok) block publish with check.blocked;
//   const { input, options } = bundleToConvertArgs(bundle);
//   const result = convertApp(input, { ...options, outDir });
export { convertApp, findInIndex, normalizeInput, slugify } from './converter.mjs';
export { readBundle } from './sql-input/reader.mjs';
export { validateBundle, bundleToConvertArgs, BUNDLE_KIND } from './sql-input/bundle.mjs';
export { flattenPage, pageStates, assemblyAudit } from './assembly.mjs';
