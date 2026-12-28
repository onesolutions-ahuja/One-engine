# Publish on domain (tenant's own domain)

An app can also open on the tenant's own domain, e.g. `abc.com` or `app.abc.com`.
App Settings → **Publish on domain** opens the popup; there is no menu item.
The same published app runs there and at `/une/apps/<APP>/home` on the platform
address. Nothing is copied to, or uploaded by, the tenant.

Traffic and SSL use **Cloudflare for SaaS** (custom hostnames): the tenant
CNAMEs their domain to us, Cloudflare makes and renews the SSL certificate for
that domain and sends traffic to our Oracle origin, which serves the same app
and `/api` for any tenant Host (`scripts/oracle/ensure-app-domain-vhost.sh`).

## Cost: free up to 100 domains, hard cap in code

- Cloudflare Free/Pro/Business plans include the first **100 custom
  hostnames**. After that Cloudflare charges $0.10 per hostname per month —
  including hostnames still pending validation, until they are deleted.
- The quota is soft: Cloudflare would let us create the 101st and bill it.
  So the server **refuses to create past the cap** (`APP_DOMAIN_HOSTNAME_CAP`,
  default 100, counted from our database and Cloudflare's own total). Past the
  cap the popup says the free limit is full and nothing was charged.
- Removing a domain, or changing it to a different domain, deletes the
  Cloudflare hostname first, so abandoned/pending domains never bill.
- Enabling Cloudflare for SaaS asks for payment information in the Cloudflare
  dashboard (account owner only, done once by hand — never share card or token
  details in chat). With the cap in code, no charge can occur under 100.

## One-time platform setup (Vishal, in Cloudflare + on Oracle)

1. Cloudflare dashboard → `unesolutions.co.uk` zone → SSL/TLS → **Custom
   Hostnames** → enable Cloudflare for SaaS (enter payment information if asked).
2. Create the **fallback origin**: a proxied DNS record in the zone, e.g.
   `fallback.unesolutions.co.uk` → the Oracle server (same target as the main
   site), and set it as the fallback origin on the Custom Hostnames page.
3. Create the tenant CNAME target: proxied record
   `customers.unesolutions.co.uk` → `fallback.unesolutions.co.uk`.
4. Create an API token (My Profile → API Tokens) with **SSL and Certificates
   Write** permission on the `unesolutions.co.uk` zone only.
5. On Oracle, set env for the API service (never commit these):
   `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ZONE_ID` (zone id is on the zone
   overview page). Optional: `APP_DOMAIN_CNAME_TARGET`
   (default `customers.unesolutions.co.uk`), `APP_DOMAIN_HOSTNAME_CAP`
   (default `100`). Restart the API.
6. Run `scripts/oracle/ensure-app-domain-vhost.sh` as root on Oracle once
   (frontend deploys run it automatically after that). It adds a catch-all
   nginx vhost serving the same SPA + `/api` for tenant Hosts, validates with
   `nginx -t` and rolls back on failure. The main site vhost is untouched.
   If another vhost already holds `default_server`, the deploy still
   succeeds and tenant domains report pending in the deploy log; remove
   `default_server` from that vhost and redeploy to enable them (unless it
   already serves the app for unknown Hosts, which the script verifies).

Until step 5 is done the feature fails safe: domains save as pending with a
plain "not live yet" message and never go live; nothing else breaks.

## Without the Cloudflare key: a domain that already comes to us

When `CLOUDFLARE_API_TOKEN` is not set, **Verify** still makes a domain live if both are true:
the TXT proof passes, and `https://<domain>/api/auth/app-domain/check` is answered by this server
with a valid certificate. For our own domains: add the domain as its own (free) zone in our
Cloudflare account, SSL mode **Full**, with a **proxied** record `@` (and `www`) to the Oracle server.
No custom hostname, token or payment information is needed.

## quidtill.co.uk

`/` is the Quidtill website (`apps/web/src/core/public/QuidtillSite`), `/login` the till's sign-in
for every tenant; everybody lands in the Quidtill app. The website can be seen on any address at
`/quidtill-website`. Its quote form is emailed to `QUIDTILL_ENQUIRY_EMAIL`
(default `enquiry@quidtill.co.uk`).

Our own domains are also named in `scripts/oracle/ensure-app-domain-vhost.sh` (`own_domains`): on the
server another vhost is the default for unknown hosts and answers 404 for them.

## What the tenant sets (only DNS)

The popup gives step-by-step values. In short:

1. Save the domain in the popup and choose **Allow all tenants to sign in on
   this domain** (off = owner company only). Saving creates the Cloudflare
   custom hostname (subject to the cap above).
2. TXT record proving ownership: Name/Host `_une-app` (for `app.abc.com`:
   `_une-app.app`), value `une-app=<token shown in the popup>`.
3. Point the domain at us:
   - subdomain: `CNAME app -> customers.unesolutions.co.uk`
   - root: `ALIAS`/`ANAME @ -> customers.unesolutions.co.uk` (Cloudflare DNS:
     flattened CNAME). True apex proxying without ALIAS is a Cloudflare
     Enterprise add-on, so providers without root ALIAS/ANAME must use a
     subdomain or a provider redirect to `www` and save the www address.
4. Press **Verify**. The domain goes live only when the TXT proof passes
   **and** Cloudflare reports hostname active and SSL active. Popup status
   shows waiting for DNS → making SSL → live, in plain words. SSL is
   automatic; the tenant uploads nothing, ever.

## Rules enforced in code

- One domain = one app, worldwide. A taken domain is refused with a plain
  message, including a domain another tenant uses as their login domain.
- Changing the domain resets verification with a fresh TXT value and deletes
  the old Cloudflare hostname. Removing the domain deletes it too.
- Only a user with `App:<APP>` manage can read or change the settings
  (the TXT token is only shown to them).
- On the domain, only its app opens. With the checkbox off, only the owner
  tenant's users can sign in or use the API from that host; with it on, any
  tenant user signs in and runs the app in their own tenant context.
- Platform sign-in (Setup) does not work on an app domain: it is not a tenant
  login domain (`md_tenant_domains` is untouched).
- An unverified domain never resolves, never passes CORS and never signs
  anyone in.
