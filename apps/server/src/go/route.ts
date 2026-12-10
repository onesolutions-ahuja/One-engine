import type { Express, NextFunction, Request, Response } from 'express';
import type { SqlPersistence } from '../system-files/sql-persistence.js';
import { AppRuntime } from '../system-files/app-runtime.js';
import { goAppApi } from './types.js';
import { runGo, zipProject } from './index.js';
import { GoInputError, readGoInput } from './steps/1-read-file.js';
import { loadSnapshot, resolveData } from './steps/3-resolve-data.js';
import { saveGoApp } from './steps/9-save-go-app.js';

/**
 * Go for App Studio.
 *
 *   POST /api/metadata/apps/:apiName/go      convert the uploaded export and save it as
 *                                            the published app "<APP_API>_GO"
 *   POST /api/metadata/apps/:apiName/go/zip  convert it and return the plain React + TS
 *                                            project as a .zip
 *
 * The body is the App Studio export itself (the .json file), at most 10 MB.
 */
type Actor = { tenant_id: string; user_id: string };
type Handler = (req: Request & { actor?: Actor }, res: Response) => Promise<void>;

const route = (handler: Handler) => (req: Request, res: Response, next: NextFunction) => {
  Promise.resolve(handler(req as Request & { actor?: Actor }, res)).catch(next);
};
const actorOf = (req: Request & { actor?: Actor }): Actor => {
  if (!req.actor?.tenant_id || !req.actor.user_id) throw new Error('Authenticated tenant required');
  return req.actor;
};
const apiName = /^[A-Za-z][A-Za-z0-9_]{0,79}$/;
const appName = (req: Request): string => {
  const name = String(req.params.apiName ?? '');
  if (!apiName.test(name)) throw new Error('Invalid App API name');
  return name;
};

/** The uploaded file: the export object itself, or { file: "<the JSON text>" }. */
function uploadOf(body: unknown): unknown {
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    const wrapped = (body as { file?: unknown }).file;
    if (typeof wrapped === 'string') return wrapped;
  }
  if (typeof body === 'string') return body;
  throw new GoInputError('Send the App Studio .json file in the request body.');
}

export function registerGoRoutes(app: Express, db: SqlPersistence) {
  // TODO: admin only. No permission check yet: this is a test project.
  const apps = new AppRuntime(db);

  const convert = async (req: Request & { actor?: Actor }, appApi: string) => {
    const actor = actorOf(req);
    const upload = uploadOf(req.body);
    // Fail early (and with a clear message) when the file is not an App Studio export.
    const input = readGoInput(upload);
    const issues = [...input.issues];
    const plan = resolveData(input, issues);
    const snapshot = await loadSnapshot(db, actor.tenant_id, actor.user_id, plan, issues);
    // The app's own name, not the name of whichever page came first in the file.
    const title = input.app.label || input.pages[0]?.label || appApi;
    // runGo reads the file again and keeps that read's issues: the file is read twice (once to
    // find the Objects to load, once to convert), so its issues must not be counted twice.
    const run = runGo(upload, { appApi, title, snapshot });
    return { input, run, issues: run.issues };
  };

  app.post('/api/metadata/apps/:apiName/go', route(async (req, res) => {
    const name = appName(req);
    const actor = actorOf(req);
    const { run, issues } = await convert(req, name);
    // The label comes from the app itself ("SMARTTILL" → "SMARTTILL GO").
    const saved = await saveGoApp({ db, apps }, run.files, {
      appApi: name,
      tenantId: actor.tenant_id,
      userId: actor.user_id
    });
    // Every property of the design that does nothing: the app says so instead of hiding it.
    const notUsed = run.properties.filter(row => row.used === 'not used');
    // The ones the builder draws or does that the plain app does not do yet: said apart, never dropped.
    const notImplemented = run.properties.filter(row => row.used === 'not implemented');
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({
      appApi: saved.appApi,
      label: saved.label,
      version: saved.version,
      url: '/s/' + encodeURIComponent(saved.appApi),
      issues: [...issues, ...saved.issues],
      files: run.files.length,
      notUsed,
      notImplemented,
      properties: run.properties.length
    });
  }));

  app.post('/api/metadata/apps/:apiName/go/zip', route(async (req, res) => {
    const name = appName(req);
    actorOf(req);
    const { run, issues } = await convert(req, name);
    const zip = zipProject(run.files);
    const fileName = goAppApi(name).toLowerCase() + '_plain_react.zip';
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Go-Issues', String(issues.length));
    // The browser app reads JSON (it carries its token in a header); curl and links get the zip.
    if (String(req.query.format ?? '') === 'base64') {
      res.json({ fileName, base64: zip.toString('base64'), files: run.files.length, issues });
      return;
    }
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="' + fileName + '"');
    res.end(zip);
  }));
}
