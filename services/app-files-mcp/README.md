# App files MCP server

A remote MCP server that lets Claude (or any MCP client) read and edit the published app files
(`.tsx`, `.ts`, `.css`, `.json`, `.html`, `.md`) of **every tenant** on the platform.

It speaks **Streamable HTTP** over HTTPS, so it can be added to claude.ai as a custom connector.
Authentication is **OAuth 2.1** (authorization code + PKCE, dynamic client registration, rotating
refresh tokens) or a **platform administrator bearer token** for scripts.

Nothing an agent does goes live on its own: every edit lands in a **draft**, and only `publish`
makes it live. Every version is kept, so `rollback` always works.

## How it fits the platform

- **Reads** the platform database: tenants (`md_tenants`), their apps (`md_apps`,
  `md_installations`, `md_tenant_app_metadata`), the published app code
  (`md_app_packages.pages_json`) and app modules (`md_app_code_modules`).
  The first time an app is opened, its published files are imported as **version 1 (live)**:
  `Home/Home.tsx`, `Checkout/Checkout.css`, `modules/Utils.ts`, and so on.
- **Writes** only its own tables (`md_mcp_*`). It never rewrites platform metadata, so an agent
  edit cannot corrupt Page Builder pages, Objects or records.
- **publish** makes a version the app's live release in this service. That release is served for
  your deploy pipeline and runtime at
  `GET /api/apps/:tenant_id/:app_id/versions/:version/files` (manifest) and
  `GET /api/apps/:tenant_id/:app_id/live/file/:path` (a file), both with the admin/access token.
  Editing `.tsx` here changes the **code release**; it does not redesign the Page Builder page.
  If a tenant needs both, run this release through the existing publish pipeline.
- All versions stay in `md_mcp_app_versions` / `md_mcp_app_version_files`, with who and why.

## Requirements

- Node 20+ (tested on Node 24), a Postgres 14+ database the platform already uses.
- This service is **not** a workspace member, so the platform's install and `package-lock.json`
  are untouched by it. Install its dependencies inside its own folder:

  ```bash
  npm install --prefix services/app-files-mcp
  ```

  (For local development the dependencies already hoisted at the repo root are used, so the
  tests run without a separate install.)

## Deploy

1. **Create the tables** (idempotent; the server also does this on start):

   ```bash
   DATABASE_URL='postgres://user:pass@host:5432/metadrive' npm --prefix services/app-files-mcp run migrate
   ```

2. **Set the environment** (see `.env.example`):

   | Variable | Meaning |
   | --- | --- |
   | `APP_MCP_ORIGIN` | Public HTTPS origin of this server, e.g. `https://mcp.example.com`. Must be `https` in production. |
   | `APP_MCP_ADMIN_TOKEN` | Administrator credential, 32+ characters. Required. |
   | `APP_MCP_ADMIN_TOKEN_FILE` | Read the token from a file instead (keeps it out of the environment). |
   | `APP_MCP_SIGNING_SECRET` | Signs preview links and consent forms. Defaults to a hash of the admin token. |
   | `DATABASE_URL` | The platform database. Without it the server uses in-memory storage (development only). |
   | `APP_MCP_MEMORY` | `1` forces in-memory storage (development only: restarts lose drafts). |
   | `APP_MCP_HOST` / `APP_MCP_PORT` | Listen address, default `127.0.0.1:8787`. |
   | `APP_MCP_RATE_PER_MINUTE` / `APP_MCP_RATE_BURST` | Per-token budget, default 120/min, burst 40. |
   | `APP_MCP_MAX_FILE_BYTES` | Per-file limit, default 2 MB (`2097152`). |

   Generate a token:

   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   ```

   Keep it in your secret store (or a root-only file referenced by
   `APP_MCP_ADMIN_TOKEN_FILE`). Never commit it.

3. **Run it** behind a TLS proxy (nginx, Caddy, Cloudflare Tunnel — anything that terminates
   HTTPS and forwards to `127.0.0.1:8787`):

   ```bash
   npm --prefix services/app-files-mcp start
   ```

   `GET /health` answers `{"status":"ok","storage":"sql",...}` when the database is reachable.

4. **Rotate the token** by changing `APP_MCP_ADMIN_TOKEN` and restarting. OAuth access tokens are
   separate and keep working until they expire (one hour) or are revoked.

## Add it to claude.ai

1. Open **Settings → Connectors → Add custom connector**.
2. Name it (for example "App files") and enter the connector URL:
   `https://mcp.example.com/mcp`
3. Click **Connect**. Claude registers itself (dynamic client registration), sends you to the
   consent page, and asks for the **platform administrator token** — paste the value of
   `APP_MCP_ADMIN_TOKEN`.
4. Approve. Claude now holds an access token (one hour) plus a refresh token (30 days, rotated on
   every use). Revoke a connector by removing it in claude.ai, or call `POST /revoke`.

The OAuth metadata lives at `/.well-known/oauth-protected-resource` and
`/.well-known/oauth-authorization-server`, and the MCP resource is `https://mcp.example.com/mcp`.

## Tools

| Tool | What it does |
| --- | --- |
| `list_tenants()` | Every tenant: `tenant_id`, `name`. |
| `list_apps(tenant_id)` | Apps with `status`, `live_version`, open `draft_version`, `updated_at`. |
| `list_files(tenant_id, app_id, version?)` | `path`, `size`, `sha256`, `updated_at` for a version (default: draft, else live). |
| `read_file(tenant_id, app_id, path, version?, offset?, limit?)` | `content`, `sha256`, `version`; `next_offset` for big files. |
| `search_files(query, tenant_id?, app_id?, glob?, limit?)` | Line hits with `snippet`; one tenant or **all tenants** at once. |
| `write_file(tenant_id, app_id, path, content, base_sha256)` | Whole-file write to the draft; `conflict` if the file moved on. |
| `edit_file(tenant_id, app_id, path, edits[], base_sha256)` | Exact replacements; each `old_text` must match once or nothing is applied. |
| `create_file(tenant_id, app_id, path, content, base_sha256?)` | New file; refused if it already exists. |
| `delete_file(tenant_id, app_id, path, base_sha256)` | Delete from the draft. |
| `build_check(tenant_id, app_id, version?)` | TypeScript/TSX and CSS build errors for the draft (path, line, column). |
| `preview(tenant_id, app_id)` | Signed 24-hour URL of the draft. |
| `publish(tenant_id, app_id, draft_version, note)` | Makes the draft live (refuses a broken build). |
| `rollback(tenant_id, app_id, version)` | Makes an earlier version live again and opens a draft from it. |
| `list_versions(tenant_id, app_id)` | Full history: version, status, author, note, timestamps. |
| `bulk_edit(ops[], dry_run?, confirm_plan?)` | Cross-tenant changes. Dry run by default; applying needs the plan hash. |

`app_id` is the app's API name (for example `Sales`); this is also the folder names in file paths.

## Safety rules

- **Draft first.** Edits go to one open draft. `publish` promotes it and keeps the old live
  version as history. `rollback` never deletes anything.
- **Conflicts.** Every write needs `base_sha256` — the `sha256` from `read_file`/`list_files`.
  If the file changed in between, the call fails with `conflict` and nothing is overwritten.
- **Atomic edits.** `edit_file` validates every replacement before writing. If any `old_text` is
  missing or matches twice, no change is made.
- **Paths.** `..`, `.` segments, absolute paths, drive letters, backslashes, hidden segments and
  control characters are refused. Only `.tsx .ts .css .json .html .md` are accepted, and files are
  limited to 2 MB (configurable). A path can never leave the app's own folder.
- **Audit.** Every write, publish, rollback and bulk apply is recorded in `md_mcp_audit`
  (who, action, tenant, app, file, version, request id, IP, timestamp) plus failed tool calls.
  File contents and credentials are never stored in the audit trail.
- **Rate limits.** Per token, token-bucket, configurable.
- **No secrets in tool input or output.** The only credential is the bearer token in a header;
  preview links are signed and expiring.
- **Cross-tenant by design.** These credentials belong to a platform administrator/service
  account and can read and edit every tenant. Treat them like production database access.

## Errors

Tool failures return `{"ok": false, "error": {"code": "...", "message": "...", "details": {...}}}`
with `isError: true`:

| Code | Meaning |
| --- | --- |
| `not_found` | Unknown tenant, app, path or version. |
| `conflict` | `base_sha256` is stale, a file already exists, or the draft moved on. |
| `forbidden` | The token lacks the scope for this tool. |
| `build_failed` | The draft has TypeScript/CSS errors, so publish refused it. |
| `invalid_request` | Bad arguments, refused path, refused file type, or size over the limit. |
| `precondition_failed` | A bulk apply had changes that could not be made; nothing was written. |
| `rate_limited` | The token's budget is spent; `details.retry_after_seconds` says when. |
| `unauthorized` | Missing, expired, revoked or wrong token. |

## Local development

```bash
APP_MCP_ORIGIN=http://127.0.0.1:8787 \
APP_MCP_ADMIN_TOKEN="$(node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))")" \
APP_MCP_MEMORY=1 \
npm --prefix services/app-files-mcp run dev
```

With `APP_MCP_MEMORY=1` assignments, versions and audit live in memory and vanish on restart.
claude.ai needs a public HTTPS URL, so use a tunnel (for example `cloudflared tunnel --url
http://127.0.0.1:8787`) and set `APP_MCP_ORIGIN` to the tunnel origin. To get tenants and apps in
development instead of an empty store, point `DATABASE_URL` at a copy of the platform database.

## Tests

```bash
npm --prefix services/app-files-mcp test
```

From the repository root, `node --import tsx --test "services/app-files-mcp/test/*.test.ts"` runs
the same suite.

Covers path checks (traversal, drive letters, extensions, size), conflict detection,
atomic `edit_file`, draft isolation, publish refusal on a broken build, publish/rollback history,
cross-tenant search, bulk dry-run/apply, OAuth 2.1 (PKCE, single-use codes, refresh rotation,
resource binding), and the HTTP transport end to end.

## Known limits

- `build_check` runs esbuild (TypeScript/TSX syntax and transpile) and PostCSS (CSS syntax). It is
  a build check, not a whole-program type-check: an app's files import React and platform modules
  that would need a generated type environment.
- `preview` renders the HTML and CSS of a version and lists every file; `.tsx` files are shown as
  source, because a React runtime is not started.
- Rate-limit state is per process. With several instances, each enforces the same budget.
- Telemetry is the audit table; there is no metrics endpoint.
