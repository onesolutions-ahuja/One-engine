import type { ReactNode } from 'react';

/**
 * Several pages in one place, each tab keeping its own design. Only the active tab is drawn.
 * `children` is one entry per tab, in the same order as `tabs`.
 */
export function SmartMultiPage({ className, visible = true, tabs = [], active, onChange, tabBar = true, children = [] }: {
  className?: string; visible?: boolean; tabs?: string[]; active?: unknown;
  onChange?: (index: number, name: string) => void; tabBar?: boolean; children?: ReactNode | ReactNode[];
}) {
  if (!visible) return null;
  const fromName = typeof active === 'string' ? tabs.indexOf(active) : -1;
  const fromNumber = typeof active === 'number' ? active : Number(active);
  const index = fromName >= 0 ? fromName : (Number.isFinite(fromNumber) && fromNumber >= 0 ? Math.trunc(fromNumber) : 0);
  const safeIndex = Math.min(Math.max(0, index), Math.max(0, tabs.length - 1));
  const pages = Array.isArray(children) ? children : children === undefined || children === null ? [] : [children];
  return (
    <div className={(className ?? '') + ' go-component go-multipage'}>
      {tabBar ? (
        <div className="go-multipage-tabs" role="tablist">
          {tabs.map((name, position) => (
            <button key={name + position} type="button" role="tab" aria-selected={position === safeIndex}
              className={'go-tab' + (position === safeIndex ? ' is-active' : '')}
              onClick={() => onChange?.(position, name)}>
              {name}
            </button>
          ))}
        </div>
      ) : null}
      <div className="go-tab-page">{pages[safeIndex] ?? null}</div>
    </div>
  );
}
