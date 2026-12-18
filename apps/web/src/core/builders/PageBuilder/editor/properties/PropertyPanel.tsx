import { useEffect, useState, type ReactNode } from 'react';
import {
  ALargeSmall, AlignCenter, AlignLeft, AlignRight, Baseline, Bold, ChevronDown, Columns2, Copy, Crop, Eye, EyeOff,
  Filter, Hash, Image as ImageIcon, LayoutGrid, MoveHorizontal, MoveVertical, PaintBucket, PanelTop, Plus, Scan,
  Shapes, SquareDashed, Star, Trash2, Type, WrapText,
} from 'lucide-react';
import type { PropertyPanelModel, PropertyState } from '../../SmartRibbon';
import { design2CanvasActionList } from '../../Design2CanvasActions';
import RibbonColorPalette from '../../RibbonColorPalette';
import BuilderNumberInput from '../../BuilderNumberInput';
import { RibbonCornerRadiusIcon } from '../../SmartRibbonIcons';
import SmartIconGallery from '../../SmartIconGallery';
import { FONT_CHOICES } from '../../../../components/Properties/fontChoices';
import ConditionalFormatting from './ConditionalFormatting';
import './PropertyPanel.css';

/* The property panel, built new (Dec 2026). It draws every control itself and talks to
 * properties only through PropertyState (value, write, enabled) from the property engine.
 * Same sections, same order for every component; a part only enables / disables. */

type DesignModel = Extract<PropertyPanelModel, { kind: 'design' }>;
type SourceModel = Extract<PropertyPanelModel, { kind: 'source' }>;
export type PanelTab = 'Design' | 'Data' | 'Visibility';
export type PanelComponentInfo = {
  apiName: string; name: string; nameEditable: boolean; validateName: (value: string) => string | null;
  setName: (value: string) => void; visible: boolean; setVisible: (value: boolean) => void;
  readOnly: boolean; canReadOnly: boolean; setReadOnly: (value: boolean) => void;
  nestingAccepted: boolean; nestingCanChange: boolean; setNesting: (value: boolean) => void;
  editConditions: () => void;
  layout?: { current: string; options: { value: string; label: string }[]; busy: boolean; switchTo: (value: string) => void;
    copySource: string; setCopySource: (value: string) => void; copy: () => void };
  assignment?: { enabled: boolean; assigned: boolean; isDefault: boolean; edit: () => void };
};

const ICON = 15;
const label = (text: string) => text.replace(/([a-z])([A-Z])/g, '$1 $2');
const isOn = (value: unknown) => value === true || value === 'true';

function ColourSquare({ state, title }: { state: PropertyState; title: string }) {
  const kind = /border/i.test(state.id) ? 'border' : state.id === 'iconFillColor' || /label|text|value/i.test(state.id) ? 'text' : 'fill';
  return <span className={'pp-colour' + (state.enabled ? '' : ' is-off')}>
    <RibbonColorPalette variant="swatch" kind={kind} label={title} value={state.enabled ? String(state.value ?? '') : ''}
      disabled={!state.enabled} onChange={state.write}
      gradient={state.gradient} onGradientChange={state.writeGradient} />
  </span>;
}

function NumberBox({ state, title }: { state: PropertyState; title: string }) {
  const value = typeof state.value === 'number' ? state.value : state.value === '' || state.value == null ? '' : Number(state.value);
  return <BuilderNumberInput className="pp-number" aria-label={title} disabled={!state.enabled}
    min={state.min ?? 0} max={state.max} value={state.enabled && Number.isFinite(value) ? value as number : ''}
    placeholder={state.enabled ? '' : '—'} onValueChange={next => state.write(next)} />;
}

function Choice({ state, title, options }: { state: PropertyState; title: string; options?: readonly string[] }) {
  const list = options ?? state.options;
  return <select className="pp-select" aria-label={title} title={title} disabled={!state.enabled}
    value={state.enabled ? String(state.value ?? '') : ''} onChange={event => state.write(event.target.value)}>
    <option value="">{state.enabled ? 'Select' : '—'}</option>
    {list.map(option => <option key={option} value={option}>{label(option.replace(/^shape:/, '').replaceAll('-', ' '))}</option>)}
  </select>;
}

function Switch({ state, title }: { state: PropertyState; title: string }) {
  return <button type="button" role="switch" className="pp-switch" aria-label={title} title={title}
    disabled={!state.enabled} aria-checked={state.enabled && isOn(state.value)}
    onClick={() => state.write(!isOn(state.value))}><span aria-hidden="true" /></button>;
}

function IconToggle({ state, title, icon }: { state: PropertyState; title: string; icon: ReactNode }) {
  return <button type="button" className="pp-icon" aria-label={title} title={title} disabled={!state.enabled}
    aria-pressed={state.enabled && isOn(state.value)} onClick={() => state.write(!isOn(state.value))}>{icon}</button>;
}

function AlignButtons({ state, title }: { state: PropertyState; title: string }) {
  return <span className="pp-seg" role="group" aria-label={title}>
    {([['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight]] as const).map(([value, Icon]) =>
      <button key={value} type="button" className="pp-icon" disabled={!state.enabled} title={title + ': ' + value}
        aria-label={title + ' ' + value} aria-pressed={state.enabled && state.value === value}
        onClick={() => state.write(value)}><Icon size={ICON} /></button>)}
  </span>;
}

/** One control for any property kind. */
function Control({ state, title }: { state: PropertyState; title: string }) {
  const kind = state.kind;
  if (kind === 'color') return <ColourSquare state={state} title={title} />;
  if (kind === 'number' || kind === 'position') return <NumberBox state={state} title={title} />;
  if (kind === 'shadow') return <Choice state={state} title={title} options={['none', 'small', 'medium', 'large']} />;
  if (kind === 'align') return <AlignButtons state={state} title={title} />;
  if (kind === 'boolean') {
    if (/wrap/i.test(state.id)) return <IconToggle state={state} title={title} icon={<WrapText size={ICON} />} />;
    if (/bold|weight/i.test(state.id)) return <IconToggle state={state} title={title} icon={<Bold size={ICON} />} />;
    return <Switch state={state} title={title} />;
  }
  if (kind === 'choice' && Array.isArray(state.value)) {
    const picked = state.value.map(String);
    return <span className="pp-checks">{state.options.map(option =>
      <label key={option}><input type="checkbox" disabled={!state.enabled} checked={picked.includes(option)}
        onChange={event => state.write(event.target.checked ? [...picked, option] : picked.filter(item => item !== option))} />
        {label(option)}</label>)}</span>;
  }
  // An icon from the library (choices ["icons"]): the same icon gallery as the ribbon.
  if (kind === 'choice' && state.options.includes('icons'))
    return <SmartIconGallery value={state.enabled ? String(state.value ?? '') : ''} disabled={!state.enabled}
      allowIcons onChange={state.write} />;
  if (kind === 'choice') return <Choice state={state} title={title} />;
  if (kind === 'weekdays') {
    const days = Array.isArray(state.value) ? state.value.map(String) : [];
    return <span className="pp-days">{['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map(day =>
      <button key={day} type="button" disabled={!state.enabled} aria-pressed={days.includes(day)}
        onClick={() => state.write(days.includes(day) ? days.filter(item => item !== day) : [...days, day])}>
        {day[0].toUpperCase() + day.slice(1, 2)}</button>)}</span>;
  }
  return <input className="pp-text" type="text" aria-label={title} title={title} disabled={!state.enabled}
    value={state.enabled ? String(state.value ?? '') : ''} placeholder={kind === 'expression' ? '=' : ''}
    onChange={event => state.write(event.target.value)} />;
}

/** Icon + label on the left, control on the right. */
function Cell({ state, text, icon }: { state: PropertyState | null; text: string; icon?: ReactNode }) {
  const off = !state || !state.enabled;
  return <div className={'pp-cell' + (off ? ' is-off' : '') + (state?.kind === 'expression' || state?.kind === 'text' ? ' is-wide' : '')}
    data-property={state?.id}>
    <span className="pp-label" title={state?.label ?? text}>{icon && <span className="pp-glyph">{icon}</span>}<span>{text}</span></span>
    {state ? <Control state={state} title={text} /> : <span className="pp-empty">—</span>}
  </div>;
}

function Section({ title, children, open, onToggle, count }: {
  title: string; children: ReactNode; open: boolean; onToggle: () => void; count?: number;
}) {
  return <section className="pp-section">
    <button type="button" className="pp-section-head" aria-expanded={open} onClick={onToggle}>
      <span>{title}{count !== undefined && <small>{count}</small>}</span><ChevronDown size={16} aria-hidden="true" />
    </button>
    {open && <div className="pp-section-body">{children}</div>}
  </section>;
}

function useFolds(initiallyClosed: string[] = []) {
  const [closed, setClosed] = useState<Record<string, boolean>>(() => Object.fromEntries(initiallyClosed.map(key => [key, true])));
  return { open: (key: string) => !closed[key], toggle: (key: string) => setClosed(old => ({ ...old, [key]: !old[key] })) };
}

/** More properties: numbered sets as number chips, on/off as switches, the rest as settings. */
function MoreProperties({ items, extra }: { items: PropertyState[]; extra?: ReactNode }) {
  const [picked, setPicked] = useState<Record<string, number>>({});
  const sets = new Map<string, Map<number, PropertyState[]>>();
  const rest: PropertyState[] = [];
  for (const item of items) {
    const match = /^(.*?)\s*(\d+)(?:\s+(.+))?$/.exec(item.label);
    if (!match || !match[1]) { rest.push(item); continue; }
    const numbers = sets.get(match[1].trim()) ?? new Map<number, PropertyState[]>();
    numbers.set(Number(match[2]), [...(numbers.get(Number(match[2])) ?? []), item]);
    sets.set(match[1].trim(), numbers);
  }
  for (const [base, numbers] of [...sets]) if (numbers.size < 2) { rest.push(...[...numbers.values()].flat()); sets.delete(base); }
  const shows = rest.filter(item => item.kind === 'boolean');
  const formulas = rest.filter(item => item.kind === 'expression' || item.kind === 'text');
  const settings = rest.filter(item => !shows.includes(item) && !formulas.includes(item));
  return <>
    {[...sets].map(([base, numbers]) => {
      const all = [...numbers.entries()].sort((a, b) => a[0] - b[0]);
      if (all.every(([, list]) => list.length === 1)) return <div className="pp-group" key={base}>
        <div className="pp-group-title">{base}</div>
        <div className="pp-strip">{all.map(([n, [state]]) => <span key={n} className="pp-strip-item" title={state.label}>
          <Control state={state} title={state.label} /><small>{n}</small></span>)}</div>
      </div>;
      const current = numbers.has(picked[base] ?? 0) ? picked[base] : all[0][0];
      return <div className="pp-group" key={base}>
        <div className="pp-row"><span className="pp-label"><span className="pp-glyph"><Hash size={ICON} /></span><span>{base}</span></span>
          <span className="pp-chips">{all.map(([n]) => <button key={n} type="button" aria-pressed={n === current}
            onClick={() => setPicked(old => ({ ...old, [base]: n }))}>{n}</button>)}</span></div>
        <div className="pp-grid">{(numbers.get(current) ?? []).map(state =>
          <Cell key={state.id} state={state} text={state.label.replace(/^.*?\d+\s*/, '') || state.label} />)}</div>
      </div>;
    })}
    {(settings.length > 0 || extra) && <div className="pp-group"><div className="pp-group-title">Settings</div>
      <div className="pp-grid">{extra}{settings.map(state => <Cell key={state.id} state={state} text={state.label} />)}</div></div>}
    {shows.length > 0 && <div className="pp-group"><div className="pp-group-title">Show</div>
      <div className="pp-grid">{shows.map(state => <Cell key={state.id} state={state} text={state.label} />)}</div></div>}
    {formulas.length > 0 && <div className="pp-group"><div className="pp-group-title">Formulas</div>
      <div className="pp-grid is-one">{formulas.map(state => <Cell key={state.id} state={state} text={state.label} />)}</div></div>}
  </>;
}

function partBase(area: string) {
  if (area === 'Cart columns') return { base: 'Column', n: 0 };
  const match = /^(Button|Field|Summary)(?: (\d+))?$/.exec(area);
  return match ? { base: match[1], n: Number(match[2] ?? 1) } : { base: area, n: 0 };
}

function DesignView({ model }: { model: DesignModel }) {
  const folds = useFolds(['More properties', 'Calendar', 'Keyboard', 'Dock', 'Chart']);
  const s = (slot: string) => model.slot(model.activePart, slot);
  const active = partBase(model.activePart);
  const bases = [...new Set(model.parts.map(area => partBase(area).base))];
  const numbers = active.base === 'Column' ? [1, 2, 3, 4, 5]
    : model.parts.filter(area => partBase(area).base === active.base && partBase(area).n > 0).map(area => partBase(area).n).sort((a, b) => a - b);
  const numbered = numbers.length > 1;
  const activeNumber = active.base === 'Column' ? model.cartColumn ?? 0 : active.n;
  const pickBase = (base: string) => {
    if (base === 'Column') { model.choosePart('Cart columns'); model.chooseCartColumn(model.cartColumn ?? 1); return; }
    const area = model.parts.find(item => partBase(item).base === base);
    if (area) model.choosePart(area);
  };
  const pickNumber = (n: number) => {
    if (active.base === 'Column') { model.chooseCartColumn(n); return; }
    const area = model.parts.find(item => partBase(item).base === active.base && partBase(item).n === n);
    if (area) model.choosePart(area);
  };
  const extras = model.areaExtras(model.activePart);
  const icon = extras.find(item => /Icon$/.test(item.id) && /^customButton/.test(item.id)) ?? null;
  const shows = extras.find(item => /Display$/.test(item.id) && /^customButton/.test(item.id)) ?? null;
  const columnItems = active.base === 'Column'
    ? extras.filter(item => new RegExp('^cartColumn' + (model.cartColumn ?? 1) + '(?!\\d)').test(item.id)) : [];
  const otherExtras = extras.filter(item => item !== icon && item !== shows && !/^cartColumn\d/.test(item.id));
  const actions = design2CanvasActionList('Body', model.arrange);
  const position = model.position;
  // X / Y: where the component sits on the page (same place for every part).
  // A component with no Width/Height part setting uses its page box size instead.
  const box = (field: 'x' | 'y' | 'width' | 'height', letter: string, icon?: ReactNode) =>
    <div className={'pp-cell' + (position.set ? '' : ' is-off')} key={field} data-property={field}>
      <span className="pp-label" title={letter}><span className="pp-glyph">{icon ?? letter}</span><span>{letter}</span></span>
      <BuilderNumberInput className="pp-number" aria-label={letter} disabled={!position.set}
        value={typeof position[field] === 'number' ? position[field] as number : ''}
        onValueChange={value => position.set?.(field, value)} />
    </div>;
  const actionRow = (title: string, glyph: ReactNode, indices: number[]) =>
    <div className="pp-row"><span className="pp-label"><span className="pp-glyph">{glyph}</span><span>{title}</span></span>
      <span className="pp-buttons">{indices.map(index => {
        const item = actions[index];
        return <button key={index} type="button" className="pp-icon" title={item.label} aria-label={item.label}
          disabled={!item.enabled} onClick={item.action}><item.Icon size={ICON} aria-hidden="true" /></button>;
      })}</span></div>;
  return <>
    <Section title="Layout" open={folds.open('Layout')} onToggle={() => folds.toggle('Layout')}>
      {/* W/H live in Size & spacing (Body), X/Y too; Align and Arrange were removed (Dec 2026). */}
      {actionRow('Size', <MoveHorizontal size={ICON} />, [12, 13, 14])}
    </Section>
    <Section title="Part" open={folds.open('Part')} onToggle={() => folds.toggle('Part')}>
      <div className="pp-row"><span className="pp-label"><span className="pp-glyph"><LayoutGrid size={ICON} /></span><span>Part</span></span>
        <select className="pp-select pp-part" aria-label="Part" value={active.base} onChange={event => pickBase(event.target.value)}>
          {bases.map(base => <option key={base} value={base}>{base}</option>)}
        </select></div>
      <div className={'pp-row' + (numbered ? '' : ' is-off')}><span className="pp-label"><span className="pp-glyph"><Hash size={ICON} /></span><span>Number</span></span>
        <span className="pp-chips">{(numbered ? numbers : [1, 2, 3, 4, 5]).map(n =>
          <button key={n} type="button" disabled={!numbered} aria-pressed={numbered && n === activeNumber}
            onClick={() => pickNumber(n)}>{n}</button>)}</span></div>
      <div className="pp-grid">
        <Cell state={icon} text="Icon" icon={<Star size={ICON} />} />
        <Cell state={shows} text="Shows" icon={<Eye size={ICON} />} />
      </div>
    </Section>
    <Section title="Appearance" open={folds.open('Appearance')} onToggle={() => folds.toggle('Appearance')}>
      <div className="pp-grid">
        <Cell state={s('fill')} text="Fill" icon={<PaintBucket size={ICON} />} />
        <Cell state={s('border')} text="Border" icon={<SquareDashed size={ICON} />} />
        <Cell state={s('radius')} text="Radius" icon={<RibbonCornerRadiusIcon />} />
        <Cell state={s('shadow')} text="Shadow" icon={<Copy size={ICON} />} />
        <Cell state={s('shape')} text="Shape" icon={<Shapes size={ICON} />} />
        <Cell state={s('shapeFill')} text="Shape fill" icon={<PaintBucket size={ICON} />} />
        <Cell state={s('orientation')} text="Direction" icon={<PanelTop size={ICON} />} />
      </div>
    </Section>
    {model.conditional && <Section title="Conditional formatting" open={folds.open('Conditional formatting')}
      onToggle={() => folds.toggle('Conditional formatting')}>
      <ConditionalFormatting model={model.conditional} custom={<div className="pp-grid is-one">
        {model.conditional.fill && <Cell state={model.conditional.fill} text={model.conditional.fill.label} />}
        {model.conditional.border && <Cell state={model.conditional.border} text={model.conditional.border.label} />}
      </div>} />
    </Section>}
    <Section title="Text" open={folds.open('Text')} onToggle={() => folds.toggle('Text')}>
      <div className="pp-grid">
        <Cell state={s('text')} text="Colour" icon={<Baseline size={ICON} />} />
        <Cell state={s('size')} text="Size" icon={<ALargeSmall size={ICON} />} />
      </div>
      <div className={'pp-row' + ([s('bold'), s('alignment'), s('wrap')].some(item => item?.enabled) ? '' : ' is-off')}>
        <span className="pp-label"><span className="pp-glyph"><AlignLeft size={ICON} /></span><span>Style</span></span>
        <span className="pp-buttons">
          {s('bold') ? <IconToggle state={s('bold')!} title="Bold" icon={<Bold size={ICON} />} /> : null}
          {s('alignment') ? <AlignButtons state={s('alignment')!} title="Align" /> : null}
          {s('wrap') ? <IconToggle state={s('wrap')!} title="Wrap text" icon={<WrapText size={ICON} />} /> : null}
        </span></div>
      <div className={'pp-row' + (model.font.show ? '' : ' is-off')}>
        <span className="pp-label"><span className="pp-glyph"><Type size={ICON} /></span><span>Font</span></span>
        <select className="pp-select pp-wide" aria-label="Font" disabled={!model.font.show} value={model.font.value}
          onChange={event => model.font.choose(event.target.value)}>
          <option value="">Page default</option>
          {FONT_CHOICES.map(font => <option key={font.key} value={font.key}>{font.label}</option>)}
        </select></div>
    </Section>
    <Section title="Size & spacing" open={folds.open('Size')} onToggle={() => folds.toggle('Size')}>
      <div className="pp-grid">
        {s('width') || active.base !== 'Body' ? <Cell state={s('width')} text="Width" icon={<MoveHorizontal size={ICON} />} />
          : box('width', 'Width', <MoveHorizontal size={ICON} />)}
        {s('height') || active.base !== 'Body' ? <Cell state={s('height')} text="Height" icon={<MoveVertical size={ICON} />} />
          : box('height', 'Height', <MoveVertical size={ICON} />)}
        {box('x', 'X')}{box('y', 'Y')}
        <Cell state={model.padding} text="Padding" icon={<Scan size={ICON} />} />
        <Cell state={model.gap} text="Gap" icon={<Columns2 size={ICON} />} />
      </div>
    </Section>
    <Section title="Image" open={folds.open('Image')} onToggle={() => folds.toggle('Image')}>
      <div className="pp-grid">
        <Cell state={s('placement')} text="Place" icon={<ImageIcon size={ICON} />} />
        <Cell state={s('imageFill')} text="Fit" icon={<Crop size={ICON} />} />
      </div>
    </Section>
    {(columnItems.length > 0 || otherExtras.length > 0) &&
      <Section title={active.base === 'Column' ? 'Column ' + (model.cartColumn ?? 1) : model.activePart + ' settings'}
        open={folds.open('Part settings')} onToggle={() => folds.toggle('Part settings')}>
        <div className="pp-grid">{[...columnItems, ...otherExtras].map(state =>
          <Cell key={state.id} state={state} text={state.label.replace(/^Column \d+\s*/, '')} />)}</div>
      </Section>}
    <Section title="More properties" open={folds.open('More properties')} onToggle={() => folds.toggle('More properties')}>
      <MoreProperties items={model.more} extra={model.count.options.length > 0 ? <div className="pp-cell">
        <span className="pp-label"><span className="pp-glyph"><Hash size={ICON} /></span>
          <select className="pp-select pp-inline" aria-label="Count property" value={model.count.key}
            onChange={event => model.count.choose(event.target.value)}>
            {model.count.options.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
          </select></span>
        {model.count.state ? <Control state={model.count.state} title={model.count.state.label} /> : <span className="pp-empty">—</span>}
      </div> : undefined} />
    </Section>
    {model.featureGroups.map(group =>
      <Section key={group.name} title={group.name} open={folds.open(group.name)} onToggle={() => folds.toggle(group.name)}>
        <MoreProperties items={group.items} />
      </Section>)}
  </>;
}

function SourceView({ model }: { model: SourceModel }) {
  return <Section title="Object source" count={model.entries.length} open onToggle={() => undefined}>
    {model.entries.map(entry => <div className={'pp-row' + (entry.state.enabled ? '' : ' is-off')} key={entry.index}>
      <span className="pp-label"><span>Object {entry.index}</span></span>
      <span className="pp-buttons">
        <select className="pp-select pp-wide" aria-label={'Object ' + entry.index} disabled={!entry.state.enabled}
          value={String(entry.state.value ?? '')} onChange={event => entry.state.write(event.target.value)}>
          <option value="">Select object</option>
          {model.objects.map(object => <option key={object.apiName} value={object.apiName}>{object.label}</option>)}
        </select>
        {entry.index > 1 && <button type="button" className="pp-icon is-danger" aria-label={'Remove Object ' + entry.index}
          title={'Remove Object ' + entry.index} onClick={() => model.remove(entry.index)}><Trash2 size={ICON} /></button>}
      </span>
    </div>)}
    <button type="button" className="pp-add" disabled={!model.canAdd} onClick={model.add}><Plus size={ICON} />Add object</button>
  </Section>;
}

function NameField({ info }: { info: PanelComponentInfo }) {
  const [draft, setDraft] = useState(info.name);
  useEffect(() => setDraft(info.name), [info.name]);
  const error = draft !== info.name ? info.validateName(draft) : null;
  const commit = () => { if (info.nameEditable && draft !== info.name && !error) info.setName(draft); };
  return <div className="pp-row">
    <span className="pp-label"><span>Name</span></span>
    <input className={'pp-text pp-wide' + (error ? ' is-error' : '')} aria-label="Component name" maxLength={80}
      value={draft} disabled={!info.nameEditable} title={error ?? 'Name used in formulas'}
      onChange={event => setDraft(event.target.value)} onBlur={commit}
      onKeyDown={event => { if (event.key === 'Enter') commit(); if (event.key === 'Escape') setDraft(info.name); }} />
  </div>;
}

function VisibilityView({ info }: { info: PanelComponentInfo }) {
  const folds = useFolds();
  const sw = (on: boolean, set: (v: boolean) => void, title: string, enabled = true) =>
    <button type="button" role="switch" className="pp-switch" aria-label={title} aria-checked={on} disabled={!enabled}
      onClick={() => set(!on)}><span aria-hidden="true" /></button>;
  return <>
    <Section title="Visibility" open={folds.open('Visibility')} onToggle={() => folds.toggle('Visibility')}>
      <div className="pp-row"><span className="pp-label"><span className="pp-glyph">{info.visible ? <Eye size={ICON} /> : <EyeOff size={ICON} />}</span><span>Visible</span></span>
        {sw(info.visible, info.setVisible, 'Visible')}</div>
      <div className={'pp-row' + (info.canReadOnly ? '' : ' is-off')}><span className="pp-label"><span>Read only</span></span>
        {sw(info.readOnly, info.setReadOnly, 'Read only', info.canReadOnly)}</div>
      <div className="pp-row"><span className="pp-label"><span className="pp-glyph"><Filter size={ICON} /></span><span>Conditions</span></span>
        <button type="button" className="pp-button" onClick={info.editConditions}>Edit conditions</button></div>
    </Section>
    <Section title="Component" open={folds.open('Component')} onToggle={() => folds.toggle('Component')}>
      <NameField info={info} />
      <div className="pp-row"><span className="pp-label"><span>Type</span></span><span className="pp-value">{info.apiName}</span></div>
      <div className={'pp-row' + (info.nestingCanChange ? '' : ' is-off')}><span className="pp-label"><span>Accept nested components</span></span>
        {sw(info.nestingAccepted, info.setNesting, 'Accept nested components', info.nestingCanChange)}</div>
    </Section>
    {info.layout && <Section title="Device layout" open={folds.open('Device layout')} onToggle={() => folds.toggle('Device layout')}>
      <div className="pp-row"><span className="pp-label"><span>Layout</span></span>
        <select className="pp-select pp-wide" aria-label="Open device layout" value={info.layout.current} disabled={info.layout.busy}
          onChange={event => info.layout!.switchTo(event.target.value)}>
          {info.layout.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select></div>
      <div className="pp-row"><span className="pp-label"><span>Copy from</span></span>
        <span className="pp-buttons">
          <select className="pp-select" aria-label="Copy components from layout" value={info.layout.copySource} disabled={info.layout.busy}
            onChange={event => info.layout!.setCopySource(event.target.value)}>
            <option value="">Choose</option>
            {info.layout.options.filter(option => option.value !== info.layout!.current).map(option =>
              <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
          <button type="button" className="pp-button" disabled={!info.layout.copySource || info.layout.busy} onClick={info.layout.copy}>Copy</button>
        </span></div>
    </Section>}
    {info.assignment?.enabled && <Section title="Activation" open={folds.open('Activation')} onToggle={() => folds.toggle('Activation')}>
      <div className="pp-row"><span className="pp-label"><span>Assigned</span></span><span className="pp-value">{info.assignment.assigned ? 'Yes' : 'No'}</span></div>
      <div className="pp-row"><span className="pp-label"><span>Default</span></span><span className="pp-value">{info.assignment.isDefault ? 'Yes' : 'No'}</span></div>
      <div className="pp-row"><span className="pp-label"><span>Assignments</span></span>
        <button type="button" className="pp-button" onClick={info.assignment.edit}>Edit</button></div>
    </Section>}
  </>;
}

/** The whole right panel: header, tabs and the view of the chosen tab. */
export type PanelPageSize = {
  width: number; height: number; widthEditable: boolean;
  setWidth: (value: number) => void; setHeight: (value: number) => void;
};

/** Page selected (no component): the page's own Width / Height. */
function PageSizeView({ size }: { size: PanelPageSize }) {
  const folds = useFolds();
  return <Section title="Size & spacing" open={folds.open('Size')} onToggle={() => folds.toggle('Size')}>
    <div className="pp-grid">
      <div className={'pp-cell' + (size.widthEditable ? '' : ' is-off')} data-property="canvasWidth">
        <span className="pp-label" title={size.widthEditable ? 'Page width' : 'Page width is set by the device (choose Custom to change it)'}>
          <span className="pp-glyph"><MoveHorizontal size={ICON} /></span><span>Width</span></span>
        <BuilderNumberInput className="pp-number" aria-label="Page width" min={320} max={10000} step={1} integer
          disabled={!size.widthEditable} value={size.width} onValueChange={size.setWidth} />
      </div>
      <div className="pp-cell" data-property="canvasHeight">
        <span className="pp-label" title="Page height"><span className="pp-glyph"><MoveVertical size={ICON} /></span><span>Height</span></span>
        <BuilderNumberInput className="pp-number" aria-label="Page height" min={320} max={10000} step={1} integer
          value={size.height} onValueChange={size.setHeight} />
      </div>
    </div>
  </Section>;
}

export default function PropertyPanel({ name, type, tab, onTab, design, source, info, iconPicker, pageSize }: {
  name: string; type: string; tab: PanelTab; onTab: (tab: PanelTab) => void;
  design: (render: (model: PropertyPanelModel) => ReactNode) => ReactNode;
  source: (render: (model: PropertyPanelModel) => ReactNode) => ReactNode;
  info: PanelComponentInfo | null; iconPicker?: ReactNode; pageSize?: PanelPageSize;
}) {
  const selected = Boolean(info);
  return <div className="pp-panel">
    <header className="pp-head">
      <strong title={name}>{name}</strong>
      <small>{type}</small>
    </header>
    <nav className="pp-tabs" role="tablist" aria-label="Property groups">
      {/* No Actions tab: a component's actions are written in the Code Editor (double click it). */}
      {(['Design', 'Data', 'Visibility'] as const).map(item =>
        <button key={item} type="button" role="tab" aria-selected={selected && tab === item} disabled={!selected}
          onClick={() => onTab(item)}>{item}</button>)}
    </nav>
    <div className="pp-body">
      {!selected && pageSize && <PageSizeView size={pageSize} />}
      {!selected && <p className="pp-hint">Click a component on the canvas or in Page structure to see its properties.</p>}
      {selected && tab === 'Design' && <>
        {iconPicker && <section className="pp-section"><div className="pp-section-body pp-icon-picker">{iconPicker}</div></section>}
        {design(model => model.kind === 'design' ? <DesignView model={model} /> : null)}
      </>}
      {selected && tab === 'Data' && source(model => model.kind === 'source' ? <SourceView model={model} /> : null)}
      {selected && tab === 'Visibility' && info && <VisibilityView info={info} />}
    </div>
  </div>;
}
