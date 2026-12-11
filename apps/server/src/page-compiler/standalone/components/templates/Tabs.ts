import {cssImport, defineComponent} from '../define.js';

/** Une `smart_tabs` -> a tab strip with one panel shown at a time. */
export const tabs = defineComponent({
  type: 'tabs',
  name: 'Tabs',
  props: {
    items: 'options',
    active: 'text',
    count: 'number',
    orientation: 'text',
    onChange: 'handler',
  },
  children: true,
  tsx: cssImport('Tabs') + `import {Children, useState} from 'react';
import type {ReactNode} from 'react';

export type TabItem = {key?: string; label: string};

export type TabsProps = {
  items?: readonly TabItem[];
  /** The open tab's key. Without it the component keeps the open tab itself. */
  active?: string;
  /** How many tabs the saved strip shows; the rest are dropped. */
  count?: number;
  /** 'vertical' stacks the tabs down the side, as the page saved it. */
  orientation?: string;
  children?: ReactNode;
  onChange?: (key: string) => void;
  className?: string;
};

export default function Tabs({items = [], active, count, orientation, children, onChange, className}: TabsProps) {
  const [own, setOwn] = useState(0);
  const saved = count && count > 0 ? items.slice(0, count) : items;
  const keys = saved.map((item, index) => item.key ?? String(index));
  const chosen = active === undefined ? own : Math.max(0, keys.indexOf(active));
  const current = Math.min(chosen, Math.max(0, keys.length - 1));
  const panels = Children.toArray(children);
  const choose = (index: number) => {
    if (active === undefined) setOwn(index);
    const key = keys[index];
    if (key !== undefined) onChange?.(key);
  };
  const vertical = orientation === 'vertical';
  const classes = ['tabs', vertical ? 'tabs--vertical' : '', className].filter(Boolean).join(' ');
  return (
    <div className={classes} >
      <div className="tabs__strip" role="tablist" aria-orientation={vertical ? 'vertical' : 'horizontal'}>
        {saved.map((item, index) => {
          const selected = index === current;
          return (
            <button
              key={keys[index]}
              type="button"
              role="tab"
              aria-selected={selected}
              className={'tabs__tab' + (selected ? ' is-selected' : '')}
              onClick={() => choose(index)}
            >
              {item.label}
            </button>
          );
        })}
      </div>
      <div className="tabs__panels" role="tabpanel">
        {panels[current] ?? null}
      </div>
    </div>
  );
}
`,
  css: `.tabs {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.tabs__strip {
  display: flex;
  flex-wrap: nowrap;
  gap: var(--space-1);
  min-width: 0;
  overflow-x: auto;
  overflow-y: hidden;
  border-bottom: 1px solid var(--color-border);
  scrollbar-width: none;
}

.tabs__strip::-webkit-scrollbar {
  display: none;
}

.tabs--vertical {
  flex-direction: row;
}

.tabs--vertical .tabs__strip {
  flex-direction: column;
  flex-wrap: nowrap;
  overflow-x: hidden;
  overflow-y: auto;
  border-bottom: 0;
  border-right: 1px solid var(--color-border);
}

.tabs__tab {
  flex: 0 0 auto;
  padding: var(--space-2) var(--space-3);
  border: 0;
  border-bottom: 2px solid transparent;
  border-radius: 0;
  background: transparent;
  color: var(--color-text-muted);
  font-family: inherit;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-medium);
  white-space: nowrap;
  cursor: pointer;
}

.tabs--vertical .tabs__tab {
  border-bottom: 0;
  border-left: 1px solid transparent;
  text-align: left;
}

.tabs__tab:hover {
  color: var(--color-text);
}

.tabs__tab.is-selected {
  border-bottom-color: var(--color-brand);
  color: var(--color-brand);
}

.tabs--vertical .tabs__tab.is-selected {
  border-bottom-color: transparent;
  border-left-color: var(--color-brand);
}

.tabs__panels {
  padding-top: var(--space-4);
  min-width: 0;
}
`,
});
