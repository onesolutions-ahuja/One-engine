# Publish on domain (tenant's own domain)

An app can also open on the tenant's own domain, e.g. `abc.com` or `app.abc.com`.
App Settings → **Publish on domain** opens the popup; there is no menu item.
The same published app runs there and at `/une/apps/<APP>/home` on the platform
address. Nothing is copied to, or uploaded by, the tenant.

## What the tenant sets (only DNS)

The popup gives step-by-step values. In short:

1. Save the domain in the popup and choose **Allow all tenants to sign in on
   this domain** (off = owner company only).
2. TXT record proving ownership: Name/Host `_une-app` (for `app.abc.com`:
   `_une-app.app`), value `une-app=<token shown in the popup>`.
3. Point the domain at the platform host (`unesolutions.co.uk`, or
   `METADRIVE_PLATFORM_WEB_HOST` when set):
   - subdomain: `CNAME app -> unesolutions.co.uk`
   - root: `ALIAS`/`ANAME @ -> unesolutions.co.uk` (Cloudflare: flattened CNAME).
     Providers without root ALIAS/ANAME cannot point a root domain this way;
     use a subdomain or a provider redirect to `www` and save the www address.
4. Press **Verify** in the popup. Only a matching TXT record makes the domain
   live; an unverified domain never resolves, never passes CORS and never
   signs anyone in.

## What the platform must do (outside this code)

Code in this repo stores `domain -> owner tenant + app + allow-all checkbox`
(`md_app_domains`), verifies the TXT record, resolves the host to its app
(`GET /api/auth/app-domain`, root of the domain redirects to
`/une/apps/<APP>/home`), allows CORS for verified domains, and enforces the
checkbox on app sign-in, session reuse, refresh and every signed-in API call
from that host.

The following are deployment/proxy duties, not tenant tasks, and must be
automatic before this is offered live:

- The public proxy/CDN in front of the web app and API must accept an unknown
  `Host` (the tenant domain), serve the same SPA and `/api` for it, and pass
  the original `Host`/`Origin` through. Today the frontend is served for the
  platform host only (GitHub Pages `CNAME`), so a tenant domain pointing here
  will not serve the app until the proxy is taught to do this.
- TLS certificates for tenant domains must be issued and renewed
  automatically by that proxy (e.g. on-demand TLS after the TXT check, or a
  CDN custom-hostname flow). The tenant never uploads a certificate.
- Only then does "press Verify and the app opens on your domain" hold end to
  end. Until the proxy step exists, verification and enforcement work, but the
  domain itself will not load the app.

## Rules enforced in code

- One domain = one app, worldwide. A taken domain is refused with a plain
  message, including a domain another tenant uses as their login domain.
- Changing the domain resets verification with a fresh TXT value.
- Only a user with `App:<APP>` manage can read or change the settings
  (the TXT token is only shown to them).
- On the domain, only its app opens. With the checkbox off, only the owner
  tenant's users can sign in or use the API from that host; with it on, any
  tenant user signs in and runs the app in their own tenant context.
- Platform sign-in (Setup) does not work on an app domain: it is not a tenant
  login domain (`md_tenant_domains` is untouched).
