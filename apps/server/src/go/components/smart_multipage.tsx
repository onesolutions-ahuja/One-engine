import type { ReactNode } from 'react';

/**
 * Several pages in one place, each tab keeping its own design. Only the active tab is drawn.
 * `children` is one entry per tab, in the same order as `tabs`.
 * `tabIndexes` is the design's number for each tab (its pageIndex). The design numbers its
 * tabs sparsely (BillingPages: 0, 1, 3, 5, 6, 7, 9, 10, 16) and SCREEN(page, Tabs, n) uses
 * that number, so a design number is translated to the tab's position here. A number that
 * is not one of the tabs falls back to the position, clamped to the last tab, as before.
 * onChange reports the design number back, so the page state stays in the design's numbers.
 */
export function SmartMultiPage({ className, visible = true, tabs = [], tabIndexes, active, onChange, tabBar = true, children = [] }: {
  className?: string; visible?: boolean; tabs?: string[]; tabIndexes?: number[]; active?: unknown;
  onChange?: (index: number, name: string) => void; tabBar?: boolean; children?: ReactNode | ReactNode[];
}) {
  if (!visible) return null;
  const indexes = tabIndexes && tabIndexes.length === tabs.length ? tabIndexes : tabs.map((_, position) => position);
  const fromName = typeof active === 'string' ? tabs.indexOf(active) : -1;
  const fromNumber = typeof active === 'number' ? active : Number(active);
  const byDesign = Number.isFinite(fromNumber) ? indexes.indexOf(Math.trunc(fromNumber)) : -1;
  const index = fromName >= 0 ? fromName : byDesign >= 0 ? byDesign
    : (Number.isFinite(fromNumber) && fromNumber >= 0 ? Math.trunc(fromNumber) : 0);
  const safeIndex = Math.min(Math.max(0, index), Math.max(0, tabs.length - 1));
  const pages = Array.isArray(children) ? children : children === undefined || children === null ? [] : [children];
  return (
    <div className={(className ?? '') + ' go-component go-multipage'}>
      {tabBar ? (
        <div className="go-multipage-tabs" role="tablist">
          {tabs.map((name, position) => (
            <button key={name + position} type="button" role="tab" aria-selected={position === safeIndex}
              className={'go-tab' + (position === safeIndex ? ' is-active' : '')}
              onClick={() => onChange?.(indexes[position] ?? position, name)}>
              {name}
            </button>
          ))}
        </div>
      ) : null}
      <div className="go-tab-page">{pages[safeIndex] ?? null}</div>
    </div>
  );
}
