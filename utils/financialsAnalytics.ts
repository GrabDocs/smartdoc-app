export type SizeBucket = { range: string; count: number; total: number };

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function localDate(year: number, month: number, day: number): Date | null {
  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  return d;
}

/** Parse a receipt/invoice document date as a local calendar date (mirrors backend analysis_dates). */
export function parseFinancialDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value !== 'string') return null;
  const s = value.trim();
  if (!s || ['null', 'none', 'n/a', 'unknown'].includes(s.toLowerCase())) return null;

  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:$|[T\s,])/.exec(s);
  if (iso) return localDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const num = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?:$|[\s,T])/.exec(s);
  if (num) {
    const a = Number(num[1]);
    const b = Number(num[2]);
    let year = Number(num[3]);
    if (num[3].length === 2) year += year < 70 ? 2000 : 1900;
    return localDate(year, a, b) ?? localDate(year, b, a);
  }

  const monthMatch = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i.exec(s);
  const yearMatch = /(?:^|\D)((?:19|20)\d{2})(?!\d)/.exec(s);
  if (monthMatch && yearMatch) {
    const rest = s.replace(yearMatch[1], ' ');
    const dayMatch = /(?:^|\D)(\d{1,2})(?!\d)/.exec(rest);
    const month = MONTHS.indexOf(monthMatch[1].toLowerCase()) + 1;
    return localDate(Number(yearMatch[1]), month, dayMatch ? Number(dayMatch[1]) : 1);
  }
  return null;
}

/** The date the backend filters on: document date, else upload date. */
export function financialRowDate(item: any, kind: 'receipt' | 'invoice'): Date | null {
  const j = item?.json_data;
  const doc =
    kind === 'receipt'
      ? item?.date ?? j?.date ?? j?.receipt_date ?? j?.receipt_data?.date
      : item?.invoice_date ?? item?.date ?? j?.invoice_date ?? j?.date;
  return parseFinancialDate(doc) ?? parseFinancialDate(item?.created_at);
}

export function formatFinancialRowDate(item: any, kind: 'receipt' | 'invoice'): string {
  const d = financialRowDate(item, kind);
  return d ? d.toLocaleDateString() : 'Unknown date';
}

export function sortFinancialRows<T>(rows: T[], kind: 'receipt' | 'invoice'): T[] {
  return [...rows].sort(
    (a, b) => (financialRowDate(b, kind)?.getTime() ?? 0) - (financialRowDate(a, kind)?.getTime() ?? 0)
  );
}

/** Size buckets for the whole filtered set, taken from the backend aggregate. */
export function receiptSizeBuckets(
  distribution: { range: string; count: number; total_amount: number }[] | undefined
): SizeBucket[] {
  return (distribution || []).map((b) => ({
    range: String(b.range || '').replace(/^\$/, ''),
    count: Number(b.count) || 0,
    total: Number(b.total_amount) || 0,
  }));
}

export function parseAmountFilter(value: string | undefined): number | undefined {
  const s = (value || '').trim();
  if (!s) return undefined;
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : undefined;
}

export function formatMoney(amount: unknown): string {
  const n = Number(amount) || 0;
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n);
}

export function compactMoney(amount: unknown): string {
  const n = Number(amount) || 0;
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  const short = (v: number, unit: string) => `${sign}$${v >= 10 ? Math.round(v) : Number(v.toFixed(1))}${unit}`;
  if (abs >= 1_000_000) return short(abs / 1_000_000, 'M');
  if (abs >= 1_000) return short(abs / 1_000, 'k');
  return `${sign}$${Math.round(abs)}`;
}

export function financialAmount(item: any): number {
  const j = item?.json_data;
  const raw =
    item?.total_amount ?? item?.amount ?? j?.total_amount ?? j?.amount ?? j?.invoice_amount ?? j?.total ?? 0;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  return parseFloat(String(raw).replace(/[^0-9.-]/g, '')) || 0;
}

export function paymentStatusOf(item: any): 'Paid' | 'Unpaid' | 'Partial' {
  const s = String(item?.payment_status || item?.json_data?.payment_status || '').toLowerCase();
  if (s === 'paid') return 'Paid';
  if (s === 'partial') return 'Partial';
  return 'Unpaid';
}

export function isInvoiceOverdue(item: any, today: Date = new Date()): boolean {
  if (paymentStatusOf(item) === 'Paid') return false;
  const due = parseFinancialDate(item?.due_date ?? item?.json_data?.due_date);
  if (!due) return false;
  return due.getTime() < new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
}

export function initialsOf(name: string): string {
  const words = name.replace(/[^A-Za-z0-9\s]/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  return (words[0][0] + (words[1]?.[0] ?? '')).toUpperCase();
}

export function appendFinancialRows<T extends { id?: unknown }>(current: T[], next: T[]): T[] {
  const seen = new Set(current.map((r) => r.id));
  return [...current, ...next.filter((r) => !seen.has(r.id))];
}
