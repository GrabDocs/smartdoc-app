/**
 * Envelope date field payloads for signature submit/autosave.
 * Mirrors web ``manager-francis/frontend/src/utils/envelopeDateValue.ts``.
 *
 * Backend expects ``{ iso, display, timezone }`` for field_type=date.
 * Omit unusable values so the server can auto-fill using the signer's IANA timezone.
 */

export type EnvelopeDateValue = {
  iso: string;
  display: string;
  timezone: string;
};

const SHORT_DATE_OPTS: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
};

/** Device IANA timezone (works worldwide); falls back to UTC. */
export function signerLocalTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** Locale-aware short date (e.g. 12/17/2026 or 17/12/2026). */
export function formatSignerShortDate(d: Date, timezone?: string): string {
  try {
    return d.toLocaleDateString(undefined, {
      ...SHORT_DATE_OPTS,
      ...(timezone ? { timeZone: timezone } : {}),
    });
  } catch {
    return d.toLocaleDateString(undefined, SHORT_DATE_OPTS);
  }
}

/** Build a valid envelope date payload from a local calendar YYYY-MM-DD. */
export function envelopeDateValueFromYmd(
  ymd: string,
  timezone: string = signerLocalTimezone(),
): EnvelopeDateValue {
  const parts = String(ymd || '')
    .trim()
    .split('-')
    .map((p) => parseInt(p, 10));
  const y = parts[0];
  const m = parts[1];
  const d = parts[2];
  if (!y || !m || !d || y < 1000) {
    const now = new Date();
    return {
      iso: now.toISOString(),
      display: formatSignerShortDate(now, timezone),
      timezone,
    };
  }
  // Interpret as a local calendar date in the signer's timezone, not UTC midnight.
  const localDate = new Date(y, m - 1, d, 12, 0, 0, 0);
  return {
    iso: localDate.toISOString(),
    display: formatSignerShortDate(localDate, timezone),
    timezone,
  };
}

function ymdFromDate(d: Date): string {
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${mo}-${day}`;
}

/** Extract YYYY-MM-DD from an envelope date value for date inputs. */
export function ymdFromEnvelopeDateValue(v: unknown): string {
  if (typeof v === 'string') {
    const s = v.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) return ymdFromDate(d);
    return '';
  }
  if (!v || typeof v !== 'object') return '';
  const obj = v as { iso?: unknown; display?: unknown; text?: unknown };
  if (typeof obj.iso === 'string' && obj.iso.trim()) {
    const d = new Date(obj.iso);
    if (!Number.isNaN(d.getTime())) return ymdFromDate(d);
  }
  if (typeof obj.text === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.text.trim())) {
    return obj.text.trim();
  }
  if (typeof obj.display === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.display.trim())) {
    return obj.display.trim();
  }
  return '';
}

function isValidEnvelopeDateValue(v: unknown): v is EnvelopeDateValue {
  return (
    !!v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    typeof (v as EnvelopeDateValue).iso === 'string' &&
    !!(v as EnvelopeDateValue).iso.trim()
  );
}

/**
 * Coerce any UI/draft date shape into a backend-safe payload.
 * Returns null when the value should be omitted (server auto-fill).
 */
export function normalizeEnvelopeDateValue(
  raw: unknown,
  timezone: string = signerLocalTimezone(),
): EnvelopeDateValue | null {
  if (raw == null || raw === '') return null;

  if (isValidEnvelopeDateValue(raw)) {
    const iso = raw.iso.trim();
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    return {
      iso,
      display:
        typeof raw.display === 'string' && raw.display.trim()
          ? raw.display
          : formatSignerShortDate(d, timezone),
      timezone:
        typeof raw.timezone === 'string' && raw.timezone.trim()
          ? raw.timezone
          : timezone,
    };
  }

  if (typeof raw === 'string') {
    const s = raw.trim();
    if (!s) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return envelopeDateValueFromYmd(s, timezone);
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return null;
    return {
      iso: d.toISOString(),
      display: formatSignerShortDate(d, timezone),
      timezone,
    };
  }

  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as { text?: unknown; display?: unknown; value?: unknown };
    for (const key of ['text', 'display', 'value'] as const) {
      const candidate = obj[key];
      if (typeof candidate === 'string' && candidate.trim()) {
        return normalizeEnvelopeDateValue(candidate.trim(), timezone);
      }
    }
  }

  return null;
}

/**
 * Shape one signer field value for API submit/autosave.
 * - signature/initials: ensure ``{ image }``
 * - date: ensure ``{ iso, display, timezone }`` or drop (auto-fill)
 * - checkbox: prefer ``{ checked }`` when a bare boolean is stored
 * Returns ``{ omit: true }`` when the key should not be sent.
 */
export function shapeEnvelopeFieldValueForApi(
  fieldType: string | undefined | null,
  raw: unknown,
  timezone: string = signerLocalTimezone(),
): { value: unknown; omit?: false } | { omit: true } {
  const ft = String(fieldType || '').toLowerCase();
  if (ft === 'signature' || ft === 'initials') {
    if (typeof raw === 'string' && raw.trim()) return { value: { image: raw } };
    if (raw && typeof raw === 'object' && !Array.isArray(raw) && typeof (raw as { image?: unknown }).image === 'string') {
      return { value: raw };
    }
    return { value: raw };
  }
  if (ft === 'date' || ft === 'datetime') {
    const normalized = normalizeEnvelopeDateValue(raw, timezone);
    if (!normalized) return { omit: true };
    return { value: normalized };
  }
  if (ft === 'checkbox') {
    if (typeof raw === 'boolean') return { value: { checked: raw } };
    if (raw && typeof raw === 'object' && !Array.isArray(raw) && 'checked' in raw) {
      return { value: { checked: Boolean((raw as { checked?: unknown }).checked) } };
    }
    return { value: raw };
  }
  return { value: raw };
}
