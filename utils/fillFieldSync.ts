/**
 * Reuse a signer-entered value across matching fields of the same kind.
 * Signature, initials, date, first name, and last name share by type.
 * Generic text shares only when labels match and are not the default "Text".
 */

export type FillSyncField = {
  id: string;
  rev?: number;
  type?: string;
  label?: string;
  comb?: boolean;
  max_length?: number;
  deleted?: boolean;
};

const TYPE_SHARED = new Set(['signature', 'initials', 'date', 'datetime', 'firstname', 'lastname']);

function normalizeType(type?: string): string {
  return String(type || '')
    .trim()
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/-/g, ' ');
}

function canonicalType(type?: string): string {
  const t = normalizeType(type);
  if (t === 'first name') return 'firstname';
  if (t === 'last name') return 'lastname';
  if (t === 'textbox') return 'text';
  return t;
}

function isDigitBox(field: FillSyncField): boolean {
  return field.comb === true || field.max_length === 1;
}

function nameKindFromField(field: FillSyncField): 'firstname' | 'lastname' | null {
  const t = canonicalType(field.type);
  if (t === 'firstname' || t === 'lastname') return t;
  if (t !== 'text' && t !== 'textbox') return null;
  const label = (field.label || '').trim().toLowerCase();
  if (label === 'first name' || label === 'firstname') return 'firstname';
  if (label === 'last name' || label === 'lastname') return 'lastname';
  return null;
}

export function isTextLikeFillField(type?: string): boolean {
  const t = canonicalType(type);
  return t === 'text' || t === 'firstname' || t === 'lastname';
}

export function fieldsShareFillValue(a: FillSyncField, b: FillSyncField): boolean {
  if (!a?.id || !b?.id || a.deleted || b.deleted) return false;
  if (isDigitBox(a) || isDigitBox(b)) return false;
  const nameA = nameKindFromField(a);
  const nameB = nameKindFromField(b);
  if (nameA || nameB) return !!nameA && nameA === nameB;
  const ta = canonicalType(a.type);
  const tb = canonicalType(b.type);
  if (!ta || !tb) return false;
  if ((ta === 'date' || ta === 'datetime') && (tb === 'date' || tb === 'datetime')) return true;
  if (ta !== tb) return false;
  if (ta === 'checkbox') return false;
  if (TYPE_SHARED.has(ta)) return true;
  if (ta === 'text') {
    const la = (a.label || '').trim().toLowerCase();
    const lb = (b.label || '').trim().toLowerCase();
    return !!la && la === lb && la !== 'text';
  }
  return false;
}

export function matchingFillFieldIds(fields: FillSyncField[], sourceId: string): string[] {
  const source = fields.find((field) => field.id === sourceId);
  if (!source) return [sourceId];
  const ids = fields.filter((field) => field.id === sourceId || fieldsShareFillValue(source, field)).map((field) => field.id);
  return ids.length ? ids : [sourceId];
}

export function applyValueToMatchingFields<T>(
  fields: FillSyncField[],
  sourceId: string,
  value: T,
  current: Record<string, T>,
): Record<string, T> {
  const next = { ...current };
  for (const id of matchingFillFieldIds(fields, sourceId)) {
    next[id] = value;
  }
  return next;
}

export function matchingEnvelopeFieldKeys(
  fields: FillSyncField[],
  sourceKey: string,
  allowedKeys?: Iterable<string>,
): string[] {
  const allowed = allowedKeys ? new Set(allowedKeys) : null;
  const bare = sourceKey.includes(':') ? sourceKey.slice(0, sourceKey.lastIndexOf(':')) : sourceKey;
  const source = fields.find((field) => field.id === bare || field.id === sourceKey);
  if (!source) return [sourceKey];
  const keys: string[] = [];
  for (const field of fields) {
    if (field.deleted) continue;
    if (!(field.id === source.id || fieldsShareFillValue(source, field))) continue;
    const key = `${field.id}:${field.rev ?? 1}`;
    if (allowed && !allowed.has(key) && !allowed.has(field.id)) continue;
    keys.push(allowed?.has(field.id) && !allowed.has(key) ? field.id : key);
  }
  if (!keys.includes(sourceKey)) keys.unshift(sourceKey);
  return keys;
}

export function applyValueToMatchingEnvelopeFields<T>(
  fields: FillSyncField[],
  sourceKey: string,
  value: T,
  current: Record<string, T>,
  allowedKeys?: Iterable<string>,
): Record<string, T> {
  const next = { ...current };
  for (const key of matchingEnvelopeFieldKeys(fields, sourceKey, allowedKeys)) {
    next[key] = value;
  }
  return next;
}
