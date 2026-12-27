/**
 * Pure logic for the "Assign fields" step: which fields exist, where they sit,
 * and which signer owns each one.
 */

import type {
  EnvelopeFieldAssignment,
  EnvelopeRecipient,
  FieldAssignmentInput,
  WizardField,
} from '../types/signature';
import { makeFieldKey } from './fieldKeys';

export interface AssignableField {
  /** Unique across the envelope: the same field key can appear in two documents. */
  key: string;
  documentId: number;
  fieldKey: string;
  type: string;
  label: string;
  required: boolean;
  page: number | null;
  rect: { x: number; y: number; w: number; h: number } | null;
  prefillValue?: unknown;
}

/** Field key → signer id. Null means nobody has been chosen yet. */
export type AssignmentMap = Record<string, number | null>;

export interface AssignDocument {
  id: number;
  name: string;
  pageImages: string[];
  fields: AssignableField[];
  /** Set when this document's fields exist but cannot be listed on mobile. */
  notice?: string;
}

const FIELD_TYPE_LABELS: Record<string, string> = {
  signature: 'Signature',
  initials: 'Initials',
  date: 'Date',
  datetime: 'Date and time',
  text: 'Text',
  textbox: 'Text',
  textarea: 'Text',
  multiline: 'Text',
  'multiline textbox': 'Text',
  firstname: 'First name',
  lastname: 'Last name',
  email: 'Email',
  phone: 'Phone',
  number: 'Number',
  checkbox: 'Checkbox',
  radio: 'Choice',
  select: 'Choice',
  dropdown: 'Choice',
  multiselect: 'Choices',
  'multi-select dropdown': 'Choices',
};

/** Same list as the backend's _ASSIGNABLE_FIELD_TYPES. */
const ASSIGNABLE_FORM_TYPES = new Set(Object.keys(FIELD_TYPE_LABELS));

const STRUCTURED_PLACEHOLDER = '_structured_placeholder';
/** Row written by the retired quick-send route; it is not a field on the page. */
const CANVAS_KEY = '_canvas';

/** Dark enough for white initials; none of them reads as an error. */
export const SIGNER_COLORS = ['#2563EB', '#7C3AED', '#DB2777', '#0E7490', '#4D7C0F', '#9A3412'];

export function signerColor(index: number): string {
  return SIGNER_COLORS[Math.max(0, index) % SIGNER_COLORS.length];
}

export function fieldTypeLabel(type: string | undefined): string {
  const key = (type || '').toLowerCase();
  return FIELD_TYPE_LABELS[key] || type || 'Field';
}

export function signerDisplayName(s: Pick<EnvelopeRecipient, 'name' | 'email'>): string {
  return s.name?.trim() || s.email;
}

/** Two-letter tags, numbered when two signers would get the same letters. */
export function signerTags(signers: Pick<EnvelopeRecipient, 'name' | 'email'>[]): string[] {
  const base = signers.map((s) => {
    const words = signerDisplayName(s).split(/[\s@._-]+/).filter(Boolean);
    const isName = !!s.name?.trim();
    const letters =
      isName && words.length > 1
        ? words[0][0] + words[words.length - 1][0]
        : (words[0] || '?').slice(0, 2);
    return letters.toUpperCase();
  });
  return base.map((tag, i) =>
    base.filter((t) => t === tag).length > 1 ? `${tag[0]}${i + 1}` : tag,
  );
}

/** Fields of a plain form. Structured forms only carry a placeholder on mobile. */
export function plainFormFields(jsonFields: unknown): {
  fields: WizardField[];
  structured: boolean;
} {
  const raw = Array.isArray(jsonFields)
    ? jsonFields
    : Array.isArray((jsonFields as { fields?: unknown[] } | null)?.fields)
      ? (jsonFields as { fields: unknown[] }).fields
      : [];
  const fields: WizardField[] = [];
  let structured = false;
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const f = item as Record<string, unknown>;
    const id = String(f.id || f.name || f.key || '');
    if (id === STRUCTURED_PLACEHOLDER) structured = true;
    if (!id || id === STRUCTURED_PLACEHOLDER) continue;
    const type = String(f.type || 'text');
    if (!ASSIGNABLE_FORM_TYPES.has(type.toLowerCase())) continue;
    fields.push({
      id,
      rev: typeof f.rev === 'number' ? f.rev : 1,
      type,
      label: String(f.label || f.title || ''),
      required: f.required === undefined ? true : !!f.required,
    });
  }
  // Leftover plain entries on a structured form are ignored by the backend too.
  return structured ? { fields: [], structured } : { fields, structured };
}

export function toAssignableFields(documentId: number, fields: WizardField[]): AssignableField[] {
  return fields
    .filter((f) => !f.deleted && f.id)
    .map((f) => {
      const fieldKey = makeFieldKey(f.id, f.rev ?? 1);
      const hasRect = f.x != null && f.y != null && f.w != null && f.h != null;
      return {
        key: `${documentId}|${fieldKey}`,
        documentId,
        fieldKey,
        type: String(f.type || 'text'),
        label: f.label?.trim() || fieldTypeLabel(f.type),
        required: f.required ?? false,
        page: hasRect ? (f.page ?? 0) : null,
        rect: hasRect ? { x: f.x!, y: f.y!, w: f.w!, h: f.h! } : null,
      };
    });
}

/**
 * Overlay saved assignments on the loaded fields.
 *
 * With one signer every field is theirs. With several, unsaved fields stay
 * unassigned: guessing the first signer hides the ones nobody has looked at.
 */
export function applySavedAssignments(
  documents: AssignDocument[],
  saved: EnvelopeFieldAssignment[],
  signerIds: number[],
): { documents: AssignDocument[]; assignments: AssignmentMap } {
  const assignments: AssignmentMap = {};
  const fallback = signerIds.length === 1 ? signerIds[0] : null;

  const nextDocuments = documents.map((doc) => {
    const savedForDoc = saved.filter(
      (a) => a.document_id === doc.id && a.field_key !== CANVAS_KEY,
    );
    // Field list unavailable on mobile: fall back to what was saved elsewhere.
    const fields = doc.fields.length
      ? doc.fields
      : savedForDoc.map((a) => ({
          key: `${doc.id}|${a.field_key}`,
          documentId: doc.id,
          fieldKey: a.field_key,
          type: a.field_type,
          label: fieldTypeLabel(a.field_type),
          required: a.required,
          page: null,
          rect: null,
        }));

    const withSaved = fields.map((f) => {
      const plainId = f.fieldKey.slice(0, f.fieldKey.lastIndexOf(':'));
      const match =
        savedForDoc.find((a) => a.field_key === f.fieldKey) ??
        savedForDoc.find((a) => !!plainId && a.field_key === plainId);
      const owner = match && signerIds.includes(match.recipient_id) ? match.recipient_id : fallback;
      assignments[f.key] = owner;
      return match
        ? { ...f, required: match.required ?? f.required, prefillValue: match.prefill_value }
        : f;
    });
    return { ...doc, fields: withSaved };
  });

  return { documents: nextDocuments, assignments };
}

export function toAssignmentInputs(
  documents: AssignDocument[],
  assignments: AssignmentMap,
): FieldAssignmentInput[] {
  const out: FieldAssignmentInput[] = [];
  for (const doc of documents) {
    for (const f of doc.fields) {
      const recipientId = assignments[f.key];
      if (recipientId == null) continue;
      out.push({
        recipient_id: recipientId,
        document_id: f.documentId,
        field_key: f.fieldKey,
        field_type: f.type,
        required: f.required,
        ...(f.prefillValue != null ? { prefill_value: f.prefillValue } : {}),
      });
    }
  }
  return out;
}

/** Tapping gives the field to the chosen signer; tapping their own field clears it. */
export function toggleAssignment(
  assignments: AssignmentMap,
  key: string,
  signerId: number,
): AssignmentMap {
  return { ...assignments, [key]: assignments[key] === signerId ? null : signerId };
}

export function assignRemaining(
  assignments: AssignmentMap,
  fields: AssignableField[],
  signerId: number,
): AssignmentMap {
  const next = { ...assignments };
  for (const f of fields) {
    if (next[f.key] == null) next[f.key] = signerId;
  }
  return next;
}

export function countUnassigned(fields: AssignableField[], assignments: AssignmentMap): number {
  return fields.filter((f) => assignments[f.key] == null).length;
}

/** Reading order: page, then top to bottom, then left to right. */
export function inReadingOrder(fields: AssignableField[]): AssignableField[] {
  return [...fields].sort(
    (a, b) =>
      (a.page ?? Number.MAX_SAFE_INTEGER) - (b.page ?? Number.MAX_SAFE_INTEGER) ||
      (a.rect?.y ?? 0) - (b.rect?.y ?? 0) ||
      (a.rect?.x ?? 0) - (b.rect?.x ?? 0),
  );
}

/** Next field without a signer after `afterKey`, wrapping round to the start. */
export function nextUnassigned(
  documents: AssignDocument[],
  assignments: AssignmentMap,
  afterKey: string | null,
): AssignableField | null {
  const ordered = documents.flatMap((d) => inReadingOrder(d.fields));
  const start = afterKey ? ordered.findIndex((f) => f.key === afterKey) + 1 : 0;
  const rotated = [...ordered.slice(start), ...ordered.slice(0, start)];
  return rotated.find((f) => assignments[f.key] == null) ?? null;
}
