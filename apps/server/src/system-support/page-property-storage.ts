import type {PoolClient} from 'pg';

/**
 * How the settings of saved page versions are stored (md_page_layout_versions and below).
 *
 * Every setting is still its own SQL row, but a row no longer repeats the tenant, page, layout, version
 * and component it belongs to, nor the full setting name:
 *  - md_page_layout_version_nodes.node_id     one number per component of a saved version
 *  - md_page_property_names                   every setting name once, with a number
 *  - md_page_layout_property_values           node_id + name_id + kind + value (+ its place in the design)
 *
 * md_page_layout_version_properties keeps its name and columns as a VIEW that can be read and written,
 * so every other query, and the previous release after a failed deploy, works on the same data.
 *
 * A Tablet/Mobile/Custom layout that is only the first copy of Desktop (desktop_seed) holds no components
 * of its own: it is shown from Desktop, exactly as an untouched copy always was.
 */
type Client=Pick<PoolClient,'query'>;
/** The one-character code a value_kind is stored as. */
export const PROPERTY_KIND_CODES:Readonly<Record<string,string>>={string:'s',number:'n',boolean:'b',null:'0',array:'a',object:'o'};
export const PROPERTY_KINDS:Readonly<Record<string,string>>=Object.fromEntries(Object.entries(PROPERTY_KIND_CODES).map(([kind,code])=>[code,kind]));
const KIND_TEXT=`CASE v.value_kind ${Object.entries(PROPERTY_KIND_CODES).map(([kind,code])=>`WHEN '${code}' THEN '${kind}'`).join(' ')} END`;
export const kindCode=(column:string)=>`(CASE ${column} ${Object.entries(PROPERTY_KIND_CODES).map(([kind,code])=>`WHEN '${kind}' THEN '${code}'`).join(' ')} END)::"char"`;

const TABLES=`
CREATE TABLE md_page_property_names(
 name_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 property_path text NOT NULL UNIQUE CHECK(length(property_path) BETWEEN 1 AND 1024));
CREATE TABLE md_page_layout_property_values(
 node_id integer NOT NULL, name_id integer NOT NULL,
 place smallint NOT NULL,
 value_kind "char" NOT NULL,
 value_text text);`;
const KEYS=`
ALTER TABLE md_page_layout_property_values
 ADD CONSTRAINT md_page_layout_property_values_pkey PRIMARY KEY(node_id,name_id),
 ADD CONSTRAINT md_page_layout_property_values_kind_check CHECK(value_kind IN ('s','n','b','0','a','o')),
 ADD CONSTRAINT md_page_layout_property_values_node_fkey FOREIGN KEY(node_id)
  REFERENCES md_page_layout_version_nodes(node_id) ON DELETE CASCADE,
 ADD CONSTRAINT md_page_layout_property_values_name_fkey FOREIGN KEY(name_id) REFERENCES md_page_property_names(name_id);`;
/** The old table name, as a view that behaves as the table did. */
const VIEW=`
CREATE OR REPLACE VIEW md_page_layout_version_properties AS
 SELECT n.tenant_id,n.page_id,n.variant,n.version,n.component_key,p.property_path,
  ${KIND_TEXT} AS value_kind,v.value_text
 FROM md_page_layout_version_nodes n
 JOIN md_page_layout_property_values v ON v.node_id=n.node_id
 JOIN md_page_property_names p ON p.name_id=v.name_id;
CREATE OR REPLACE FUNCTION md_page_version_property_write() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE node integer; setting integer;
BEGIN
 IF TG_OP<>'INSERT' THEN
  SELECT n.node_id INTO node FROM md_page_layout_version_nodes n WHERE n.tenant_id=OLD.tenant_id AND n.page_id=OLD.page_id
   AND n.variant=OLD.variant AND n.version=OLD.version AND n.component_key=OLD.component_key;
  SELECT p.name_id INTO setting FROM md_page_property_names p WHERE p.property_path=OLD.property_path;
  IF TG_OP='DELETE' THEN
   DELETE FROM md_page_layout_property_values v WHERE v.node_id=node AND v.name_id=setting;
   IF NOT FOUND THEN RETURN NULL; END IF;
   RETURN OLD;
  END IF;
  IF (NEW.tenant_id,NEW.page_id,NEW.variant,NEW.version,NEW.component_key,NEW.property_path)
   IS DISTINCT FROM (OLD.tenant_id,OLD.page_id,OLD.variant,OLD.version,OLD.component_key,OLD.property_path) THEN
   RAISE EXCEPTION 'A saved page setting cannot be moved to another component or name' USING ERRCODE='0A000';
  END IF;
  UPDATE md_page_layout_property_values v SET value_text=NEW.value_text,value_kind=${kindCode('NEW.value_kind')}
   WHERE v.node_id=node AND v.name_id=setting;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN NEW;
 END IF;
 SELECT n.node_id INTO node FROM md_page_layout_version_nodes n WHERE n.tenant_id=NEW.tenant_id AND n.page_id=NEW.page_id
  AND n.variant=NEW.variant AND n.version=NEW.version AND n.component_key=NEW.component_key;
 IF node IS NULL THEN RAISE EXCEPTION 'The component of this page setting does not exist' USING ERRCODE='23503'; END IF;
 SELECT p.name_id INTO setting FROM md_page_property_names p WHERE p.property_path=NEW.property_path;
 IF setting IS NULL THEN
  INSERT INTO md_page_property_names(property_path) VALUES(NEW.property_path) ON CONFLICT(property_path) DO NOTHING;
  SELECT p.name_id INTO setting FROM md_page_property_names p WHERE p.property_path=NEW.property_path;
 END IF;
 INSERT INTO md_page_layout_property_values(node_id,name_id,place,value_kind,value_text)
  SELECT node,setting,COALESCE(max(v.place)+1,0),${kindCode('NEW.value_kind')},NEW.value_text
  FROM md_page_layout_property_values v WHERE v.node_id=node;
 RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS md_page_version_property_write ON md_page_layout_version_properties;
CREATE TRIGGER md_page_version_property_write INSTEAD OF INSERT OR UPDATE OR DELETE ON md_page_layout_version_properties
 FOR EACH ROW EXECUTE FUNCTION md_page_version_property_write();`;

/** First layout copies with exactly Desktop's first design: same components in the same order, same settings
 * and values. The order the settings of one component were written in means nothing (an UPDATE changes it).
 * `values` holds node_id, name_id, value_kind, value_text. */
const sameAsDesktop=(values:string)=>`
 WITH pair AS (SELECT v.tenant_id,v.page_id,v.variant FROM md_page_layout_versions v
   JOIN md_page_layout_versions d ON d.tenant_id=v.tenant_id AND d.page_id=v.page_id AND d.variant='Desktop' AND d.version=1
   WHERE v.variant<>'Desktop' AND v.version=1 AND NOT v.desktop_seed
    AND NOT v.inherits_desktop AND NOT v.canvas_fill_override AND v.desktop_base_version IS NULL AND NOT d.inherits_desktop
    AND v.canvas_fill_color IS NOT DISTINCT FROM d.canvas_fill_color
    AND v.layout_mode=d.layout_mode AND v.template IS NOT DISTINCT FROM d.template),
 wanted AS (SELECT tenant_id,page_id,variant FROM pair UNION SELECT tenant_id,page_id,'Desktop' FROM pair),
 node AS (SELECT n.tenant_id,n.page_id,n.variant,n.sort_order,
   json_build_array(n.sort_order,n.component_key,n.component_type,n.label,n.region,n.visible,
    (SELECT json_agg(json_build_array(p.name_id,p.value_kind::text,p.value_text) ORDER BY p.name_id) FROM ${values} p WHERE p.node_id=n.node_id))::text AS design
  FROM md_page_layout_version_nodes n JOIN wanted w ON w.tenant_id=n.tenant_id AND w.page_id=n.page_id AND w.variant=n.variant
  WHERE n.version=1),
 layout AS (SELECT tenant_id,page_id,variant,array_agg(design ORDER BY sort_order) AS design,
   count(DISTINCT sort_order)=count(*) AS ordered FROM node GROUP BY 1,2,3)
 SELECT p.tenant_id,p.page_id,p.variant FROM pair p
 LEFT JOIN layout own ON own.tenant_id=p.tenant_id AND own.page_id=p.page_id AND own.variant=p.variant
 LEFT JOIN layout desk ON desk.tenant_id=p.tenant_id AND desk.page_id=p.page_id AND desk.variant='Desktop'
 WHERE own.design IS NOT DISTINCT FROM desk.design AND COALESCE(own.ordered,true) AND COALESCE(desk.ordered,true)`;

/** The upgrade is one change, not an edit by anyone: it writes no setup-audit row per component. */
const auditOf=(tables:readonly string[],on:boolean)=>`DO $$ DECLARE r record; BEGIN
 FOR r IN SELECT t.tgrelid::regclass AS name FROM pg_trigger t WHERE t.tgname='md_capture_setup_mutation'
  AND t.tgrelid IN (${tables.map(name=>`'${name}'::regclass`).join(',')}) LOOP
  EXECUTE format('ALTER TABLE %s ${on?'ENABLE':'DISABLE'} TRIGGER md_capture_setup_mutation',r.name);
 END LOOP; END $$`;

async function dropDesktopCopies(client:Client,values:string):Promise<number>{
 await client.query('DROP TABLE IF EXISTS pg_temp.page_seed');
 const {rowCount}=await client.query(`CREATE TEMP TABLE page_seed ON COMMIT DROP AS ${sameAsDesktop(values)}`);
 if(!rowCount)return 0;
 const tables=['md_page_layout_versions','md_page_layout_version_nodes'];
 await client.query(auditOf(tables,false));
 await client.query(`UPDATE md_page_layout_versions v SET desktop_seed=true,inherits_desktop=true,desktop_base_version=1
  FROM pg_temp.page_seed s WHERE v.tenant_id=s.tenant_id AND v.page_id=s.page_id AND v.variant=s.variant AND v.version=1`);
 await client.query(`DELETE FROM md_page_layout_version_nodes n USING pg_temp.page_seed s
  WHERE n.tenant_id=s.tenant_id AND n.page_id=s.page_id AND n.variant=s.variant AND n.version=1`);
 await client.query(auditOf(tables,true));
 return rowCount;
}

/** Runs at every start, inside the migration transaction. Moves the old table once; later starts only
 * look for full Desktop copies that a previous release wrote in between. */
export async function applyPagePropertyStorage(client:Client):Promise<{moved:boolean;desktopCopies:number}>{
 await client.query('ALTER TABLE md_page_layout_versions ADD COLUMN IF NOT EXISTS desktop_seed boolean NOT NULL DEFAULT false');
 const {rows:[old]}=await client.query<{kind:string}>(
  "SELECT relkind::text AS kind FROM pg_class WHERE oid=to_regclass('md_page_layout_version_properties')");
 if(old?.kind!=='r'){
  await client.query(VIEW);
  return {moved:false,desktopCopies:await dropDesktopCopies(client,'md_page_layout_property_values')};
 }
 await client.query("SELECT set_config('work_mem','64MB',true),set_config('maintenance_work_mem','256MB',true)");
 await client.query(`LOCK TABLE md_page_layout_versions,md_page_layout_version_nodes,md_page_layout_version_properties IN ACCESS EXCLUSIVE MODE;
  ALTER TABLE md_page_layout_version_nodes ADD COLUMN node_id integer GENERATED BY DEFAULT AS IDENTITY,
   ADD CONSTRAINT md_page_layout_version_nodes_node_id_key UNIQUE(node_id);
  ${TABLES}
  INSERT INTO md_page_property_names(property_path) SELECT DISTINCT property_path FROM md_page_layout_version_properties ORDER BY 1;
  ANALYZE md_page_layout_version_nodes; ANALYZE md_page_property_names;
  CREATE TEMP TABLE page_values ON COMMIT DROP AS
   SELECT n.node_id,p.name_id,(row_number() OVER (PARTITION BY n.node_id ORDER BY o.ctid)-1)::smallint AS place,
    ${kindCode('o.value_kind')} AS value_kind,o.value_text
   FROM md_page_layout_version_properties o
   JOIN md_page_layout_version_nodes n USING(tenant_id,page_id,variant,version,component_key)
   JOIN md_page_property_names p USING(property_path);
  CREATE INDEX ON page_values(node_id); ANALYZE page_values;`);
 const {rows:[count]}=await client.query<{same:boolean}>(
  'SELECT (SELECT count(*) FROM page_values)=(SELECT count(*) FROM md_page_layout_version_properties) AS same');
 if(!count.same)throw new Error('Page settings were not all copied; nothing was changed');
 const desktopCopies=await dropDesktopCopies(client,'page_values');
 await client.query(`INSERT INTO md_page_layout_property_values(node_id,name_id,place,value_kind,value_text)
   SELECT v.node_id,v.name_id,v.place,v.value_kind,v.value_text FROM page_values v
   JOIN md_page_layout_version_nodes n ON n.node_id=v.node_id ORDER BY v.node_id,v.place;
  DROP TABLE md_page_layout_version_properties;
  ${KEYS}
  ${VIEW}
  ANALYZE md_page_layout_property_values;`);
 return {moved:true,desktopCopies};
}

/** Delete the page copies nothing needs. Kept: the live one, the current draft, those of a kept app
 * version, the first and the newest of each layout, and the Desktop copy a kept device layout builds on.
 * One page, or every page of the tenant. The settings go with their component, without an audit row each. */
export async function prunePageVersions(client:Client,tenant:string,pageId?:string):Promise<number>{
 const {rowCount}=await client.query(`
  WITH mine AS (SELECT page_id,variant,version,desktop_base_version FROM md_page_layout_versions
    WHERE tenant_id=$1 AND ($2::uuid IS NULL OR page_id=$2::uuid)),
  keep AS (SELECT page_id,variant,min(version) AS version FROM mine GROUP BY 1,2
   UNION SELECT page_id,variant,max(version) FROM mine GROUP BY 1,2
   UNION SELECT h.page_id,h.variant,h.draft_version FROM md_page_layout_heads h
    WHERE h.tenant_id=$1 AND ($2::uuid IS NULL OR h.page_id=$2::uuid) AND h.draft_version IS NOT NULL
   UNION SELECT h.page_id,h.variant,h.published_version FROM md_page_layout_heads h
    WHERE h.tenant_id=$1 AND ($2::uuid IS NULL OR h.page_id=$2::uuid) AND h.published_version IS NOT NULL
   UNION SELECT p.id,a.layout_variant,a.page_version FROM md_app_version_pages a
    JOIN md_page_definitions p ON p.tenant_id=a.tenant_id AND lower(p.api_name)=lower(a.page_api)
    WHERE a.tenant_id=$1 AND ($2::uuid IS NULL OR p.id=$2::uuid)),
  needed AS (SELECT page_id,variant,version FROM keep
   UNION SELECT m.page_id,'Desktop',m.desktop_base_version FROM mine m JOIN keep USING(page_id,variant,version)
    WHERE m.desktop_base_version IS NOT NULL)
  DELETE FROM md_page_layout_versions v USING mine m
  WHERE v.tenant_id=$1 AND v.page_id=m.page_id AND v.variant=m.variant AND v.version=m.version
   AND NOT EXISTS(SELECT 1 FROM needed n WHERE n.page_id=m.page_id AND n.variant=m.variant AND n.version=m.version)`,
  [tenant,pageId??null]);
 return rowCount??0;
}
