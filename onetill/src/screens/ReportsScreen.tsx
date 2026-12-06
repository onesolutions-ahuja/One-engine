/** Reports: simple tables, totals and bars worked out from the records on this till. */
import { useState, type ReactNode } from 'react';
import {
  PERIODS, SALES_METHODS, SALES_PERIODS, giftCardReport, payReport, refundsReport, salesReport, timesheet, vatReport,
  type Bar, type Period, type SalesMethod, type SalesPeriod,
} from '../domain/reports';
import { money, num } from '../lib/money';
import { Money } from '../ui/kit';
import { useTill } from '../ui/hooks';
import { TopBar } from '../ui/TopBar';
import './ReportsScreen.css';

const TABS = ['Sales', 'VAT', 'Refunds', 'Pay in/out', 'Gift cards', 'Timesheet'] as const;
type Tab = (typeof TABS)[number];

const time = (iso: string) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

function Choice<T extends string>({ options, value, onChange }: { options: readonly T[]; value: T; onChange: (value: T) => void }) {
  return (
    <div className="chips">
      {options.map(option => <button key={option} className={'chip' + (option === value ? ' active' : '')} onClick={() => onChange(option)}>{option}</button>)}
    </div>
  );
}

/** Bars as plain CSS: the longest one is full width. */
function Bars({ title, items }: { title: string; items: Bar[] }) {
  return (
    <section className="panel">
      <h3>{title}</h3>
      {items.length === 0 && <p className="muted">Nothing in this period.</p>}
      {items.map(item => (
        <div key={item.label} className="bar-row">
          <span>{item.label}</span><div><div className="bar" style={{ width: item.share * 100 + '%' }} /></div><span className="num"><Money value={item.value} /></span>
        </div>
      ))}
    </section>
  );
}

const Sums = ({ children }: { children: ReactNode }) => <div className="sums">{children}</div>;

export default function ReportsScreen() {
  const ctx = useTill();
  const [tab, setTab] = useState<Tab>('Sales');
  const [salesPeriod, setSalesPeriod] = useState<SalesPeriod>('Today');
  const [method, setMethod] = useState<SalesMethod>('All');
  const [period, setPeriod] = useState<Period>('Today');

  return (
    <div className="screen reports">
      <TopBar title="Reports" />
      <div className="page">
        <div className="tabs">
          {TABS.map(name => <button key={name} className={'tab' + (name === tab ? ' active' : '')} onClick={() => setTab(name)}>{name}</button>)}
        </div>
        {tab === 'Sales' && <Sales ctx={ctx} period={salesPeriod} method={method} setPeriod={setSalesPeriod} setMethod={setMethod} />}
        {tab === 'Timesheet' && <Timesheet ctx={ctx} />}
        {tab !== 'Sales' && tab !== 'Timesheet' && <Choice options={PERIODS} value={period} onChange={setPeriod} />}
        {tab === 'VAT' && <Vat ctx={ctx} period={period} />}
        {tab === 'Refunds' && <Refunds ctx={ctx} period={period} />}
        {tab === 'Pay in/out' && <Pay ctx={ctx} period={period} />}
        {tab === 'Gift cards' && <Gifts ctx={ctx} period={period} />}
      </div>
    </div>
  );
}

type Ctx = ReturnType<typeof useTill>;

function Sales({ ctx, period, method, setPeriod, setMethod }: { ctx: Ctx; period: SalesPeriod; method: SalesMethod; setPeriod: (value: SalesPeriod) => void; setMethod: (value: SalesMethod) => void }) {
  const report = salesReport(ctx, period, method);
  return (
    <>
      <Choice options={SALES_PERIODS} value={period} onChange={setPeriod} />
      <Choice options={SALES_METHODS} value={method} onChange={setMethod} />
      <Sums><span>{report.count} sales</span><span>Total <strong><Money value={report.total} /></strong></span><span>VAT <Money value={report.tax} /></span><span>Discounts <Money value={report.discount} /></span></Sums>
      <table className="grid">
        <thead><tr><th>Number</th><th>Date</th><th>Staff</th><th>Paid by</th><th className="num">Total</th></tr></thead>
        <tbody>
          {report.rows.map(invoice => (
            <tr key={invoice.Id}>
              <td>{String(invoice.InvoiceNumber ?? invoice.DocumentNumber ?? invoice.Id.slice(-6))}{invoice.InvoiceType === 'SRN' ? ' (refund)' : ''}</td>
              <td>{String(invoice.InvoiceDate ?? '')}</td><td>{String(invoice.StaffName ?? '')}</td><td>{String(invoice.Payment_Method__c ?? '')}</td>
              <td className="num"><Money value={invoice.Total} /></td>
            </tr>
          ))}
          {report.rows.length === 0 && <tr><td colSpan={5} className="muted">No sales.</td></tr>}
        </tbody>
      </table>
    </>
  );
}

function Vat({ ctx, period }: { ctx: Ctx; period: Period }) {
  const report = vatReport(ctx, period);
  return (
    <>
      <Sums><span>Gross <strong><Money value={report.gross} /></strong></span><span>VAT <strong><Money value={report.tax} /></strong></span></Sums>
      <table className="grid">
        <thead><tr><th>VAT rate</th><th className="num">Gross</th><th className="num">VAT</th></tr></thead>
        <tbody>
          {report.rows.map(row => <tr key={row.rate}><td>{row.rate}%</td><td className="num"><Money value={row.gross} /></td><td className="num"><Money value={row.tax} /></td></tr>)}
          {report.rows.length === 0 && <tr><td colSpan={3} className="muted">No sales in this period.</td></tr>}
        </tbody>
      </table>
    </>
  );
}

function Refunds({ ctx, period }: { ctx: Ctx; period: Period }) {
  const report = refundsReport(ctx, period);
  return (
    <>
      <Sums><span>{report.rows.length} refunds</span><span>Total <strong><Money value={Math.abs(report.total)} /></strong></span></Sums>
      <Bars title="By staff" items={report.byStaff.map(bar => ({ ...bar, value: Math.abs(bar.value) }))} />
      <table className="grid">
        <thead><tr><th>Number</th><th>Date</th><th>Staff</th><th className="num">Total</th></tr></thead>
        <tbody>
          {report.rows.map(invoice => (
            <tr key={invoice.Id}><td>{String(invoice.InvoiceNumber ?? invoice.DocumentNumber ?? invoice.Id.slice(-6))}</td><td>{String(invoice.InvoiceDate ?? '')}</td>
              <td>{String(invoice.StaffName ?? '')}</td><td className="num"><Money value={Math.abs(num(invoice.Total))} /></td></tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function Pay({ ctx, period }: { ctx: Ctx; period: Period }) {
  const report = payReport(ctx, period);
  return (
    <>
      <Sums><span>Paid in <strong><Money value={report.totalIn} /></strong></span><span>Paid out <strong><Money value={report.totalOut} /></strong></span></Sums>
      <div className="two"><Bars title="Paid in, by method" items={report.paidIn} /><Bars title="Paid out, by type" items={report.paidOut} /></div>
    </>
  );
}

function Gifts({ ctx, period }: { ctx: Ctx; period: Period }) {
  const report = giftCardReport(ctx, period);
  return (
    <>
      <Sums><span>Balance owed on active cards: <strong>{money(report.owed)}</strong> ({report.activeCards} cards)</span></Sums>
      <Bars title="Gift card movements" items={report.moves} />
    </>
  );
}

function Timesheet({ ctx }: { ctx: Ctx }) {
  const sheet = timesheet(ctx);
  return (
    <>
      <Sums><span>Total hours: <strong>{sheet.totalHours}</strong></span></Sums>
      <table className="grid">
        <thead><tr><th>Staff</th><th>In</th><th>Out</th><th className="num">Hours</th></tr></thead>
        <tbody>
          {sheet.rows.map(row => <tr key={row.id}><td>{row.name}</td><td>{time(row.clockIn)}</td><td>{time(row.clockOut)}</td><td className="num">{row.hours || ''}</td></tr>)}
          {sheet.rows.length === 0 && <tr><td colSpan={4} className="muted">No time entries.</td></tr>}
        </tbody>
      </table>
    </>
  );
}
