// "<App> (GO)" entries for the Apps menu (see goApps.tsx).
import * as React from 'react';
import { goAppLabel, goAppValue, useGoApps } from './goApps';

export function GoAppOptions({ request, apps }: {
  request: <T>(path: string) => Promise<T>;
  apps: readonly { apiName: string; label: string }[];
}) {
  const goApps = useGoApps(request);
  return <>{goApps.map((app) =>
    <option key={goAppValue(app)} value={goAppValue(app)}>{goAppLabel(app, apps)}</option>)}</>;
}
