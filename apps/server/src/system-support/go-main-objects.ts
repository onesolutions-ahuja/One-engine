/**
 * What a GO app leaves to the main server, on purpose: people and their rights are not kept as
 * records, and saving staff or a till's device changes who may sign in where. Used by the publish
 * (go-live-app.ts) and by the GO app in the browser (apps/web/src/go/requests.ts).
 */
export const MAIN_OBJECTS:ReadonlySet<string>=new Set(['User','Tenant','PermissionSet','CustomPermission','UserPermissionSet',
 'PermissionSetCustomPermission','ObjectAccess','FieldAccess']);
/** Read by the Go server like any record; saved by the main server. */
export const MAIN_SAVES:ReadonlySet<string>=new Set([...MAIN_OBJECTS,'StaffMember','NamedDevice']);
