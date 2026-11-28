import { useState, type ReactNode } from 'react';
import type { LightningAppMetadata, LightningPageMetadata } from '../../metadata/Definitions/metadata';
import AppStudio from './AppStudio';

type Request = <T>(path: string, init?: RequestInit) => Promise<T>;

/** App Studio home, or one app's settings (menu, colours, lock screen) opened from its tile. */
export default function AppStudioWorkspace({ apps, pages, request, onOpen, onCreate, onRename, onDelete, renderSettings }: {
  apps: readonly LightningAppMetadata[];
  pages: readonly LightningPageMetadata[];
  request: Request;
  onOpen: (app: LightningAppMetadata) => void | Promise<void>;
  onCreate: (label: string, apiName: string) => Promise<LightningAppMetadata | undefined>;
  onRename: (app: LightningAppMetadata, label: string) => Promise<void>;
  onDelete: (app: LightningAppMetadata) => Promise<void>;
  renderSettings: (app: LightningAppMetadata, close: () => void) => ReactNode;
}) {
  const [settings, setSettings] = useState('');
  const app = apps.find(item => item.apiName === settings);
  if (app) return <>{renderSettings(app, () => setSettings(''))}</>;
  return <AppStudio apps={apps} pages={pages} request={request} onOpen={onOpen} onCreate={onCreate}
    onRename={onRename} onDelete={onDelete} onSettings={item => setSettings(item.apiName)} />;
}
