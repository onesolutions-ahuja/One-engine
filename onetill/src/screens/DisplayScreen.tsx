/**
 * The customer display (open at /#display on a second screen). It shows this till's current sale:
 * items and total, a QR code when a payment link is set, a welcome when nothing is being sold,
 * and a short thank-you after a sale. No sign-in needed (App.tsx).
 *
 * Another window does not see this till's local changes, so every 3 s it reads the till's open
 * sale from the server; with no internet it falls back to what this device has locally.
 */
import { useEffect, useRef, useState } from 'react';
import * as api from '../lib/api';
import { money, num } from '../lib/money';
import type { Row } from '../lib/store';
import { useTill } from '../ui/hooks';
import './DisplayScreen.css';

type Sale = { cart: Row; lines: Row[] } | null;
const POLL_MS = 3000;
const THANKS_MS = 10_000;

/** The till's current sale: the newest open cart that is its sale (has a sale key). */
const newestOpen = (carts: Row[]): Row | undefined =>
  carts.filter(cart => cart.SessionKey).sort((a, b) => String(b.DeviceOnlineAt ?? b.CreatedAt ?? '').localeCompare(String(a.DeviceOnlineAt ?? a.CreatedAt ?? '')))[0];

export default function DisplayScreen() {
  const ctx = useTill();
  const deviceKey = ctx.session.state.deviceKey;
  const [sale, setSale] = useState<Sale>(null);
  const [thanksUntil, setThanksUntil] = useState(0);
  const [clock, setClock] = useState(() => new Date());
  const hadItems = useRef(false);

  useEffect(() => {
    let alive = true;
    const read = async (): Promise<Sale> => {
      // Same device (hardware customer screen): the till's own records, offline, updated at once.
      const local = newestOpen(ctx.store.list('Cart', { DeviceKey: deviceKey, Status: 'Open' }));
      if (local) return { cart: local, lines: ctx.store.list('CartLine', { Cart: local.Id, Status: 'Open' }) };
      // Another device (paired tablet): read the till's sale from the server.
      try {
        const cart = newestOpen(await api.listAll('Cart', { DeviceKey: deviceKey, Status: 'Open' }));
        if (!cart) return null;
        return { cart, lines: await api.listAll('CartLine', { Cart: cart.Id, Status: 'Open' }) };
      } catch {
        return null;
      }
    };
    const tick = async () => {
      const next = await read();
      if (!alive) return;
      const has = !!next?.lines.length;
      // The sale just ended: say thank you for a few seconds.
      if (hadItems.current && !has) setThanksUntil(Date.now() + THANKS_MS);
      hadItems.current = has;
      setSale(has ? next : null);
    };
    void tick();
    const poll = setInterval(() => void tick(), POLL_MS);
    // Same device: redraw the moment the till saves.
    const stopListening = ctx.store.subscribe(() => void tick());
    const clockTimer = setInterval(() => setClock(new Date()), 15_000);
    return () => { alive = false; stopListening(); clearInterval(poll); clearInterval(clockTimer); };
  }, [deviceKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Redraw when the thank-you time is over.
  useEffect(() => {
    if (thanksUntil <= Date.now()) return;
    const timer = setTimeout(() => setClock(new Date()), thanksUntil - Date.now() + 50);
    return () => clearTimeout(timer);
  }, [thanksUntil]);

  const company = ctx.session.state.company;
  const logo = company.Logo ? String(company.Logo) : '';
  const time = clock.toTimeString().slice(0, 5);
  const showThanks = !sale && thanksUntil > Date.now();
  const link = sale?.cart.PaymentLink ? String(sale.cart.PaymentLink) : '';
  const ageRestricted = !!sale?.lines.some(line => ctx.store.byId('Product', line.Product)?.AgeRestricted);

  return (
    <div className="display">
      <header className="display-head">
        <span style={{ display: 'flex', alignItems: 'center' }}>{logo && <img src={logo} alt="" />}<h1>{String(company.Name ?? company.CompanyName ?? '')}</h1></span>
        <span className="display-clock">{time}</span>
      </header>

      {!sale ? (
        <div className="display-center">
          <h2>{showThanks ? 'Thank you!' : 'Welcome'}</h2>
          <p>{showThanks ? 'See you again soon' : 'We are happy to serve you'}</p>
        </div>
      ) : link ? (
        <div className="display-center">
          <h2>Scan to pay {money(sale.cart.Total)}</h2>
          {/* A public QR image service draws the code; the link is shown too in case it cannot load. */}
          <img src={'https://api.qrserver.com/v1/create-qr-code/?size=320x320&data=' + encodeURIComponent(link)} alt="Payment QR code" />
          <p>{link}</p>
        </div>
      ) : (
        <div className="display-lines">
          <table>
            <thead><tr><th>Item</th><th className="r">Each</th><th className="r">Qty</th><th className="r">Total</th></tr></thead>
            <tbody>
              {sale.lines.map(line => (
                <tr key={line.Id}>
                  <td>{String(line.Name)}{num(line.DiscountAmount) > 0 && <small className="muted"> (-{money(line.DiscountAmount)})</small>}</td>
                  <td className="r">{money(line.OriginalUnitPrice ?? line.UnitPrice)}</td>
                  <td className="r">{num(line.Quantity)}</td>
                  <td className="r">{money(line.LineTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {sale && ageRestricted && !link && <div className="display-age">Challenge 25: please have ID ready for age-restricted items</div>}
      {sale && !link && (
        <footer className="display-foot">
          <span>{num(sale.lines.reduce((sum, line) => sum + num(line.Quantity), 0))} items{num(sale.cart.discount__c) > 0 ? ' · discount ' + money(sale.cart.discount__c) : ''}</span>
          <span>Total <strong>{money(sale.cart.Total)}</strong></span>
        </footer>
      )}
    </div>
  );
}
