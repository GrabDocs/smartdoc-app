import {
  appendFinancialRows,
  compactMoney,
  financialAmount,
  initialsOf,
  isInvoiceOverdue,
  paymentStatusOf,
  financialRowDate,
  parseAmountFilter,
  parseFinancialDate,
  receiptSizeBuckets,
  sortFinancialRows,
} from '../financialsAnalytics';

const ymd = (d: Date | null) => (d ? [d.getFullYear(), d.getMonth() + 1, d.getDate()] : null);

describe('financialsAnalytics', () => {
  it.each([
    '2026-01-27',
    '2026-01-27T05:00:00.000Z',
    '01/27/2026',
    '1/27/26',
    '1/27/2026 2:05 PM',
    '27/01/2026',
    'January 27, 2026',
    '27 Jan 2026',
  ])('parses %s', (raw) => {
    expect(ymd(parseFinancialDate(raw))).toEqual([2026, 1, 27]);
  });

  it('uses the document date before the upload date', () => {
    expect(ymd(financialRowDate({ date: '03/04/2025', created_at: '2026-12-01T00:00:00' }, 'receipt'))).toEqual([2025, 3, 4]);
    expect(ymd(financialRowDate({ invoice_date: 'null', created_at: '2026-12-01T00:00:00' }, 'invoice'))).toEqual([2026, 12, 1]);
  });

  it('sorts newest document first', () => {
    const rows = sortFinancialRows([{ invoice_date: '01/01/2026' }, { invoice_date: '02/01/2026' }], 'invoice');
    expect(rows[0].invoice_date).toBe('02/01/2026');
  });

  it('maps backend size buckets', () => {
    expect(receiptSizeBuckets([{ range: '$0-25', count: 2, total_amount: 30 }])).toEqual([
      { range: '0-25', count: 2, total: 30 },
    ]);
    expect(receiptSizeBuckets(undefined)).toEqual([]);
  });

  it('formats row values', () => {
    expect(compactMoney(1500)).toBe('$1.5k');
    expect(compactMoney(42)).toBe('$42');
    expect(financialAmount({ total_amount: 12.5 })).toBe(12.5);
    expect(financialAmount({ json_data: { total: '$1,200.00' } })).toBe(1200);
    expect(initialsOf('Corner Cafe')).toBe('CC');
    expect(paymentStatusOf({ payment_status: 'partial' })).toBe('Partial');
    const today = new Date(2026, 5, 10);
    expect(isInvoiceOverdue({ due_date: '06/01/2026', payment_status: 'Unpaid' }, today)).toBe(true);
    expect(isInvoiceOverdue({ due_date: '06/01/2026', payment_status: 'Paid' }, today)).toBe(false);
  });

  it('parses amount filters and appends unique rows', () => {
    expect(parseAmountFilter('')).toBeUndefined();
    expect(parseAmountFilter('0')).toBe(0);
    expect(appendFinancialRows([{ id: 1 }], [{ id: 1 }, { id: 2 }])).toEqual([{ id: 1 }, { id: 2 }]);
  });
});
