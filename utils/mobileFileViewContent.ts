/** Pure helpers for showing a downloaded file in the mobile viewer. */

export type MobileViewKind = 'pdf' | 'image' | 'text' | 'html' | 'media' | 'other';

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp)$/i;
const TEXT_EXT = /\.(txt|md|csv|tsv|json|log|xml|yaml|yml)$/i;
const MEDIA_EXT = /\.(mp3|wav|m4a|aac|ogg|flac|mp4|mov|webm|m4v)$/i;

export function isMediaFile(filename?: string | null, mime?: string | null): boolean {
  return MEDIA_EXT.test((filename || '').trim()) || /^(audio|video)\//i.test(mime || '');
}

export function withShortPreviewWait(url: string): string {
  const hashAt = url.indexOf('#');
  const base = hashAt >= 0 ? url.slice(0, hashAt) : url;
  const hash = hashAt >= 0 ? url.slice(hashAt) : '';
  return `${base}${base.includes('?') ? '&' : '?'}preview_wait=short${hash}`;
}

/** Ask for the outcome of a request that already waited, without waiting again. */
export function withoutPreviewWait(url: string): string {
  return url.replace(/([?&]preview_wait=)short(?=&|#|$)/, '$1none');
}

const SIGNED_VIEW_PATH = /^https?:\/\/[^/?#]+\/api\/v1\/(?:web|mobile)\/files\/(\d+)\/(?:view\/?(?=\?)|v\/([^/?#]+))/i;

function decodeBase64Url(value: string): string | null {
  try {
    const b64 = value.replace(/-/g, '+').replace(/_/g, '/');
    return atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  } catch {
    return null;
  }
}

/** Expiry of a signed GrabDocs view link for this file. Null when the URL is not one. */
export function signedViewLink(url: string | null | undefined, fileId: number): { expiresAt: number } | null {
  const match = fileId ? SIGNED_VIEW_PATH.exec(url || '') : null;
  if (!match) return null;
  if (Number(match[1]) !== Number(fileId)) return null;
  if (match[2]) {
    const parts = (decodeBase64Url(match[2]) || '').split('|');
    // An unreadable token is rejected by the server anyway.
    return { expiresAt: parts.length === 3 ? Number(parts[1]) * 1000 || 0 : 0 };
  }
  const query = (url || '').split('#')[0].split('?')[1] || '';
  const exp = /(?:^|&)exp=(\d+)/.exec(query);
  if (!exp || !/(?:^|&)sig=/.test(query) || !/(?:^|&)uid=/.test(query)) return null;
  return { expiresAt: Number(exp[1]) * 1000 };
}

export function isExpiredSignedViewLink(url: string | null | undefined, fileId: number, now = Date.now()): boolean {
  const link = signedViewLink(url, fileId);
  return !!link && link.expiresAt - 5000 <= now;
}

/** Expired signed /view links redirect to the web login page, which Android then treats as the file. */
export function signedViewReturnedLoginPage(
  url: string,
  mime: string,
  head: string,
  filename?: string | null,
): boolean {
  if (!/\/api\/v1\/(?:web|mobile)\/files\/\d+\/(?:v\/|view(?:\?|$))/i.test(url.split('#')[0])) return false;
  if (/\.html?$/i.test((filename || '').trim())) return false;
  const start = (head || '').trimStart().slice(0, 32).toLowerCase();
  return /text\/html/i.test(mime || '') || start.startsWith('<!doctype') || start.startsWith('<html');
}

export function headerValue(headers: Record<string, string> | null | undefined, name: string): string {
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers || {})) {
    if (key.toLowerCase() === wanted) return headers![key] || '';
  }
  return '';
}

/** `head` is the first bytes of the file as a latin-1 string. */
export function mobileViewKind(mime: string, head: string, filename?: string | null): MobileViewKind {
  const type = (mime || '').split(';')[0].trim().toLowerCase();
  const name = (filename || '').trim();
  if (head.startsWith('%PDF')) return 'pdf';
  if (head.startsWith('\x89PNG') || head.startsWith('\xff\xd8\xff') || head.startsWith('GIF8')) return 'image';
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'image';
  if (head.startsWith('{\\rtf')) return 'other';
  if (type === 'text/html') return 'html';
  if (type === 'image/svg+xml') return 'html';
  if (type.startsWith('image/')) return 'image';
  if (/^(audio|video)\//.test(type)) return 'media';
  if (type.startsWith('text/') || /^application\/(json|xml|x-yaml|yaml)$/.test(type)) return 'text';
  if (type && type !== 'application/octet-stream' && type !== 'binary/octet-stream') return 'other';
  if (IMAGE_EXT.test(name)) return 'image';
  if (TEXT_EXT.test(name)) return 'text';
  if (MEDIA_EXT.test(name)) return 'media';
  return 'other';
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const VIEWPORT = '<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=5">';

export function textViewHtml(text: string): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8">${VIEWPORT}<style>body{margin:0;padding:16px;background:#fff;color:#111}pre{margin:0;white-space:pre-wrap;word-break:break-word;font:14px/1.5 sans-serif}</style></head><body><pre>${escapeHtml(text)}</pre></body></html>`;
}

export function withViewport(html: string): string {
  return /name=["']viewport/i.test(html) ? html : html.replace(/<head>/i, `<head>${VIEWPORT}`);
}

/** Fallback for builds without the native PDF module. */
export function pdfJsViewHtml(base64: string): string {
  const cdn = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174';
  return `<!DOCTYPE html><html><head>${VIEWPORT}<style>body{margin:0;background:#eee}canvas{display:block;width:100%;margin-bottom:8px;background:#fff}</style></head><body>
<script>
function fail(kind){window.ReactNativeWebView&&window.ReactNativeWebView.postMessage(kind||'pdf-error');}
</script>
<script src="${cdn}/pdf.min.js" onerror="fail('pdf-load-error')"></script>
<script>
(async function(){
  if(!window.pdfjsLib)return;
  try{
    pdfjsLib.GlobalWorkerOptions.workerSrc='${cdn}/pdf.worker.min.js';
    var raw=atob('${base64}');var bytes=new Uint8Array(raw.length);
    for(var i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
    var pdf=await pdfjsLib.getDocument({data:bytes,isEvalSupported:false}).promise;
    for(var n=1;n<=pdf.numPages;n++){
      var page=await pdf.getPage(n);
      var base=page.getViewport({scale:1});
      var vp=page.getViewport({scale:(window.innerWidth/base.width)*Math.min(window.devicePixelRatio||1,2)});
      var c=document.createElement('canvas');c.width=vp.width;c.height=vp.height;
      document.body.appendChild(c);
      await page.render({canvasContext:c.getContext('2d'),viewport:vp}).promise;
    }
  }catch(e){fail();}
})();
</script></body></html>`;
}
