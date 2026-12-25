import type { WizardField } from '../types/signature';
import { sortFieldsForSave } from './fillable';

export function isCombDigitField(field: Pick<WizardField, 'type' | 'comb' | 'max_length'>): boolean {
  return field.type === 'text' && (field.comb === true || field.max_length === 1);
}

export function isNumericCombField(
  field: Pick<WizardField, 'type' | 'comb' | 'max_length' | 'numeric'>,
): boolean {
  if (!isCombDigitField(field)) return false;
  if (typeof field.numeric === 'boolean') return field.numeric;
  return true;
}

export function normalizeFillFields(raw: unknown): WizardField[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { fields?: unknown }).fields)
      ? ((raw as { fields: unknown[] }).fields)
      : [];
  return list.filter((field): field is WizardField => {
    return !!field && typeof field === 'object' && typeof (field as WizardField).id === 'string';
  }).filter((field) => !field.deleted);
}

/** Seed fill values from imported PDF field defaults. */
export function valuesFromTemplateFieldDefaults(
  fields: WizardField[],
): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const field of fields) {
    if (!field?.id || field.deleted) continue;
    if (field.type === 'checkbox' && field.checked) {
      values[field.id] = { checked: true };
    } else if (
      (field.type === 'text' || field.type === 'firstname' || field.type === 'lastname' || field.type === 'date') &&
      typeof field.value === 'string' &&
      field.value.trim()
    ) {
      values[field.id] = field.value;
    }
  }
  return values;
}

export function combDigitFields(fields: WizardField[]): WizardField[] {
  return sortFieldsForSave(fields.filter((field) => !field.deleted && isCombDigitField(field)));
}

export function nextCombDigitField(
  fields: WizardField[],
  fieldId: string,
): WizardField | null {
  const digits = combDigitFields(fields);
  const index = digits.findIndex((field) => field.id === fieldId);
  if (index < 0 || index >= digits.length - 1) return null;
  return digits[index + 1] ?? null;
}

export function prevCombDigitField(
  fields: WizardField[],
  fieldId: string,
): WizardField | null {
  const digits = combDigitFields(fields);
  const index = digits.findIndex((field) => field.id === fieldId);
  if (index <= 0) return null;
  return digits[index - 1] ?? null;
}

export function sanitizeCombDigitInput(raw: string, numeric = true): string {
  if (numeric) return raw.replace(/\D/g, '').slice(-1);
  return raw.replace(/[^0-9A-Za-z]/g, '').slice(-1);
}
