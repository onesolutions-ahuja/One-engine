/** "Which till is this?": pick an existing till (POS Terminal Named Device). New tills are added in Settings > Devices. */
import { setUpTill, tills } from '../domain/settings';
import { Modal, useAction, useNotice } from './kit';
import { useSyncStatus, useTill } from './hooks';

export function TillSetup({ onClose }: { onClose: () => void }) {
  const ctx = useTill();
  const [run, busy] = useAction();
  const notify = useNotice();
  const sync = useSyncStatus();
  const existing = tills(ctx);
  const pick = (id: string) => void run(async () => {
    const message = await setUpTill(ctx, { existingId: id, online: sync.online });
    onClose();
    notify({ kind: 'info', text: message });
  });
  return (
    <Modal title="Which till is this?" onClose={onClose}>
      <p className="muted">Pick the till this device works as. Its open cash comes with it. The device it was on before stops being that till.</p>
      {!sync.online && <p className="error">No internet: moving a till needs the internet.</p>}
      <ul className="list scroll">
        {existing.map(till => (
          <li key={till.Id}><button className="btn block left" disabled={busy || !sync.online} onClick={() => pick(till.Id)}>
            <strong>{String(till.Name)}</strong>
          </button></li>
        ))}
      </ul>
      {!existing.length && <p className="muted">No tills yet. Add one in Settings › Devices (type POS Terminal).</p>}
    </Modal>
  );
}
