import Constants from 'expo-constants';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { WebView } from 'react-native-webview';
import { API_BASE_URL, STORAGE_KEYS } from '../constants/Config';
import { fetchSermonMeta } from '../utils/isSermonFile';
import {
  isExpiredSignedViewLink,
  isMediaFile,
  pdfJsViewHtml,
  signedViewLink,
  textViewHtml,
  withShortPreviewWait,
  withViewport,
} from '../utils/mobileFileViewContent';
import {
  describeMobileFileViewError,
  isConvertedPreviewFile,
  mobileDownloadFailureMessage,
  parseMobileFileViewErrorPayload,
  type MobileFileViewError,
  type MobileViewErrorInput,
} from '../utils/mobileFileViewError';
import {
  discardMobileView,
  fetchMobileViewError,
  loadMobileView,
  readMobileViewBase64,
  readMobileViewHtml,
  readMobileViewText,
} from '../utils/mobileFileViewLoader';
import { shareDocumentFile } from '../utils/shareDocumentFile';
import { secureStorage } from '../utils/storage';
import MinimizableBottomSheet from './MinimizableBottomSheet';
import ZoomableImage from './ZoomableImage';
import ExplainDocumentButton from './assist/ExplainDocumentButton';
import { useVisibleApps } from '../contexts/VisibleAppsContext';
import { hasPlanFeature } from '../utils/planFeatures';

// Android's WebView cannot show PDFs, so files are downloaded and rendered here.
const LOAD_LOCALLY = Platform.OS === 'android';
const SLOW_PREVIEW_MS = 3000;

let NativePdf: any = null;
if (LOAD_LOCALLY && Constants.appOwnership !== 'expo') {
  try {
    NativePdf = require('react-native-pdf').default;
  } catch {
    NativePdf = null;
  }
}

type ViewContent =
  | { kind: 'remote'; uri: string; headers: Record<string, string> }
  | { kind: 'pdf'; uri: string }
  | { kind: 'image'; uri: string }
  | { kind: 'html'; html: string; script: boolean };

export interface GeneralFileViewerModalProps {
  visible: boolean;
  fileId: number;
  title?: string;
  onClose: () => void;
  /** Signed or direct view URL from chat links; no Bearer header when set. */
  pdfUri?: string | null;
  /** Bump on every open so a minimized sheet expands again. */
  expandNonce?: number;
}

function resolveDisplayTitle(title: string | undefined, filename?: string | null): string {
  const t = (title || '').trim();
  if (!t || /^open(\s+document)?$/i.test(t)) {
    return filename || 'Document';
  }
  return t;
}

const VIEW_ERROR_SCRIPT = `
  (function () {
    try {
      var text = (document.body && document.body.innerText) ? document.body.innerText.trim() : '';
      if (text.charAt(0) === '{') {
        window.ReactNativeWebView.postMessage(text.slice(0, 4000));
      }
    } catch (e) {}
  })();
  true;
`;

function viewRequest(fileId: number, pdfUri: string | null, token: string | null) {
  const headers: Record<string, string> = {};
  if (pdfUri) {
    const converts = /\/api\/v1\/(web|mobile)\/files?\//.test(pdfUri);
    return { uri: converts ? withShortPreviewWait(pdfUri) : pdfUri, headers };
  }
  if (token) headers.Authorization = `Bearer ${token}`;
  return { uri: withShortPreviewWait(`${API_BASE_URL}/api/v1/web/files/${fileId}/view`), headers };
}

/** The server turned down a signed link itself, as opposed to the file behind it. */
function isRejectedSignedLink(input: MobileViewErrorInput): boolean {
  return input.status === 401 || (input.status === 400 && input.errorCode === 'INVALID_ACCESS_TOKEN');
}

async function localContent(
  loaded: { kind: string; uri: string },
  remote: { uri: string; headers: Record<string, string> },
): Promise<ViewContent | null> {
  switch (loaded.kind) {
    case 'pdf':
      return NativePdf
        ? { kind: 'pdf', uri: loaded.uri }
        : { kind: 'html', html: pdfJsViewHtml(await readMobileViewBase64(loaded.uri)), script: true };
    case 'image':
      return { kind: 'image', uri: loaded.uri };
    case 'text':
      return { kind: 'html', html: textViewHtml(await readMobileViewText(loaded.uri)), script: false };
    case 'html':
      return { kind: 'html', html: withViewport(await readMobileViewHtml(loaded.uri)), script: false };
    case 'media':
      return { kind: 'remote', ...remote };
    default:
      return null;
  }
}

export default function GeneralFileViewerModal({
  visible,
  fileId,
  title,
  onClose,
  pdfUri = null,
  expandNonce = 0,
}: GeneralFileViewerModalProps) {
  const { height: windowHeight } = useWindowDimensions();
  const sheetHeight = Math.round(windowHeight * 0.88);
  const webMinHeight = Math.max(320, Math.round(windowHeight * 0.55));
  const { isHomeAppVisible, planLockCtx } = useVisibleApps();
  const assistExplainEnabled = isHomeAppVisible('assist') && hasPlanFeature(planLockCtx, 'feature_assist');

  const [displayTitle, setDisplayTitle] = useState(title || 'Document');
  const [viewError, setViewError] = useState<MobileFileViewError | null>(null);
  const [content, setContent] = useState<ViewContent | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [remoteLoading, setRemoteLoading] = useState(false);
  const [slowPreview, setSlowPreview] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [reloadCount, setReloadCount] = useState(0);

  const viewErrorRef = useRef<MobileFileViewError | null>(null);
  const filenameRef = useRef<string | null>(null);
  const canDownloadRef = useRef(false);
  const generationRef = useRef(0);
  const autoRetriedRef = useRef(false);
  /** Signed link the server rejected; it is reopened with the user's own sign-in. */
  const rejectedLinkRef = useRef<string | null>(null);
  const canFallBackRef = useRef(false);

  const loadKey = `${fileId}|${pdfUri || ''}|${title || ''}|${reloadCount}`;
  const checkingOpen = Boolean(visible && (fileId || pdfUri) && loadedKey !== loadKey);

  const reload = () => setReloadCount((n) => n + 1);

  const fallBackToSignIn = () => {
    rejectedLinkRef.current = pdfUri;
    canFallBackRef.current = false;
    reload();
  };

  const showViewError = (input: MobileViewErrorInput) => {
    const described = describeMobileFileViewError({ ...input, filename: filenameRef.current });
    if (described.offerDownload && !canDownloadRef.current) {
      described.offerDownload = false;
      described.message = described.offerRetry
        ? described.waiting
          ? 'This preview is still being prepared. Try again in a moment.'
          : 'Could not load this file. Try again.'
        : 'This file cannot be previewed here.';
    }
    viewErrorRef.current = described;
    setViewError(described);
    setRemoteLoading(false);
    setDownloadError(null);
  };

  // Reopening the same file from a minimized sheet starts over if it had failed.
  const lastNonceRef = useRef(expandNonce);
  useEffect(() => {
    if (lastNonceRef.current === expandNonce) return;
    lastNonceRef.current = expandNonce;
    if (viewErrorRef.current) {
      autoRetriedRef.current = false;
      setReloadCount((n) => n + 1);
    }
  }, [expandNonce]);

  useEffect(() => {
    if (!visible || (!fileId && !pdfUri)) return;
    let cancelled = false;
    let localUri: string | null = null;
    let slowTimer: ReturnType<typeof setTimeout> | null = null;
    generationRef.current += 1;

    viewErrorRef.current = null;
    filenameRef.current = title || null;
    canDownloadRef.current = Boolean(fileId);
    canFallBackRef.current = false;
    setDisplayTitle(title || 'Document');
    setViewError(null);
    setContent(null);
    setRemoteLoading(false);
    setSlowPreview(false);
    setDownloadError(null);

    void (async () => {
      try {
        const token = await secureStorage.getItem(STORAGE_KEYS.AUTH_TOKEN).catch(() => null);
        const [meta, safetyRes] = fileId
          ? await Promise.all([
              fetchSermonMeta(fileId),
              fetch(`${API_BASE_URL}/api/v1/web/files/${fileId}/safety`, {
                headers: {
                  Accept: 'application/json',
                  ...(token ? { Authorization: `Bearer ${token}` } : {}),
                },
              }).catch(() => null),
            ])
          : [null, null];
        if (cancelled) return;
        const safety = safetyRes?.ok ? await safetyRes.json().catch(() => null) : null;
        if (cancelled) return;

        const filename: string | null = safety?.filename || meta?.original_filename || meta?.header_label || null;
        const mime: string | null = safety?.mime_type || meta?.file_type || null;
        filenameRef.current = filename || title || null;
        setDisplayTitle(resolveDisplayTitle(title, filename));

        if (safety?.ready === false) {
          const blocked = safety.scan_status === 'blocked';
          showViewError({
            status: blocked ? 403 : 423,
            message: safety.scan_message,
            scanStatus: blocked ? 'blocked' : 'checking',
          });
          return;
        }
        const signed = !!token && !!safetyRes?.ok && !!signedViewLink(pdfUri, fileId);
        const link =
          signed && (rejectedLinkRef.current === pdfUri || isExpiredSignedViewLink(pdfUri, fileId))
            ? null
            : pdfUri;
        canFallBackRef.current = signed && !!link;

        if (safetyRes && (safetyRes.status === 403 || safetyRes.status === 423)) {
          if (!link) {
            const body = await safetyRes.json().catch(() => ({}));
            if (cancelled) return;
            showViewError({
              status: safetyRes.status,
              message: body?.message || body?.error,
              scanStatus: body?.scan_status,
            });
            return;
          }
          // A signed or Assist link carries its own access; let that link decide.
          canDownloadRef.current = false;
        }

        if (isConvertedPreviewFile(filenameRef.current, mime)) {
          slowTimer = setTimeout(() => {
            if (!cancelled) setSlowPreview(true);
          }, SLOW_PREVIEW_MS);
        }

        const request = viewRequest(fileId, link, token);
        if (!LOAD_LOCALLY || isMediaFile(filenameRef.current, mime)) {
          setRemoteLoading(true);
          setContent({ kind: 'remote', ...request });
          return;
        }

        const loaded = await loadMobileView(request.uri, request.headers, filenameRef.current);
        if (loaded.ok) localUri = loaded.uri;
        if (cancelled) {
          discardMobileView(localUri);
          return;
        }
        if (!loaded.ok) {
          if (canFallBackRef.current && isRejectedSignedLink(loaded.error)) {
            fallBackToSignIn();
            return;
          }
          showViewError(loaded.error);
          return;
        }
        const next = await localContent(loaded, request);
        if (cancelled) return;
        if (!next) {
          showViewError({ unrenderable: true });
          return;
        }
        if (next.kind === 'remote') setRemoteLoading(true);
        setContent(next);
      } catch {
        if (!cancelled) showViewError({});
      } finally {
        if (!cancelled) setLoadedKey(loadKey);
      }
    })();

    return () => {
      cancelled = true;
      generationRef.current += 1;
      if (slowTimer) clearTimeout(slowTimer);
      discardMobileView(localUri);
      setLoadedKey(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, loadKey]);

  const handleRemoteHttpError = async (status: number) => {
    if (viewErrorRef.current || content?.kind !== 'remote') return;
    const generation = generationRef.current;
    setLoadedKey(null);
    const details = await fetchMobileViewError(content.uri, content.headers, status);
    if (generation !== generationRef.current) return;
    if (details && canFallBackRef.current && isRejectedSignedLink(details)) {
      fallBackToSignIn();
      return;
    }
    if (!details && !autoRetriedRef.current) {
      autoRetriedRef.current = true;
      reload();
      return;
    }
    showViewError(details || { status });
    setLoadedKey(loadKey);
  };

  const handleDownload = async () => {
    if (!fileId || downloading) return;
    setDownloading(true);
    setDownloadError(null);
    try {
      await shareDocumentFile(fileId, filenameRef.current || displayTitle || 'file');
    } catch (err) {
      setDownloadError(mobileDownloadFailureMessage(err));
    } finally {
      setDownloading(false);
    }
  };

  const source = useMemo(() => {
    if (content?.kind === 'remote') return { uri: content.uri, headers: content.headers };
    if (content?.kind === 'html') return { html: content.html };
    if (content?.kind === 'pdf' || content?.kind === 'image') return { uri: content.uri };
    return null;
  }, [content]);

  const downloadButton = (secondary: boolean) => (
    <TouchableOpacity
      style={secondary ? styles.secondaryButton : styles.primaryButton}
      onPress={() => { void handleDownload(); }}
      disabled={downloading}
      accessibilityRole="button"
      accessibilityLabel="Download file"
    >
      <Text style={secondary ? styles.secondaryButtonText : styles.primaryButtonText}>
        {downloading ? 'Downloading…' : 'Download file'}
      </Text>
    </TouchableOpacity>
  );

  const loadingView = (
    <View style={styles.loadingOverlay}>
      <ActivityIndicator size="large" color="#007AFF" />
      {slowPreview ? (
        <>
          <Text style={styles.notice}>Preparing a preview of this document…</Text>
          {canDownloadRef.current ? downloadButton(true) : null}
          {downloadError ? <Text style={styles.error}>{downloadError}</Text> : null}
        </>
      ) : null}
    </View>
  );

  const fill = [styles.web, { minHeight: webMinHeight }];

  return (
    <MinimizableBottomSheet
      visible={visible}
      onClose={onClose}
      expandNonce={expandNonce}
      sheetHeight={sheetHeight}
      title={displayTitle}
      headerRight={
        assistExplainEnabled && fileId ? (
          <ExplainDocumentButton fileId={fileId} enabled />
        ) : undefined
      }
    >
      <View style={[styles.body, { minHeight: webMinHeight }]}>
        {checkingOpen ? (
          loadingView
        ) : viewError ? (
          <View style={styles.centered}>
            <Text style={viewError.waiting ? styles.notice : styles.error}>{viewError.message}</Text>
            {viewError.offerRetry ? (
              <TouchableOpacity
                style={styles.primaryButton}
                onPress={() => {
                  autoRetriedRef.current = false;
                  reload();
                }}
                accessibilityRole="button"
                accessibilityLabel="Try again"
              >
                <Text style={styles.primaryButtonText}>Try again</Text>
              </TouchableOpacity>
            ) : null}
            {viewError.offerDownload ? downloadButton(viewError.offerRetry) : null}
            {downloadError ? <Text style={styles.error}>{downloadError}</Text> : null}
          </View>
        ) : content?.kind === 'pdf' && source ? (
          <NativePdf
            source={source}
            style={fill}
            trustAllCerts={false}
            fitPolicy={0}
            spacing={8}
            onError={() => showViewError({ unrenderable: true })}
          />
        ) : content?.kind === 'image' ? (
          <ZoomableImage
            key={loadKey}
            uri={content.uri}
            style={fill}
            label={displayTitle}
            onError={() => showViewError({ unrenderable: true })}
          />
        ) : content?.kind === 'html' && source ? (
          <WebView
            key={loadKey}
            source={source}
            style={fill}
            originWhitelist={['*']}
            javaScriptEnabled={content.script}
            onShouldStartLoadWithRequest={(req) => !/^https?:/i.test(req.url)}
            onMessage={(event) => {
              if (event.nativeEvent.data === 'pdf-error') showViewError({ unrenderable: true });
              if (event.nativeEvent.data === 'pdf-load-error') showViewError({});
            }}
          />
        ) : content?.kind === 'remote' && source ? (
          <>
            <WebView
              key={loadKey}
              source={source}
              style={fill}
              originWhitelist={['*']}
              scalesPageToFit
              injectedJavaScript={VIEW_ERROR_SCRIPT}
              onLoadEnd={() => setRemoteLoading(false)}
              {...(canFallBackRef.current
                ? {
                    onShouldStartLoadWithRequest: (req: { url: string }) => {
                      // A rejected signed link redirects browsers to the web login page.
                      if (canFallBackRef.current && /^https?:\/\/[^/]+\/login\?redirect=/i.test(req.url)) {
                        fallBackToSignIn();
                        return false;
                      }
                      return true;
                    },
                  }
                : {})}
              onMessage={(event) => {
                const payload = parseMobileFileViewErrorPayload(event.nativeEvent.data);
                if (!payload || viewErrorRef.current) return;
                if (
                  canFallBackRef.current &&
                  (payload.errorCode === 'INVALID_OR_EXPIRED' || payload.errorCode === 'INVALID_ACCESS_TOKEN')
                ) {
                  fallBackToSignIn();
                  return;
                }
                showViewError(payload);
              }}
              onError={() => {
                if (!viewErrorRef.current) showViewError({});
              }}
              onHttpError={(event) => {
                void handleRemoteHttpError(event.nativeEvent.statusCode);
              }}
            />
            {remoteLoading ? loadingView : null}
          </>
        ) : null}
      </View>
    </MinimizableBottomSheet>
  );
}

const styles = StyleSheet.create({
  body: {
    flex: 1,
    width: '100%',
    backgroundColor: '#fff',
    position: 'relative',
  },
  web: {
    flex: 1,
    width: '100%',
    backgroundColor: '#fff',
  },
  loadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    gap: 16,
    backgroundColor: '#fff',
  },
  centered: { flex: 1, padding: 24, justifyContent: 'center', alignItems: 'center', gap: 16 },
  error: { color: '#c00', textAlign: 'center', fontSize: 15 },
  notice: { color: '#374151', textAlign: 'center', fontSize: 15 },
  primaryButton: {
    backgroundColor: '#007AFF',
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  primaryButtonText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  secondaryButton: {
    borderColor: '#007AFF',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  secondaryButtonText: { color: '#0062CC', fontSize: 15, fontWeight: '600' },
});
