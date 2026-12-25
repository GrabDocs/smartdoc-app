import {
  isChoiceFieldType,
  isDateFieldType,
  isMultiChoiceFieldType,
  isSignFieldType,
  isTextFieldType,
  normalizeFormFieldType,
  textFieldDisplayValue,
} from '../signatureRuntime';
import { buildSignerGuideStops, isSignerGuideValueFilled } from '../signerGuide';
import type { NormalizedSignerSession } from '../../types/signature';

describe('normalizeFormFieldType', () => {
  it('maps prepare text aliases to textbox / multiline textbox', () => {
    expect(normalizeFormFieldType('text')).toBe('textbox');
    expect(normalizeFormFieldType('Text')).toBe('textbox');
    expect(normalizeFormFieldType('textarea')).toBe('multiline textbox');
    expect(normalizeFormFieldType('multiline')).toBe('multiline textbox');
  });

  it('maps choice aliases to dropdown / multi-select', () => {
    expect(normalizeFormFieldType('select')).toBe('dropdown');
    expect(normalizeFormFieldType('radio')).toBe('dropdown');
    expect(normalizeFormFieldType('multiselect')).toBe('multi-select dropdown');
  });
});

describe('field type helpers', () => {
  it('classifies textbox as text after normalization', () => {
    expect(isTextFieldType('text')).toBe(true);
    expect(isTextFieldType('textbox')).toBe(true);
    expect(isTextFieldType('multiline textbox')).toBe(true);
    expect(isTextFieldType('email')).toBe(true);
    expect(isTextFieldType('firstname')).toBe(true);
    expect(isTextFieldType('lastname')).toBe(true);
    expect(isTextFieldType('signature')).toBe(false);
  });

  it('classifies date, sign, and choice types', () => {
    expect(isDateFieldType('date')).toBe(true);
    expect(isDateFieldType('datetime')).toBe(true);
    expect(isSignFieldType('signature')).toBe(true);
    expect(isSignFieldType('initials')).toBe(true);
    expect(isChoiceFieldType('dropdown')).toBe(true);
    expect(isChoiceFieldType('select')).toBe(true);
    expect(isMultiChoiceFieldType('multi-select dropdown')).toBe(true);
  });
});

describe('textFieldDisplayValue', () => {
  it('reads strings, arrays, and { text } objects', () => {
    expect(textFieldDisplayValue('Ada')).toBe('Ada');
    expect(textFieldDisplayValue(['A', 'B'])).toBe('A, B');
    expect(textFieldDisplayValue({ text: 'Ada' })).toBe('Ada');
  });
});

describe('signer guide with normalized textbox', () => {
  it('includes textbox fields in guide stops', () => {
    const session = {
      isMyTurn: true,
      editableFieldKeys: new Set(['name:1', 'sig:1']),
      documents: [
        {
          interactive: true,
          sourceType: 'fillable',
          fields: [
            {
              key: 'name:1',
              type: 'textbox',
              label: 'Name',
              required: true,
              rect: { page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 },
            },
            {
              key: 'sig:1',
              type: 'signature',
              label: 'Signature',
              required: true,
              rect: { page: 0, x: 0.1, y: 0.5, w: 0.3, h: 0.08 },
            },
          ],
        },
      ],
    } as unknown as NormalizedSignerSession;

    const stops = buildSignerGuideStops(session, {});
    expect(stops.map((s) => s.kind)).toEqual(['text', 'signature']);
    expect(isSignerGuideValueFilled('text', '')).toBe(false);
    expect(isSignerGuideValueFilled('text', 'Ada')).toBe(true);
    expect(isSignerGuideValueFilled('dropdown', ['Yes'])).toBe(true);
  });
});
