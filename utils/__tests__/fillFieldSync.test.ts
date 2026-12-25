import {
  applyValueToMatchingEnvelopeFields,
  applyValueToMatchingFields,
  fieldsShareFillValue,
  isTextLikeFillField,
  matchingFillFieldIds,
} from '../fillFieldSync';

describe('fillFieldSync', () => {
  it('treats first and last name as text-like fill fields', () => {
    expect(isTextLikeFillField('firstname')).toBe(true);
    expect(isTextLikeFillField('lastname')).toBe(true);
    expect(isTextLikeFillField('text')).toBe(true);
    expect(isTextLikeFillField('date')).toBe(false);
  });

  it('shares signature, date, and name values by type', () => {
    expect(fieldsShareFillValue({ id: 'a', type: 'signature' }, { id: 'b', type: 'signature' })).toBe(true);
    expect(fieldsShareFillValue({ id: 'a', type: 'date' }, { id: 'b', type: 'date' })).toBe(true);
    expect(fieldsShareFillValue({ id: 'a', type: 'date' }, { id: 'b', type: 'datetime' })).toBe(true);
    expect(fieldsShareFillValue({ id: 'a', type: 'firstname' }, { id: 'b', type: 'firstname' })).toBe(true);
    expect(fieldsShareFillValue({ id: 'a', type: 'signature' }, { id: 'b', type: 'initials' })).toBe(false);
    expect(fieldsShareFillValue(
      { id: 'a', type: 'firstname' },
      { id: 'b', type: 'text', label: 'First Name' },
    )).toBe(true);
  });

  it('shares generic text only when labels match and are not the default Text label', () => {
    expect(fieldsShareFillValue(
      { id: 'a', type: 'text', label: 'City' },
      { id: 'b', type: 'text', label: 'City' },
    )).toBe(true);
    expect(fieldsShareFillValue(
      { id: 'a', type: 'text', label: 'Text' },
      { id: 'b', type: 'text', label: 'Text' },
    )).toBe(false);
    expect(fieldsShareFillValue(
      { id: 'a', type: 'text', label: 'City' },
      { id: 'b', type: 'text', label: 'State' },
    )).toBe(false);
  });

  it('does not share checkbox or comb digit boxes', () => {
    expect(fieldsShareFillValue({ id: 'a', type: 'checkbox' }, { id: 'b', type: 'checkbox' })).toBe(false);
    expect(fieldsShareFillValue(
      { id: 'a', type: 'text', comb: true, label: 'SSN' },
      { id: 'b', type: 'text', comb: true, label: 'SSN' },
    )).toBe(false);
  });

  it('applies one entered value to every matching field', () => {
    const fields = [
      { id: 'sig-1', type: 'signature' },
      { id: 'sig-2', type: 'signature' },
      { id: 'date-1', type: 'date' },
    ];
    expect(matchingFillFieldIds(fields, 'sig-1')).toEqual(['sig-1', 'sig-2']);
    expect(applyValueToMatchingFields(fields, 'sig-1', { image: 'ink' }, {})).toEqual({
      'sig-1': { image: 'ink' },
      'sig-2': { image: 'ink' },
    });
  });

  it('does not copy comb digit boxes even when labels match', () => {
    const fields = [
      { id: 'ssn-1', rev: 1, type: 'text', comb: true, max_length: 1, label: 'SSN 1' },
      { id: 'ssn-2', rev: 1, type: 'text', comb: true, max_length: 1, label: 'SSN 1' },
    ];
    expect(applyValueToMatchingEnvelopeFields(fields, 'ssn-1:1', '9', {})).toEqual({
      'ssn-1:1': '9',
    });
  });
});
