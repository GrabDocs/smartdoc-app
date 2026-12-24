import {
  isCombDigitField,
  nextCombDigitField,
  prevCombDigitField,
  sanitizeCombDigitInput,
  valuesFromTemplateFieldDefaults,
} from '../fillFieldDefaults';
import type { WizardField } from '../../types/signature';

function field(partial: Partial<WizardField> & Pick<WizardField, 'id' | 'type'>): WizardField {
  return {
    label: partial.label ?? partial.id,
    required: false,
    page: 0,
    x: 0.1,
    y: 0.1,
    w: 0.1,
    h: 0.04,
    ...partial,
  };
}

describe('fillFieldDefaults', () => {
  it('seeds text and checked boxes from imported field defaults', () => {
    const values = valuesFromTemplateFieldDefaults([
      field({ id: 'name', type: 'text', value: 'Ada Lovelace' }),
      field({ id: 'corp', type: 'checkbox', checked: true }),
      field({ id: 'empty', type: 'text', value: '  ' }),
      field({ id: 'skip', type: 'checkbox', checked: false }),
    ]);
    expect(values).toEqual({
      name: 'Ada Lovelace',
      corp: { checked: true },
    });
  });

  it('treats comb and max_length 1 text fields as digit boxes', () => {
    expect(isCombDigitField({ type: 'text', comb: true })).toBe(true);
    expect(isCombDigitField({ type: 'text', max_length: 1 })).toBe(true);
    expect(isCombDigitField({ type: 'text' })).toBe(false);
  });

  it('advances and rewinds across digit boxes in page order', () => {
    const fields = [
      field({ id: 'ssn-2', type: 'text', comb: true, x: 0.3, y: 0.5 }),
      field({ id: 'ssn-1', type: 'text', comb: true, x: 0.2, y: 0.5 }),
      field({ id: 'name', type: 'text', x: 0.1, y: 0.2 }),
    ];
    expect(nextCombDigitField(fields, 'ssn-1')?.id).toBe('ssn-2');
    expect(prevCombDigitField(fields, 'ssn-2')?.id).toBe('ssn-1');
    expect(nextCombDigitField(fields, 'ssn-2')).toBeNull();
  });

  it('keeps only the last typed digit', () => {
    expect(sanitizeCombDigitInput('a12')).toBe('2');
    expect(sanitizeCombDigitInput('')).toBe('');
  });

  it('keeps a letter in alphanumeric comb boxes', () => {
    expect(sanitizeCombDigitInput('c', false)).toBe('c');
    expect(sanitizeCombDigitInput('s2', false)).toBe('2');
  });
});
