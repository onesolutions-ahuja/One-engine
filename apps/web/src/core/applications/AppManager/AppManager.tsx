import {generateMetadataApiName} from '../../metadata/Definitions/metadataApiNames';
import AppVersions from './AppVersions';
import AppSignInExpiry from './AppSignInExpiry';
import AppUpdates from './AppUpdates';
import AppDomainDialog from './AppDomainDialog';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ArrowLeft, Globe, Plus, Save, Trash2 } from 'lucide-react';
import AppManagerList from '../AppManagerList/AppManagerList';
import AppPagesExcelDialog from '../AppPagesExcel/AppPagesExcelDialog';
import AppPublishDialog from '../AppPublishDialog/AppPublishDialog';
import AppStoreSettings from '../AppPublishDialog/AppStoreSettings';
import { cloneAppConfiguration } from './appCloneConfiguration';
import { appPagesOf } from '../../builders/PageBuilder/editor/canvas/AppPageBar';
import './AppManagerLayout.css';
import AppSetupGuide from '../AppSetupGuide/AppSetupGuide';
import { suggestAppApiName, type SetupDestination } from '../AppSetupGuide/appSetupReadiness';
import { reconcileNavigationOrder } from '../../workspace/Navigation/appNavigation';
import { renamedAppId } from '../../workspace/Navigation/shortAppEntry';
import {PlatformPageSlot} from '../../platform/Workspace/PlatformPageSlot';
import {appManagerFieldDefinitions,validateAppManagerField,type AppManagerFieldKey} from './adminAppFieldMetadata';
import type { DashboardMetadata, FlowDefinitionMetadata, LibraryComponentMetadata, LightningAppMetadata, LightningPageMetadata, ObjectMetadata, ReportMetadata } from '../../metadata/Definitions/metadata';

type AppDraft = LightningAppMetadata;

const appDraftFromMetadata = (app: AppDraft): AppDraft => ({
  ...app,
  navigationItems: [...(app.navigationItems ?? [])],
  navigationPageApiNames: [...(app.navigationPageApiNames ?? [])],
  navigationOrder: reconcileNavigationOrder(app.navigationItems ?? [], app.navigationPageApiNames ?? [], app.navigationOrder ?? []),
  utilityItems: [...(app.utilityItems ?? [])],
  brandColor: app.brandColor || '#1d4ed8'
});

const emptyApp = (): AppDraft => ({
  apiName: '',
  label: '',
  description: '',
  navigationItems: [],
  navigationPageApiNames: [],
  navigationOrder: [],
  brandColor: '#1d4ed8',
  utilityItems: []
});

export default function AppManager({
  apps,
  objects,
  pages,
  flows = [],
  libraryComponents = [],
  reports = [],
  dashboards = [],
  onOpenWorkspace,
  request,
  onSave,
  onDelete,
  embedded = false,
  onClose,
  onOpenPage,
  onOpenAppPages,
  initialSelectedApiName = '',
  onSelectedAppChange,
  canPublish = false,
  closeLabel = 'Back to Page Builder'
}: {
  apps: LightningAppMetadata[];
  objects: ObjectMetadata[];
  pages: LightningPageMetadata[];
  flows?: FlowDefinitionMetadata[];
  libraryComponents?: LibraryComponentMetadata[];
  reports?: ReportMetadata[];
  dashboards?: DashboardMetadata[];
  onOpenWorkspace?: (destination: SetupDestination) => void;
  request?: <T>(path: string, init?: RequestInit) => Promise<T>;
  onSave: (app: LightningAppMetadata, updating: boolean) => Promise<void>;
  onDelete: (apiName: string) => Promise<void>;
  embedded?: boolean;
  onClose?: () => void;
  onOpenPage?: (apiName: string) => void;
  /** App name link in the list: open this app's pages in Page Builder. */
  onOpenAppPages?: (app: LightningAppMetadata) => void;
  initialSelectedApiName?: string;
  onSelectedAppChange?: (apiName: string) => void;
  /** OneEngine holders may publish tenant-built apps to AppExchange. */
  canPublish?: boolean;
  /** Embedded: text of the button that closes the settings (App Studio: "Back to App Studio"). */
  closeLabel?: string;
}) {
  const [publishing, setPublishing] = useState('');
  const [domainOpen, setDomainOpen] = useState(false);
  const [pagesExcelApp, setPagesExcelApp] = useState('');
  // An old ?editApp=SMARTTILL link opens quidtill.
  const linkedAppApiName=embedded?'':renamedAppId(new URLSearchParams(window.location.search).get('editApp')??'');
  const initialApp=linkedAppApiName==='new'?undefined:apps.find(app=>app.apiName===renamedAppId(initialSelectedApiName||linkedAppApiName))??apps[0];
  const [selectedApiName, setSelectedApiName] = useState(initialApp?.apiName ?? '');
  const [draft, setDraft] = useState<AppDraft>(initialApp ? appDraftFromMetadata(initialApp) : emptyApp());
  const [creating, setCreating] = useState(linkedAppApiName==='new');
  const [view, setView] = useState<'list' | 'form'>(embedded||Boolean(linkedAppApiName)?'form':'list');
  const updateEditorRoute=(apiName:string|null,push=false)=>{
    if(embedded)return;
    const url=new URL(window.location.href);
    if(apiName)url.searchParams.set('editApp',apiName);else url.searchParams.delete('editApp');
    window.history[push?'pushState':'replaceState'](window.history.state,'',url.pathname+url.search+url.hash);
  };
  useEffect(()=>{
    if(embedded)return;
    const sync=()=>{
      const selected=renamedAppId(new URLSearchParams(window.location.search).get('editApp')??'');
      const app=selected?apps.find(item=>item.apiName===selected):null;
      if(app){setSelectedApiName(app.apiName);setDraft(appDraftFromMetadata(app));setCreating(false);setView('form');}
      else if(selected==='new'){setSelectedApiName('');setDraft(emptyApp());setCreating(true);setView('form');}
      else {setCreating(false);setView('list');}
    };
    window.addEventListener('popstate',sync);
    return ()=>window.removeEventListener('popstate',sync);
  },[embedded,apps]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmDiscard,setConfirmDiscard]=useState(false);
  const deleteTrigger=useRef<HTMLButtonElement>(null);
  const confirmDialog=useRef<HTMLElement>(null);
  const dismissDialog=()=>{setConfirmDelete(false);setConfirmDiscard(false);requestAnimationFrame(()=>{const focusTarget=deleteTrigger.current??document.querySelector<HTMLButtonElement>('.app-manager-top button');focusTarget?.focus();});};
  const dialogKeyboard=(event:ReactKeyboardEvent<HTMLElement>)=>{
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();dismissDialog();return;}
    if(event.key!=='Tab')return;
    const focusables=Array.from(confirmDialog.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')??[]);
    if(!focusables.length)return;
    if(event.shiftKey&&document.activeElement===focusables[0]){event.preventDefault();focusables[focusables.length-1].focus();}
    else if(!event.shiftKey&&document.activeElement===focusables[focusables.length-1]){event.preventDefault();focusables[0].focus();}
  };
  useEffect(() => {
    if (creating) return;
    const selected = apps.find((app) => app.apiName === selectedApiName) ?? apps[0];
    if (selected) {
      setSelectedApiName(selected.apiName);
      setDraft(appDraftFromMetadata(selected));
    } else {
      setSelectedApiName('');
      setDraft(emptyApp());
    }
  }, [apps, creating, selectedApiName]);
  useEffect(() => {
    if (embedded && selectedApiName) onSelectedAppChange?.(selectedApiName);
  }, [embedded, onSelectedAppChange, selectedApiName]);

  const update = <K extends keyof AppDraft>(key: K, value: AppDraft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setError('');
    setNotice('');
  };

  const navigationOrder = reconcileNavigationOrder(draft.navigationItems, draft.navigationPageApiNames, draft.navigationOrder);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const label = draft.label.trim();
      const apiName = creating
        ? (draft.apiName.trim().toLowerCase() || generateMetadataApiName(label))
        : draft.apiName;
      if (creating && apps.some((app) => app.apiName.toLowerCase() === apiName.toLowerCase())) {
        throw new Error('This URL path is already in use. Choose another name.');
      }
      for (const field of appManagerFieldDefinitions) {
        const key = field.propertyKey as AppManagerFieldKey;
        const validation = validateAppManagerField(key,key==='apiName'?apiName:key==='label'?label:draft[key]);
        if (validation) throw new Error(validation);
      }
      await onSave({ ...draft, apiName, label, navigationOrder, homePageApiName: homePage }, !creating);
      setCreating(false);
      setSelectedApiName(apiName);
      if (!embedded) {setView('list');updateEditorRoute(null);}
      setNotice('App saved.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to save app.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!selectedApiName || busy) return;
    setConfirmDelete(false);
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await onDelete(selectedApiName);
      const remaining = apps.find((app) => app.apiName !== selectedApiName);
      setCreating(false);
      if (!embedded) {setView('list');updateEditorRoute(null);}
      setSelectedApiName(remaining?.apiName ?? '');
      setDraft(remaining ? appDraftFromMetadata(remaining) : emptyApp());
      setNotice('App deleted.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to delete app.');
    } finally {
      setBusy(false);
    }
  };

  const cancel = () => {
    setCreating(false);
    if (!embedded) {setView('list');updateEditorRoute(null);}
    const previous = apps.find(app => app.apiName === selectedApiName) ?? apps[0];
    setSelectedApiName(previous?.apiName ?? '');
    setDraft(previous ? appDraftFromMetadata(previous) : emptyApp());
    setError(''); setNotice('');setConfirmDelete(false);
  };
  const startNewApp = () => {
    const original = apps.find(app => app.apiName === selectedApiName);
    if (original && JSON.stringify(appDraftFromMetadata(original)) !== JSON.stringify(draft)) {setConfirmDiscard(true);return;}
    setCreating(true); setView('form'); setSelectedApiName(''); setDraft(emptyApp());
    updateEditorRoute('new',true);
    setError(''); setNotice('');
  };
  const editApp = (app: AppDraft) => {
    setCreating(false);
    setSelectedApiName(app.apiName);
    setDraft(appDraftFromMetadata(app));
    setView('form');
    updateEditorRoute(app.apiName,true);
    setError(''); setNotice('');
  };
  const returnToList = () => {
    const original = apps.find(app => app.apiName === selectedApiName);
    const changed = creating
      ? Boolean(draft.label || draft.apiName || draft.description ||
          draft.navigationItems.length || draft.navigationPageApiNames.length)
      : Boolean(original && JSON.stringify(appDraftFromMetadata(original)) !== JSON.stringify(draft));
    if (changed) {setConfirmDiscard(true);return;}
    cancel();
  };
  const cloneApp = (source: AppDraft) => {
    if (busy) return;
    // Cloning is a draft operation: review and save without a blocking browser dialog.
    const copy = cloneAppConfiguration(source, apps);
    setDraft(appDraftFromMetadata(copy));
    setSelectedApiName('');
    setCreating(true);
    setView('form');
    updateEditorRoute('new',true);
    setError('');
    setNotice('Review the copied settings and select Create App to save this clone.');
  };
  useEffect(()=>{
    // The alertdialog owns Escape while either confirmation is visible.
    if(embedded||view!=='form'||busy||confirmDelete||confirmDiscard)return;
    const dismiss=(event:KeyboardEvent)=>{
      if(event.key!=='Escape'||document.querySelector('[role="dialog"]'))return;
      event.preventDefault();
      const original=apps.find(app=>app.apiName===selectedApiName);
      const dirty=creating
        ?Boolean(draft.label||draft.apiName||draft.navigationItems.length||draft.navigationPageApiNames.length)
        :Boolean(original&&JSON.stringify(appDraftFromMetadata(original))!==JSON.stringify(draft));
      // Escape leaves a clean editor immediately and gives dirty drafts an actionable choice.
      if(dirty)setConfirmDiscard(true);
      else cancel();
    };
    document.addEventListener('keydown',dismiss);
    return ()=>document.removeEventListener('keydown',dismiss);
  },[embedded,view,busy,confirmDelete,confirmDiscard,creating,draft,selectedApiName,apps]);
  const openSetupWorkspace = (destination: SetupDestination) => {
    const original = apps.find(app => app.apiName === selectedApiName);
    const unsaved = creating || (original && JSON.stringify(appDraftFromMetadata(original)) !== JSON.stringify(draft));
    if (unsaved) {setError('Save or Cancel your changes before leaving App Manager.');return;}
    onOpenWorkspace?.(destination);
  };
  // Start page choices: the app's own screens (popups excluded).
  const homeChoices=appPagesOf({...draft,apiName:selectedApiName||draft.apiName},pages)
    .filter(page=>page.pageType!=='In-Screen Page').map(page=>page.apiName);
  const lock=draft.lockScreen??{enabled:false,idleMinutes:5};
  const guest=draft.guestAccess??{enabled:false,pageApiName:'',profile:'',objectApiName:''};
  const pathTaken=creating&&apps.some(app=>app.apiName.toLowerCase()===draft.apiName.toLowerCase());
  const homePage=homeChoices.includes(draft.homePageApiName??'')?draft.homePageApiName??'':homeChoices[0]??'';

  return <div className="home-content app-manager-workspace">
    {(confirmDelete||confirmDiscard) && <div className="app-manager-confirm-overlay" role="presentation">
      <section ref={confirmDialog} className="app-manager-confirm-dialog" role="alertdialog" aria-modal="true"
        aria-labelledby="app-manager-confirm-title" aria-describedby="app-manager-confirm-description"
        onKeyDown={dialogKeyboard}>
        <h2 id="app-manager-confirm-title">{confirmDiscard?'Discard unsaved changes?':`Delete ${draft.label}?`}</h2>
        <p id="app-manager-confirm-description">{confirmDiscard?'Your edits have not been saved. Discarding will return to the app list without changing the stored app.':'This will delete the selected app configuration. This action cannot be undone.'}</p>
        <div className="app-manager-confirm-actions">
          <button className="btn" type="button" autoFocus onClick={dismissDialog}>Keep editing</button>
          {confirmDiscard
            ?<button className="btn btn-danger" type="button" onClick={()=>{setConfirmDiscard(false);cancel();}}>Discard changes</button>
            :<button className="btn btn-danger" type="button" onClick={()=>void remove()} disabled={busy}>Delete App</button>}
        </div>
      </section>
    </div>}
    <header className="page-heading app-manager-top">
      <div>
        <div className="eyebrow">{embedded ? 'App Builder' : 'Platform Tools'}</div>
        <h1>{embedded ? 'App Settings' : 'App Manager'}</h1>
        <p>{embedded ? (draft.label || 'App') + ' · name, start page, lock and guest access' : 'Create and configure applications.'}</p>
      </div>
      {embedded
        ? <button className="btn" type="button" onClick={onClose}>{closeLabel}</button>
        : view === 'list'
          ? <button className="btn btn-brand" type="button" onClick={startNewApp} disabled={busy}><Plus size={14}/>New App</button>
          : <button className="btn" type="button" onClick={returnToList} disabled={busy}><ArrowLeft size={14}/> All Apps</button>}
    </header>

    {!embedded && view === 'list' ? <>
      {error && <p className="form-error" role="alert">{error}</p>}
      {notice && <p className="form-success" role="status">{notice}</p>}
      <AppManagerList apps={apps} busy={busy} onEdit={editApp} onClone={cloneApp} onOpenPages={onOpenAppPages}
        onPagesExcel={request ? (app) => setPagesExcelApp(app.apiName) : undefined}
        onPublish={canPublish && request ? (app) => setPublishing(app.apiName) : undefined}/>
      {pagesExcelApp && request && apps.find(item => item.apiName === pagesExcelApp) && <AppPagesExcelDialog
        app={apps.find(item => item.apiName === pagesExcelApp) as LightningAppMetadata} pages={pages} request={request}
        onClose={() => setPagesExcelApp('')} onOpenPage={onOpenPage}/>}
      {publishing && request && <AppPublishDialog appApiName={publishing} request={request} onClose={() => setPublishing('')}/>}
    </> : <>
    <form className="app-settings" onSubmit={event => void save(event)} aria-label="App settings">
      <div className="app-settings-main">
        <section className="app-settings-col app-settings-col-app" aria-labelledby="app-set-app">
          <h3 id="app-set-app">App</h3>
          <div className="app-settings-pair">
            <label className="form-label" htmlFor="app-label">App name
              <input id="app-label" className="form-control" maxLength={80} required value={draft.label}
                onChange={event => {
                  const next = event.target.value;
                  setDraft(current => ({
                    ...current, label: next,
                    apiName: creating && (!current.apiName || current.apiName === suggestAppApiName(current.label, apps))
                      ? suggestAppApiName(next, apps) : current.apiName
                  }));
                  setError(''); setNotice('');
                }}/>
            </label>
            <div className="form-label">
              <span>URL path</span>
              <div className="app-settings-path" aria-live="polite">
                {/* quidtill lives at just /quidtill, not /une/apps/quidtill. */}
                {!creating&&renamedAppId(draft.apiName)==='quidtill'
                  ? <span className="app-settings-path-name">/quidtill</span>
                  : <>
                <span className="app-settings-path-base">/une/apps/</span>
                {creating
                  ? <input aria-label="URL path" className="app-settings-path-input" maxLength={80} value={draft.apiName.toLowerCase()}
                      onChange={event => update('apiName', event.target.value.replace(/[^A-Za-z0-9_]/g, '').toLowerCase())}/>
                  : <span className="app-settings-path-name">{draft.apiName}</span>}
                  </>}
                {creating && draft.apiName && (pathTaken
                  ? <span className="app-settings-path-bad">In use</span>
                  : <span className="app-settings-path-ok">✓ Available</span>)}
              </div>
              <p className="permission-help">{creating ? 'Made from the app name. Locked after the app is created.' : 'Locked: links and formulas use it.'}</p>
            </div>
          </div>
          <label className="form-label" htmlFor="app-home-page">Opens first
            <select id="app-home-page" className="form-control" value={homePage} disabled={!homeChoices.length}
              onChange={event=>update('homePageApiName',event.target.value)}>
              {homeChoices.map(name=><option key={name} value={name}>{pages.find(page=>page.apiName===name)?.label??name}</option>)}
            </select>
          </label>
          <p className="permission-help">{homeChoices.length
            ?'Lists this app\'s pages. Users land here when they open the app.'
            :'Add a page to the app in the builder first.'}</p>
          {!creating && request && draft.apiName && <div>
            <button className="btn" type="button" onClick={() => setDomainOpen(true)}>
              <Globe size={14}/> Publish on domain</button>
            <p className="permission-help">Open this app on your own domain (abc.com). Settings and DNS guide are in the popup.</p>
          </div>}
          {canPublish && !creating && request && draft.apiName && <AppStoreSettings appApiName={draft.apiName} request={request}/>}
        </section>

        <section className="app-settings-col" aria-labelledby="app-set-lock">
          <h3 id="app-set-lock">Lock screen</h3>
          <label className="form-label app-settings-check"><input type="checkbox" checked={lock.enabled}
            onChange={event=>update('lockScreen',{...lock,enabled:event.target.checked})}/> Lock this app (PIN sign-in)</label>
          <label className="form-label" htmlFor="app-lock-idle">Lock after idle (minutes)
            <input id="app-lock-idle" className="form-control app-settings-narrow" type="number" min={0} max={240} step={1}
              disabled={!lock.enabled} value={lock.idleMinutes}
              onChange={event=>update('lockScreen',{...lock,idleMinutes:Math.min(240,Math.max(0,Math.round(Number(event.target.value)||0)))})}/>
          </label>
          <p className="permission-help">0 = only by LOCKSCREEN()</p>
        </section>

        <section className="app-settings-col" aria-labelledby="app-set-guest">
          <h3 id="app-set-guest">Guest access</h3>
          <label className="form-label app-settings-check"><input type="checkbox" checked={guest.enabled}
            onChange={event=>update('guestAccess',{...guest,enabled:event.target.checked})}/> Guests open with no sign-in (table QR, table tablets)</label>
          <label className="form-label" htmlFor="app-guest-page">Guest page
            <select id="app-guest-page" className="form-control" value={guest.pageApiName} disabled={!guest.enabled}
              onChange={event=>update('guestAccess',{...guest,pageApiName:event.target.value})}>
              <option value="">Choose…</option>
              {homeChoices.map(name=><option key={name} value={name}>{pages.find(page=>page.apiName===name)?.label??name}</option>)}
            </select>
          </label>
          <p className="permission-help">Profile: <strong>{guest.profile || (draft.apiName || 'App') + '_Guest'}</strong> (made automatically)<br/>
            Each table gets its own link: GUESTLINK({draft.apiName||'App'}, @recordId, AS(g))</p>
        </section>

        {!creating && request && draft.apiName && <AppSignInExpiry appApiName={draft.apiName} request={request}/>}
        {!creating && request && draft.apiName && <AppUpdates appApiName={draft.apiName} request={request}/>}
      </div>

      <div className="app-settings-grid">
        {!creating && request && draft.apiName && <section className="app-settings-card app-settings-wide" aria-labelledby="app-set-versions">
          <h3 id="app-set-versions">Versions</h3>
          <AppVersions appApiName={draft.apiName} request={request}
            pageLabel={apiName=>pages.find(page=>page.apiName===apiName)?.label??apiName}/>
        </section>}

        {!embedded && <details className="app-settings-card app-settings-wide app-manager-readiness">
          <summary>Setup checks</summary>
          <AppSetupGuide app={draft} apps={apps} objects={objects} pages={pages}
            flows={flows} libraryComponents={libraryComponents} reports={reports} dashboards={dashboards}
            creating={creating} request={request} onOpenWorkspace={openSetupWorkspace}/>
        </details>}
      </div>

      <PlatformPageSlot slotKey="actions"><div className="app-settings-actions">
        {error && <p className="form-error" role="alert">{error}</p>}
        {notice && <p className="form-success" role="status">{notice}</p>}
        {!creating && !embedded && <button className="btn app-manager-delete" type="button" disabled={busy || apps.length <= 1}
          ref={deleteTrigger} onClick={() => setConfirmDelete(true)}><Trash2 size={14}/>Delete</button>}
        {!embedded && <button className="btn" type="button" disabled={busy} onClick={returnToList}>Cancel</button>}
        <button className="btn btn-brand" type="submit" disabled={busy}>
          {busy ? 'Saving…' : creating ? 'Create App' : 'Save'}
          {!busy && <Save size={14}/>}
        </button>
      </div></PlatformPageSlot>
    </form>
    {domainOpen && request && draft.apiName && <AppDomainDialog appApiName={draft.apiName}
      appLabel={draft.label || draft.apiName} request={request} onClose={() => setDomainOpen(false)}/>}
    </>}
  </div>;
}
