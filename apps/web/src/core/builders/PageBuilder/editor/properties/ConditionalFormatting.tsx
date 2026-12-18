import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { PropertyPanelModel } from '../../SmartRibbon';
import RibbonColorPalette from '../../RibbonColorPalette';
import { readRules, writeRules, type FormatRule, type FormatRules } from './conditionalFormatting';

type Model = NonNullable<Extract<PropertyPanelModel, { kind: 'design' }>['conditional']>;

/** "When <field> is <value> → fill / border" rules for Space Map seats. A hand-written formula
 * is not rewritten: it is shown in its own formula boxes (custom), exactly as before. */
export default function ConditionalFormatting({ model, custom }: { model: Model; custom: ReactNode }) {
  const fillText = model.fill?.value ?? '';
  const borderText = model.border?.value ?? '';
  const savedKey = String(fillText) + '\u0000' + String(borderText) + '\u0000' + model.objectName;
  const [draft, setDraft] = useState<FormatRules | null>(() => readRules(fillText, borderText, model.objectName));
  const written = useRef(savedKey);
  // Another component selected, undo, or a change made elsewhere: show what is saved now.
  useEffect(() => {
    if (written.current === savedKey) return;
    written.current = savedKey;
    setDraft(readRules(fillText, borderText, model.objectName));
  }, [savedKey, fillText, borderText, model.objectName]);

  const enabled = Boolean(model.fill?.enabled || model.border?.enabled);
  if (!draft || !model.objectName) return <>{custom}</>;

  const commit = (next: FormatRules) => {
    setDraft(next);
    const out = writeRules(model.objectName, next);
    const values: Record<string, string> = {};
    if (out.colourFormula !== String(fillText)) values.colourFormula = out.colourFormula;
    if (out.borderFormula !== String(borderText)) values.borderFormula = out.borderFormula;
    if (!Object.keys(values).length) return;
    written.current = out.colourFormula + '\u0000' + out.borderFormula + '\u0000' + model.objectName;
    model.write(values);
  };
  const change = (index: number, patch: Partial<FormatRule>) =>
    commit({ ...draft, rules: draft.rules.map((rule, at) => at === index ? { ...rule, ...patch } : rule) });
  const fields = model.fields.some(field => field.apiName === draft.field) || !draft.field
    ? model.fields : [...model.fields, { apiName: draft.field, label: draft.field }];

  return <>
    <div className="pp-row">
      <span className="pp-label"><span>When</span></span>
      <select className="pp-select pp-wide" aria-label="Conditional formatting field" disabled={!enabled}
        value={draft.field} onChange={event => commit({ ...draft, field: event.target.value })}>
        <option value="">Select field</option>
        {fields.map(field => <option key={field.apiName} value={field.apiName}>{field.label}</option>)}
      </select>
    </div>
    {draft.rules.length > 0 && <div className="pp-row" aria-hidden="true">
      <span className="pp-label"><span>is</span></span>
      <span className="pp-buttons"><small>Fill</small><small>Border</small><span style={{ width: 28 }} /></span>
    </div>}
    {draft.rules.map((rule, index) => <div className="pp-row" key={index}>
      <input className="pp-text pp-wide" type="text" aria-label={'Rule ' + (index + 1) + ' value'} placeholder="Value"
        disabled={!enabled} value={rule.value} onChange={event => change(index, { value: event.target.value })} />
      <span className="pp-buttons">
        <span className="pp-colour"><RibbonColorPalette variant="swatch" kind="fill" label={'Rule ' + (index + 1) + ' fill'}
          value={rule.fill} disabled={!enabled || !model.fill?.enabled} onChange={colour => change(index, { fill: colour })} /></span>
        <span className="pp-colour"><RibbonColorPalette variant="swatch" kind="border" label={'Rule ' + (index + 1) + ' border'}
          value={rule.border} disabled={!enabled || !model.border?.enabled} onChange={colour => change(index, { border: colour })} /></span>
        <button type="button" className="pp-icon is-danger" title="Remove rule" aria-label={'Remove rule ' + (index + 1)}
          disabled={!enabled} onClick={() => commit({ ...draft, rules: draft.rules.filter((_, at) => at !== index) })}>
          <Trash2 size={15} /></button>
      </span>
    </div>)}
    <div className="pp-row">
      <button type="button" className="pp-icon" title="Add rule" aria-label="Add rule" disabled={!enabled || !draft.field}
        onClick={() => commit({ ...draft, rules: [...draft.rules, { value: '', fill: '', border: '' }] })}><Plus size={15} /></button>
      <span className="pp-label"><span>Otherwise: Appearance colours</span></span>
    </div>
  </>;
}
