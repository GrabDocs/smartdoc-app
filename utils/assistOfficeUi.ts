/** Shared Office Assistant mobile display helpers. */

export function formatAssistWhen(iso?: string | null): string {
  if (!iso) return '';
  const normalized = String(iso).replace(/(\.\d{3})\d+/, '$1');
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function officeOutcomeLabel(outcome?: string | null): string {
  const value = String(outcome || '').trim();
  if (!value) return '';
  return value.replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function officeCallMediaLabel(call: {
  has_transcript?: boolean;
  recording_status?: string | null;
}): string {
  const recording = String(call?.recording_status || '');
  if (call?.has_transcript && (recording === 'ready' || recording === 'stored')) return 'Recorded';
  if (call?.has_transcript) return 'Transcript';
  if (recording === 'ready' || recording === 'stored') return 'Recorded';
  if (['pending', 'starting', 'recording', 'voicemail'].includes(recording)) return 'Saving recording';
  return 'Not recorded';
}

export function officeApiStatus(error: unknown): number | null {
  const status = (error as { response?: { status?: number } })?.response?.status;
  return typeof status === 'number' ? status : null;
}

export function officeApiError(error: unknown): string {
  return String((error as { response?: { data?: { error?: string } } })?.response?.data?.error || '');
}

export function officeUnavailableMessage(
  status: number | null,
  kind: 'home' | 'call' | 'sms' | 'email' = 'home',
  apiError?: string,
): string {
  if (status === 403) {
    const detail = String(apiError || '').toLowerCase();
    if (detail.includes('not enabled') || detail.includes('not configured')) {
      return 'Office Assistant is not set up for this account.';
    }
    return 'Office Assistant logs are available to office admins.';
  }
  if (status === 404) {
    const detail = String(apiError || '').toLowerCase();
    if (detail.includes('not configured') || detail.includes('not enabled') || kind === 'home') {
      return 'Office Assistant is not set up for this account.';
    }
    if (kind === 'call') return 'Call not found.';
    if (kind === 'sms') return 'SMS thread not found.';
    if (kind === 'email') return 'Email thread not found.';
    return 'Office Assistant is not set up for this account.';
  }
  return "Couldn't load Office Assistant.";
}

export function readableEmailBody(body?: string | null): string {
  return String(body || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
