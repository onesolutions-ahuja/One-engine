import { startSystemServer } from './server.js';
import { warmStandaloneBuilds } from './standalone-warm.js';

// A deploy builds the converted apps still made by an older converter BEFORE the server takes
// traffic: the app link rebuilds them too, but only when an app is first opened, and the person
// who opens it waits for the compile and the bundle. A database without the build table yet is
// not an error: the warm-up says so and the server starts as it always did.
warmStandaloneBuilds()
  .catch((error: unknown) => {
    console.warn('Standalone warm-up skipped:', error instanceof Error ? error.message : error);
  })
  .then(() => startSystemServer())
  .catch((error: unknown) => {
    console.error('SQL system runtime failed startup:', error);
    process.exitCode = 1;
  });
