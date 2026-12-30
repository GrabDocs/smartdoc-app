export interface CountryPhoneOption {
  code: string;
  name: string;
  flag: string;
}

/** Common countries for a global app — US listed first as default. */
export const COUNTRY_PHONE_OPTIONS: CountryPhoneOption[] = [
  { code: '+1', name: 'United States', flag: '🇺🇸' },
  { code: '+1', name: 'Canada', flag: '🇨🇦' },
  { code: '+61', name: 'Australia', flag: '🇦🇺' },
  { code: '+43', name: 'Austria', flag: '🇦🇹' },
  { code: '+32', name: 'Belgium', flag: '🇧🇪' },
  { code: '+55', name: 'Brazil', flag: '🇧🇷' },
  { code: '+86', name: 'China', flag: '🇨🇳' },
  { code: '+45', name: 'Denmark', flag: '🇩🇰' },
  { code: '+20', name: 'Egypt', flag: '🇪🇬' },
  { code: '+358', name: 'Finland', flag: '🇫🇮' },
  { code: '+33', name: 'France', flag: '🇫🇷' },
  { code: '+49', name: 'Germany', flag: '🇩🇪' },
  { code: '+233', name: 'Ghana', flag: '🇬🇭' },
  { code: '+91', name: 'India', flag: '🇮🇳' },
  { code: '+62', name: 'Indonesia', flag: '🇮🇩' },
  { code: '+353', name: 'Ireland', flag: '🇮🇪' },
  { code: '+39', name: 'Italy', flag: '🇮🇹' },
  { code: '+81', name: 'Japan', flag: '🇯🇵' },
  { code: '+254', name: 'Kenya', flag: '🇰🇪' },
  { code: '+52', name: 'Mexico', flag: '🇲🇽' },
  { code: '+31', name: 'Netherlands', flag: '🇳🇱' },
  { code: '+64', name: 'New Zealand', flag: '🇳🇿' },
  { code: '+234', name: 'Nigeria', flag: '🇳🇬' },
  { code: '+47', name: 'Norway', flag: '🇳🇴' },
  { code: '+92', name: 'Pakistan', flag: '🇵🇰' },
  { code: '+63', name: 'Philippines', flag: '🇵🇭' },
  { code: '+48', name: 'Poland', flag: '🇵🇱' },
  { code: '+351', name: 'Portugal', flag: '🇵🇹' },
  { code: '+966', name: 'Saudi Arabia', flag: '🇸🇦' },
  { code: '+65', name: 'Singapore', flag: '🇸🇬' },
  { code: '+27', name: 'South Africa', flag: '🇿🇦' },
  { code: '+82', name: 'South Korea', flag: '🇰🇷' },
  { code: '+34', name: 'Spain', flag: '🇪🇸' },
  { code: '+46', name: 'Sweden', flag: '🇸🇪' },
  { code: '+41', name: 'Switzerland', flag: '🇨🇭' },
  { code: '+90', name: 'Turkey', flag: '🇹🇷' },
  { code: '+971', name: 'United Arab Emirates', flag: '🇦🇪' },
  { code: '+44', name: 'United Kingdom', flag: '🇬🇧' },
];

const UNIQUE_COUNTRY_CODES = Array.from(new Set(COUNTRY_PHONE_OPTIONS.map((c) => c.code))).sort(
  (a, b) => b.length - a.length,
);

export function parsePhoneNumber(value: string): { countryCode: string; nationalDigits: string } {
  const trimmed = (value || '').trim();
  if (!trimmed) return { countryCode: '+1', nationalDigits: '' };

  if (trimmed.startsWith('+')) {
    for (const code of UNIQUE_COUNTRY_CODES) {
      if (trimmed.startsWith(code)) {
        const nationalDigits = trimmed.slice(code.length).replace(/\D/g, '');
        return { countryCode: code, nationalDigits };
      }
    }
  }

  const digitsOnly = trimmed.replace(/\D/g, '');
  if (digitsOnly.startsWith('1') && digitsOnly.length === 11) {
    return { countryCode: '+1', nationalDigits: digitsOnly.slice(1) };
  }

  return { countryCode: '+1', nationalDigits: digitsOnly };
}

export function buildPhoneNumber(countryCode: string, nationalDigits: string): string {
  const digits = nationalDigits.replace(/\D/g, '');
  if (!digits) return '';
  return `${countryCode}${digits}`;
}

export function formatNationalDisplay(countryCode: string, nationalDigits: string): string {
  const digits = nationalDigits.replace(/\D/g, '');
  if (!digits) return '';

  if (countryCode === '+1') {
    if (digits.length <= 3) return digits;
    if (digits.length <= 6) return `${digits.slice(0, 3)} ${digits.slice(3)}`;
    return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 10)}`;
  }

  if (digits.length <= 4) return digits;
  if (digits.length <= 7) return `${digits.slice(0, 3)} ${digits.slice(3)}`;
  if (digits.length <= 10) return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
  return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 10)} ${digits.slice(10)}`;
}

/** Mask a phone number for display, keeping the last 4 digits (same format as Settings). */
export function maskPhoneNumber(value?: string | null): string {
  const raw = String(value ?? '').trim();
  if (!raw || raw.includes('*')) return raw;
  const digits = raw.replace(/\D/g, '');
  if (!digits) return raw;
  if (digits.length < 4) return '***';
  return `***-***-${digits.slice(-4)}`;
}

/** Mask E.164-style phone numbers embedded in a sentence. */
export function maskPhonesInText(text?: string | null): string {
  return String(text ?? '').replace(
    /\+(?:1[\s.-]?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}|\d{8,15})(?!\d)/g,
    (match) => maskPhoneNumber(match),
  );
}

const DIGIT_WORDS: Record<string, string> = {
  zero: '0', oh: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9',
};
const SPOKEN_DIGIT = `(?:${Object.keys(DIGIT_WORDS).join('|')})\\b`;
const WRITTEN_PHONE = '\\d{3}, ?\\d{3}, ?\\d{4}|(?:\\+ ?)?\\(?\\d(?:[ \\t.()\\-]{0,2}\\d){6,18}';
const TRANSCRIPT_PHONE_SOURCE = `\\b${SPOKEN_DIGIT}(?:[ \\t,.\\-]*${SPOKEN_DIGIT}){6,18}|${WRITTEN_PHONE}`;

/** Replace phone numbers in free text or a transcript, including spoken digits and local formats. */
export function mapTranscriptPhones<T>(
  text: string | null | undefined,
  render: (phone: string, index: number) => T | string,
): Array<T | string> {
  const source = String(text ?? '');
  const out: Array<T | string> = [];
  const pattern = new RegExp(TRANSCRIPT_PHONE_SOURCE, 'gi');
  let kept = 0;
  let match = pattern.exec(source);
  while (match) {
    const start = match.index;
    const before = source.charAt(start - 1);
    const raw = match[0];
    const spoken = /^[a-z]/i.test(raw);
    const digits = spoken
      ? (raw.toLowerCase().match(/[a-z]+/g) || []).map((word) => DIGIT_WORDS[word] || '').join('')
      : raw.replace(/\D/g, '');
    const end = start + raw.length;
    const after = source.charAt(end);
    const isDate = /^\(?\d{4}-\d{2}-\d{2}/.test(raw) || /^\(?\d{1,2}[-.]\d{1,2}[-.]\d{4}/.test(raw);
    const embedded = /[\w$@]/.test(before) || /[\w@]/.test(after);
    const longEnough = spoken || digits.length >= 10 || (raw.startsWith('+') && digits.length >= 8)
      || /^\d{3}[-.]\d{4}$/.test(raw);
    if (!isDate && !embedded && longEnough) {
      const phone = spoken ? digits : raw.trim();
      if (start > kept) out.push(source.slice(kept, start));
      out.push(render(phone, out.length));
      kept = end;
    } else if (isDate) {
      pattern.lastIndex = start + 10;
      match = pattern.exec(source);
      continue;
    }
    match = pattern.exec(source);
  }
  if (kept < source.length) out.push(source.slice(kept));
  return out;
}

export function maskTranscriptPhones(text?: string | null): string {
  return mapTranscriptPhones(text, (phone) => maskPhoneNumber(phone)).join('');
}

export function isValidPhoneNumber(value: string, minNationalDigits = 7): boolean {
  const full = value.trim();
  if (/^\+[1-9]\d{7,14}$/.test(full)) return true;
  const { nationalDigits } = parsePhoneNumber(value);
  return nationalDigits.replace(/\D/g, '').length >= minNationalDigits;
}
