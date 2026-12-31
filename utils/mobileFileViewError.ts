export type MobileFileViewError = {
  message: string;
  offerDownload: boolean;
  offerRetry: boolean;
  /** The server is still working on the file. */
  waiting: boolean;
};

export type MobileViewErrorInput = {
  status?: number;
  message?: string | null;
  scanStatus?: string | null;
  errorCode?: string | null;
  riskVerdict?: string | null;
  canDownload?: boolean | null;
  previewPending?: boolean;
  filename?: string | null;
  /** The file arrived but this device cannot show it, so retrying will not help. */
  unrenderable?: boolean;
};

const CONNECT_RETRYABLE = new Set(['provider_busy', 'provider_unreachable']);
const CONNECT_FINAL = new Set(['reconnect_required', 'provider_missing', 'out_of_sync_scope', 'unavailable']);

function trimmed(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function isSpreadsheetFile(filename?: string | null): boolean {
  return /\.(xlsx?|xlsm|ods)$/i.test(trimmed(filename));
}

/** Word and PowerPoint files, which the server converts before showing them. */
export function isConvertedPreviewFile(filename?: string | null, mime?: string | null): boolean {
  return (
    /\.(docx?|pptx?|odt|odp)$/i.test(trimmed(filename)) ||
    /msword|wordprocessing|powerpoint|presentation|opendocument\.(text|presentation)/i.test(trimmed(mime))
  );
}

function result(message: string, offerRetry: boolean, offerDownload: boolean, waiting = false): MobileFileViewError {
  return { message, offerDownload, offerRetry, waiting };
}

/** User-facing open error. Status is shown only after the person tries to open the file. */
export function describeMobileFileViewError(input: MobileViewErrorInput): MobileFileViewError {
  const status = input.status || 0;
  const server = trimmed(input.message);
  const rawCode = trimmed(input.errorCode);
  const code = rawCode.toUpperCase();
  const scan = trimmed(input.scanStatus).toLowerCase();
  const risk = trimmed(input.riskVerdict).toLowerCase();

  if (input.unrenderable) {
    return result(
      isSpreadsheetFile(input.filename)
        ? 'Spreadsheets cannot be previewed here. Download the file to open it.'
        : 'Preview is not available for this file. Please download it instead.',
      false,
      true,
    );
  }
  if (status === 423 || status === 202 || scan === 'checking' || risk === 'unscanned') {
    return result(server || 'File uploaded. Security check in progress.', true, false, true);
  }
  if (scan === 'blocked' || risk === 'dangerous') {
    return result(server || 'This file was blocked because it may be harmful.', false, false);
  }
  if (CONNECT_RETRYABLE.has(rawCode) || CONNECT_FINAL.has(rawCode)) {
    return result(server || 'This file is unavailable. Please contact the owner.', CONNECT_RETRYABLE.has(rawCode), false);
  }
  if (status === 401) {
    return result(code === 'INVALID_OR_EXPIRED' && server ? server : 'Please sign in again to view this file.', false, false);
  }
  if (status === 403 || risk) {
    // Older servers omit can_download but still allow these two cases.
    const downloadable =
      input.canDownload ??
      (risk === 'suspicious' || /safe preview is not available|cannot be previewed/i.test(server));
    if (downloadable) {
      return result('A safe preview is not available for this file. You can still download it.', false, true);
    }
    const generic = !server || /^(access denied|unauthorized|forbidden)$/i.test(server);
    return result(generic ? 'This file cannot be opened.' : server, false, false);
  }
  if (status === 404 || status === 410) {
    return result('This file is missing. It may have been deleted, or you may no longer have access.', false, false);
  }
  if (input.previewPending) {
    return result(
      server || 'This preview is still being prepared. Try again in a moment, or download the file.',
      true,
      true,
      true,
    );
  }
  if (status === 422 || code === 'PREVIEW_UNAVAILABLE') {
    if (isSpreadsheetFile(input.filename)) {
      return result('Spreadsheets cannot be previewed here. Download the file to open it.', false, true);
    }
    return result(server || 'Preview is not available for this file. Please download it instead.', true, true);
  }
  return result('Could not load this file. Try again, or download it.', true, true);
}

/** Parse a /view JSON error body, including when a WebView renders it as text. */
export function parseMobileFileViewErrorPayload(raw: string): MobileViewErrorInput | null {
  const text = (raw || '').trim();
  if (!text.startsWith('{')) return null;
  try {
    const body = JSON.parse(text) as Record<string, unknown>;
    if (!body || typeof body !== 'object') return null;
    const failed = body.success === false || Boolean(body.error) || Boolean(body.error_code) || Boolean(body.scan_status);
    if (!failed) return null;
    const parsed: MobileViewErrorInput = {
      message: trimmed(body.message) || trimmed(body.error) || null,
      scanStatus: trimmed(body.scan_status) || null,
      errorCode: trimmed(body.error_code) || null,
    };
    if (trimmed(body.risk_verdict)) parsed.riskVerdict = trimmed(body.risk_verdict);
    if (typeof body.can_download === 'boolean') parsed.canDownload = body.can_download;
    if (body.preview_pending === true) parsed.previewPending = true;
    return parsed;
  } catch {
    return null;
  }
}

export function mobileDownloadFailureMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : '';
  const status = Number(raw.match(/HTTP\s+(\d{3})/i)?.[1] || 0);
  if (status === 423) return describeMobileFileViewError({ status }).message;
  if (status === 403) return 'This file cannot be downloaded.';
  if (status === 404) return describeMobileFileViewError({ status }).message;
  if (status) return 'Could not download this file. Try again.';
  return raw.trim() || 'Could not download this file.';
}
