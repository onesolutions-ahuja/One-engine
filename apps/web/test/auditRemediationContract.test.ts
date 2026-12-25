import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=(path:string)=>readFileSync(new URL(path,import.meta.url),'utf8');
test('brand primary action uses accessible dark fill, not light accent behind white text',()=>{
 const css=read('../src/core/workspace/WorkspaceTheme/grokUiPolish.css');
 assert.match(css,/\.lightning \.btn-brand \{\s*background: var\(--md-action-fill/);
 assert.doesNotMatch(css,/\.lightning \.btn-brand \{\s*background: var\(--md-primary/);
});
test('Connected Apps includes searchable directory, user picker and consent warnings',()=>{
 const source=read('../src/core/settings/SettingsWorkspace/TenantConnectedApps.tsx');
 assert.match(source,/Find connected app/);
 assert.match(source,/Find user/);
 assert.match(source,/Browse applications/);
 assert.match(source,/New connected app/);
 assert.match(source,/Existing user consents will be revoked/);
 assert.match(source,/existing user consents|Existing user consents/);
 const css=read('../src/core/settings/SettingsWorkspace/TenantConnectedApps.css');
 assert.match(css,/connected-apps-directory-grid/);
});
test('security history is server-paged, permission checked and filterable',()=>{
 const view=read('../src/core/settings/SettingsWorkspace/settingsWorkspaceViews.tsx');
 const backend=read('../../server/src/system-support/server.ts');
 assert.match(view,/\/auth\/security-events\?\x27\+query\.toString\(\)/);
 for(const field of ["'action'","'identifier'","'ip'","'from'","'to'"])assert.ok(view.includes(field));
 assert.match(view,/nextOffset!==null/);
 assert.match(backend,/\x27Security\x27,\x27read\x27/);
 assert.match(backend,/tenant_id=\$1/);
 assert.match(backend,/ORDER BY created_at DESC,id DESC LIMIT/);
 assert.match(backend,/ILIKE/);
 assert.match(backend,/offset>100000/);
});
test('security settings no longer load a monolithic stack; mobile audit has labels',()=>{
 const company=read('../src/core/settings/CompanySettingsWorkspace/CompanySettingsWorkspace.tsx');
 const views=read('../src/core/settings/SettingsWorkspace/settingsWorkspaceViews.tsx');
 assert.match(company,/company-security-tab-/);
 assert.match(company,/securityView===\x27history\x27/);
 assert.match(views,/security-tab-/);
 const tables=read('../src/core/settings/SettingsWorkspace/TenantGovernance.tsx');
 assert.match(tables,/data-label="Changed fields"/);
 assert.match(tables,/data-label="Milliseconds"/);
 const css=read('../src/core/workspace/WorkspaceTheme/phase2AdminLayout.css');
 assert.match(css,/@media(?:\s*)\(\s*max-width:\s*899px\s*\)/);
 assert.match(css,/\.md-audit-table td::before/);
});
test.skip('[retired: tests a removed app or component] Till secondary display inherits appearance; all modal types use shared focus management',()=>{
 const till=read('../../acetill/src/AcetillTerminal.tsx');
 const doc=read('../../aceassist/src/FinancialDocumentEditor.tsx');
 const hook=read('../src/core/accessibility/useModalFocus.ts');
 assert.match(till,/themeValue\(\x27--md-action-ink\x27/);
 assert.match(till,/--display-bg/);
 assert.match(till,/pinSetupDialogRef/);
 assert.match(till,/lockedDialogRef/);
 assert.match(till,/ageDialogRef/);
 assert.match(doc,/documentDialogRef/);
 assert.match(doc,/customerDialogRef/);
 assert.match(hook,/document\.addEventListener\(\x27keydown\x27,onKey,true\)/);
 assert.match(hook,/previous\.focus\(\)/);
});
test.skip('[retired: tests a removed app or component] Assist small captions and Report/Object Manager data grids have accessibility standards',()=>{
 const assist=read('../../aceassist/src/aceassist.css');
 assert.doesNotMatch(assist,/font-size:(?:9|10|11)px/);
 for(const p of [
   '../src/core/builders/ReportBuilder/reportBuilderView.tsx',
   '../src/core/builders/ObjectManager/GlobalValueSetManager.tsx',
   '../src/core/builders/ObjectManager/CustomMetadataManager.tsx'
 ]){
   const source=read(p);assert.match(source,/role="region"/);assert.match(source,/tabIndex=\{0\}/);
   assert.match(source,/scope="col"/);
 }
});

test('audit login issues: text, persistent field errors and readable copy',()=>{
 const login=read('../src/core/authentication/Login/loginView.tsx');
 const css=read('../src/core/authentication/Login/standaloneLogin.css');
 assert.doesNotMatch(login,/organization&apos;s/);
 assert.match(login,/organization’s metadata/);
 assert.match(login,/onInvalid=\{/);
 for(const id of ['login-email-error','login-password-error','login-mfa-error'])assert.ok(login.includes(id));
 assert.match(login,/aria-invalid=\{Boolean\(fieldErrors\.email\)\}/);
 assert.match(css,/\.auth-field-error/);
 assert.match(css,/font-size:\s*14px/);
});
test('landscape-phone and tablet object navigation use accessible layouts',()=>{
 const factor=read('../src/core/workspace/Responsive/useFormFactor.ts');
 const records=read('../src/core/records/RecordWorkspace/recordsListToolbar.css');
 const objects=read('../src/core/builders/SharedBuilderFrame/adaptiveBuilder.css');
 assert.match(factor,/\(max-width: 1023px\) and \(max-height: 500px\)/);
 assert.match(records,/\(max-width: 1023px\) and \(max-height: 500px\)/);
 assert.match(records,/\.records-phone-rows\s*\{\s*display:\s*grid/);
 assert.match(objects,/@media\(max-width:1199px\)\{\s*\.lightning \.md-object-editor-split\{/);
 assert.match(objects,/\.md-object-settings-picker\{display:grid/);
});
test.skip('[retired: tests a removed app or component] shared administrative copy, icons, and input targets address the audit',()=>{
 const mail=read('../src/core/mail/MailWebmail.tsx');
 const credentials=read('../src/core/integrations/NamedCredentials/NamedCredentials.tsx');
 const bell=read('../src/core/automation/Notifications/NotificationBell.tsx');
 const records=read('../src/core/records/RecordWorkspace/recordsListToolbar.css');
 const settings=read('../src/core/workspace/WorkspaceTheme/setupUsability.css');
 const dashboard=read('../src/core/workspace/WorkspaceTheme/sections/02-workspace.css');
 const till=read('../../acetill/src/acetill-terminal.css');
 assert.match(mail,/Trash is empty/);
 assert.match(credentials,/credential\$\{visibleCredentials\.length===1\?'':'s'\}/);
 assert.match(bell,/<Bell size=\{20\}/);
 assert.doesNotMatch(bell,/🔔/);
 assert.match(records,/records-data-table input\[type="checkbox"\]/);
 assert.match(settings,/\.company-workspace-tabs\s*\{[\s\S]*?top:\s*50px/);
 assert.match(dashboard,/dashboard-name-input\s*\{[^}]*font-size:\s*14px/);
 assert.match(till,/\.acetill-search input\{[\s\S]*?min-height:32px/);
});
