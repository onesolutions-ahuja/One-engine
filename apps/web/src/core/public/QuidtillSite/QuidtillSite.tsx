import { useEffect, useState, type FormEvent } from 'react';
import { apiBase } from '../../authentication/Client/authClient';
import { loadDownloads, type System } from '../DownloadPage/downloads';
import { quidtillIcon, quidtillLogo } from './quidtillHost';
import './quidtillSite.css';

const base = import.meta.env.BASE_URL;
const loginHref = `${base}login`;
const mailbox = 'enquiry@quidtill.co.uk';
const pounds = (pence: number) => `£${(pence / 100).toFixed(2)}`;

const menu = [
  { name: 'Flat white', price: 340 }, { name: 'Pot of tea', price: 260 }, { name: 'Bacon roll', price: 495 },
  { name: 'Toastie', price: 620 }, { name: 'Victoria sponge', price: 375 }, { name: 'Orange juice', price: 290 },
];

/** Tap a small till with the internet on or off: sales wait on the till and go up when it is back. */
function TryTill() {
  const [online, setOnline] = useState(false);
  const [cart, setCart] = useState<number[]>([0, 2]);
  const [waiting, setWaiting] = useState(0);
  const [note, setNote] = useState('The internet is off. Go on, take a sale.');
  const total = cart.reduce((sum, item) => sum + menu[item].price, 0);
  const lines = menu.map((item, index) => ({ ...item, quantity: cart.filter((one) => one === index).length })).filter((item) => item.quantity);
  const pay = () => {
    setCart([]);
    if (online) { setNote('Paid, and already in your reports.'); return; }
    setWaiting(waiting + 1);
    setNote('Paid and saved on this till.');
  };
  const connect = () => {
    if (online) { setOnline(false); setNote('The internet is off. The till carries on.'); return; }
    setOnline(true);
    setNote(waiting ? `Back online. ${waiting} ${waiting === 1 ? 'sale' : 'sales'} sent up.` : 'Online. Sales go straight up.');
    setWaiting(0);
  };
  return <div className="qt-try" role="group" aria-label="Try a small till">
    <div className="qt-try-bar">
      <span className={online ? 'qt-net is-on' : 'qt-net'}>{online ? 'Online' : 'Offline'}</span>
      <span className="qt-try-wait">{waiting ? `${waiting} waiting to sync` : 'Nothing waiting'}</span>
      <button type="button" onClick={connect}>{online ? 'Pull the plug' : 'Reconnect'}</button>
    </div>
    <div className="qt-try-body">
      <div className="qt-try-grid">{menu.map((item, index) => <button type="button" key={item.name} onClick={() => setCart([...cart, index])}>
        <span>{item.name}</span><b>{pounds(item.price)}</b></button>)}</div>
      <div className="qt-try-cart">
        <ul>{lines.map((item) => <li key={item.name}><span>{item.quantity} × {item.name}</span><b>{pounds(item.price * item.quantity)}</b></li>)}
          {!lines.length && <li className="qt-try-empty">Tap an item to start a sale</li>}</ul>
        <button type="button" className="qt-pay" disabled={!cart.length} onClick={pay}>Pay {pounds(total)}</button>
      </div>
    </div>
    <p className="qt-try-note" role="status">{note}</p>
  </div>;
}

const features: { title: string; text: string; points: string[] }[] = [
  { title: 'At the counter', text: 'Built for a queue. Tap, scan or search, then take the money.',
    points: ['Barcode scanning and product search', 'Hold a sale and pick it up later', 'Cash, card, gift card and split payments', 'Refunds and discounts behind a manager PIN', 'Age checks with a log', 'Customer display'] },
  { title: 'Tables', text: 'Your floor plan on the screen, with every open bill on it.',
    points: ['Move and merge tables', 'Split a bill by item', 'Covers and servers', 'Collection orders', 'Table bookings'] },
  { title: 'Kitchen display', text: 'Orders reach the right section the moment they are sent.',
    points: ['One screen per kitchen section', 'Tickets change colour as they wait', 'Recall a finished ticket', 'Kitchen printing if you prefer paper'] },
  { title: 'Shelves and stock', text: 'Know what you have, and which shelf it is on.',
    points: ['Shelf map with racks and QR labels', 'Put away and back-to-stock by scan', 'Stock counts and store transfers', 'Batches and expiry dates', 'Low-stock alerts'] },
  { title: 'Menu and prices', text: 'Change it once and every till follows.',
    points: ['Sizes, options and meal deals', 'Recipes that use up ingredients', 'Allergens on each product', 'Happy hours and timed price lists', 'Barcode and shelf labels'] },
  { title: 'Your team', text: 'Everyone signs in with their own PIN.',
    points: ['Roles and permissions', 'Rota and timesheets', 'Tip sharing', 'Till lock when nobody is there'] },
  { title: 'Reports and close', text: 'See the day while it is still happening.',
    points: ['Sales, payments, refunds and VAT', 'Slow sellers and low stock', 'Build your own reports', 'End-of-day cash count'] },
  { title: 'Food safety', text: 'Keep your checks with your till, not in a folder.',
    points: ['Scheduled safety checks', 'Allergen list', 'A record of who checked and when'] },
];

const plans = [
  { name: 'Essential', price: 59, lead: 'Everything on this page to run your shop, café or restaurant.',
    lines: ['Online and offline till', 'Tables and kitchen display', 'Stock, shelves and labels', 'Staff, rota and roles', 'Reports and end of day', 'Bring your own devices'], soon: [] as string[] },
  { name: 'Complete', price: 89, lead: 'Everything in Essential, and:',
    lines: ['Vendor management: orders, deliveries, bills and returns', 'Loyalty points', 'External API for your own systems'],
    // The Uber Eats and Deliveroo connectors have no order sync yet: move this up when they do.
    soon: ['Uber Eats and Deliveroo orders in one place'] },
];

const devices: { system: System; name: string; text: string }[] = [
  { system: 'windows', name: 'Windows', text: 'Windows 10 and 11' },
  { system: 'linux', name: 'Linux', text: 'Ubuntu, Debian and Mint' },
  { system: 'android', name: 'Android', text: 'Phones and tablets' },
];

function Devices() {
  const [ready, setReady] = useState<System[] | null>(null);
  useEffect(() => { void loadDownloads().then((list) => setReady(list.filter((one) => one.ready).map((one) => one.system))).catch(() => setReady([])); }, []);
  return <ul className="qt-devices">
    {devices.map((one) => <li key={one.system}><h3>{one.name}</h3><p>{one.text}</p>
      {ready?.includes(one.system) ? <a href={`${base}download/${one.system}`}>Download for {one.name}</a> : <a href="#quote">Ask us for the app</a>}</li>)}
    <li className="is-soon"><h3>iPhone and iPad</h3><p>App coming soon</p><span>Works in the browser today</span></li>
  </ul>;
}

function QuoteForm({ plan, setPlan }: { plan: string; setPlan: (plan: string) => void }) {
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState('');
  const send = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    setState('sending'); setError('');
    try {
      const response = await fetch(`${apiBase}/public/quidtill/quote`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(new FormData(form))) });
      if (!response.ok) {
        const answer = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(answer?.error || `Your request could not be sent. Please email ${mailbox}.`);
      }
      setState('sent');
    } catch (failure) {
      setState('idle');
      setError(failure instanceof Error && !(failure instanceof TypeError) ? failure.message : `We could not reach the server. Please email ${mailbox}.`);
    }
  };
  if (state === 'sent') return <div className="qt-form qt-sent" role="status"><h3>Your request is in</h3><p>We will reply to the email address you gave us.</p></div>;
  return <form className="qt-form" onSubmit={(event) => void send(event)}>
    <label>Your name<input name="name" autoComplete="name" required maxLength={100} /></label>
    <label>Business name<input name="business" autoComplete="organization" maxLength={120} /></label>
    <label>Email<input name="email" type="email" autoComplete="email" required maxLength={254} /></label>
    <label>Phone <small>(optional)</small><input name="phone" type="tel" autoComplete="tel" maxLength={40} /></label>
    <label>Plan<select name="plan" value={plan} onChange={(event) => setPlan(event.target.value)}>
      <option>Not sure yet</option>{plans.map((one) => <option key={one.name}>{`${one.name} £${one.price}/month`}</option>)}</select></label>
    <label>How many tills?<select name="tills" defaultValue="1"><option>1</option><option>2 to 3</option><option>4 to 10</option><option>More than 10</option></select></label>
    <label className="qt-wide">What do you need? <small>(optional)</small><textarea name="message" rows={4} maxLength={3000} /></label>
    <label className="qt-trap" aria-hidden="true">Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
    {error && <p className="qt-error qt-wide" role="alert">{error}</p>}
    <button className="qt-button qt-wide" disabled={state === 'sending'}>{state === 'sending' ? 'Sending…' : 'Get my quote'}</button>
    <p className="qt-small qt-wide">We use these details only to answer you. <a href={`${base}privacy`}>Privacy Policy</a></p>
  </form>;
}

export default function QuidtillSite() {
  const [plan, setPlan] = useState('Not sure yet');
  useEffect(() => {
    document.title = 'Quidtill | The smart till that works offline';
    document.querySelector('meta[name="description"]')?.setAttribute('content',
      'Quidtill is a smart till for UK shops, cafés and restaurants. Sell online or offline, with kitchen display, shelf stock and your own devices. From £59 a month.');
  }, []);
  return <div className="qt" id="top">
    <a className="qt-skip" href="#main">Skip to content</a>
    <header className="qt-head"><div className="qt-wrap">
      <a className="qt-logo" href="#top" aria-label="Quidtill home"><img src={quidtillLogo} alt="" width={640} height={210} /></a>
      <nav aria-label="Main"><a href="#features">Features</a><a href="#devices">Devices</a><a href="#plans">Plans</a></nav>
      <div className="qt-head-do"><a href={loginHref}>Log in</a><a className="qt-button" href="#quote">Get a quote</a></div>
    </div></header>
    <main id="main">
      <section className="qt-hero"><div className="qt-wrap">
        <div><h1>The till that keeps selling when the internet stops.</h1>
          <p>Quidtill runs your counter, tables, kitchen and stock. Lose the connection and it carries on, then syncs by itself when you are back.</p>
          <div className="qt-do"><a className="qt-button" href="#quote">Get a quote</a><a className="qt-link" href="#plans">Plans from £59 a month</a></div></div>
        <TryTill />
      </div></section>
      <section className="qt-features" id="features"><div className="qt-wrap">
        <h2>One till, front to back</h2>
        <div className="qt-list">{features.map((one) => <article key={one.title}><div><h3>{one.title}</h3><p>{one.text}</p></div>
          <ul>{one.points.map((point) => <li key={point}>{point}</li>)}</ul></article>)}</div>
      </div></section>
      <section className="qt-own" id="devices"><div className="qt-wrap">
        <h2>Bring your own devices</h2>
        <p className="qt-lead">Use the PC, tablet or phone you already own. Staff sign in on any of them and land on the right till. Add receipt printers, cash drawers, scanners and card readers as you need them.</p>
        <Devices />
      </div></section>
      <section className="qt-plans" id="plans"><div className="qt-wrap">
        <h2>Two plans</h2>
        <div className="qt-receipts">{plans.map((one) => <article className="qt-receipt" key={one.name}><h3>{one.name}</h3>
          <p className="qt-price"><b>£{one.price}</b> a month</p><p>{one.lead}</p>
          <ul>{one.lines.map((item) => <li key={item}>{item}</li>)}{one.soon.map((item) => <li key={item} className="is-soon">{item} <em>Coming soon</em></li>)}</ul>
          <a className="qt-button" href="#quote" onClick={() => setPlan(`${one.name} £${one.price}/month`)}>Get a quote for {one.name}</a></article>)}</div>
      </div></section>
      <section className="qt-quote" id="quote"><div className="qt-wrap">
        <div><h2>Tell us about your business</h2><p className="qt-lead">Say what you sell and how many tills you need. We will email you a quote.</p>
          <p>Prefer email? <a href={`mailto:${mailbox}`}>{mailbox}</a></p></div>
        <QuoteForm plan={plan} setPlan={setPlan} />
      </div></section>
    </main>
    <footer className="qt-foot"><div className="qt-wrap"><span className="qt-foot-name"><img src={quidtillIcon} alt="" width={64} height={64} />© {new Date().getFullYear()} Quidtill, by UNE Solutions</span>
      <nav aria-label="Footer"><a href={loginHref}>Log in</a><a href={`${base}download`}>Download</a><a href={`${base}privacy`}>Privacy</a><a href={`${base}terms`}>Terms</a></nav></div></footer>
  </div>;
}
