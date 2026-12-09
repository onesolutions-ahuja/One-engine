/** A row of tabs. The page decides which one is active. */
export function SmartTabs({ className, visible = true, tabs = [], active, tabWidth = 0, tabHeight = 0,
  initial = '', onChange }: {
  className?: string; visible?: boolean; tabs?: string[]; active?: unknown;
  /** The size of one tab, as the design saves it (0 = the size of its text). */
  tabWidth?: number; tabHeight?: number;
  /** The tab the design opens on, until the page chooses another. */
  initial?: string;
  onChange?: (index: number, name: string) => void;
}) {
  if (!visible) return null;
  const chosen = String(active ?? '') || initial;
  const selected = typeof active === 'number' ? active : tabs.findIndex(name => name === chosen);
  return (
    <div className={(className ?? '') + ' go-component go-multipage-tabs'} role="tablist">
      {tabs.map((name, index) => (
        <button key={name + index} type="button" role="tab" aria-selected={index === selected}
          className={'go-tab' + (index === selected ? ' is-active' : '')}
          style={{ width: tabWidth > 0 ? tabWidth : undefined, height: tabHeight > 0 ? tabHeight : undefined }}
          onClick={() => onChange?.(index, name)}>
          {name}
        </button>
      ))}
    </div>
  );
}
