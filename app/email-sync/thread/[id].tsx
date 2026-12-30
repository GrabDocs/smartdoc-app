import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import { Image as ExpoImage } from 'expo-image';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  Dimensions,
  Keyboard,
  LayoutAnimation,
  Modal,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  TouchableWithoutFeedback,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import ActionMenuModal, { type ActionMenuItem } from '../../../components/ActionMenuModal';
import { ACCEPTED_DOCUMENT_MIME_TYPES } from '../../../components/signatures/DocumentSourcePicker';
import { resolveComposerBody, type RegenViewLock } from '../../../utils/emailRegenView';
import { validateFileAgainstUploadSettings } from '../../../utils/userPreferences';
import AdaptiveListPickerModal from '../../../components/AdaptiveListPickerModal';
import ClientContextStrip from '../../../components/clients/ClientContextStrip';
import ClientsButton from '../../../components/clients/ClientsButton';
import CreateTaskLink from '../../../components/tasks/CreateTaskLink';
import DocumentViewer from '../../../components/DocumentViewer';
import { FeedbackTouchable } from '../../../components/FeedbackTouchable';
import { useThemeColors } from '../../../hooks/useThemeColors';
import { useLimitError } from '../../../contexts/LimitErrorContext';
import { limitErrorFromCaught } from '../../../utils/limitErrorUtils';
import { getClientsForItem, setItemClients } from '../../../services/clientsApi';
import {
  addDraftAttachmentFile,
  addDraftAttachmentFileId,
  analyzeMailboxThread,
  composeMailboxEmail,
  deleteDraftAttachment,
  deleteMailboxDraft,
  dismissMailboxThread,
  downloadMessageAttachment,
  emailApiError,
  generateMailboxDraft,
  getMailboxSettings,
  getMailboxThread,
  isOpenableMailboxThread,
  listMailboxThreads,
  mailboxCapabilities,
  markMailboxThreadAwaiting,
  nextPendingMailboxThread,
  patchMailboxDraft,
  patchMailboxSettings,
  reconcileMailboxSend,
  researchAndGenerateMailboxDraft,
  searchMailboxContacts,
  sendMailboxDraft,
  stopMailboxThreadAwaiting,
  undismissMailboxThread,
  undoMailboxSend,
  type EmailDraft,
  type EmailMessage,
  type EmailThread,
  type MailboxSettings,
  type ReplyFromInfo,
  type ThreadAnalysis,
  type ThreadAttention,
} from '../../../services/emailSyncApi';
import { AttachmentNamesRow, type AttachPreview } from '../_components/AttachmentNamesRow';
import { formatEmailWhen, senderDisplayName } from '../_components/emailFormat';
import UserAvatar from '../../../components/UserAvatar';
import { personFromEmailHeader } from '../../../utils/userAvatar';
import { EmailHtmlBody } from '../_components/EmailHtmlBody';
import TextFindBar, { countTextMatches } from '../../../components/findInText/TextFindBar';
import {
  canReplyAll,
  computeReplyRecipients,
  DEFAULT_REPLY_TONE,
  prepopulateResearchQuestion,
  REPLY_TONES,
  requestIcon,
  restoreTone,
  type ReplyTone,
} from '../_components/emailReplyShared';
import { GrabDocsAttachPicker } from '../_components/GrabDocsAttachPicker';
import { emailsFromAddressText, RecipientAddressField } from '../_components/RecipientAddressField';

import AppBackButton from '../../../components/AppBackButton';
import AppHeaderIcon from '../../../components/AppHeaderIcon';
import AppHeaderTitle from '../../../components/AppHeaderTitle';
import { truncateAppHeaderTitle } from '../../../utils/chatTitleDisplay';
import {
  anchoredPopoverCardStyle,
  anchoredPopoverOverlayStyle,
} from '../../../utils/dialogSurfaceStyles';
import { formatRemainingCountdown } from '../../../utils/timeFormatting';
import { emailSyncClearUndo, emailSyncSetUndo, useEmailSyncUndo } from '../_components/emailSyncCache';

function getFileTypeFromFilename(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() || '';
  const imageExts = ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'heic', 'heif'];
  const docExts = ['doc', 'docx'];
  const xlsExts = ['xls', 'xlsx', 'csv'];
  const pptExts = ['ppt', 'pptx'];
  const textExts = ['txt', 'md', 'rtf'];
  if (ext === 'pdf') return 'application/pdf';
  if (imageExts.includes(ext)) return 'image';
  if (docExts.includes(ext)) return 'application/msword';
  if (xlsExts.includes(ext)) return 'application/vnd.ms-excel';
  if (pptExts.includes(ext)) return 'application/vnd.ms-powerpoint';
  if (textExts.includes(ext)) return 'text/plain';
  return '';
}

function isImageMimeOrName(mime: string, name: string) {
  if ((mime || '').startsWith('image/')) return true;
  return /\.(jpg|jpeg|png|gif|bmp|webp|heic|heif)$/i.test(name || '');
}

function isPdfMimeOrName(mime: string, name: string) {
  if ((mime || '').includes('pdf')) return true;
  return /\.pdf$/i.test(name || '');
}

function htmlToPlain(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function messagePlainBody(m: EmailMessage): string {
  if ((m.body_text || '').trim()) return (m.body_text || '').trim();
  return htmlToPlain(m.body_html || '').replace(/\s+\n/g, '\n').trim();
}

function messagePreviewText(m: EmailMessage): string {
  const text = messagePlainBody(m);
  const line = text
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0 && !l.startsWith('>'));
  return (line || text).replace(/\s+/g, ' ').trim();
}

function fwdSubject(subject?: string | null): string {
  const s = (subject || '').trim() || '(no subject)';
  return /^fwd:\s/i.test(s) ? s : `Fwd: ${s}`;
}

function formatMessageDateLong(iso?: string | null): string {
  if (!iso) return '';
  const raw = iso.trim();
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw);
  const d = new Date(hasZone ? raw : `${raw}Z`);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatForwardedBody(m: EmailMessage, threadSubject?: string | null): string {
  const lines = ['', '---------- Forwarded message ---------', `From: ${m.from_address || ''}`];
  const when = formatMessageDateLong(m.provider_received_at);
  if (when) lines.push(`Date: ${when}`);
  lines.push(`Subject: ${m.subject || threadSubject || '(no subject)'}`);
  const to = (m.to_addresses || []).join(', ');
  if (to) lines.push(`To: ${to}`);
  const cc = (m.cc_addresses || []).join(', ');
  if (cc) lines.push(`Cc: ${cc}`);
  lines.push('', messagePlainBody(m));
  return lines.join('\n');
}

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatPrintText(m: EmailMessage, threadSubject?: string | null): string {
  const lines = [
    m.subject || threadSubject || 'Email',
    '',
    `From: ${m.from_address || ''}`,
  ];
  const to = (m.to_addresses || []).join(', ');
  if (to) lines.push(`To: ${to}`);
  const when = formatMessageDateLong(m.provider_received_at);
  if (when) lines.push(`Date: ${when}`);
  lines.push('', messagePlainBody(m));
  return lines.join('\n');
}

function printEmailMessage(m: EmailMessage, threadSubject?: string | null) {
  const title = m.subject || threadSubject || 'Email';
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const rawHtml = (m.body_html || '').trim();
    const body = rawHtml
      ? rawHtml
          .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
          .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '')
      : `<pre style="white-space:pre-wrap;font-family:system-ui">${escapeHtmlText(m.body_text || '')}</pre>`;
    const when = formatMessageDateLong(m.provider_received_at);
    const html = `<!DOCTYPE html><html><head><title>${escapeHtmlText(title)}</title>
<meta charset="utf-8"/>
<style>
body{font:16px/1.5 system-ui,sans-serif;padding:24px;color:#111}
.meta{color:#555;font-size:13px;margin:0 0 16px}
img,table{max-width:100%}
</style></head><body>
<h1 style="font-size:18px">${escapeHtmlText(title)}</h1>
<div class="meta">From: ${escapeHtmlText(m.from_address || '')}<br/>
${m.to_addresses?.length ? `To: ${escapeHtmlText(m.to_addresses.join(', '))}<br/>` : ''}
${when ? escapeHtmlText(when) : ''}
</div>
${body}
</body></html>`;
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.write(html);
    w.document.close();
    w.focus();
    w.print();
    return;
  }
  // Send/export: forward the message text. Not an access change.
  void Share.share({ title, message: formatPrintText(m, threadSubject) });
}

function messageToLine(m: EmailMessage): string {
  const names = (m.to_addresses || []).map((a) => senderDisplayName(a) || a).filter(Boolean);
  if (!names.length) return '';
  return `to ${names.join(', ')}`;
}

/**
 * Collapsed compose chrome is a single row. A ScrollView with flex:0 (flex-basis 0)
 * lays out at height 0 and, under a parent that also fails to grow, hides the draft.
 */
function ComposeChrome({
  scroll,
  scrollRef,
  style,
  onScroll,
  onLayout,
  children,
}: {
  scroll: boolean;
  scrollRef: React.RefObject<ScrollView | null>;
  style?: object;
  onScroll?: (e: any) => void;
  onLayout?: (e: any) => void;
  children: React.ReactNode;
}) {
  if (!scroll) {
    return <View style={style as any}>{children}</View>;
  }
  return (
    <ScrollView
      ref={scrollRef}
      style={style as any}
      scrollEventThrottle={16}
      onScroll={onScroll}
      onLayout={onLayout}
      contentContainerStyle={{ paddingBottom: 8, gap: 0 }}
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled
      showsVerticalScrollIndicator
    >
      {children}
    </ScrollView>
  );
}

/** Empty subject, or the body mentions an attachment with no file. */
function composeSendWarning(subject: string, body: string, attachmentCount: number): string | null {
  const missingSubject = !subject.trim();
  const mentionsAttachment = /\battach(?:ed|ing|ments?)?\b/i.test(body);
  const missingFile = mentionsAttachment && attachmentCount === 0;
  if (!missingSubject && !missingFile) return null;
  const parts: string[] = [];
  if (missingSubject) parts.push('This email has no subject.');
  if (missingFile) parts.push('This email mentions an attachment, but no file is attached.');
  return parts.join(' ');
}

export default function EmailThreadScreen() {
  const {
    id,
    workspaceId,
    filter,
    compose,
    client_id: clientIdParam,
    to: toParam,
  } = useLocalSearchParams<{
    id: string | string[];
    workspaceId?: string;
    filter?: string;
    compose?: string;
    client_id?: string;
    to?: string;
  }>();
  const threadId = Number(Array.isArray(id) ? id[0] : id);
  const wantCompose = compose === '1' || compose === 'true';
  const attention = (filter === 'dismissed' || filter === 'candidates' || filter === 'pending' || filter === 'awaiting' || filter === 'drafts' || filter === 'sent' || filter === 'closed'
    ? filter
    : 'pending') as ThreadAttention;
  const dismissed = attention === 'dismissed';
  const router = useRouter();
  const { showLimitError } = useLimitError();
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const ws = workspaceId ? Number(workspaceId) : undefined;

  const [thread, setThread] = useState<EmailThread | null>(null);
  const [messages, setMessages] = useState<EmailMessage[]>([]);
  const [draft, setDraft] = useState<EmailDraft | null>(null);
  const [replyFrom, setReplyFrom] = useState<ReplyFromInfo | null>(null);
  const [pendingSend, setPendingSend] = useState<{
    id: number;
    status?: string;
    error_message?: string;
  } | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sendReady, setSendReady] = useState(true);
  const [composing, setComposing] = useState(false);
  /**
   * How far the keyboard actually covers the bottom of this screen's root view (px).
   * Single source of truth for keyboard avoidance on iOS and Android — see the keyboard effect below.
   */
  const [kbInset, setKbInset] = useState(0);
  const keyboardOpen = kbInset > 0;
  const [busy, setBusy] = useState(false);
  const [body, setBody] = useState('');
  const [bodyKey, setBodyKey] = useState(0);
  /** Body that regenerate just cleared. A later save must not put it back. */
  const replacedBodyRef = useRef<string | null>(null);
  /** New letter that must stay on screen until the user edits it. */
  const regenLockRef = useRef<RegenViewLock | null>(null);
  const bodyRef = useRef(body);
  bodyRef.current = body;
  const [expectsReply, setExpectsReply] = useState(false);
  const [to, setTo] = useState('');
  const [cc, setCc] = useState('');
  const [bcc, setBcc] = useState('');
  const [subject, setSubject] = useState('');
  /** Cc and Bcc stay closed until the chevron on the field above is tapped. */
  const [ccOpen, setCcOpen] = useState(false);
  const [bccOpen, setBccOpen] = useState(false);
  const [attachMenu, setAttachMenu] = useState(false);
  const [msgMenuVisible, setMsgMenuVisible] = useState(false);
  const [msgMenuAnchor, setMsgMenuAnchor] = useState({ top: 0, right: 0 });
  const lastKebabRef = useRef<View>(null);
  const [toneMenu, setToneMenu] = useState(false);
  const [gdOpen, setGdOpen] = useState(false);
  const [fullscreenMessage, setFullscreenMessage] = useState<EmailMessage | null>(null);
  const [fullscreenFindQuery, setFullscreenFindQuery] = useState('');
  const [fullscreenFindActive, setFullscreenFindActive] = useState(0);
  const [fullscreenFindCount, setFullscreenFindCount] = useState(0);
  const [composeFullscreen, setComposeFullscreen] = useState(false);
  /** Mobile threads with 4+ messages hide the middle until this is set. */
  const [threadStackExpanded, setThreadStackExpanded] = useState(false);
  /** Message ids shown with their body. Others stay one-line rows. */
  const [openMessageIds, setOpenMessageIds] = useState<number[]>([]);
  /** AI summary and custom instructions. Collapsed once a reply exists so the letter fills the screen. */
  const [aiDetailsOpen, setAiDetailsOpen] = useState(true);
  const [threadCollapsedForCompose, setThreadCollapsedForCompose] = useState(false);
  const [grabdocsResearchOn, setGrabdocsResearchOn] = useState(false);
  const [replyTone, setReplyTone] = useState<ReplyTone>(DEFAULT_REPLY_TONE);
  const [replyAll, setReplyAll] = useState(false);
  const [customInstructions, setCustomInstructions] = useState('');
  const [analysis, setAnalysis] = useState<ThreadAnalysis | null>(null);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [showSummary, setShowSummary] = useState(false);
  /** Keyboard-open AI card. Collapsed by default so the letter stays above the keyboard. */
  const [aiCardOpen, setAiCardOpen] = useState(false);
  const [researchQuestion, setResearchQuestion] = useState('');
  const [researchAiSuggested, setResearchAiSuggested] = useState(false);
  const [researchNote, setResearchNote] = useState('');
  const [researchPhase, setResearchPhase] = useState<'idle' | 'searching' | 'writing' | 'ready'>('idle');
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [generatingMessage, setGeneratingMessage] = useState<string | null>(null);
  const [suggestedReply, setSuggestedReply] = useState(false);
  const [viewerFileId, setViewerFileId] = useState<number | null>(null);
  const [viewerFileName, setViewerFileName] = useState('');
  const [directPreview, setDirectPreview] = useState<{
    uri: string;
    name: string;
    mime: string;
  } | null>(null);
  const [attOpening, setAttOpening] = useState(false);
  const composeScrollRef = useRef<ScrollView>(null);
  const rootRef = useRef<View>(null);
  /** Window-space Y of the bottom edge of the root view (kept fresh via onLayout / before each keyboard event). */
  const rootBottomRef = useRef<number | null>(null);
  const composeScrollYRef = useRef(0);
  const composeScrollHRef = useRef(0);
  const autoComposeRef = useRef(false);
  const openComposeMaximizedRef = useRef(false);
  openComposeMaximizedRef.current = Platform.OS !== 'web' && attention === 'drafts';
  const advanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const generateInFlightRef = useRef(false);
  const generateGenRef = useRef(0);
  const researchStageTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoSuggestCancelledRef = useRef(false);
  const userHasTypedRef = useRef(false);
  const composingRef = useRef(false);
  const analyzedForRef = useRef<number | null>(null);
  const draftRef = useRef<EmailDraft | null>(null);
  const threadRef = useRef<EmailThread | null>(null);
  composingRef.current = composing;
  draftRef.current = draft;
  threadRef.current = thread;
  const { undo, remainingSec: undoLeft } = useEmailSyncUndo();
  const isNewCompose =
    draft?.reply_mode === 'new' || !!thread?.provider_thread_id?.startsWith('compose-');

  useEffect(() => {
    return () => {
      if (advanceTimerRef.current) clearTimeout(advanceTimerRef.current);
      if (researchStageTimerRef.current) clearTimeout(researchStageTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const lock = regenLockRef.current;
    if (!lock) return;
    if (body === lock.replaced && body !== lock.body) {
      setBody(lock.body);
      setBodyKey((k) => k + 1);
    }
  }, [body, bodyKey]);

  useEffect(() => {
    setFullscreenMessage(null);
    setComposeFullscreen(false);
    setThreadStackExpanded(false);
    setOpenMessageIds([]);
    setAiDetailsOpen(true);
    setComposing(false);
    setCcOpen(false);
    setBccOpen(false);
    autoComposeRef.current = false;
  }, [threadId]);

  useEffect(() => {
    setFullscreenFindQuery('');
    setFullscreenFindActive(0);
    setFullscreenFindCount(0);
  }, [fullscreenMessage?.id]);

  useEffect(() => {
    if (!composeFullscreen && !fullscreenMessage) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (fullscreenMessage) {
        setFullscreenMessage(null);
        return true;
      }
      if (composeFullscreen) {
        setComposeFullscreen(false);
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [composeFullscreen, fullscreenMessage]);

  useEffect(() => {
    if (!Number.isFinite(threadId) || threadId <= 0) return;
    const raw = Array.isArray(clientIdParam) ? clientIdParam[0] : clientIdParam;
    const clientId = typeof raw === 'string' && /^\d+$/.test(raw) ? parseInt(raw, 10) : NaN;
    if (!clientId || !Number.isFinite(clientId)) return;
    void (async () => {
      try {
        const existing = await getClientsForItem('email_thread', threadId);
        if (existing.some((c) => c.id === clientId)) return;
        await setItemClients({
          client_ids: [...existing.map((c) => c.id), clientId],
          item_type: 'email_thread',
          item_id: threadId,
        });
      } catch {
        /* non-fatal */
      }
    })();
  }, [clientIdParam, threadId]);

  const applyDraft = (
    d: EmailDraft | null,
    openComposer = true,
    maximizeComposer = false,
    source: 'load' | 'generate' = 'load',
  ) => {
    if (source !== 'generate' && generateInFlightRef.current) return;
    let next = d;
    if (next && source !== 'generate') {
      const decision = resolveComposerBody({
        current: bodyRef.current,
        incoming: next.body_text,
        incomingGenSeq: next.gen_seq,
        lock: regenLockRef.current,
        inFlight: false,
        source: 'reload',
      });
      if (!decision.accept) next = { ...next, body_text: decision.body };
    }
    if (source === 'generate' && next) {
      regenLockRef.current = {
        gen: next.gen_seq ?? generateGenRef.current,
        body: next.body_text || '',
        replaced: replacedBodyRef.current,
      };
    }
    setDraft(next);
    if (!next) return;
    setTo((next.to || []).join(', '));
    setCc((next.cc || []).join(', '));
    setBcc((next.bcc || []).join(', '));
    const hasCc = (next.cc || []).some((a) => a.trim());
    const hasBcc = (next.bcc || []).some((a) => a.trim());
    setCcOpen(hasCc || hasBcc);
    setBccOpen(hasBcc);
    setSubject(next.subject || '');
    setBody(next.body_text || '');
    setExpectsReply(!!next.expects_reply);
    if (next.tone) setReplyTone(restoreTone(next.tone));
    setReplyAll(next.reply_mode === 'reply_all');
    if (openComposer) {
      const starting = !composingRef.current;
      setComposing(true);
      if (starting && maximizeComposer && Platform.OS !== 'web' && next.reply_mode === 'new') {
        setComposeFullscreen(true);
      }
    }
  };

  const load = useCallback(
    async (before?: number) => {
      const data = await getMailboxThread(threadId, before ? { before } : undefined);
      setThread(data.thread);
      setHasMore(!!data.has_more);
      const list = data.messages || [];
      if (before) {
        setMessages((m) => [...list, ...m]);
      } else {
        setMessages(list);
        setOpenMessageIds((prev) => {
          const last = list[list.length - 1];
          if (!last) return [];
          const ids = new Set(list.map((m) => m.id));
          const kept = prev.filter((id) => ids.has(id));
          return kept.length ? kept : [last.id];
        });
      }
      setPendingSend(
        data.pending_send?.id
          ? {
              id: data.pending_send.id,
              status: data.pending_send.status,
              error_message: data.pending_send.error_message,
            }
          : null
      );
      if (data.reply_from) setReplyFrom(data.reply_from);
      if (!before) {
        if (data.draft) {
          const isNew = data.draft.reply_mode === 'new';
          applyDraft(data.draft, isNew, isNew && openComposeMaximizedRef.current);
        } else {
          setDraft(null);
          setComposing(false);
        }
      }
    },
    [threadId]
  );

  useEffect(() => {
    let alive = true;
    if (!isOpenableMailboxThread({ id: threadId })) {
      router.back();
      return () => {
        alive = false;
      };
    }
    (async () => {
      setLoading(true);
      setAnalysis(null);
      setResearchQuestion('');
      setResearchAiSuggested(false);
      setResearchNote('');
      setResearchPhase('idle');
      setCustomInstructions('');
      setSuggestedReply(false);
      setReplyTone(DEFAULT_REPLY_TONE);
      setReplyAll(false);
      autoSuggestCancelledRef.current = false;
      userHasTypedRef.current = false;
      generateInFlightRef.current = false;
      regenLockRef.current = null;
      replacedBodyRef.current = null;
      generateGenRef.current += 1;
      setGeneratingMessage(null);
      analyzedForRef.current = null;
      try {
        await load();
        if (ws) {
          const [caps, settings] = await Promise.all([
            mailboxCapabilities(ws),
            getMailboxSettings(ws).catch((): MailboxSettings => ({})),
          ]);
          const send = (caps.connections || []).some((c) => c.send_enabled);
          if (alive) {
            setSendReady(caps.connections?.length ? send : true);
            setGrabdocsResearchOn(settings.grabdocs_research_enabled === true);
            setWorkspaceOpen(settings.workspace_search_expanded === true);
          }
        }
      } catch (e: any) {
        if (e?.response?.status === 404) {
          if (alive) router.back();
        } else {
          Alert.alert('Mail', emailApiError(e, 'Could not load'));
        }
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [load, ws, threadId]);

  // ---------------------------------------------------------------------------
  // Keyboard avoidance — one mechanism for iOS and Android.
  //
  // `kbInset` = how many px the keyboard actually covers of this screen's root view. It is computed as
  // (root view bottom in window coords) - (keyboard top in window coords), so:
  //   - iOS / Android where the window does NOT resize: inset == keyboard height.
  //   - Android where the window DOES resize (adjustResize): root bottom already sits above the
  //     keyboard, inset == 0, so we never double-lift.
  // The root is a plain View with paddingBottom = kbInset (no KeyboardAvoidingView, no hand-tuned offsets).
  // State is re-synced on focus / app resume / modal close so a missed hide event can't leave it stuck.
  // ---------------------------------------------------------------------------
  const lastKbRef = useRef<{ screenY?: number; height?: number } | null>(null);
  const kbInsetRef = useRef(0);
  kbInsetRef.current = kbInset;

  const measureRoot = useCallback((then: () => void) => {
    const root = rootRef.current;
    if (!root) {
      then();
      return;
    }
    root.measureInWindow((_x, y, _w, h) => {
      if (h > 0) rootBottomRef.current = y + h;
      then();
    });
  }, []);

  const computeKbInset = useCallback((k: { screenY?: number; height?: number } | null) => {
    if (!k) return 0;
    const bottom = rootBottomRef.current;
    let inset = k.height ?? 0;
    if (bottom != null && typeof k.screenY === 'number' && k.screenY > 0) inset = bottom - k.screenY;
    // Never lift by more than the keyboard itself (guards against a bad measurement).
    if (k.height && k.height > 0) inset = Math.min(inset, k.height);
    return Math.max(0, Math.round(inset));
  }, []);

  const setKeyboard = useCallback(
    (k: { screenY?: number; height?: number } | null, duration?: number) => {
      lastKbRef.current = k;
      measureRoot(() => {
        // Always use the latest event (a hide may land while a show measurement is in flight).
        const next = computeKbInset(lastKbRef.current);
        if (next === kbInsetRef.current) return;
        if (Platform.OS === 'ios' && duration && duration > 0) {
          LayoutAnimation.configureNext({
            duration,
            update: { duration, type: LayoutAnimation.Types.keyboard },
          });
        }
        setKbInset(next);
      });
    },
    [computeKbInset, measureRoot]
  );

  const scrollFocusedInputIntoView = useCallback(() => {
    const scroll = composeScrollRef.current as any;
    const input = (TextInput as any).State?.currentlyFocusedInput?.();
    if (!scroll || !input?.measureLayout) return;
    const inner = scroll.getInnerViewRef?.() ?? scroll.getInnerViewNode?.();
    if (!inner) return;
    try {
      input.measureLayout(
        inner,
        (_x: number, y: number, _w: number, h: number) => {
          const viewH = composeScrollHRef.current;
          if (!viewH) return;
          const top = composeScrollYRef.current;
          const pad = 12;
          const bottomY = y + h;
          if (h > viewH - pad * 2) {
            // Tall field (e.g. long body): keep the end (where you type) visible.
            if (bottomY > top + viewH - pad) {
              scroll.scrollTo({ y: Math.max(0, bottomY - viewH + pad), animated: true });
            } else if (bottomY < top + pad) {
              scroll.scrollTo({ y: Math.max(0, y - pad), animated: true });
            }
          } else if (y < top + pad) {
            scroll.scrollTo({ y: Math.max(0, y - pad), animated: true });
          } else if (bottomY > top + viewH - pad) {
            scroll.scrollTo({ y: Math.max(0, bottomY - viewH + pad), animated: true });
          }
        },
        () => {}
      );
    } catch {
      // measureLayout can throw if the input unmounted mid-call
    }
  }, []);

  const scrollFocusedInputSoon = useCallback(() => {
    setTimeout(scrollFocusedInputIntoView, 80);
  }, [scrollFocusedInputIntoView]);

  useEffect(() => {
    const onShow = (e: any) => {
      setKeyboard(
        { screenY: e?.endCoordinates?.screenY, height: e?.endCoordinates?.height },
        e?.duration
      );
      // Once the inset/layout has settled, make sure the field being typed in is visible.
      setTimeout(scrollFocusedInputIntoView, 80);
      setTimeout(scrollFocusedInputIntoView, 380);
    };
    const onHide = (e: any) => setKeyboard(null, e?.duration);
    const subs =
      Platform.OS === 'ios'
        ? [
            Keyboard.addListener('keyboardWillShow', onShow),
            // Covers suggestion-bar / keyboard-type height changes and frame moves off-screen.
            Keyboard.addListener('keyboardWillChangeFrame', (e: any) => {
              const h = e?.endCoordinates?.height ?? 0;
              const y = e?.endCoordinates?.screenY;
              // Hide is handled by keyboardWillHide. A one-character edit (suggestion list closing,
              // predictive bar twitching) also fires this with a few px of difference and used to
              // animate the whole screen up and back.
              if (!h || (typeof y === 'number' && y >= windowHeight - 1)) return;
              const prev = lastKbRef.current?.height ?? 0;
              if (prev > 0 && Math.abs(h - prev) < 24) return;
              setKeyboard({ screenY: y, height: h }, e?.duration);
            }),
            Keyboard.addListener('keyboardWillHide', onHide),
          ]
        : [
            Keyboard.addListener('keyboardDidShow', onShow),
            Keyboard.addListener('keyboardDidHide', onHide),
          ];
    return () => subs.forEach((s) => s.remove());
  }, [setKeyboard, scrollFocusedInputIntoView, windowHeight]);

  // Reconcile with what the OS says right now (screen focus, app resume, modal closed).
  const syncKeyboardState = useCallback(() => {
    const focused = (TextInput as any).State?.currentlyFocusedInput?.();
    const visible = typeof (Keyboard as any).isVisible === 'function' ? Keyboard.isVisible() : false;
    if (!visible || !focused) {
      setKeyboard(null);
      return;
    }
    const m = (Keyboard as any).metrics?.();
    if (m && m.height > 0) setKeyboard({ screenY: m.screenY, height: m.height });
  }, [setKeyboard]);

  useFocusEffect(
    useCallback(() => {
      syncKeyboardState();
    }, [syncKeyboardState])
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') syncKeyboardState();
    });
    return () => sub.remove();
  }, [syncKeyboardState]);

  // Modals (attach / tone / GrabDocs picker / viewers) steal focus and can swallow keyboard-hide events.
  useEffect(() => {
    const t = setTimeout(syncKeyboardState, 450);
    return () => clearTimeout(t);
  }, [attachMenu, msgMenuVisible, toneMenu, gdOpen, viewerFileId, directPreview, syncKeyboardState]);

  const onRootLayout = useCallback(() => {
    // Keep the measured bottom fresh. Do not rewrite kbInset here: paddingBottom changes this
    // layout, and feeding that measurement back into the inset makes the screen bounce.
    measureRoot(() => {});
  }, [measureRoot]);

  useEffect(() => {
    // Real window change (rotation, split-screen, Android resize): recompute once.
    measureRoot(() => {
      const next = computeKbInset(lastKbRef.current);
      if (next !== kbInsetRef.current) setKbInset(next);
    });
  }, [windowHeight, measureRoot, computeKbInset]);

  // Android 3-button nav is ~48dp and edge-to-edge often reports 0.
  // iPhone home indicator is insets.bottom (~34); floor so attachments stay above it.
  const systemBottomPad =
    Platform.OS === 'android' ? Math.max(insets.bottom, 48) : Math.max(insets.bottom, 16);
  // While the keyboard is up it already covers the nav/home-indicator area.
  const restAboveNav = keyboardOpen ? 0 : systemBottomPad;

  const persistDraft = async (bodyOverride?: string, opts?: { allowDuringGenerate?: boolean }) => {
    const currentDraft = draftRef.current;
    if (!currentDraft) return;
    const text = bodyOverride ?? bodyRef.current;
    if (generateInFlightRef.current && !opts?.allowDuringGenerate) return;
    const decision = resolveComposerBody({
      current: bodyRef.current,
      incoming: text,
      incomingGenSeq: currentDraft.gen_seq,
      lock: regenLockRef.current,
      inFlight: generateInFlightRef.current && !opts?.allowDuringGenerate,
      source: 'save',
    });
    if (!decision.accept) return;
    await patchMailboxDraft(currentDraft.id, {
      to: emailsFromAddressText(to),
      cc: emailsFromAddressText(cc),
      bcc: emailsFromAddressText(bcc),
      subject,
      body_text: decision.body,
      gen_seq: currentDraft.gen_seq ?? 0,
      expects_reply: expectsReply,
    });
  };

  const generate = async (opts?: { source?: string }) => {
    if (generateInFlightRef.current) return;
    const replyMode = replyAll ? 'reply_all' : 'reply';
    const gen = ++generateGenRef.current;
    const previousBody = bodyRef.current;
    setGeneratingMessage('Drafting reply…');
    generateInFlightRef.current = true;
    setBusy(true);
    try {
      if (draft && composing) {
        try {
          await persistDraft(previousBody, { allowDuringGenerate: true });
        } catch {
          /* still generate */
        }
      }
      if (previousBody) {
        replacedBodyRef.current = previousBody;
        regenLockRef.current = { gen: draft?.gen_seq ?? 0, body: '', replaced: previousBody };
        setBody('');
        setBodyKey((k) => k + 1);
      }
      const payload: Record<string, unknown> = {
        reply_mode: replyMode,
        tone: replyTone,
      };
      if (customInstructions.trim()) payload.custom_instructions = customInstructions.trim();
      if (opts?.source) payload.source = opts.source;
      const currentDraft = draftRef.current;
      if (currentDraft) payload.body_text = previousBody || currentDraft.body_text || '';
      const data = await generateMailboxDraft(threadId, payload as any);
      if (generateGenRef.current !== gen) return;
      if (data.reply_from) setReplyFrom(data.reply_from);
      if (data.thread) setThread(data.thread);
      applyDraft(data.draft, true, true, 'generate');
      setBodyKey((k) => k + 1);
      setSuggestedReply(opts?.source === 'auto_suggest');
      setAiDetailsOpen(false);
      setAiCardOpen(false);
      setShowSummary(false);
      if (Platform.OS !== 'web') setComposeFullscreen(true);
    } catch (e: any) {
      const limitData = limitErrorFromCaught(e);
      if (limitData) {
        showLimitError(limitData);
      } else {
        const status = e?.response?.status;
        const code = e?.response?.data?.code;
        const msg = emailApiError(e, 'Could not generate draft');
        if (status === 429 || code === 'monthly_token_limit_exceeded') {
          showLimitError({
            errorCode: 'monthly_token_limit_exceeded',
            message: msg,
            limitType: 'tokens',
          });
        } else {
          Alert.alert('Draft', msg);
        }
      }
      regenLockRef.current = null;
      if (replacedBodyRef.current) setBody(replacedBodyRef.current);
      replacedBodyRef.current = null;
    } finally {
      generateInFlightRef.current = false;
      setBusy(false);
      if (generateGenRef.current === gen) setGeneratingMessage(null);
    }
  };

  const runAnalyze = async (_opts: { hasDraft: boolean; attention?: string; openForCompose?: boolean }) => {
    if (dismissed) return;
    if (threadRef.current?.provider_thread_id?.startsWith('compose-') || draftRef.current?.reply_mode === 'new') return;
    setAnalysisLoading(true);
    try {
      const res = await analyzeMailboxThread(threadId);
      const next = res.analysis;
      setAnalysis(next);
      const prep = prepopulateResearchQuestion(next);
      setResearchQuestion(prep.text);
      setResearchAiSuggested(prep.aiSuggested);
      setResearchNote('');
    } catch (e: unknown) {
      const limitData = limitErrorFromCaught(e);
      if (limitData) showLimitError(limitData);
      setAnalysis(null);
    } finally {
      setAnalysisLoading(false);
    }
  };

  const researchAndGenerate = async () => {
    const q = researchQuestion.trim();
    if (!q || generateInFlightRef.current) return;
    const gen = ++generateGenRef.current;
    const previousBody = bodyRef.current;
    setGeneratingMessage('Researching workspace…');
    setResearchPhase('searching');
    generateInFlightRef.current = true;
    setBusy(true);
    if (researchStageTimerRef.current) clearTimeout(researchStageTimerRef.current);
    researchStageTimerRef.current = setTimeout(() => {
      if (generateGenRef.current !== gen) return;
      setResearchPhase('writing');
    }, 5000);
    try {
      if (draft && composing) {
        try {
          await persistDraft(previousBody, { allowDuringGenerate: true });
        } catch {
          /* continue */
        }
      }
      if (previousBody) {
        replacedBodyRef.current = previousBody;
        regenLockRef.current = { gen: draft?.gen_seq ?? 0, body: '', replaced: previousBody };
        setBody('');
        setBodyKey((k) => k + 1);
      }
      const payload: Record<string, unknown> = {
        research_text: q,
        tone: replyTone,
        reply_mode: replyAll ? 'reply_all' : 'reply',
      };
      if (customInstructions.trim()) payload.custom_instructions = customInstructions.trim();
      const currentDraft = draftRef.current;
      if (currentDraft) payload.body_text = previousBody || currentDraft.body_text || '';
      const res = await researchAndGenerateMailboxDraft(threadId, payload as any);
      if (generateGenRef.current !== gen) return;
      if (res.reply_from) setReplyFrom(res.reply_from);
      if (res.thread) setThread(res.thread);
      applyDraft(res.draft, true, true, 'generate');
      setBodyKey((k) => k + 1);
      setSuggestedReply(true);
      setAiDetailsOpen(false);
      setAiCardOpen(false);
      setShowSummary(false);
      if (Platform.OS !== 'web') setComposeFullscreen(true);
      setResearchNote(res.research_note || '');
      setResearchPhase('ready');
    } catch (e: any) {
      const limitData = limitErrorFromCaught(e);
      if (limitData) showLimitError(limitData);
      else Alert.alert('Research', emailApiError(e, 'Could not research and generate'));
      if (generateGenRef.current === gen) setResearchPhase('idle');
      regenLockRef.current = null;
      if (replacedBodyRef.current) setBody(replacedBodyRef.current);
      replacedBodyRef.current = null;
    } finally {
      if (researchStageTimerRef.current) {
        clearTimeout(researchStageTimerRef.current);
        researchStageTimerRef.current = null;
      }
      generateInFlightRef.current = false;
      setBusy(false);
      if (generateGenRef.current === gen) setGeneratingMessage(null);
    }
  };

  useEffect(() => {
    if (loading || dismissed || isNewCompose) return;
    if (analyzedForRef.current === threadId) return;
    analyzedForRef.current = threadId;
    void runAnalyze({
      hasDraft: !!draftRef.current,
      attention: threadRef.current?.attention_status,
      openForCompose: wantCompose,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, dismissed, threadId, isNewCompose]);

  useEffect(() => {
    if (!wantCompose || loading || dismissed) return;
    if (!autoComposeRef.current) {
      autoComposeRef.current = true;
      setComposing(true);
      // Full-screen compose is only for a new blank email. A notification tap
      // should show the received thread with the composer at the bottom.
    }
    if (draft) setComposing(true);
  }, [wantCompose, loading, draft, dismissed]);

  useEffect(() => {
    const raw = Array.isArray(toParam) ? toParam[0] : toParam;
    if (typeof raw === 'string' && raw.trim() && !to) {
      setTo(raw.trim());
    }
  }, [toParam, to]);

  const goNextPending = async (fromDrafts?: boolean) => {
    if (advanceTimerRef.current) {
      clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
    if (!ws) {
      router.back();
      return;
    }
    try {
      if (fromDrafts || isNewCompose || attention === 'drafts') {
        const list = await listMailboxThreads(ws, 'drafts');
        const next = list.find((t) => t.id !== threadId);
        if (next?.id) {
          router.replace({
            pathname: '/email-sync/thread/[id]',
            params: { id: String(next.id), workspaceId: String(ws), filter: 'drafts', compose: '1' },
          } as any);
          return;
        }
        router.back();
        return;
      }
      const next = await nextPendingMailboxThread(ws, threadId);
      if (next?.id) {
        router.replace({
          pathname: '/email-sync/thread/[id]',
          params: { id: String(next.id), workspaceId: String(ws), filter: 'pending' },
        } as any);
      } else {
        router.back();
      }
    } catch {
      router.back();
    }
  };

  const send = async (advance: boolean, opts?: { confirmed?: boolean }) => {
    if (!draft) return;
    if ((draft.reply_mode === 'new' || isNewCompose) && emailsFromAddressText(to).length === 0) {
      Alert.alert('Recipient required', 'Add at least one recipient.');
      return;
    }
    if (!opts?.confirmed) {
      const warning = composeSendWarning(subject, body, (draft.attachments || []).length);
      if (warning) {
        Alert.alert('Send this email?', warning, [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Continue', onPress: () => void send(advance, { confirmed: true }) },
        ]);
        return;
      }
    }
    setBusy(true);
    try {
      try {
        await persistDraft();
      } catch {
        /* send payload still carries edits */
      }
      const res = await sendMailboxDraft(draft.id, {
        to: emailsFromAddressText(to),
        cc: emailsFromAddressText(cc),
        bcc: emailsFromAddressText(bcc),
        subject,
        body_text: body,
        expects_reply: expectsReply,
      });
      if (res.pending_send?.id) setPendingSend({ id: res.pending_send.id });
      const secsRaw = Number(res.undo_seconds ?? 10);
      const secs = Number.isFinite(secsRaw) && secsRaw > 0 ? secsRaw : 10;
      if (res.pending_send?.id) {
        emailSyncSetUndo({
          pendingId: res.pending_send.id,
          untilMs: Date.now() + secs * 1000,
          maxSecs: secs,
          threadId,
        });
      }
      setComposing(false);
      setComposeFullscreen(false);
      setDraft(null);
      if (advanceTimerRef.current) {
        clearTimeout(advanceTimerRef.current);
        advanceTimerRef.current = null;
      }
      if (advance) {
        const fromDrafts = isNewCompose || attention === 'drafts';
        const waitMs = Math.max(0, secs) * 1000;
        advanceTimerRef.current = setTimeout(() => {
          advanceTimerRef.current = null;
          emailSyncClearUndo();
          void goNextPending(fromDrafts);
        }, waitMs);
      }
    } catch (e: any) {
      const status = e?.response?.status;
      if (status === 409) {
        emailSyncClearUndo();
        Alert.alert('Sent', 'This reply already went out.');
        if (advance) void goNextPending();
      } else if (status === 403) {
        Alert.alert('Can’t send', 'Reconnect this mailbox in Mailbox settings.');
      } else {
        Alert.alert('Send failed', emailApiError(e, 'Try again'));
      }
    } finally {
      setBusy(false);
    }
  };

  const styles = useMemo(
    () =>
      StyleSheet.create({
        safe: { flex: 1, backgroundColor: colors.headerBackground },
        header: { flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: 4, paddingBottom: 4, backgroundColor: colors.headerBackground },
        headerBody: { flex: 1, minWidth: 0, marginHorizontal: 4, paddingTop: 8 },
        h1: { fontSize: 17, fontWeight: '700', color: colors.text },
        iconBtn: { padding: 8, marginTop: 4 },
        bubble: {
          marginHorizontal: 16,
          marginBottom: 12,
          padding: 12,
          borderRadius: 16,
          backgroundColor: colors.isDark ? '#1C1E22' : '#FFFFFF',
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.isDark ? '#3F3F46' : '#D1D5DB',
        },
        outbound: {
          backgroundColor: colors.isDark ? '#1e3a5f' : '#EFF6FF',
          borderColor: colors.isDark ? '#2563eb66' : '#BFDBFE',
        },
        bubbleHead: { flexDirection: 'row', alignItems: 'center', marginBottom: 6 },
        bubbleHeadText: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center' },
        expandBtn: { padding: 4, marginLeft: 8 },
        messageRow: {
          paddingHorizontal: 16,
          paddingTop: 12,
          paddingBottom: 14,
          borderBottomWidth: 1,
          borderBottomColor: colors.isDark ? 'rgba(255,255,255,0.72)' : colors.border,
        },
        toLine: { fontSize: 13, color: colors.textSecondary, marginBottom: 8 },
        collapsedRow: {
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: 16,
          paddingVertical: 12,
          borderBottomWidth: 1,
          borderBottomColor: colors.isDark ? 'rgba(255,255,255,0.72)' : colors.border,
        },
        collapsedMain: { flex: 1, minWidth: 0, paddingVertical: 2 },
        collapsedTitle: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 },
        collapsedWhen: { marginLeft: 'auto', fontSize: 13, color: colors.textSecondary, flexShrink: 0 },
        snippet: { marginTop: 2, fontSize: 13, color: colors.textSecondary },
        stackCountOnLine: {
          zIndex: 2,
          alignItems: 'flex-start',
          marginTop: -12,
          marginBottom: -12,
        },
        stackCount: {
          marginLeft: 16,
          minWidth: 28,
          height: 28,
          paddingHorizontal: 8,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.isDark ? '#71717A' : '#D1D5DB',
          alignItems: 'center',
          justifyContent: 'center',
          alignSelf: 'flex-start',
          backgroundColor: colors.background,
        },
        stackCountText: { fontSize: 14, fontWeight: '600', color: colors.text },
        composeSizeBar: {
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'flex-end',
          paddingHorizontal: 12,
          paddingTop: 8,
          paddingBottom: 0,
        },
        from: { fontWeight: '700', color: colors.text, fontSize: 15, flexShrink: 1 },
        meta: { fontSize: 13, color: colors.textSecondary, flexShrink: 0 },
        banner: {
          marginHorizontal: 16,
          marginBottom: 8,
          padding: 10,
          borderRadius: 10,
          backgroundColor: colors.isDark ? '#3b2f1a' : '#FEF3C7',
        },
        bannerTxt: { color: colors.isDark ? '#FDE68A' : '#92400E', fontSize: 13, lineHeight: 18 },
        composePanel: {
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.border,
          backgroundColor: colors.background,
        },
        composer: {
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.border,
          backgroundColor: colors.background,
          paddingHorizontal: 12,
          paddingTop: 8,
        },
        headerField: {
          flexDirection: 'row',
          alignItems: 'center',
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.border,
          paddingVertical: 6,
        },
        fromBlock: {
          flexDirection: 'row',
          alignItems: 'flex-start',
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.border,
          paddingVertical: 8,
        },
        composeHeaderSection: {
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.border,
          marginBottom: 0,
          paddingHorizontal: 12,
          backgroundColor: colors.background,
          // Lift above the body field below so the floating recipient suggestions draw/touch on top of it.
          position: 'relative',
          zIndex: 20,
        },
        headerLink: {
          color: '#007AFF',
          fontSize: 14,
          textDecorationLine: 'underline',
        },
        composeHeaderFields: {
          paddingBottom: 8,
          gap: 0,
        },
        label: { width: 40, fontSize: 13, color: colors.textSecondary },
        fieldInput: { flex: 1, color: colors.text, fontSize: 15, paddingVertical: 4 },
        input: {
          minHeight: 140,
          color: colors.text,
          fontSize: 16,
          textAlignVertical: 'top',
          ...(Platform.OS === 'web'
            ? {
                borderRadius: 18,
                backgroundColor: colors.surface,
                paddingHorizontal: 14,
                paddingVertical: 12,
                marginTop: 8,
              }
            : {
                borderRadius: 0,
                backgroundColor: 'transparent',
                paddingHorizontal: 4,
                paddingVertical: 4,
                marginTop: 0,
              }),
        },
        inputCollapsed: { maxHeight: 200 },
        tools: { flexDirection: 'row', alignItems: 'center', marginTop: 0, gap: 0, flexWrap: 'nowrap' },
        toolBtn: { padding: 6, flexShrink: 0 },
        composeFooter: {
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.border,
          backgroundColor: colors.background,
          paddingHorizontal: 4,
          paddingTop: 0,
          flexShrink: 0,
        },
        sectionPeek: {
          paddingHorizontal: 16,
          paddingVertical: 10,
          backgroundColor: colors.headerBackground,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.border,
        },
        sectionPeekText: { fontSize: 13, fontWeight: '600', color: colors.textSecondary },
        draftPeek: {
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 16,
          paddingVertical: 12,
          backgroundColor: colors.background,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.border,
        },
        draftPeekText: { flex: 1, minWidth: 0, fontSize: 14, color: colors.text },
        chip: {
          paddingHorizontal: 10,
          paddingVertical: 6,
          borderRadius: 14,
          backgroundColor: colors.surface,
          marginRight: 6,
          marginTop: 4,
        },
        sendRow: {
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          flexShrink: 1,
        },
        sendNext: {
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          backgroundColor: '#2563EB',
          borderRadius: 8,
          paddingHorizontal: 8,
          paddingVertical: 6,
          flexShrink: 1,
        },
        sendNextTxt: { color: '#fff', fontWeight: '600', fontSize: 12, flexShrink: 1 },
        sendOnly: { paddingHorizontal: 6, paddingVertical: 6, flexShrink: 0 },
        sendOnlyTxt: { color: colors.text, fontSize: 12, fontWeight: '500' },
        replyBar: {
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.border,
          padding: 12,
          flexDirection: 'row',
          gap: 8,
          backgroundColor: colors.background,
        },
        replyBtn: {
          flex: 1,
          backgroundColor: '#007AFF',
          borderRadius: 14,
          paddingVertical: 14,
          alignItems: 'center',
        },
        replySecondary: {
          backgroundColor: colors.surface,
          borderRadius: 14,
          paddingVertical: 14,
          paddingHorizontal: 16,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
        },
        insight: {
          padding: 10,
          borderRadius: 12,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
          backgroundColor: colors.surface,
        },
        workspaceHeader: {
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingVertical: 4,
        },
        actions: {
          paddingHorizontal: 12,
          paddingTop: 10,
          paddingBottom: 8,
          backgroundColor: colors.background,
          gap: 8,
        },
        actionRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'nowrap' },
        toneSelect: {
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 4,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
          borderRadius: 10,
          paddingHorizontal: 10,
          paddingVertical: 10,
          backgroundColor: colors.surface,
          minWidth: 112,
          maxWidth: 132,
        },
        toneOption: {
          paddingVertical: 14,
          paddingHorizontal: 16,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.border,
        },
        toneOptionSelected: { color: '#007AFF', fontWeight: '600' },
        customInput: {
          width: '100%',
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
          borderRadius: 10,
          paddingHorizontal: 12,
          paddingVertical: 10,
          color: colors.text,
          fontSize: 15,
          backgroundColor: colors.surface,
        },
        researchInput: {
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
          borderRadius: 10,
          paddingHorizontal: 10,
          paddingVertical: 8,
          color: colors.text,
          fontSize: 13,
          minHeight: 72,
          textAlignVertical: 'top',
          backgroundColor: colors.isDark ? '#111' : '#fff',
        },
        secondaryBtn: {
          alignSelf: 'flex-start',
          borderWidth: 1.5,
          borderColor: colors.isDark ? '#9CA3AF' : '#6B7280',
          borderRadius: 10,
          paddingHorizontal: 14,
          paddingVertical: 10,
          backgroundColor: colors.surface,
        },
        secondaryBtnText: {
          color: colors.text,
          fontSize: 13,
          fontWeight: '600',
        },
        aiSummaryBar: {
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingVertical: 2,
        },
        aiSummaryToggle: {
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          minWidth: 0,
        },
        aiSummaryText: {
          flex: 1,
          fontSize: 13,
          fontWeight: '600',
          color: colors.text,
        },
        generateBtn: {
          backgroundColor: colors.isDark ? '#f4f4f5' : '#111827',
          borderRadius: 10,
          paddingHorizontal: 14,
          paddingVertical: 10,
          minWidth: 96,
          alignItems: 'center',
        },
        generateBtnText: {
          color: colors.isDark ? '#111' : '#fff',
          fontWeight: '700',
          fontSize: 14,
          textAlign: 'center',
        },
        undo: {
          position: 'absolute',
          left: 16,
          right: 16,
          backgroundColor: '#1c1c1e',
          borderRadius: 12,
          padding: 14,
          flexDirection: 'row',
          alignItems: 'center',
        },
        popoverOverlay: anchoredPopoverOverlayStyle(colors.isDark),
        popoverCard: anchoredPopoverCardStyle(colors, colors.isDark, { minWidth: 180 }),
        popoverItem: {
          flexDirection: 'row',
          alignItems: 'center',
          paddingVertical: 13,
          paddingHorizontal: 16,
        },
        popoverItemBorder: {
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.border,
        },
        popoverItemIcon: { marginRight: 12 },
        popoverItemText: { fontSize: 16, color: colors.text, flex: 1 },
      }),
    [colors]
  );

  const toggleWorkspaceOpen = () => {
    const next = !workspaceOpen;
    setWorkspaceOpen(next);
    if (ws) {
      void patchMailboxSettings({ workspace_id: ws, workspace_search_expanded: next }).catch(() => {});
    }
  };

  const toneLabel = REPLY_TONES.find((t) => t.value === replyTone)?.label || 'Professional';
  const aiRequestCount = analysis?.requests?.length ?? 0;
  const aiSummaryLabel =
    aiRequestCount === 1
      ? `AI · 1 item · ${toneLabel}`
      : aiRequestCount > 1
        ? `AI · ${aiRequestCount} items · ${toneLabel}`
        : `AI · ${toneLabel}`;
  const aiCardCollapsed = !isNewCompose && !aiDetailsOpen && !aiCardOpen;
  const composeFill = isNewCompose || composeFullscreen || threadCollapsedForCompose;
  const showDraftPeek =
    Platform.OS !== 'web' && !!draft && !composing && !isNewCompose && !dismissed && !fullscreenMessage;
  const draftPeekText = (() => {
    const preview = (body || '').replace(/\s+/g, ' ').trim();
    return preview ? `Draft · ${preview}` : 'Draft reply';
  })();
  const drafting = !!generatingMessage;
  const workspaceGenerating = researchPhase === 'searching' || researchPhase === 'writing';
  const showReplyAll = canReplyAll(messages, replyFrom);
  const researchStatusLine = researchPhase === 'searching'
    ? 'Researching workspace…'
    : researchPhase === 'writing'
      ? 'Writing your reply…'
      : researchPhase === 'ready'
        ? 'Draft ready'
        : null;

  const attachItems: ActionMenuItem[] = [
    {
      id: 'device',
      label: 'From this device',
      icon: 'phone-portrait-outline',
      onPress: async () => {
        setAttachMenu(false);
        if (!draft) return;
        const pick = await DocumentPicker.getDocumentAsync({
          copyToCacheDirectory: true,
          type: [...ACCEPTED_DOCUMENT_MIME_TYPES],
        });
        if (pick.canceled || !pick.assets?.[0]) return;
        const f = pick.assets[0];
        try {
          validateFileAgainstUploadSettings({
            name: f.name || 'file',
            size: f.size || 0,
            type: f.mimeType || undefined,
          });
        } catch (validationError: any) {
          Alert.alert('Attach', validationError?.message || 'File type is not allowed');
          return;
        }
        await addDraftAttachmentFile(draft.id, { uri: f.uri, name: f.name, type: f.mimeType });
        await load();
        setComposing(true);
      },
    },
    {
      id: 'gd',
      label: 'From GrabDocs',
      icon: 'folder-outline',
      onPress: () => {
        setAttachMenu(false);
        setGdOpen(true);
      },
    },
  ];

  const threadReading = !!fullscreenMessage;

  useEffect(() => {
    if (!threadReading) return;
    Keyboard.dismiss();
    setComposeFullscreen(false);
    setThreadCollapsedForCompose(false);
  }, [threadReading]);

  useEffect(() => {
    // A new draft has no thread to collapse. The peek would only show "Conversation".
    if (threadReading || isNewCompose) {
      setThreadCollapsedForCompose(false);
      return;
    }
    if (composeFullscreen || (composing && keyboardOpen)) {
      setThreadCollapsedForCompose(true);
      return;
    }
    setThreadCollapsedForCompose(false);
  }, [composeFullscreen, composing, keyboardOpen, threadReading, isNewCompose]);

  useEffect(() => {
    if (keyboardOpen) return;
    setAiCardOpen(false);
  }, [keyboardOpen]);

  useEffect(() => {
    if (!aiCardCollapsed) return;
    const t = setTimeout(() => {
      composeScrollRef.current?.scrollTo({ y: 0, animated: false });
    }, 60);
    return () => clearTimeout(t);
  }, [aiCardCollapsed]);

  const openAttachment = async (att: AttachPreview) => {
    const name = (att.filename || '').trim() || 'Attachment';
    if (att.file_id) {
      setDirectPreview(null);
      setViewerFileId(att.file_id);
      setViewerFileName(name);
      return;
    }
    if (att.id != null && att.id > 0) {
      const pending = ((att.risk_verdict || 'unscanned').toLowerCase() === 'unscanned');
      if (pending) {
        Alert.alert('Attachment', 'This attachment is pending security review.');
      }
      setAttOpening(true);
      try {
        const downloaded = await downloadMessageAttachment(att.id, name);
        setViewerFileId(null);
        setDirectPreview({
          uri: downloaded.uri,
          name: downloaded.filename || name,
          mime: downloaded.mime,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : '';
        const stillPending = pending
          || /pending security|security check in progress|security verification/i.test(message);
        if (!stillPending) {
          Alert.alert('Attachment', message || 'Could not open attachment');
        } else if (!pending) {
          Alert.alert('Attachment', 'This attachment is pending security review.');
        }
      } finally {
        setAttOpening(false);
      }
      return;
    }
    Alert.alert('Attachment', 'Still importing…');
  };

  const openMessageFullscreen = (m: EmailMessage) => {
    setComposeFullscreen(false);
    setFullscreenMessage(m);
  };

  const toggleMessageBody = (id: number) => {
    setOpenMessageIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const renderExpandButton = (m: EmailMessage) => (
    <TouchableOpacity
      onPress={() => openMessageFullscreen(m)}
      style={styles.expandBtn}
      hitSlop={8}
      accessibilityLabel="Full screen"
    >
      <Ionicons name="scan-outline" size={20} color={colors.textSecondary} />
    </TouchableOpacity>
  );

  const lastMessage = messages[messages.length - 1] ?? null;

  const openLastMessageMenu = useCallback(() => {
    lastKebabRef.current?.measureInWindow((x, y, w, h) => {
      const { width: screenWidth, height: screenHeight } = Dimensions.get('window');
      const menuH = 112;
      const below = y + h + 6;
      const top = below + menuH > screenHeight - 12 ? Math.max(8, y - menuH - 6) : below;
      setMsgMenuAnchor({ top, right: Math.max(8, screenWidth - x - w) });
      setMsgMenuVisible(true);
    });
  }, []);

  const forwardLastMessage = async () => {
    setMsgMenuVisible(false);
    if (!lastMessage) return;
    if (!ws) {
      Alert.alert('Forward', 'Workspace is required.');
      return;
    }
    try {
      setBusy(true);
      try {
        await persistDraft();
      } catch {
        /* still start a new compose */
      }
      const subject = fwdSubject(thread?.subject || lastMessage.subject);
      const res = await composeMailboxEmail({ workspace_id: ws, subject });
      if (res.draft?.id) {
        await patchMailboxDraft(res.draft.id, {
          subject,
          body_text: formatForwardedBody(lastMessage, thread?.subject),
          to: [],
        });
      }
      if (res.thread?.id) {
        router.replace({
          pathname: '/email-sync/thread/[id]',
          params: {
            id: String(res.thread.id),
            workspaceId: String(ws),
            filter: 'drafts',
            compose: '1',
            newMessage: '1',
          },
        } as any);
      }
    } catch (e: any) {
      Alert.alert('Forward', emailApiError(e, 'Could not start forward'));
    } finally {
      setBusy(false);
    }
  };

  const printLastMessage = () => {
    setMsgMenuVisible(false);
    if (!lastMessage) return;
    printEmailMessage(lastMessage, thread?.subject);
  };

  const renderLastMessageKebab = (m: EmailMessage) => {
    if (lastMessage?.id !== m.id) return null;
    return (
      <View ref={lastKebabRef} collapsable={false}>
        <TouchableOpacity
          onPress={openLastMessageMenu}
          style={styles.expandBtn}
          hitSlop={8}
          accessibilityLabel="More actions"
          accessibilityRole="button"
        >
          <Ionicons name="ellipsis-vertical" size={20} color={colors.textSecondary} />
        </TouchableOpacity>
      </View>
    );
  };

  const renderFullMessage = (m: EmailMessage) => {
    const out = m.direction === 'outbound';
    const fromName = out ? 'You' : senderDisplayName(m.from_address) || m.from_address || 'Them';
    const when = formatEmailWhen(m.provider_received_at);
    if (Platform.OS === 'web') {
      return (
        <View key={m.id} style={[styles.bubble, out && styles.outbound]}>
          <View style={styles.bubbleHead}>
            <UserAvatar person={out ? { name: 'You' } : personFromEmailHeader(m.from_address)} size={28} style={{ marginRight: 8 }} />
            <View style={styles.bubbleHeadText}>
              <Text style={styles.from} numberOfLines={1}>
                {fromName}
              </Text>
              <Text style={styles.meta} numberOfLines={1}>
                {' · '}
                {when}
              </Text>
            </View>
            {renderLastMessageKebab(m)}
            {renderExpandButton(m)}
          </View>
          <EmailHtmlBody
            html={m.body_html}
            text={m.body_text}
            tall={dismissed}
            reserveBottom={(m.attachments || []).length ? 56 : 0}
          />
          <View style={{ flexShrink: 0 }}>
            <AttachmentNamesRow
              attachments={m.attachments}
              onOpen={openAttachment}
              style={{ marginTop: 8 }}
            />
          </View>
        </View>
      );
    }
    const toLine = messageToLine(m);
    return (
      <View key={m.id} style={styles.messageRow}>
        <View style={styles.bubbleHead}>
          <UserAvatar person={out ? { name: 'You' } : personFromEmailHeader(m.from_address)} size={32} style={{ marginRight: 8 }} />
          <TouchableOpacity
            style={styles.collapsedTitle}
            onPress={() => toggleMessageBody(m.id)}
            accessibilityRole="button"
            accessibilityLabel={`Collapse message from ${fromName}`}
          >
            <Text style={styles.from} numberOfLines={1}>
              {fromName}
            </Text>
            <Text style={styles.collapsedWhen} numberOfLines={1}>
              {when}
            </Text>
          </TouchableOpacity>
            {renderLastMessageKebab(m)}
            {renderExpandButton(m)}
          </View>
          {toLine ? (
          <Text style={styles.toLine} numberOfLines={1}>
            {toLine}
          </Text>
        ) : null}
        <EmailHtmlBody
          html={m.body_html}
          text={m.body_text}
          tall={dismissed}
          plain
          reserveBottom={(m.attachments || []).length ? 56 : 0}
        />
        <View style={{ flexShrink: 0 }}>
          <AttachmentNamesRow
            attachments={m.attachments}
            onOpen={openAttachment}
            style={{ marginTop: 8 }}
          />
        </View>
      </View>
    );
  };

  const renderCollapsedMessage = (m: EmailMessage) => {
    const out = m.direction === 'outbound';
    const fromName = out ? 'You' : senderDisplayName(m.from_address) || m.from_address || 'Them';
    const when = formatEmailWhen(m.provider_received_at);
    const preview = messagePreviewText(m);
    return (
      <View key={m.id} style={styles.collapsedRow}>
        <UserAvatar person={out ? { name: 'You' } : personFromEmailHeader(m.from_address)} size={32} style={{ marginRight: 8, marginTop: 2 }} />
        <TouchableOpacity
          style={styles.collapsedMain}
          onPress={() => toggleMessageBody(m.id)}
          accessibilityRole="button"
          accessibilityLabel={`Expand message from ${fromName}`}
        >
          <View style={styles.collapsedTitle}>
            <Text style={styles.from} numberOfLines={1}>
              {fromName}
            </Text>
            <Text style={styles.collapsedWhen} numberOfLines={1}>
              {when}
            </Text>
          </View>
          {preview ? (
            <Text style={styles.snippet} numberOfLines={1}>
              {preview}
            </Text>
          ) : null}
        </TouchableOpacity>
        {renderLastMessageKebab(m)}
        {renderExpandButton(m)}
      </View>
    );
  };

  const renderMobileMessage = (m: EmailMessage) =>
    openMessageIds.includes(m.id) ? renderFullMessage(m) : renderCollapsedMessage(m);

  const renderStackCount = (hiddenCount: number) => (
    <View key="thread-stack-count" style={styles.stackCountOnLine}>
      <TouchableOpacity
        style={styles.stackCount}
        onPress={() => setThreadStackExpanded(true)}
        hitSlop={10}
        accessibilityRole="button"
        accessibilityLabel={`Show ${hiddenCount} more ${hiddenCount === 1 ? 'message' : 'messages'}`}
      >
        <Text style={styles.stackCountText}>{hiddenCount}</Text>
      </TouchableOpacity>
    </View>
  );

  const renderThreadMessages = () => {
    if (Platform.OS === 'web') return messages.map(renderFullMessage);
    if (messages.length <= 3 || threadStackExpanded) return messages.map(renderMobileMessage);
    const hiddenCount = messages.length - 3;
    return (
      <>
        {renderMobileMessage(messages[0])}
        {renderStackCount(hiddenCount)}
        {renderMobileMessage(messages[messages.length - 2])}
        {renderMobileMessage(messages[messages.length - 1])}
      </>
    );
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        <ActivityIndicator style={{ marginTop: 40 }} color="#007AFF" />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View
        ref={rootRef}
        collapsable={false}
        onLayout={onRootLayout}
        style={{ flex: 1, paddingBottom: kbInset, backgroundColor: colors.background }}
      >
        {fullscreenMessage ? (
          <View style={[styles.header, { paddingTop: 6 }]}>
            <View style={[styles.headerBody, { flexDirection: 'row', alignItems: 'center' }]}>
              <UserAvatar
                person={
                  fullscreenMessage.direction === 'outbound'
                    ? { name: 'You' }
                    : personFromEmailHeader(fullscreenMessage.from_address)
                }
                size={28}
                style={{ marginRight: 8 }}
              />
              <View style={styles.bubbleHeadText}>
                <Text style={styles.from} numberOfLines={1}>
                  {fullscreenMessage.direction === 'outbound'
                    ? 'You'
                    : senderDisplayName(fullscreenMessage.from_address) || fullscreenMessage.from_address || 'Them'}
                </Text>
                <Text style={styles.meta} numberOfLines={1}>
                  {' · '}
                  {formatEmailWhen(fullscreenMessage.provider_received_at)}
                </Text>
              </View>
            </View>
            <FeedbackTouchable
              style={styles.iconBtn}
              onPress={() => setFullscreenMessage(null)}
              accessibilityLabel="Exit full screen"
            >
              <AppHeaderIcon name="contract-outline" color={colors.text} />
            </FeedbackTouchable>
          </View>
        ) : composeFullscreen ? (
          <View style={[styles.header, { paddingTop: 6 }]}>
            <AppBackButton
              onPress={() => {
                if (isNewCompose) {
                  router.back();
                  return;
                }
                Keyboard.dismiss();
                setComposeFullscreen(false);
              }}
            />
            <View style={styles.headerBody}>
              <AppHeaderTitle fill={false} size={18} shrink={false} style={{ flexShrink: 1 }}>
                {isNewCompose ? 'New message' : 'Compose'}
              </AppHeaderTitle>
            </View>
          </View>
        ) : (
          <View style={styles.header}>
            <AppBackButton />
            <View style={styles.headerBody}>
              <AppHeaderTitle fill={false} size={18} shrink={false} style={{ flexShrink: 1 }}>
                {isNewCompose
                  ? 'New message'
                  : truncateAppHeaderTitle(thread?.subject || 'Conversation')}
              </AppHeaderTitle>
              {Number.isFinite(threadId) && threadId > 0 ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 2, minWidth: 0, gap: 12 }}>
                  <ClientsButton itemType="email_thread" itemId={threadId} compact allowCreate />
                  <CreateTaskLink label="Tasks" source_type="email_thread" source_id={threadId} />
                </View>
              ) : null}
            </View>
            {!dismissed && !isNewCompose && thread ? (
              <FeedbackTouchable
                style={styles.iconBtn}
                accessibilityLabel={
                  thread.attention_status === 'awaiting_reply' ? 'Stop awaiting' : 'Mark awaiting reply'
                }
                onPress={async () => {
                  try {
                    if (thread.attention_status === 'awaiting_reply') await stopMailboxThreadAwaiting(threadId);
                    else await markMailboxThreadAwaiting(threadId);
                    await load();
                  } catch (e) {
                    Alert.alert('Awaiting', emailApiError(e, 'Could not update awaiting'));
                  }
                }}
              >
                <AppHeaderIcon
                  name={thread.attention_status === 'awaiting_reply' ? 'pause-circle-outline' : 'time-outline'}
                  color={colors.text}
                />
              </FeedbackTouchable>
            ) : null}
            <FeedbackTouchable
              style={styles.iconBtn}
              onPress={async () => {
                if (dismissed) await undismissMailboxThread(threadId);
                else await dismissMailboxThread(threadId);
                router.back();
              }}
              accessibilityLabel={dismissed ? 'Restore' : 'Dismiss'}
            >
              <AppHeaderIcon name={dismissed ? 'arrow-undo' : 'close-circle-outline'} color={colors.text} />
            </FeedbackTouchable>
            {!dismissed && !isNewCompose && (
              <FeedbackTouchable
                style={styles.iconBtn}
                onPress={() => {
                  void goNextPending();
                }}
                accessibilityLabel="Skip to next thread"
              >
                <AppHeaderIcon name="play-skip-forward-outline" color={colors.text} />
              </FeedbackTouchable>
            )}
          </View>
        )}

        {!fullscreenMessage && !composeFullscreen && !isNewCompose && Number.isFinite(threadId) && threadId > 0 ? (
          <View style={{ paddingHorizontal: 12, paddingTop: 4 }}>
            <ClientContextStrip itemType="email_thread" itemId={threadId} />
          </View>
        ) : null}

        {fullscreenMessage ? (
          <View style={{ flex: 1, minHeight: 0, backgroundColor: colors.isDark ? colors.background : '#F3F4F6' }}>
            <TextFindBar
              query={fullscreenFindQuery}
              onQueryChange={(value) => {
                setFullscreenFindQuery(value);
                setFullscreenFindActive(0);
                const plain = messagePlainBody(fullscreenMessage);
                setFullscreenFindCount(countTextMatches(plain, value));
              }}
              matchCount={fullscreenFindCount}
              activeIndex={fullscreenFindActive}
              onStep={(direction) => {
                if (!fullscreenFindCount) return;
                setFullscreenFindActive(
                  (prev) => (prev + direction + fullscreenFindCount) % fullscreenFindCount,
                );
              }}
              colors={{
                text: colors.text,
                textSecondary: colors.textSecondary,
                border: colors.border,
                background: colors.background,
                card: colors.card || colors.surface,
                primary: colors.primary,
              }}
              placeholder="Find in email"
            />
            <View style={{ flex: 1, paddingHorizontal: 12, paddingTop: 8, minHeight: 0 }}>
              <EmailHtmlBody
                html={fullscreenMessage.body_html}
                text={fullscreenMessage.body_text}
                fill
                findQuery={fullscreenFindQuery}
                findActiveIndex={fullscreenFindActive}
                onFindResult={(result) => {
                  setFullscreenFindCount(result.count);
                }}
              />
            </View>
            <View
              style={{
                flexShrink: 0,
                paddingHorizontal: 12,
                paddingTop: 10,
                paddingBottom: 12,
                borderTopWidth: StyleSheet.hairlineWidth,
                borderTopColor: colors.border,
                backgroundColor: colors.background,
              }}
            >
              <AttachmentNamesRow
                attachments={fullscreenMessage.attachments}
                onOpen={openAttachment}
                maxVisible={8}
              />
            </View>
          </View>
        ) : isNewCompose ? null : threadCollapsedForCompose ? (
          <TouchableOpacity
            style={styles.sectionPeek}
            onPress={() => {
              setComposeFullscreen(false);
              setThreadCollapsedForCompose(false);
              setComposing(false);
              Keyboard.dismiss();
            }}
            accessibilityRole="button"
            accessibilityLabel="Show conversation"
          >
            <Text style={styles.sectionPeekText} numberOfLines={1}>
              {truncateAppHeaderTitle(thread?.subject || 'Conversation')}
            </Text>
          </TouchableOpacity>
        ) : (
        <View style={{ flex: 1, minHeight: 0 }}>
        <ScrollView
          style={{
            flex: 1,
            backgroundColor: colors.background,
          }}
          contentContainerStyle={{
            flexGrow: 1,
            paddingTop: 8,
            paddingBottom: 16,
          }}
          keyboardShouldPersistTaps="handled"
          pinchGestureEnabled
        >
          {!sendReady && (
            <TouchableOpacity
              onPress={() => router.push('/email-sync/mailbox' as any)}
              style={styles.banner}
            >
              <Text style={styles.bannerTxt}>This mailbox can read but not send. Tap to reconnect.</Text>
            </TouchableOpacity>
          )}

          {pendingSend && (pendingSend.status === 'reconcile_needed' || pendingSend.status === 'failed') && (
            <View style={styles.banner}>
              <Text style={styles.bannerTxt}>
                {pendingSend.status === 'failed' ? 'Send failed.' : 'Send could not be confirmed.'}
                {pendingSend.error_message ? ` ${pendingSend.error_message}` : ''}
              </Text>
              <TouchableOpacity
                onPress={async () => {
                  try {
                    await reconcileMailboxSend(pendingSend.id);
                    await load();
                  } catch (e) {
                    Alert.alert('Reconcile', emailApiError(e, 'Failed'));
                  }
                }}
                style={{ marginTop: 8 }}
              >
                <Text style={{ color: '#007AFF', fontWeight: '700' }}>Check send status</Text>
              </TouchableOpacity>
            </View>
          )}

          {hasMore && messages[0] ? (
            <TouchableOpacity onPress={() => load(messages[0].id)} style={{ alignSelf: 'center', padding: 8 }}>
              <Text style={{ color: '#007AFF', fontWeight: '600' }}>Earlier messages</Text>
            </TouchableOpacity>
          ) : null}

          {renderThreadMessages()}
        </ScrollView>
        </View>
        )}

        {!dismissed && !fullscreenMessage && showDraftPeek ? (
          <TouchableOpacity
            style={styles.draftPeek}
            onPress={() => {
              setComposing(true);
              setAiDetailsOpen(false);
              setAiCardOpen(false);
              if (Platform.OS !== 'web') setComposeFullscreen(true);
            }}
            accessibilityRole="button"
            accessibilityLabel="Open draft reply"
          >
            <Ionicons name="create-outline" size={18} color={colors.textSecondary} />
            <Text style={styles.draftPeekText} numberOfLines={1}>
              {draftPeekText}
            </Text>
            <Ionicons name="chevron-up" size={16} color={colors.textSecondary} />
          </TouchableOpacity>
        ) : !dismissed && !fullscreenMessage ? (
          <View
            style={[
              styles.composePanel,
              composeFill
                ? { flexGrow: 1, flexShrink: 1, flexBasis: 0, minHeight: 0 }
                : {
                    flexGrow: 0,
                    flexShrink: 0,
                    maxHeight: Math.round(windowHeight * 0.58),
                  },
            ]}
          >
          <ComposeChrome
            scroll={!aiCardCollapsed}
            scrollRef={composeScrollRef}
            style={
              aiCardCollapsed
                ? { flexGrow: 0, flexShrink: 0 }
                : composeFill
                  ? { flexGrow: 0, flexShrink: 1, maxHeight: 220 }
                  : { flexGrow: 0, flexShrink: 0 }
            }
            onScroll={(e) => {
              composeScrollYRef.current = e.nativeEvent.contentOffset.y;
            }}
            onLayout={(e) => {
              composeScrollHRef.current = e.nativeEvent.layout.height;
            }}
          >
            {!isNewCompose ? (
            <View style={styles.actions}>
              {aiCardCollapsed ? (
                <View style={styles.aiSummaryBar}>
                  <TouchableOpacity
                    style={styles.aiSummaryToggle}
                    onPress={() => {
                      setAiDetailsOpen(true);
                      setAiCardOpen(true);
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: false }}
                    accessibilityLabel={aiSummaryLabel}
                  >
                    <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
                    <Text style={styles.aiSummaryText} numberOfLines={1}>
                      {aiSummaryLabel}
                    </Text>
                  </TouchableOpacity>
                  {drafting ? (
                    <ActivityIndicator size="small" color="#007AFF" accessibilityLabel="Drafting reply" />
                  ) : null}
                  <TouchableOpacity
                    style={[styles.generateBtn, { opacity: drafting || busy ? 0.5 : 1 }]}
                    onPress={() => void generate()}
                    disabled={drafting || busy || !sendReady}
                    accessibilityLabel={drafting ? 'Drafting reply' : 'Generate'}
                  >
                    <Text style={styles.generateBtnText}>{drafting ? 'Drafting' : 'Generate'}</Text>
                  </TouchableOpacity>
                </View>
              ) : (
              <>
              <TouchableOpacity
                style={styles.aiSummaryBar}
                onPress={() => {
                  setAiDetailsOpen(false);
                  setAiCardOpen(false);
                }}
                accessibilityRole="button"
                accessibilityState={{ expanded: true }}
                accessibilityLabel={aiSummaryLabel}
              >
                <Ionicons name="chevron-down" size={16} color={colors.textSecondary} />
                <Text style={styles.aiSummaryText} numberOfLines={1}>
                  {aiSummaryLabel}
                </Text>
              </TouchableOpacity>
              {(analysis || analysisLoading || grabdocsResearchOn) ? (
                <View style={styles.insight}>
                  {grabdocsResearchOn ? (
                    <View style={{ marginBottom: analysis || analysisLoading ? 10 : 0 }}>
                      <TouchableOpacity
                        style={styles.workspaceHeader}
                        onPress={toggleWorkspaceOpen}
                        accessibilityRole="button"
                        accessibilityState={{ expanded: workspaceOpen }}
                      >
                        <Ionicons
                          name={workspaceOpen ? 'chevron-down' : 'chevron-forward'}
                          size={16}
                          color={colors.textSecondary}
                        />
                        <Text style={{ fontSize: 13, fontWeight: '600', color: colors.textSecondary, flex: 1 }}>
                          Workspace search
                        </Text>
                        {workspaceOpen && researchAiSuggested ? (
                          <Text style={{ fontSize: 10, color: colors.textSecondary }}>AI suggested</Text>
                        ) : null}
                      </TouchableOpacity>
                      {workspaceOpen ? (
                        <View style={{ marginTop: 8, gap: 8 }}>
                          <TextInput
                            style={styles.researchInput}
                            value={researchQuestion}
                            onChangeText={(v) => {
                              setResearchQuestion(v);
                              setResearchAiSuggested(false);
                            }}
                            placeholder="What should GrabDocs look up?"
                            placeholderTextColor={colors.textSecondary}
                            onFocus={() => {
                              setAiCardOpen(true);
                              scrollFocusedInputSoon();
                            }}
                            multiline
                            editable={!workspaceGenerating && !drafting && !busy}
                          />
                          {researchStatusLine ? (
                            <Text style={{ fontSize: 12, color: colors.textSecondary }}>{researchStatusLine}</Text>
                          ) : null}
                          <TouchableOpacity
                            style={[
                              styles.secondaryBtn,
                              (!researchQuestion.trim() || drafting || workspaceGenerating || busy) && { opacity: 0.45 },
                            ]}
                            disabled={!researchQuestion.trim() || drafting || workspaceGenerating || busy}
                            onPress={() => void researchAndGenerate()}
                            accessibilityRole="button"
                            accessibilityLabel="Generate from Workspace"
                          >
                            <Text style={styles.secondaryBtnText}>Generate from Workspace</Text>
                          </TouchableOpacity>
                          {researchNote ? (
                            <Text style={{ fontSize: 12, color: colors.textSecondary }}>{researchNote}</Text>
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  ) : null}
                  {analysisLoading && !analysis ? (
                    <Text style={{ fontSize: 12, color: colors.textSecondary }}>Understanding this email…</Text>
                  ) : null}
                  {analysis?.intent_summary ? (
                    <Text style={{ fontSize: 12, color: colors.text, marginBottom: 4 }}>
                      <Text style={{ fontWeight: '700' }}>AI detected: </Text>
                      {analysis.intent_summary}
                    </Text>
                  ) : null}
                  {(analysis?.requests || []).map((r, i) => (
                    <Text key={`${r.label}-${i}`} style={{ fontSize: 12, color: colors.text, marginTop: 2 }}>
                      {requestIcon(r.type)} {r.label}
                    </Text>
                  ))}
                  {analysis?.thread_summary ? (
                    <TouchableOpacity onPress={() => setShowSummary((s) => !s)} style={{ marginTop: 6 }}>
                      <Text style={{ fontSize: 11, color: colors.textSecondary, textDecorationLine: 'underline' }}>
                        {showSummary ? 'Hide summary' : 'Summary'}
                      </Text>
                      {showSummary ? (
                        <Text style={{ fontSize: 12, color: colors.textSecondary, marginTop: 4 }}>{analysis.thread_summary}</Text>
                      ) : null}
                    </TouchableOpacity>
                  ) : null}
                </View>
              ) : null}
              <TextInput
                style={styles.customInput}
                value={customInstructions}
                onChangeText={setCustomInstructions}
                placeholder="Tell AI anything to include…"
                placeholderTextColor={colors.textSecondary}
                onFocus={() => {
                  setAiCardOpen(true);
                  scrollFocusedInputSoon();
                }}
                editable={!drafting && !busy}
              />
              <View style={styles.actionRow}>
                <TouchableOpacity
                  style={[styles.toneSelect, (drafting || busy) && { opacity: 0.5 }]}
                  onPress={() => setToneMenu(true)}
                  disabled={drafting || busy}
                  accessibilityRole="button"
                  accessibilityLabel={`Tone, ${toneLabel}`}
                >
                  <Text style={{ color: colors.text, fontSize: 14, flexShrink: 1 }} numberOfLines={1}>
                    {toneLabel}
                  </Text>
                  <Ionicons name="chevron-down" size={14} color={colors.textSecondary} />
                </TouchableOpacity>
                {showReplyAll ? (
                  <TouchableOpacity
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 0, paddingVertical: 6 }}
                    hitSlop={{ top: 8, bottom: 8, left: 4, right: 8 }}
                    onPress={() => {
                      if (drafting || busy) return;
                      const next = !replyAll;
                      setReplyAll(next);
                      const mode = next ? 'reply_all' : 'reply';
                      const recips = computeReplyRecipients(messages, replyFrom, mode);
                      setTo(recips.to.join(', '));
                      setCc(recips.cc.join(', '));
                      if (recips.cc.length) setCcOpen(true);
                      if (draft) {
                        void patchMailboxDraft(draft.id, {
                          reply_mode: mode,
                          to: recips.to,
                          cc: recips.cc,
                        }).catch(() => {});
                      }
                    }}
                    disabled={drafting || busy}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: replyAll }}
                    accessibilityLabel="Reply all"
                  >
                    <Ionicons
                      name={replyAll ? 'checkbox' : 'square-outline'}
                      size={18}
                      color={replyAll ? '#007AFF' : colors.textSecondary}
                    />
                    <Text style={{ fontSize: 13, color: colors.text }} numberOfLines={1}>Reply all</Text>
                  </TouchableOpacity>
                ) : null}
                <View style={{ flex: 1, minWidth: 4 }} />
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  {drafting ? (
                    <ActivityIndicator size="small" color="#007AFF" accessibilityLabel="Drafting reply" />
                  ) : null}
                  <TouchableOpacity
                    style={[styles.generateBtn, { opacity: drafting || busy ? 0.5 : 1 }]}
                    onPress={() => void generate()}
                    disabled={drafting || busy || !sendReady}
                    accessibilityLabel={drafting ? 'Drafting reply' : 'Generate'}
                  >
                    <Text style={styles.generateBtnText}>{drafting ? 'Drafting' : 'Generate'}</Text>
                  </TouchableOpacity>
                </View>
              </View>
              </>
              )}
            </View>
            ) : null}

            {composing && draft ? (
              <View style={styles.composeHeaderSection}>
                <View style={styles.composeHeaderFields}>
                  <View style={styles.fromBlock}>
                    <Text style={styles.label}>From</Text>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[styles.fieldInput, { paddingVertical: 0 }]} numberOfLines={2}>
                        {replyFrom?.from_address || 'Connected mailbox'}
                      </Text>
                      {replyFrom?.using_send_as_alias && replyFrom.mailbox_address ? (
                        <Text style={{ color: colors.textSecondary, fontSize: 11, marginTop: 2 }}>
                          Via {replyFrom.mailbox_address}
                        </Text>
                      ) : null}
                      {replyFrom?.forward_without_send_as && replyFrom.customer_addressed ? (
                        <Text style={[styles.bannerTxt, { marginTop: 4, fontSize: 11 }]}>
                          Customer wrote to {replyFrom.customer_addressed}. Send-as isn’t set for that address, so this sends from{' '}
                          {replyFrom.from_address}.
                        </Text>
                      ) : null}
                    </View>
                  </View>
                  <RecipientAddressField
                    label="To"
                    value={to}
                    onChangeText={setTo}
                    editable={!drafting && !busy}
                    placeholder="Name or email"
                    textColor={colors.text}
                    secondaryColor={colors.textSecondary}
                    borderColor={colors.border}
                    menuColor={colors.isDark ? '#111827' : '#ffffff'}
                    searchContacts={searchMailboxContacts}
                    trailing={
                      !ccOpen || !bccOpen ? (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 8 }}>
                          {!ccOpen ? (
                            <TouchableOpacity
                              onPress={() => setCcOpen(true)}
                              hitSlop={8}
                              accessibilityRole="link"
                              accessibilityLabel="Show Cc"
                            >
                              <Text style={styles.headerLink}>Cc</Text>
                            </TouchableOpacity>
                          ) : null}
                          {!bccOpen ? (
                            <TouchableOpacity
                              onPress={() => setBccOpen(true)}
                              hitSlop={8}
                              accessibilityRole="link"
                              accessibilityLabel="Show Bcc"
                            >
                              <Text style={styles.headerLink}>Bcc</Text>
                            </TouchableOpacity>
                          ) : null}
                        </View>
                      ) : null
                    }
                    onCommit={(addrs) => {
                      if (!draft) return;
                      void patchMailboxDraft(draft.id, { to: addrs }).catch(() => {});
                    }}
                  />
                  {ccOpen ? (
                    <RecipientAddressField
                      label="Cc"
                      value={cc}
                      onChangeText={setCc}
                      editable={!drafting && !busy}
                      placeholder="Name or email"
                      textColor={colors.text}
                      secondaryColor={colors.textSecondary}
                      borderColor={colors.border}
                      menuColor={colors.isDark ? '#111827' : '#ffffff'}
                      searchContacts={searchMailboxContacts}
                      trailing={
                        <TouchableOpacity
                          onPress={() => {
                            setCc('');
                            setCcOpen(false);
                            if (draft) void patchMailboxDraft(draft.id, { cc: [] }).catch(() => {});
                          }}
                          disabled={drafting || busy}
                          hitSlop={8}
                          accessibilityRole="button"
                          accessibilityLabel="Remove Cc"
                          style={{ paddingLeft: 8, paddingVertical: 4 }}
                        >
                          <Ionicons name="close" size={18} color={colors.textSecondary} />
                        </TouchableOpacity>
                      }
                      onCommit={(addrs) => {
                        if (!draft) return;
                        void patchMailboxDraft(draft.id, { cc: addrs }).catch(() => {});
                      }}
                    />
                  ) : null}
                  {bccOpen ? (
                    <RecipientAddressField
                      label="Bcc"
                      value={bcc}
                      onChangeText={setBcc}
                      editable={!drafting && !busy}
                      placeholder="Name or email"
                      textColor={colors.text}
                      secondaryColor={colors.textSecondary}
                      borderColor={colors.border}
                      menuColor={colors.isDark ? '#111827' : '#ffffff'}
                      searchContacts={searchMailboxContacts}
                      trailing={
                        <TouchableOpacity
                          onPress={() => {
                            setBcc('');
                            setBccOpen(false);
                            if (draft) void patchMailboxDraft(draft.id, { bcc: [] }).catch(() => {});
                          }}
                          disabled={drafting || busy}
                          hitSlop={8}
                          accessibilityRole="button"
                          accessibilityLabel="Remove Bcc"
                          style={{ paddingLeft: 8, paddingVertical: 4 }}
                        >
                          <Ionicons name="close" size={18} color={colors.textSecondary} />
                        </TouchableOpacity>
                      }
                      onCommit={(addrs) => {
                        if (!draft) return;
                        void patchMailboxDraft(draft.id, { bcc: addrs }).catch(() => {});
                      }}
                    />
                  ) : null}
                  <View style={styles.headerField}>
                    <Text style={styles.label}>Subj</Text>
                    <TextInput
                      style={styles.fieldInput}
                      value={subject}
                      onChangeText={setSubject}
                      onFocus={() => {
                        setAiCardOpen(false);
                        scrollFocusedInputSoon();
                      }}
                      editable={!drafting && !busy}
                      onEndEditing={() => void persistDraft().catch(() => {})}
                    />
                  </View>
                </View>
              </View>
            ) : null}
          </ComposeChrome>
          {composing && draft ? (
            <View style={[styles.composer, composeFill && { flex: 1, minHeight: 160 }]}>
              {suggestedReply ? (
                <Text style={{ fontSize: 11, color: colors.textSecondary, marginBottom: 4 }}>
                  AI prepared a suggested reply — review before sending.
                </Text>
              ) : null}
                <View style={[{ position: 'relative' }, composeFill && { flex: 1, minHeight: 160 }]}>
                  {drafting && !workspaceGenerating ? (
                    <View
                      style={{
                        ...StyleSheet.absoluteFillObject,
                        zIndex: 2,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: colors.isDark ? 'rgba(0,0,0,0.55)' : 'rgba(255,255,255,0.85)',
                        borderRadius: Platform.OS === 'web' ? 12 : 0,
                      }}
                    >
                      <ActivityIndicator color="#007AFF" />
                      <Text style={{ marginTop: 6, fontSize: 13, color: colors.textSecondary }}>Drafting</Text>
                    </View>
                  ) : null}
                  <TextInput
                    key={bodyKey}
                    style={[
                      styles.input,
                      composeFill
                        ? { flex: 1, minHeight: 160 }
                        : styles.inputCollapsed,
                      drafting ? { opacity: 0.45 } : null,
                    ]}
                    value={body}
                    onChangeText={(v) => {
                      const decision = resolveComposerBody({
                        current: bodyRef.current,
                        incoming: v,
                        lock: regenLockRef.current,
                        inFlight: generateInFlightRef.current,
                        source: 'user',
                      });
                      if (!decision.accept) {
                        if (bodyRef.current !== decision.body) {
                          setBody(decision.body);
                          setBodyKey((k) => k + 1);
                        }
                        return;
                      }
                      if (regenLockRef.current && decision.body === regenLockRef.current.body) return;
                      replacedBodyRef.current = null;
                      regenLockRef.current = null;
                      setSuggestedReply(false);
                      userHasTypedRef.current = true;
                      autoSuggestCancelledRef.current = true;
                      setBody(decision.body);
                    }}
                    placeholder={isNewCompose ? 'Write your message…' : 'Reply'}
                    placeholderTextColor={colors.textSecondary}
                    multiline
                    textAlignVertical="top"
                    onFocus={() => {
                      setAiCardOpen(false);
                      setAiDetailsOpen(false);
                      if (Platform.OS !== 'web') setComposeFullscreen(true);
                    }}
                    onContentSizeChange={() => {
                      if (keyboardOpen) scrollFocusedInputSoon();
                    }}
                    editable={!drafting && !busy}
                    onEndEditing={() => void persistDraft().catch(() => {})}
                  />
                </View>
                {(draft.attachments || []).length > 0 && (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 6 }}>
                    {(draft.attachments || []).map((a) => (
                      <TouchableOpacity
                        key={a.id}
                        style={styles.chip}
                        onPress={() => {
                          const name = a.filename || 'Attachment';
                          const buttons: { text: string; style?: 'cancel' | 'destructive'; onPress?: () => void }[] = [
                            { text: 'Cancel', style: 'cancel' },
                          ];
                          if (a.file_id) {
                            buttons.push({
                              text: 'Open',
                              onPress: () => {
                                setDirectPreview(null);
                                setViewerFileId(a.file_id!);
                                setViewerFileName(name);
                              },
                            });
                          }
                          buttons.push({
                            text: 'Remove',
                            style: 'destructive',
                            onPress: async () => {
                              await deleteDraftAttachment(draft.id, a.id);
                              await load();
                              setComposing(true);
                            },
                          });
                          Alert.alert(name, undefined, buttons);
                        }}
                      >
                        <Text style={{ color: colors.text, fontSize: 12 }} numberOfLines={1}>
                          {a.filename || `File ${a.id}`} ×
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
              </View>
            ) : null}
          {composing && draft ? (
            <View style={[styles.composeFooter, { paddingBottom: keyboardOpen ? 0 : 4 }]}>
              <View style={styles.tools}>
                <TouchableOpacity
                  onPress={() => {
                    setFullscreenMessage(null);
                    setComposeFullscreen((v) => !v);
                  }}
                  style={styles.toolBtn}
                  accessibilityLabel={composeFullscreen ? 'Exit full screen' : 'Full screen'}
                  accessibilityRole="button"
                >
                  <Ionicons
                    name={composeFullscreen ? 'contract-outline' : 'scan-outline'}
                    size={22}
                    color={colors.text}
                  />
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setAttachMenu(true)} style={styles.toolBtn} disabled={drafting || busy}>
                  <Ionicons name="attach" size={22} color={colors.text} />
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={async () => {
                    try {
                      await deleteMailboxDraft(draft.id);
                      setDraft(null);
                      setComposing(false);
                      setComposeFullscreen(false);
                      setAiDetailsOpen(true);
                      setSuggestedReply(false);
                      if (isNewCompose) router.back();
                    } catch (e: any) {
                      if (e?.response?.status === 409) Alert.alert('Discard', 'Undo the pending send first.');
                      else Alert.alert('Discard', emailApiError(e, 'Failed'));
                    }
                  }}
                  style={styles.toolBtn}
                  disabled={drafting || busy}
                >
                  <Ionicons name="trash-outline" size={20} color={colors.textSecondary} />
                </TouchableOpacity>
                <View style={{ flex: 1, minWidth: 4 }} />
                <View style={styles.sendRow}>
                  <TouchableOpacity
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 0 }}
                    onPress={() => {
                      const next = !expectsReply;
                      setExpectsReply(next);
                      if (draft) void patchMailboxDraft(draft.id, { expects_reply: next }).catch(() => {});
                    }}
                    disabled={drafting || busy}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: expectsReply }}
                    accessibilityLabel="Await reply"
                  >
                    <Ionicons
                      name={expectsReply ? 'checkbox' : 'square-outline'}
                      size={18}
                      color={expectsReply ? '#007AFF' : colors.textSecondary}
                    />
                    <Text style={{ fontSize: 12, color: colors.text }} numberOfLines={1}>
                      Await reply
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.sendNext, (busy || !sendReady || drafting || (isNewCompose && !emailsFromAddressText(to).length)) && { opacity: 0.5 }]}
                    onPress={() => send(true)}
                    disabled={busy || !sendReady || drafting || (isNewCompose && !emailsFromAddressText(to).length)}
                    accessibilityLabel="Send and next"
                  >
                    <Ionicons name="paper-plane" size={14} color="#fff" />
                    <Text style={styles.sendNextTxt} numberOfLines={1}>
                      {busy ? 'Sending…' : 'Send & Next'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.sendOnly, (busy || !sendReady || drafting || (isNewCompose && !emailsFromAddressText(to).length)) && { opacity: 0.5 }]}
                    onPress={() => send(false)}
                    disabled={busy || !sendReady || drafting || (isNewCompose && !emailsFromAddressText(to).length)}
                  >
                    <Text style={styles.sendOnlyTxt}>Send</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          ) : null}
          </View>
        ) : null}

        {undo && undoLeft > 0 ? (
          <View style={[styles.undo, { bottom: Math.max(systemBottomPad, 12) + 72 + kbInset }]}>
            <Text style={{ color: '#fff', flex: 1 }}>
              Sending in {formatRemainingCountdown(undoLeft, undo.maxSecs)}
            </Text>
            <TouchableOpacity
              onPress={async () => {
                try {
                  if (advanceTimerRef.current) {
                    clearTimeout(advanceTimerRef.current);
                    advanceTimerRef.current = null;
                  }
                  await undoMailboxSend(undo.pendingId);
                  emailSyncClearUndo();
                  await load();
                  setComposing(true);
                } catch {
                  emailSyncClearUndo();
                  Alert.alert('Undo', 'Too late — already sending or sent.');
                }
              }}
            >
              <Text style={{ color: '#7dd3fc', fontWeight: '700' }}>Undo</Text>
            </TouchableOpacity>
          </View>
        ) : null}
        {restAboveNav > 0 ? (
          <View style={{ height: restAboveNav, backgroundColor: colors.background }} />
        ) : null}
      </View>

      <AdaptiveListPickerModal
        visible={toneMenu}
        onClose={() => setToneMenu(false)}
        title="Tone"
        itemCount={REPLY_TONES.length}
      >
        {REPLY_TONES.map((t) => (
          <TouchableOpacity
            key={t.value}
            style={styles.toneOption}
            onPress={() => {
              setReplyTone(t.value);
              setToneMenu(false);
            }}
          >
            <Text
              style={[
                { color: colors.text, fontSize: 16 },
                replyTone === t.value && styles.toneOptionSelected,
              ]}
            >
              {t.label}
            </Text>
          </TouchableOpacity>
        ))}
      </AdaptiveListPickerModal>
      <ActionMenuModal visible={attachMenu} title="Attach" items={attachItems} onClose={() => setAttachMenu(false)} />

      <Modal
        visible={msgMenuVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setMsgMenuVisible(false)}
      >
        <View style={styles.popoverOverlay}>
          <TouchableWithoutFeedback onPress={() => setMsgMenuVisible(false)}>
            <View style={StyleSheet.absoluteFill} />
          </TouchableWithoutFeedback>
          <View style={[styles.popoverCard, { top: msgMenuAnchor.top, right: msgMenuAnchor.right }]}>
            <TouchableOpacity
              style={[styles.popoverItem, styles.popoverItemBorder]}
              onPress={() => void forwardLastMessage()}
              accessibilityRole="button"
              accessibilityLabel="Forward"
            >
              <Ionicons name="arrow-redo-outline" size={20} color={colors.text} style={styles.popoverItemIcon} />
              <Text style={styles.popoverItemText}>Forward</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.popoverItem}
              onPress={printLastMessage}
              accessibilityRole="button"
              accessibilityLabel="Print"
            >
              <Ionicons name="print-outline" size={20} color={colors.text} style={styles.popoverItemIcon} />
              <Text style={styles.popoverItemText}>Print</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <GrabDocsAttachPicker
        visible={gdOpen}
        workspaceId={ws}
        onClose={() => setGdOpen(false)}
        onAddFiles={async (files) => {
          if (!draft || !files.length) return;
          try {
            for (const file of files) {
              await addDraftAttachmentFileId(draft.id, file.id);
            }
            setGdOpen(false);
            await load();
            setComposing(true);
          } catch (e) {
            Alert.alert('Attach', emailApiError(e, 'Could not attach'));
          }
        }}
      />

      {viewerFileId != null ? (
        <DocumentViewer
          fileId={String(viewerFileId)}
          fileName={viewerFileName}
          fileType={getFileTypeFromFilename(viewerFileName)}
          workspaceId={ws}
          onClose={() => {
            setViewerFileId(null);
            setViewerFileName('');
          }}
        />
      ) : null}

      <Modal
        visible={!!directPreview}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setDirectPreview(null)}
      >
        <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top', 'bottom']}>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingBottom: 8 }}>
            <FeedbackTouchable onPress={() => setDirectPreview(null)} style={{ padding: 10 }}>
              <Ionicons name="close" size={28} color={colors.text} />
            </FeedbackTouchable>
            <Text style={{ flex: 1, fontSize: 17, fontWeight: '700', color: colors.text }} numberOfLines={1}>
              {directPreview?.name || 'Attachment'}
            </Text>
          </View>
          {directPreview && isImageMimeOrName(directPreview.mime, directPreview.name) ? (
            <ExpoImage
              source={{ uri: directPreview.uri }}
              style={{ flex: 1, margin: 12, borderRadius: 8 }}
              contentFit="contain"
            />
          ) : directPreview && isPdfMimeOrName(directPreview.mime, directPreview.name) ? (
            <WebView
              source={{ uri: directPreview.uri }}
              style={{ flex: 1 }}
              originWhitelist={['*']}
              allowFileAccess
              allowUniversalAccessFromFileURLs
            />
          ) : (
            <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 }}>
              <Ionicons name="document-outline" size={48} color={colors.textSecondary} />
              <Text style={{ color: colors.textSecondary, marginTop: 12, textAlign: 'center' }}>
                Preview isn’t available for this file type.
              </Text>
            </View>
          )}
        </SafeAreaView>
      </Modal>

      {attOpening ? (
        <View
          pointerEvents="none"
          style={{
            ...StyleSheet.absoluteFillObject,
            backgroundColor: 'rgba(0,0,0,0.25)',
            justifyContent: 'center',
            alignItems: 'center',
          }}
        >
          <ActivityIndicator size="large" color="#007AFF" />
        </View>
      ) : null}
    </SafeAreaView>
  );
}
