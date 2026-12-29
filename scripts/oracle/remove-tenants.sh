#!/bin/bash
# Removes tenants for good: database, mailboxes, email senders, app files.
# sudo metadrive-remove-tenants <slug> [<slug> ...]
set -euo pipefail
SLUGS="$*"
[[ "$SLUGS" =~ ^[a-z0-9-]+(\ [a-z0-9-]+)*$ ]] || { echo "Name the tenants to remove"; exit 1; }
DB=metadrive_sql_20261022_production
MAIL=metadrive-docker-mailserver
sql() { sudo -u postgres psql "$DB" -v ON_ERROR_STOP=1 -X -At "$@"; }
LIST="'${SLUGS// /\',\'}'"
IDS=$(sql -c "SELECT id FROM md_tenants WHERE slug IN ($LIST)")
[ "$(echo "$IDS" | wc -w)" = "$(echo $SLUGS | wc -w)" ] || { echo "STOP: not every tenant was found. Nothing deleted."; exit 1; }
# Only mailboxes made for these tenants, and never one that a user of another tenant signs in with.
BOXES=$(sql -c "SELECT lower(a.email) FROM md_mail_accounts a JOIN md_tenants t ON t.id=a.tenant_id WHERE t.slug IN ($LIST)
 AND NOT EXISTS(SELECT 1 FROM md_users u JOIN md_tenants o ON o.id=u.tenant_id WHERE lower(u.email)=lower(a.email) AND o.slug NOT IN ($LIST))")
DOMAINS=$(sql -c "SELECT d.domain FROM md_app_domains d JOIN md_tenants t ON t.id=d.tenant_id WHERE t.slug IN ($LIST)")
echo "Tenants:   $SLUGS"; echo "Mailboxes:" ${BOXES:-none}; echo "App domains (remove in Cloudflare by hand):" ${DOMAINS:-none}
read -r -p "Type DELETE to remove them for good: " ok; [ "$ok" = DELETE ] || { echo "Cancelled. Nothing deleted."; exit 1; }

install -d -m 700 /var/backups/metadrive
BACKUP=/var/backups/metadrive/before-tenant-removal-$(date +%Y%m%d-%H%M%S).dump
(umask 077; sudo -u postgres pg_dump -Fc "$DB" > "$BACKUP"); echo "Backup: $BACKUP"

sql -q -1 <<SQL
CREATE TEMP TABLE gone ON COMMIT DROP AS SELECT id FROM md_tenants WHERE slug IN ($LIST);
DO \$do\$
DECLARE r record; n bigint; total bigint:=0;
BEGIN
 IF EXISTS(SELECT 1 FROM md_app_publications WHERE source_tenant_id IN (SELECT id FROM gone)) THEN
  RAISE EXCEPTION 'STOP: one of these tenants publishes an AppExchange app'; END IF;
 IF EXISTS(SELECT 1 FROM md_tenants WHERE id IN (SELECT id FROM gone) AND legal_hold) THEN
  RAISE EXCEPTION 'STOP: one of these tenants is on legal hold'; END IF;
 -- Page settings hold no tenant of their own: they go with their component.
 IF to_regclass('md_page_layout_property_values') IS NOT NULL THEN
  DELETE FROM md_page_layout_property_values v USING md_page_layout_version_nodes n
   WHERE n.node_id=v.node_id AND n.tenant_id IN (SELECT id FROM gone);
 END IF;
 PERFORM set_config('session_replication_role','replica',true);
 FOR r IN SELECT c.table_name t,c.column_name k FROM information_schema.columns c
   JOIN information_schema.tables b USING(table_schema,table_name)
   WHERE c.table_schema=current_schema() AND b.table_type='BASE TABLE'
    AND c.column_name IN ('tenant_id','target_tenant_id','tenant_owner_id') AND c.table_name<>'md_tenants' LOOP
  EXECUTE format('DELETE FROM %I WHERE %I::text IN (SELECT id::text FROM gone)',r.t,r.k);
  GET DIAGNOSTICS n=ROW_COUNT; total:=total+n;
 END LOOP;
 DELETE FROM md_tenants WHERE id IN (SELECT id FROM gone);
 PERFORM set_config('session_replication_role','origin',true);
 -- Nothing that stays may point at something deleted: otherwise all of this is undone.
 FOR r IN SELECT con.conname,con.conrelid::regclass c,con.confrelid::regclass p,
   (SELECT string_agg(format('c.%I=p.%I',ca.attname,pa.attname),' AND ') FROM unnest(con.conkey,con.confkey) k(a,b)
     JOIN pg_attribute ca ON ca.attrelid=con.conrelid AND ca.attnum=k.a JOIN pg_attribute pa ON pa.attrelid=con.confrelid AND pa.attnum=k.b) j,
   (SELECT string_agg(format('c.%I IS NOT NULL',ca.attname),' AND ') FROM unnest(con.conkey) k(a)
     JOIN pg_attribute ca ON ca.attrelid=con.conrelid AND ca.attnum=k.a) f
   FROM pg_constraint con WHERE con.contype='f' AND con.connamespace=current_schema()::regnamespace LOOP
  EXECUTE format('SELECT count(*) FROM %s c WHERE %s AND NOT EXISTS(SELECT 1 FROM %s p WHERE %s)',r.c,r.f,r.p,r.j) INTO n;
  IF n>0 THEN RAISE EXCEPTION 'STOP: % rows of % still use deleted data (%). Nothing deleted.',n,r.c,r.conname; END IF;
 END LOOP;
 RAISE NOTICE 'Database: % rows deleted',total;
END \$do\$;
SQL

set +e
for box in $BOXES; do docker exec "$MAIL" setup email del -y "$box" </dev/null && echo "Mailbox removed: $box" || echo "Mailbox NOT removed: $box"; done
C=$(sed -nE 's/^METADRIVE_OCI_MAIL_COMPARTMENT_OCID=(ocid1\.(compartment|tenancy)\.oc1\.\.[a-z0-9]+)$/\1/p' /etc/metadrive/mail-sender.env | head -1)
OCI="/usr/local/bin/oci email sender"; A="--auth instance_principal --region uk-london-1"
for box in $BOXES; do for id in $($OCI list $A --compartment-id "$C" --email-address "$box" --all </dev/null | grep -oE 'ocid1\.[a-z]*sender\.[^"]+'); do
 $OCI delete $A --sender-id "$id" --force </dev/null && echo "Sender removed: $box" || echo "Sender NOT removed: $box"; done; done
for id in $IDS; do find /opt/metadrive /var/lib -path /opt/metadrive/releases -prune -o -type d -name "$id" -print -prune 2>/dev/null | while read -r dir; do rm -rf -- "$dir" && echo "Files removed: $dir"; done; done
echo "Tenants left:"; sql -c "SELECT slug FROM md_tenants ORDER BY 1"
