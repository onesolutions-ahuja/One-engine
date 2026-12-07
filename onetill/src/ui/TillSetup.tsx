/** "Which till is this?": name this device as a till (a POS Terminal Named Device), or pick an existing one. */
import { useState } from 'react';
import { setUpTill, tills } from '../domain/settings';
import { Modal, useAction, useNotice } from './kit';
import { useTill } from './hooks';

export function TillSetup({ onClose }: { onClose: () => void }) {
  const ctx = useTill();
  const [run, busy] = useAction();
  const notify = useNotice();
  const [name, setName] = useState('');
  const done = (message: string) => { onClose(); notify({ kind: 'info', text: message }); };
  const existing = tills(ctx);
  return (
    <Modal title="Which till is this?" onClose={onClose}>
      <p className="muted">Give this till a name (for example "Front till"). It is saved in Named Devices and shown on the till screen.</p>
      <label className="field">New till name
        <input className="input" autoFocus value={name} placeholder="Front till" onChange={event => setName(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') void run(async () => done(await setUpTill(ctx, { name }))); }} />
      </label>
      <button className="btn primary block" disabled={busy || !name.trim()} onClick={() => void run(async () => done(await setUpTill(ctx, { name })))}>Save till</button>
      {existing.length > 0 && <>
        <p className="muted">Or pick a till that is already set up (it moves to this device):</p>
        <ul className="list scroll">
          {existing.map(till => (
            <li key={till.Id}><button className="btn block left" disabled={busy} onClick={() => void run(async () => done(await setUpTill(ctx, { existingId: till.Id })))}>
              <strong>{String(till.Name)}</strong>
            </button></li>
          ))}
        </ul>
      </>}
    </Modal>
  );
}
