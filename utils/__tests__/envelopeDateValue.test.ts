import {
  envelopeDateValueFromYmd,
  normalizeEnvelopeDateValue,
  shapeEnvelopeFieldValueForApi,
  signerLocalTimezone,
} from '../envelopeDateValue';

describe('envelopeDateValue', () => {
  const tz = 'America/New_York';

  it('signerLocalTimezone returns a non-empty IANA string', () => {
    expect(typeof signerLocalTimezone()).toBe('string');
    expect(signerLocalTimezone().length).toBeGreaterThan(0);
  });

  it('builds date object from YYYY-MM-DD', () => {
    const v = envelopeDateValueFromYmd('2026-12-17', tz);
    expect(v.timezone).toBe(tz);
    expect(v.iso).toMatch(/2026-12-1[67]T/);
    expect(v.display).toMatch(/\d/);
  });

  it('normalizes plain YYYY-MM-DD and omits empty', () => {
    expect(normalizeEnvelopeDateValue('', tz)).toBeNull();
    expect(normalizeEnvelopeDateValue(null, tz)).toBeNull();
    const v = normalizeEnvelopeDateValue('2026-12-17', tz);
    expect(v?.iso).toBeTruthy();
    expect(v?.timezone).toBe(tz);
  });

  it('shapes signatures as { image } and omits empty dates', () => {
    expect(shapeEnvelopeFieldValueForApi('signature', 'data:image/png;base64,abc', tz)).toEqual({
      value: { image: 'data:image/png;base64,abc' },
    });
    expect(shapeEnvelopeFieldValueForApi('date', '', tz)).toEqual({ omit: true });
    expect(shapeEnvelopeFieldValueForApi('checkbox', true, tz)).toEqual({
      value: { checked: true },
    });
  });
});
