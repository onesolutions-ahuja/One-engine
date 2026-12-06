import {MemoryStore} from '../src/memory-store.js';
import {AppWorkspace} from '../src/workspace.js';
import type {PlatformApp, Tenant} from '../src/types.js';

export const TENANT_A = '11111111-1111-4111-8111-111111111111';
export const TENANT_B = '22222222-2222-4222-8222-222222222222';

export const HOME_TSX = `export default function Home() {
  return <section className="home">Hello</section>;
}
`;
export const HOME_CSS = `.home { color: #16181d; }\n`;

export const tenantA: Tenant = {tenant_id: TENANT_A, slug: 'acme', name: 'Acme Ltd', status: 'ACTIVE'};
export const tenantB: Tenant = {tenant_id: TENANT_B, slug: 'globex', name: 'Globex', status: 'ACTIVE'};

export const appOf = (app_id: string, name: string): PlatformApp => ({
  app_id,
  name,
  installed: true,
  platform_live_version: 1,
  updated_at: '2026-01-01T00:00:00.000Z'
});

export function fixture(options: {maxFileBytes?: number} = {}) {
  const store = new MemoryStore({
    tenants: [tenantA, tenantB],
    apps: {
      [TENANT_A]: [appOf('Sales', 'Sales'), appOf('Till', 'Till')],
      [TENANT_B]: [appOf('Sales', 'Sales')]
    },
    seeds: {
      [`${TENANT_A}\u0000Sales`]: {'Home/Home.tsx': HOME_TSX, 'Home/Home.css': HOME_CSS, 'modules/Utils.ts': 'export const twice = 2;\n'},
      [`${TENANT_A}\u0000Till`]: {'Checkout/Checkout.tsx': 'export default function Checkout() { return null; }\n'},
      [`${TENANT_B}\u0000Sales`]: {'Home/Home.tsx': HOME_TSX.replace('Hello', 'Globex')}
    }
  });
  const workspace = new AppWorkspace(store, options);
  return {store, workspace};
}

/** The error code thrown by an async call, for asserting on the stable contract. */
export async function codeOf(work: () => Promise<unknown>): Promise<string> {
  try {
    await work();
    return 'no-error';
  } catch (error) {
    return (error as {code?: string}).code ?? 'unknown';
  }
}
