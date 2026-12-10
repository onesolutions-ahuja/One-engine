import { useEffect, useRef, useState } from 'react';

/**
 * A search box: the page keeps its value, this shows what is typed and reports it. Like the builder's,
 * it reports the text only once it has `minChars` letters (and an empty text when it drops below).
 */
export function SmartSearch({ className, visible = true, value, placeholder = 'Search', minChars = 3, onChange }: {
  className?: string; visible?: boolean; value?: unknown; placeholder?: string; minChars?: number;
  onChange?: (value: string) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const last = useRef('');
  const current = value === null || value === undefined ? '' : String(value);
  // The page changed the value itself (it cleared the search): show that, not what was typed before.
  useEffect(() => { if (current !== last.current) { last.current = current; setTyped(null); } }, [current]);
  if (!visible) return null;
  const shown = typed ?? current;
  const report = (text: string): void => {
    const term = text.trim().length >= minChars ? text.trim() : '';
    setTyped(text);
    last.current = term;
    onChange?.(term);
  };
  return (
    <div className={(className ?? '') + ' go-component go-search'}>
      <input type="search" value={shown} placeholder={placeholder} onChange={event => report(event.target.value)} />
    </div>
  );
}
