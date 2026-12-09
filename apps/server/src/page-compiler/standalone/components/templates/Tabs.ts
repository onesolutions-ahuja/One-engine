import {cssImport, defineComponent} from '../define.js';

/** Une `smart_tabs` -> a tab strip with one panel shown at a time. */
export const tabs = defineComponent({
  type: 'tabs',
  name: 'Tabs',
  props: {
    items: 'options',
    active: 'text',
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
  children?: ReactNode;
  onChange?: (key: string) => void;
  className?: string;
};

export default function Tabs({items = [], active, children, onChange, className,}: TabsProps) {
  const [own, setOwn] = useState(0);
  const keys = items.map((item, index) => item.key ?? String(index));
  const chosen = active === undefined ? own : Math.max(0, keys.indexOf(active));
  const current = Math.min(chosen, Math.max(0, keys.length - 1));
  const panels = Children.toArray(children);
  const choose = (index: number) => {
    if (active === undefined) setOwn(index);
    const key = keys[index];
    if (key !== undefined) onChange?.(key);
  };
  return (
    <div className={['tabs', className].filter(Boolean).join(' ')} >
      <div className="tabs__strip" role="tablist" >
        {items.map((item, index) => (
          <button
            key={keys[index]}
            type="button"
            role="tab"
            aria-selected={index === current}
            className={'tabs__tab' + (index === current ? ' tabs__tab--active' : '')}
            
            onClick={() => choose(index)}
          >
            {item.label}
          </button>
        ))}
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
}

.tabs__strip {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  border-bottom: 1px solid var(--color-border);
}

.tabs__tab {
  padding: var(--space-2) var(--space-3);
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--color-text-muted);
  font-family: inherit;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
}

.tabs__tab:hover {
  color: var(--color-text);
}

.tabs__tab--active {
  border-bottom-color: var(--color-brand);
  color: var(--color-brand);
}

.tabs__panels {
  padding-top: var(--space-4);
  min-width: 0;
}
`,
});
