import * as FileSystem from 'expo-file-system/legacy';
import { API_BASE_URL, STORAGE_KEYS } from '../constants/Config';
import { errorLogger } from '../services/errorLogger';
import { secureStorage } from './storage';

const inflightDownloads = new Map<string, Promise<string | null>>();

export async function getAuthToken(): Promise<string | null> {
  try {
    return await secureStorage.getItem(STORAGE_KEYS.AUTH_TOKEN);
  } catch {
    return null;
  }
}

export function getAudioCachePath(assetId?: string, url?: string, ext = 'm4a'): string {
  const dir = FileSystem.cacheDirectory || FileSystem.documentDirectory || '';
  const key = assetId || (url ? 'url_' + String(url.split('').reduce((a: number, b: string) => ((a << 5) - a) + b.charCodeAt(0), 0) % 1e9) : 'audio');
  const safe = key.replace(/[^a-zA-Z0-9-_]/g, '_').slice(0, 80);
  const suffix = (ext || 'm4a').replace(/[^a-z0-9]/g, '') || 'm4a';
  return `${dir}meeting_audio_${safe}.${suffix}`;
}

const AUDIO_CACHE_EXTS = ['m4a', 'wav', 'mp3', 'mp4', 'aac'] as const;

export function isAssistAudioUrl(url?: string | null): boolean {
  const value = String(url || '');
  return value.includes('/api/v1/assist/') && value.includes('/audio');
}

export function audioExtensionFromMagic(bytes: Uint8Array | number[]): string | null {
  if (!bytes || bytes.length < 12) return null;
  const b = Array.from(bytes);
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x41 && b[10] === 0x56 && b[11] === 0x45) {
    return 'wav';
  }
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return 'mp3';
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return 'mp3';
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return 'm4a';
  return null;
}

async function readMagic(path: string): Promise<string | null> {
  try {
    const b64 = await FileSystem.readAsStringAsync(fileUri(path), {
      encoding: FileSystem.EncodingType.Base64,
      length: 16,
      position: 0,
    });
    const bin = atob(b64);
    const bytes = Array.from(bin, (ch) => ch.charCodeAt(0));
    return audioExtensionFromMagic(bytes);
  } catch {
    return null;
  }
}

export async function cachedAssistAudioUri(assetId?: string, url?: string): Promise<string | null> {
  for (const ext of AUDIO_CACHE_EXTS) {
    const path = getAudioCachePath(assetId, url, ext);
    const uri = await cachedFileUri(path, 200);
    if (!uri) continue;
    const magic = await readMagic(path);
    if (magic) return uri;
    await FileSystem.deleteAsync(path, { idempotent: true }).catch(() => {});
  }
  return null;
}

export function getVideoCachePath(assetId?: string, url?: string): string {
  const dir = FileSystem.cacheDirectory || FileSystem.documentDirectory || '';
  const key = assetId || (url ? 'url_' + String(url.split('').reduce((a: number, b: string) => ((a << 5) - a) + b.charCodeAt(0), 0) % 1e9) : 'video');
  const safe = key.replace(/[^a-zA-Z0-9-_]/g, '_').slice(0, 80);
  return `${dir}meeting_video_${safe}.mp4`;
}

export function fileUri(path: string): string {
  return path.startsWith('file://') ? path : `file://${path}`;
}

export async function cachedFileUri(path: string, minBytes = 1): Promise<string | null> {
  try {
    const cached = await FileSystem.getInfoAsync(path);
    if (cached.exists && (cached.size ?? 0) >= minBytes) return fileUri(path);
  } catch {
    /* fall through */
  }
  return null;
}

/** Skip tiny error bodies and WebM files saved as .mp4 during failed downloads. */
export async function cachedVideoUri(path: string): Promise<string | null> {
  const uri = await cachedFileUri(path, 200_000);
  if (!uri) return null;
  if (await isProbablyPlayableMp4(path)) return uri;
  await FileSystem.deleteAsync(path, { idempotent: true }).catch(() => {});
  return null;
}

export async function isProbablyPlayableMp4(path: string): Promise<boolean> {
  try {
    const b64 = await FileSystem.readAsStringAsync(fileUri(path), {
      encoding: FileSystem.EncodingType.Base64,
      length: 16,
      position: 0,
    });
    const bin = atob(b64);
    if (bin.length < 12) return false;
    if (bin.charCodeAt(0) === 0x1a && bin.charCodeAt(1) === 0x45) return false;
    return bin.slice(4, 8) === 'ftyp';
  } catch {
    return false;
  }
}

/** Replace or add a playback token. Assist recordings need a fresh JWT after the short-lived URL token expires. */
export function withAssistPlaybackToken(url: string, token: string | null): string {
  if (!token) return url;
  const stripped = url
    .replace(/([?&])token=[^&]*/gi, '$1')
    .replace(/[?&]$/, '')
    .replace(/\?&/, '?')
    .replace(/&&+/g, '&');
  return `${stripped}${stripped.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
}

/** Same URL rules as meeting-details playVideoWithCache / playAudioWithCache. */
export function withPlaybackAuthUrl(url: string, token: string | null, asStreamMp4: boolean): string {
  let finalUrl = url;
  if (token && !finalUrl.includes('token=')) {
    finalUrl += `${finalUrl.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
  }
  if (asStreamMp4 && finalUrl.includes('/recording/') && finalUrl.includes('/stream') && !finalUrl.includes('format=mp4')) {
    finalUrl += finalUrl.includes('?') ? '&format=mp4' : '?format=mp4';
  }
  return finalUrl;
}

/** iOS AVPlayer cannot play raw WebM from files.grabdocs.com. Use /stream?format=mp4 instead. */
export function isRawUnplayableRecordingUrl(url?: string | null): boolean {
  if (!url) return false;
  const bare = url.split('?')[0].toLowerCase();
  if (bare.endsWith('.webm')) return true;
  return url.includes('files.grabdocs.com') && !url.includes('/stream') && !url.includes('/download');
}

/** CallRecording.id only — never treat VideoCall ids like recording_1021 as a recording row. */
export function extractCallRecordingId(source: {
  recordingDbId?: unknown;
  dbId?: unknown;
  id?: unknown;
  url?: string | null;
}): number | null {
  const fromDb = Number(source.recordingDbId);
  if (Number.isFinite(fromDb) && fromDb > 0) return fromDb;
  const id = String(source.id || '');
  const callRec = id.match(/call_recording[_-](\d+)/i);
  if (callRec) {
    const n = parseInt(callRec[1], 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  const dbId = Number(source.dbId);
  if (id.startsWith('call_recording_') && Number.isFinite(dbId) && dbId > 0) return dbId;
  if (!source.url) return null;
  const streamMatch = source.url.match(/\/recording\/(\d+)\/(?:stream|download)/i);
  if (!streamMatch) return null;
  const n = parseInt(streamMatch[1], 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function recordingApiStreamUrl(recordingId: number, token: string | null): string {
  const qs = token ? `?token=${encodeURIComponent(token)}&format=mp4` : '?format=mp4';
  return `${API_BASE_URL}/api/v1/video/recording/${recordingId}/stream${qs}`;
}

export async function prepareVideoPlayback(videoUrl: string, assetId?: string) {
  const token = await getAuthToken();
  const recId = extractCallRecordingId({ id: assetId, url: videoUrl });
  const finalUrl =
    recId != null
      ? recordingApiStreamUrl(recId, token)
      : isRawUnplayableRecordingUrl(videoUrl)
        ? ''
        : withPlaybackAuthUrl(videoUrl, token, true);
  if (!finalUrl) {
    throw new Error('This recording needs to be converted before it can play on this device.');
  }
  const cachePath = getVideoCachePath(assetId, finalUrl);
  const cachedUri = await cachedVideoUri(cachePath);
  return {
    token,
    finalUrl,
    cachePath,
    uriToPlay: cachedUri || finalUrl,
    isPlayingFromCache: !!cachedUri,
  };
}

export async function prepareAudioPlayback(audioUrl: string, assetId?: string) {
  const token = await getAuthToken();
  const finalUrl = isAssistAudioUrl(audioUrl)
    ? withAssistPlaybackToken(audioUrl, token)
    : withPlaybackAuthUrl(audioUrl, token, false);
  if (isAssistAudioUrl(audioUrl)) {
    const cachedUri = await cachedAssistAudioUri(assetId, audioUrl);
    return { token, finalUrl, cachePath: getAudioCachePath(assetId, audioUrl, 'wav'), cachedUri };
  }
  const cachePath = getAudioCachePath(assetId, audioUrl);
  const cachedUri = await cachedFileUri(cachePath);
  return { token, finalUrl, cachePath, cachedUri };
}

/** Download an Assist recording to a correctly typed cache file before iOS playback. */
export function startAssistAudioCacheDownload(args: {
  downloadUrl: string;
  assetId?: string;
  sourceUrl: string;
}): Promise<string | null> {
  const key = downloadKey('assist-audio', args.sourceUrl);
  const existing = inflightDownloads.get(key);
  if (existing) return existing;
  const tempPath = getAudioCachePath(args.assetId, args.sourceUrl, 'bin');
  const pending = (async () => {
    try {
      const cached = await cachedAssistAudioUri(args.assetId, args.sourceUrl);
      if (cached) return cached;
      const result = await FileSystem.downloadAsync(args.downloadUrl, tempPath);
      if (!result || result.status < 200 || result.status >= 300) {
        await FileSystem.deleteAsync(tempPath, { idempotent: true }).catch(() => {});
        return null;
      }
      const ext = await readMagic(tempPath);
      if (!ext) {
        await FileSystem.deleteAsync(tempPath, { idempotent: true }).catch(() => {});
        return null;
      }
      const dest = getAudioCachePath(args.assetId, args.sourceUrl, ext);
      if (dest !== tempPath) {
        await FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => {});
        await FileSystem.moveAsync({ from: tempPath, to: dest });
      }
      return cachedFileUri(dest, 200);
    } catch {
      await FileSystem.deleteAsync(tempPath, { idempotent: true }).catch(() => {});
      return null;
    }
  })().finally(() => {
    if (inflightDownloads.get(key) === pending) inflightDownloads.delete(key);
  });
  inflightDownloads.set(key, pending);
  return pending;
}

function downloadKey(kind: string, url: string): string {
  const id = url.match(/\/recording\/(\d+)\//)?.[1];
  return `${kind}:${id || url.split('?')[0]}`;
}

export function recordingDownloadUrl(recordingUrl: string, token: string | null, kind: 'video' | 'audio'): string | null {
  const recordingId = recordingUrl.match(/\/recording\/(\d+)\//)?.[1];
  if (!recordingId) return null;
  const base = `${API_BASE_URL}/api/v1/video/recording/${recordingId}/download`;
  if (kind === 'video') {
    return token ? `${base}?token=${encodeURIComponent(token)}&format=mp4` : `${base}?format=mp4`;
  }
  return token ? `${base}?token=${encodeURIComponent(token)}` : base;
}

/** Cache the mobile stream (MP4) so iOS can play a complete file. One in-flight fetch per recording. */
export function startStreamFileDownload(streamUrl: string, cachePath: string): Promise<string | null> {
  const key = downloadKey('video-stream', streamUrl);
  const existing = inflightDownloads.get(key);
  if (existing) return existing;
  const pending = FileSystem.downloadAsync(streamUrl, cachePath)
    .then(() => cachedVideoUri(cachePath))
    .catch(() => null)
    .finally(() => {
      if (inflightDownloads.get(key) === pending) inflightDownloads.delete(key);
    });
  inflightDownloads.set(key, pending);
  return pending;
}

/** One in-flight cache download per recording. Same endpoints as the old tile player. */
export function startRecordingCacheDownload(args: {
  recordingUrl: string;
  token: string | null;
  cachePath: string;
  kind: 'video' | 'audio';
}): Promise<string | null> {
  const key = downloadKey(args.kind, args.recordingUrl);
  const existing = inflightDownloads.get(key);
  if (existing) return existing;
  const downloadUrl = recordingDownloadUrl(args.recordingUrl, args.token, args.kind);
  if (!downloadUrl) return Promise.resolve(null);
  const pending = FileSystem.downloadAsync(downloadUrl, args.cachePath)
    .then(() => cachedFileUri(args.cachePath))
    .catch(() => null)
    .finally(() => {
      if (inflightDownloads.get(key) === pending) inflightDownloads.delete(key);
    });
  inflightDownloads.set(key, pending);
  return pending;
}

export function redactPlaybackUrl(url?: string | null): string | undefined {
  if (!url) return undefined;
  return url.replace(/([?&]token=)[^&]*/gi, '$1[redacted]');
}

export function playbackErrorMessage(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object') {
    const obj = error as { error?: { message?: string; code?: string; domain?: string }; message?: string };
    const nested = obj.error?.message || obj.message;
    if (nested) {
      const code = obj.error?.code || obj.error?.domain;
      return code ? `${nested} (${code})` : nested;
    }
  }
  if (error instanceof Error) return error.message;
  return String(error || 'Unable to play this recording.');
}

export function logRecordingPlaybackError(
  error: unknown,
  options: {
    kind: 'video' | 'audio';
    screenName: string;
    userAction: string;
    url?: string | null;
    assetId?: string;
    extra?: Record<string, unknown>;
  }
): void {
  const message = playbackErrorMessage(error);
  const recordingId = options.url?.match(/\/recording\/(\d+)\//)?.[1];
  void errorLogger.logError(message, {
    severity: 'error',
    screenName: options.screenName,
    userAction: options.userAction,
    errorType: 'MeetingRecordingPlayback',
    url: redactPlaybackUrl(options.url),
    metadata: {
      kind: options.kind,
      assetId: options.assetId,
      recordingId: recordingId || null,
      ...(options.extra || {}),
    },
  });
}
