import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import { API_BASE_URL, STORAGE_KEYS } from '../constants/Config';
import { secureStorage } from './storage';

/**
 * Note images are stored as /api/v1/web/drafts/<id>/images/<imageId>.
 * The mobile WebView cannot send the Bearer token on <img> requests, so the
 * editor and print views load the bytes with the API client and show a local file.
 * Saves always write the canonical path back.
 */

const CANON_SRC = /\/api\/v1\/web\/drafts\/(\d+)\/images\/([A-Za-z0-9-]+)/i;
const FILE_SRC = /(?:^|\/)(\d+)_([A-Za-z0-9-]+)\.(?:png|jpe?g|gif|webp|img)(?:[?#].*)?$/i;
const IMAGE_TIMEOUT_MS = 10000;
const DOWNLOAD_LIMIT = 4;

const inflight = new Map<string, Promise<string | null>>();

export function noteImagesDirectory(): string | null {
  const root = FileSystem.cacheDirectory;
  if (!root) return null;
  return root.endsWith('/') ? `${root}note-images/` : `${root}/note-images/`;
}

/** WebView props so <img src="draft_image.ext"> can read the cache directory. */
export function noteImageWebViewProps(baseUrl: string | null): Record<string, unknown> {
  if (!baseUrl) return {};
  return {
    allowingReadAccessToURL: baseUrl,
    allowFileAccess: true,
    allowFileAccessFromFileURLs: true,
    allowUniversalAccessFromFileURLs: true,
  };
}

function attr(tag: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>]+))`, 'i');
  const match = tag.match(re);
  if (!match) return null;
  return match[1] ?? match[2] ?? match[3] ?? '';
}

function setAttr(tag: string, name: string, value: string): string {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s"'=<>]+)`, 'i');
  const encoded = `${name}="${value.replace(/"/g, '&quot;')}"`;
  if (re.test(tag)) return tag.replace(re, encoded);
  return tag.replace(/<img\b/i, `<img ${encoded}`);
}

type ImageRef = { draftId: number; imageId: string };

function refsInHtml(html: string, fallbackDraftId: number): ImageRef[] {
  const seen = new Set<string>();
  const refs: ImageRef[] = [];
  const tags = html.match(/<img\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const src = attr(tag, 'src') || '';
    const canon = src.match(CANON_SRC);
    const file = src.match(FILE_SRC);
    const imageId = attr(tag, 'data-image-id') || canon?.[2] || file?.[2] || '';
    const draftId = canon ? Number(canon[1]) : file ? Number(file[1]) : fallbackDraftId;
    if (!imageId || !draftId || draftId <= 0) continue;
    const key = `${draftId}/${imageId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    refs.push({ draftId, imageId });
  }
  return refs;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extFromMime(mime: string): string {
  const lower = mime.toLowerCase();
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  if (lower.includes('png')) return 'png';
  if (lower.includes('gif')) return 'gif';
  if (lower.includes('webp')) return 'webp';
  return 'img';
}

function mimeFromExt(fileName: string): string {
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'webp') return 'image/webp';
  return 'image/png';
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function downloadNoteImage(draftId: number, imageId: string): Promise<string | null> {
  const dir = noteImagesDirectory();
  if (!dir) return null;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  const existingName = new RegExp(`^${draftId}_${escapeRegExp(imageId)}\\.(?:png|jpe?g|gif|webp|img)$`, 'i');
  const existing = (await FileSystem.readDirectoryAsync(dir).catch(() => [] as string[])).find((name) =>
    existingName.test(name),
  );
  if (existing) {
    const info = await FileSystem.getInfoAsync(dir + existing);
    if (info.exists && !info.isDirectory && (info.size || 0) > 32) return existing;
  }

  const token = await secureStorage.getItem(STORAGE_KEYS.AUTH_TOKEN);
  const headers: Record<string, string> = { 'X-Platform': Platform.OS };
  if (token && token !== 'session_token') headers.Authorization = `Bearer ${token}`;
  const base = API_BASE_URL.replace(/\/$/, '');
  const url = `${base}/api/v1/web/drafts/${draftId}/images/${imageId}`;
  const temp = `${dir}${draftId}_${imageId}.download`;
  try {
    const result = await withTimeout(
      FileSystem.downloadAsync(url, temp, { headers }),
      IMAGE_TIMEOUT_MS,
    );
    const mime = String(result.headers?.['Content-Type'] || result.headers?.['content-type'] || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (result.status !== 200 || (mime && !mime.startsWith('image/') && mime !== 'application/octet-stream')) {
      await FileSystem.deleteAsync(temp, { idempotent: true });
      return null;
    }
    const fileName = `${draftId}_${imageId}.${extFromMime(mime || 'image/png')}`;
    const dest = dir + fileName;
    await FileSystem.deleteAsync(dest, { idempotent: true });
    await FileSystem.moveAsync({ from: temp, to: dest });
    return fileName;
  } catch {
    await FileSystem.deleteAsync(temp, { idempotent: true }).catch(() => undefined);
    return null;
  }
}

async function ensureOne(ref: ImageRef): Promise<string | null> {
  const key = `${ref.draftId}/${ref.imageId}`;
  const pending = inflight.get(key);
  if (pending) return pending;
  const job = downloadNoteImage(ref.draftId, ref.imageId).finally(() => inflight.delete(key));
  inflight.set(key, job);
  return job;
}

async function mapLimited<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await fn(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

/** Download note images and return imageId -> file name in the note-images cache. */
export async function ensureNoteImageFiles(
  html: string,
  fallbackDraftId: number,
): Promise<Record<string, string>> {
  const refs = refsInHtml(html, fallbackDraftId);
  if (!refs.length) return {};
  const files = await mapLimited(refs, DOWNLOAD_LIMIT, async (ref) => {
    const fileName = await ensureOne(ref);
    return fileName ? ([ref.imageId, fileName] as const) : null;
  });
  const map: Record<string, string> = {};
  for (const entry of files) {
    if (entry) map[entry[0]] = entry[1];
  }
  return map;
}

/** Point <img> tags at cached file names. Does not change data-image-id. */
export function applyNoteImageFiles(html: string, files: Record<string, string>): string {
  if (!html || !Object.keys(files).length) return html;
  return html.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = attr(tag, 'src') || '';
    const canon = src.match(CANON_SRC);
    const imageId = attr(tag, 'data-image-id') || canon?.[2] || '';
    const fileName = imageId ? files[imageId] : '';
    if (!fileName) return tag;
    return setAttr(tag, 'src', fileName);
  });
}

/** Inline cached images as data URLs so print / PDF does not need the network. */
export async function embedNoteImagesAsDataUrls(html: string, fallbackDraftId: number): Promise<string> {
  const files = await ensureNoteImageFiles(html, fallbackDraftId);
  const dir = noteImagesDirectory();
  if (!dir || !Object.keys(files).length) return html;
  const dataUrls: Record<string, string> = {};
  await mapLimited(Object.entries(files), DOWNLOAD_LIMIT, async ([imageId, fileName]) => {
    try {
      const b64 = await FileSystem.readAsStringAsync(dir + fileName, {
        encoding: FileSystem.EncodingType.Base64,
      });
      if (b64) dataUrls[imageId] = `data:${mimeFromExt(fileName)};base64,${b64}`;
    } catch {
      /* leave the canonical src; print shows a broken image */
    }
    return null;
  });
  if (!Object.keys(dataUrls).length) return html;
  return html.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = attr(tag, 'src') || '';
    const canon = src.match(CANON_SRC);
    const imageId = attr(tag, 'data-image-id') || canon?.[2] || '';
    const dataUrl = imageId ? dataUrls[imageId] : '';
    if (!dataUrl) return tag;
    return setAttr(tag, 'src', dataUrl);
  });
}

/**
 * Restore canonical image URLs before a save.
 * Display src may be a cache file name or a data URL; data-image-id is the source of truth.
 */
export function canonicalizeNoteImageHtml(html: string, draftId: number): string {
  if (!html || !/<img\b/i.test(html)) return html;
  return html.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = attr(tag, 'src') || '';
    const canon = src.match(CANON_SRC);
    const file = src.match(FILE_SRC);
    const imageId = attr(tag, 'data-image-id') || canon?.[2] || file?.[2] || '';
    if (!imageId) return tag;
    const ownerId = canon ? Number(canon[1]) : file ? Number(file[1]) : draftId;
    if (!ownerId || ownerId <= 0) return tag;
    let next = setAttr(tag, 'data-image-id', imageId);
    next = setAttr(next, 'src', `/api/v1/web/drafts/${ownerId}/images/${imageId}`);
    next = next.replace(/\sdata-tmp-image\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    return next;
  });
}

/** Small script that retargets image src in the live editor without replacing the document. */
export function noteImageSrcScript(files: Record<string, string>): string {
  return `(function(){var map=${JSON.stringify(files)};var imgs=document.querySelectorAll('#content img[data-image-id]');for(var i=0;i<imgs.length;i++){var id=imgs[i].getAttribute('data-image-id');if(map[id])imgs[i].setAttribute('src',map[id]);}})();true;`;
}
