import { useEffect, useRef, useState, type FormEvent } from 'react';
import { apiBase } from '../../authentication/Client/authClient';
import { loadDownloads, type System } from '../DownloadPage/downloads';
import { quidtillFile, quidtillIcon, quidtillLogo } from './quidtillHost';
import { TurnScene } from './TurnScene';
import './quidtillSite.css';

const base = import.meta.env.BASE_URL;
const loginHref = `${base}login`;
const mailbox = 'enquiry@quidtill.co.uk';
const pounds = (pence: number) => `£${(pence / 100).toFixed(2)}`;

const menu = [
  { name: 'Flat white', price: 340 }, { name: 'Pot of tea', price: 260 }, { name: 'Bacon roll', price: 495 },
  { name: 'Toastie', price: 620 }, { name: 'Strawberry cake', price: 410 }, { name: 'Orange juice', price: 290 },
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

/** A silent product clip: plays only while it is on screen, and never by itself for people who asked for less motion. */
function Clip({ name, label, className }: { name: string; label: string; className?: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [stopped, setStopped] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    if (stopped) { element.pause(); return; }
    const watcher = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) void element.play().catch(() => undefined); else element.pause(); }, { threshold: 0.2 });
    watcher.observe(element);
    return () => watcher.disconnect();
  }, [stopped]);
  return <div className={`qt-clip ${className ?? ''}`}>
    <video ref={video} src={quidtillFile(`${name}.mp4`)} poster={quidtillFile(`${name}.jpg`)} muted loop playsInline preload="metadata" aria-label={label} />
    <button type="button" onClick={() => setStopped(!stopped)} aria-label={stopped ? 'Play video' : 'Pause video'}>
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">{stopped ? <path d="M8 5l11 7-11 7z" fill="currentColor" /> : <path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor" />}</svg></button>
  </div>;
}

const devices = [
  { name: 'QDM700', use: 'The busy counter', image: 'qdm700', price: '£799',
    facts: ['Two 15.6-inch touch screens', '80mm printer built in', 'Wi-Fi, Bluetooth and Ethernet'] },
  { name: 'QD200D', use: 'The counter with little room', image: 'qd200d', price: '',
    facts: ['15.6-inch touch screen', '11.6-inch customer screen you can move', 'Aluminium body'] },
  { name: 'QDS200', use: 'The single-screen till', image: 'qds200', price: '',
    facts: ['15.6-inch touch screen', 'Stands on the counter or goes on the wall', 'NFC and card-stripe reader'] },
  { name: 'QD200I KDS', use: 'The kitchen', image: 'qd200i', price: '',
    facts: ['15.6-inch touch screen', 'Mounts flat on the wall', 'Aluminium body that sheds heat'] },
];

const box: [string, string][] = [
  ['Screens', 'Two 15.6-inch Full HD touch screens, 1920 x 1080, 10-point touch. Both tilt.'],
  ['Printer', '80mm thermal receipt printer, built into the stand'],
  ['Network', 'Wi-Fi, Bluetooth and Ethernet'],
  ['Ports', '6 USB, cash drawer, serial, VGA, microphone and audio'],
  ['Inside', 'Intel Core i5, 8GB memory, 128GB SSD, Windows'],
  ['Card payments', 'Connects to a SumUp or Revolut terminal'],
];

const software: { title: string; points: string }[] = [
  { title: 'Counter', points: 'Barcode scanning, held sales, split payments, gift cards, refunds behind a manager PIN, age checks' },
  { title: 'Tables', points: 'Floor plan, move and merge, split a bill by item, covers and servers, bookings, collection orders' },
  { title: 'Kitchen', points: 'A screen per section, tickets that change colour as they wait, recall, kitchen printing' },
  { title: 'Shelves and stock', points: 'Shelf map with QR labels, put away by scan, counts, transfers, batches, expiry dates, low-stock alerts' },
  { title: 'Menu and prices', points: 'Sizes, options, meal deals, recipes, allergens, happy hours, barcode and shelf labels' },
  { title: 'Team', points: 'PIN sign-in, roles, rota, timesheets, tip sharing' },
  { title: 'Reports', points: 'Sales, payments, VAT, slow sellers, your own reports, end-of-day cash count' },
  { title: 'Food safety', points: 'Scheduled checks, allergen list, a record of who checked and when' },
];

/** What SumUp and Revolut charge, from their UK prices. They change these: read them again before editing. */
const terminals = {
  checked: 'December 2026',
  rows: [
    ['Card terminal', '£79 (Solo) or £135 (Terminal with printer), plus VAT', '£169 plus VAT'],
    ['Each card payment', '1.69%', '0.8% + 2p on UK consumer Visa and Mastercard'],
    ['Other cards', '1.69%', '1.7% + 2p for Amex, 2.6% + 2p for the rest'],
    ['Lower rate', '0.99% on UK consumer cards with Payments Plus, £19 a month', 'None listed'],
    ['Rental', 'None, you own the terminal', 'None, you own the terminal'],
  ],
};

const plans = [
  { name: 'Essential', price: 59, lead: 'All the software on this page, on your devices or ours.',
    lines: ['Online and offline till', 'Tables and kitchen screens', 'Stock, shelves and labels', 'Staff, rota and roles', 'Reports and end of day', 'Connects to your own SumUp or Revolut terminal'], soon: [] as string[] },
  { name: 'Complete', price: 89, lead: 'Everything in Essential, and:',
    lines: ['SumUp or Revolut card terminal included', 'Vendor management: orders, deliveries, bills and returns', 'Loyalty points', 'External API for your own systems'],
    // The Uber Eats and Deliveroo connectors have no order sync yet: move this up when they do.
    soon: ['Uber Eats and Deliveroo orders in one place'] },
];

const apps: { system: System; name: string }[] = [{ system: 'windows', name: 'Windows' }, { system: 'linux', name: 'Linux' }, { system: 'android', name: 'Android' }];

function OwnDevices() {
  const [ready, setReady] = useState<System[]>([]);
  useEffect(() => { void loadDownloads().then((list) => setReady(list.filter((one) => one.ready).map((one) => one.system))).catch(() => undefined); }, []);
  return <ul className="qt-apps">
    {apps.map((one) => <li key={one.system}><b>{one.name}</b>{ready.includes(one.system) ? <a href={`${base}download/${one.system}`}>Download</a> : <a href="#quote">Ask us for the app</a>}</li>)}
    <li><b>iPhone and iPad</b><span>App coming soon</span></li>
  </ul>;
}

function Film() {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  return <>
    <button type="button" className="qt-link" onClick={() => { dialog.current?.showModal(); void video.current?.play().catch(() => undefined); }}>Watch the film</button>
    <dialog ref={dialog} className="qt-film" aria-label="Quidtill film" onClose={() => video.current?.pause()}>
      <video ref={video} src={quidtillFile('film.mp4')} poster={quidtillFile('hero.jpg')} controls playsInline preload="none" />
      <button type="button" onClick={() => dialog.current?.close()}>Close</button>
    </dialog>
  </>;
}

function QuoteForm({ plan, setPlan, device, setDevice }: { plan: string; setPlan: (plan: string) => void; device: string; setDevice: (device: string) => void }) {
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
    <label>Device<select name="device" value={device} onChange={(event) => setDevice(event.target.value)}>
      <option>Not sure yet</option>{devices.map((one) => <option key={one.name}>{one.name}</option>)}<option>I have my own devices</option></select></label>
    <label>Plan<select name="plan" value={plan} onChange={(event) => setPlan(event.target.value)}>
      <option>Not sure yet</option>{plans.map((one) => <option key={one.name}>{`${one.name} £${one.price}/month`}</option>)}</select></label>
    <label className="qt-wide">How many tills?<select name="tills" defaultValue="1"><option>1</option><option>2 to 3</option><option>4 to 10</option><option>More than 10</option></select></label>
    <label className="qt-wide">What do you need? <small>(optional)</small><textarea name="message" rows={4} maxLength={3000} /></label>
    <label className="qt-trap" aria-hidden="true">Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
    {error && <p className="qt-error qt-wide" role="alert">{error}</p>}
    <button className="qt-button qt-wide" disabled={state === 'sending'}>{state === 'sending' ? 'Sending…' : 'Get my quote'}</button>
    <p className="qt-small qt-wide">We use these details only to answer you. <a href={`${base}privacy`}>Privacy Policy</a></p>
  </form>;
}

export default function QuidtillSite() {
  const [plan, setPlan] = useState('Not sure yet');
  const [device, setDevice] = useState('Not sure yet');
  useEffect(() => {
    document.title = 'Quidtill | Smart tills for UK shops, cafés and restaurants';
    document.querySelector('meta[name="description"]')?.setAttribute('content',
      'QDM700: two 15.6-inch touch screens, a built-in receipt printer and Quidtill software, £799. Works online and offline. Plans from £59 a month.');
  }, []);
  return <div className="qt" id="top">
    <a className="qt-skip" href="#main">Skip to content</a>
    <header className="qt-head"><div className="qt-wrap">
      <a className="qt-logo" href="#top" aria-label="Quidtill home"><img src={quidtillLogo} alt="" width={640} height={210} /></a>
      <nav aria-label="Main"><a href="#devices">Devices</a><a href="#software">Software</a><a href="#cards">Card payments</a><a href="#plans">Plans</a></nav>
      <div className="qt-head-do"><a href={loginHref}>Log in</a><a className="qt-button" href="#quote">Get a quote</a></div>
    </div></header>
    <main id="main">
      <section className="qt-hero">
        <Clip name="hero" label="A sale on the QDM700 till" />
        <div className="qt-wrap"><div className="qt-hero-text">
          <h1>One till. A screen for each side of the counter.</h1>
          <p>QDM700 has two 15.6-inch touch screens and a receipt printer in one stand, with Quidtill ready to sell.</p>
          <p className="qt-hero-price">£799</p>
          <div className="qt-do"><a className="qt-button is-dark" href="#quote" onClick={() => setDevice('QDM700')}>Order a QDM700</a><Film /></div>
        </div></div>
      </section>
      <TurnScene />
      <section className="qt-box"><div className="qt-wrap">
        <Clip name="print" label="A receipt printing from the QDM700" />
        <div><h2>All in one stand</h2>
          <dl>{box.map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}</dl></div>
      </div></section>
      <section className="qt-family" id="devices"><div className="qt-wrap">
        <h2>Pick the one that fits your counter</h2>
        <div className="qt-family-list">{devices.map((one) => <article key={one.name}>
          <img src={quidtillFile(`${one.image}.webp`)} alt={`${one.name} running Quidtill`} width={900} height={720} loading="lazy" />
          <h3>{one.name}</h3><p>{one.use}</p>
          <ul>{one.facts.map((fact) => <li key={fact}>{fact}</li>)}</ul>
          <p className="qt-family-price">{one.price || 'Price coming soon'}</p>
          <a className="qt-button" href="#quote" onClick={() => setDevice(one.name)}>{one.price ? 'Order' : 'Ask for a price'}</a></article>)}</div>
      </div></section>
      <section className="qt-move"><div className="qt-wrap">
        <div><h2>Move the screen to the customer</h2><p>The customer screen on QD200D lifts off its stand. Put it at the end of the counter, by the window or next to the card terminal.</p></div>
        <Clip name="move" label="The QD200D customer screen moving off its stand" />
      </div></section>
      <section className="qt-kitchen">
        <div className="qt-wrap"><h2>The kitchen knows the second you send it</h2>
          <p>QD200I KDS hangs on the wall and shows every open ticket. Late orders turn amber, then red. Tap Bump when it is ready.</p></div>
        <Clip name="kitchen" label="Order tickets on the QD200I KDS kitchen screen" />
      </section>
      <section className="qt-offline"><div className="qt-wrap">
        <div><h2>Pull the plug. Keep selling.</h2>
          <p>When the internet stops, Quidtill saves each sale on the till. It sends them up by itself once you are back online. Try it.</p></div>
        <TryTill />
      </div></section>
      <section className="qt-software" id="software"><div className="qt-wrap">
        <h2>The software does the rest</h2>
        <img src={quidtillFile('tables.webp')} alt="The Quidtill table plan with an open order" width={1600} height={900} loading="lazy" />
        <dl>{software.map((one) => <div key={one.title}><dt>{one.title}</dt><dd>{one.points}</dd></div>)}</dl>
        <div className="qt-own"><div><h3>Already have your own devices?</h3><p>Bring them. Quidtill runs on PCs, tablets and phones, and in the browser.</p></div><OwnDevices /></div>
      </div></section>
      <section className="qt-cards" id="cards"><div className="qt-wrap">
        <h2>Take cards with SumUp or Revolut</h2>
        <p className="qt-lead">The total goes from the till to the card terminal. Buy the terminal from them and pay them directly, or take the £89 plan and the terminal is included. SumUp or Revolut still take their fee on each payment.</p>
        <div className="qt-table"><table><thead><tr><th scope="col"><span className="qt-hide">Charge</span></th><th scope="col">SumUp</th><th scope="col">Revolut</th></tr></thead>
          <tbody>{terminals.rows.map(([name, sumup, revolut]) => <tr key={name}><th scope="row">{name}</th><td>{sumup}</td><td>{revolut}</td></tr>)}</tbody></table></div>
        <p className="qt-small">UK prices checked in {terminals.checked}. SumUp and Revolut set these charges and can change them. See <a href="https://www.sumup.com/en-gb/pricing/" rel="noreferrer" target="_blank">SumUp pricing</a> and <a href="https://www.revolut.com/business/accept-payments-pricing/" rel="noreferrer" target="_blank">Revolut card terminals</a>.</p>
      </div></section>
      <section className="qt-plans" id="plans"><div className="qt-wrap">
        <div><h2>Two plans</h2><p className="qt-lead">Use either plan with a Quidtill device or your own.</p></div>
        <div className="qt-receipts">{plans.map((one) => <article className="qt-receipt" key={one.name}><h3>{one.name}</h3>
          <p className="qt-price"><b>£{one.price}</b> a month</p><p>{one.lead}</p>
          <ul>{one.lines.map((item) => <li key={item}>{item}</li>)}{one.soon.map((item) => <li key={item} className="is-soon">{item} <em>Coming soon</em></li>)}</ul>
          <a className="qt-button" href="#quote" onClick={() => setPlan(`${one.name} £${one.price}/month`)}>Choose {one.name}</a></article>)}</div>
      </div></section>
      <section className="qt-quote" id="quote"><div className="qt-wrap">
        <div><h2>Tell us about your counter</h2><p className="qt-lead">Say what you sell and which device you like. We will email you a quote.</p>
          <p>Prefer email? <a href={`mailto:${mailbox}`}>{mailbox}</a></p></div>
        <QuoteForm plan={plan} setPlan={setPlan} device={device} setDevice={setDevice} />
      </div></section>
    </main>
    <footer className="qt-foot"><div className="qt-wrap"><span className="qt-foot-name"><img src={quidtillIcon} alt="" width={64} height={64} />© {new Date().getFullYear()} Quidtill, by UNE Solutions</span>
      <nav aria-label="Footer"><a href={loginHref}>Log in</a><a href={`${base}download`}>Download</a><a href={`${base}privacy`}>Privacy</a><a href={`${base}terms`}>Terms</a></nav>
      <p>Device pictures and videos are computer-made; the real device can look slightly different. SumUp, Revolut, Uber Eats, Deliveroo, Windows and Android are trade marks of their owners.</p></div></footer>
  </div>;
}
