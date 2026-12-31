import * as FileSystem from 'expo-file-system/legacy';
import {
  headerValue,
  mobileViewKind,
  signedViewReturnedLoginPage,
  withoutPreviewWait,
  type MobileViewKind,
} from './mobileFileViewContent';
import { parseMobileFileViewErrorPayload, type MobileViewErrorInput } from './mobileFileViewError';

const LOAD_TIMEOUT_MS = 90_000;
const ERROR_BODY_TIMEOUT_MS = 15_000;
export const TEXT_VIEW_MAX_CHARS = 200_000;

export type LoadedMobileView =
  | { ok: true; kind: MobileViewKind; uri: string; mime: string }
  | { ok: false; error: MobileViewErrorInput };

export function discardMobileView(uri: string | null | undefined): void {
  if (uri) void FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
}

async function readHead(uri: string, length: number): Promise<string> {
  try {
    const b64 = await FileSystem.readAsStringAsync(uri, {
      encoding: FileSystem.EncodingType.Base64,
      length,
      position: 0,
    });
    return atob(b64);
  } catch {
    return '';
  }
}

/** Read the reason behind a failed /view response. */
export async function fetchMobileViewError(
  url: string,
  headers: Record<string, string>,
  status: number,
): Promise<MobileViewErrorInput | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ERROR_BODY_TIMEOUT_MS);
  try {
    const res = await fetch(withoutPreviewWait(url), { headers: { ...headers, Accept: 'application/json' }, signal: controller.signal });
    if (res.ok) {
      controller.abort();
      return null;
    }
    return { ...parseMobileFileViewErrorPayload(await res.text()), status: res.status || status };
  } catch {
    return { status };
  } finally {
    clearTimeout(timer);
  }
}

/** Download /view once so both the content type and any error reason are known. */
export async function loadMobileView(
  url: string,
  headers: Record<string, string>,
  filename: string | null,
): Promise<LoadedMobileView> {
  const dir = FileSystem.cacheDirectory;
  if (!dir) return { ok: false, error: {} };
  const uri = `${dir}grabdocs_view_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.pdf`;
  const task = FileSystem.createDownloadResumable(url, uri, { headers });
  const timer = setTimeout(() => {
    void task.cancelAsync().catch(() => {});
  }, LOAD_TIMEOUT_MS);
  try {
    const res = await task.downloadAsync();
    if (!res) {
      discardMobileView(uri);
      return { ok: false, error: {} };
    }
    const mime = headerValue(res.headers, 'content-type') || res.mimeType || '';
    if (res.status < 200 || res.status >= 300) {
      const body = await FileSystem.readAsStringAsync(res.uri).catch(() => '');
      discardMobileView(uri);
      return { ok: false, error: { ...parseMobileFileViewErrorPayload(body), status: res.status } };
    }
    const head = await readHead(res.uri, 64);
    if (signedViewReturnedLoginPage(url, mime, head, filename)) {
      discardMobileView(uri);
      return { ok: false, error: { status: 401, errorCode: 'INVALID_OR_EXPIRED' } };
    }
    return { ok: true, kind: mobileViewKind(mime, head, filename), uri: res.uri, mime };
  } catch {
    discardMobileView(uri);
    return { ok: false, error: {} };
  } finally {
    clearTimeout(timer);
  }
}

export async function readMobileViewText(uri: string): Promise<string> {
  const text = await FileSystem.readAsStringAsync(uri);
  return text.length > TEXT_VIEW_MAX_CHARS
    ? `${text.slice(0, TEXT_VIEW_MAX_CHARS)}\n\n[… preview truncated …]`
    : text;
}

export function readMobileViewHtml(uri: string): Promise<string> {
  return FileSystem.readAsStringAsync(uri);
}

export function readMobileViewBase64(uri: string): Promise<string> {
  return FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
}
