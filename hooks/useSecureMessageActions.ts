import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Alert,
  BackHandler,
  Keyboard,
  Linking,
  Platform,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import Toast from 'react-native-toast-message';
import type { ActionMenuItem } from '../components/ActionMenuModal';
import type { MessageRowAction, SwipeableMessageRowProps } from '../components/chat/SwipeableMessageRow';
import { apiService as api } from '../services/api';
import { splitChatLinks } from '../utils/chatMessageLinks';
import {
  ACTION_LABELS,
  MAX_FORWARD_MESSAGES,
  MESSAGE_PAGE_SIZE,
  DEFAULT_SECURE_CAPABILITIES,
  NO_CAPABILITIES,
  REPLY_UNAVAILABLE_SEND_TEXT,
  UNAVAILABLE_QUOTE_TEXT,
  applyCanDelete,
  applyDeletions,
  availableActions,
  buildCopyText,
  buildReplyTo,
  canDeleteMessage,
  canEditMessage,
  capabilitiesFromHistory,
  compareMessages,
  createForwardSession,
  deleteCandidate,
  deleteErrorMessage,
  deleteWindowRemainingMs,
  editErrorMessage,
  errorCodeOf,
  findFetchedMessage,
  hasCopyableText,
  isActionableMessage,
  isAvailableReply,
  isNearBottom,
  isOwnSecureMessage,
  latestMessage,
  messageText,
  oldestMessage,
  parseDeletedEvent,
  parseHasMore,
  prependOlderMessages,
  quoteDisplay,
  removeDeletedMessage,
  replyFromFetched,
  resolveReplies,
  retainOlderMessages,
  sameUser,
  toPositiveId,
  toSecureChatApiError,
  toggleSelection,
  unresolvedReplyIds,
  type ActionableMessage,
  type ForwardedChat,
  type ReplyTo,
  type SecureChatCapabilities,
  type SecureMessageActionId,
} from '../utils/secureChatActions';

const DELETE_REFRESH_DEBOUNCE_MS = 700;
const HIGHLIGHT_MS = 1600;
const LOAD_OLDER_THRESHOLD_PX = 300;
const MAX_JUMP_PAGES = 20;
const MAX_SCROLL_RETRIES = 5;
const MAINTAIN_POSITION = { minIndexForVisible: 1 };

const ACTION_ICONS: Record<SecureMessageActionId, ActionMenuItem['icon']> = {
  reply: 'arrow-undo-outline',
  copy: 'copy-outline',
  forward: 'arrow-redo-outline',
  select: 'checkmark-circle-outline',
  create_task: 'checkbox-outline',
  info: 'information-circle-outline',
  edit: 'create-outline',
  delete: 'trash-outline',
};

type Timer = ReturnType<typeof setTimeout>;

interface ChatMeta {
  capabilities: SecureChatCapabilities;
  hasMore: boolean;
  paged: boolean;
}

export interface UseSecureMessageActionsOptions<T extends ActionableMessage> {
  /** Open secure chat id, or null when actions do not apply. */
  chatId: number | null;
  messages: T[];
  setMessages: (update: (prev: T[]) => T[]) => void;
  currentUserId: number | string | null | undefined;
  mapMessage: (raw: any, chatId: number) => T;
  /** Scroll the list to a loaded message. Returns false when it is not in the list. */
  scrollToMessage: (messageId: number, animated: boolean) => boolean;
  scrollToOffset: (offset: number) => void;
  /** Drop any pending auto-scroll timers. */
  cancelAutoScroll: () => void;
  /** Remove a deleted message from screen state and caches, for any chat. */
  onMessageDeleted: (chatId: number, messageId: number) => void;
  /** `latest` is the newest remaining server message, or null when the chat is empty. */
  onPreviewRefresh: (chatId: number, latest: any | null) => void;
  onForwarded: (chats: ForwardedChat[]) => void;
  onOpenChat: (chat: ForwardedChat) => void;
  onCreateTask?: (message: T) => void;
  onShowInfo?: (message: T) => void;
  onOpenAttachment?: (fileId: number, name: string) => void;
  focusComposer?: () => void;
  canReply?: boolean;
  hasPendingSend?: boolean;
  /** False while the screen is hidden, so Android back is left alone. */
  active?: boolean;
  sourceUserId?: number | null;
  sourceWorkspaceId?: number | null;
}

function afterModal(run: () => void) {
  // iOS drops a modal presented while another is still dismissing.
  if (Platform.OS === 'ios') setTimeout(run, 350);
  else run();
}

export function useSecureMessageActions<T extends ActionableMessage>(options: UseSecureMessageActionsOptions<T>) {
  const { chatId, messages, currentUserId, hasPendingSend = false, active = true } = options;
  const opts = useRef(options);
  opts.current = options;

  const metaRef = useRef(new Map<number, ChatMeta>());
  const deletedRef = useRef(new Map<number, Set<number>>());
  const quoteCacheRef = useRef(new Map<number, Map<number, ReplyTo>>());
  const quoteInFlightRef = useRef(new Set<string>());
  const [metaVersion, setMetaVersion] = useState(0);
  const [clock, setClock] = useState(0);

  const [reply, setReply] = useState<{ chatId: number; quote: ReplyTo } | null>(null);
  const [selection, setSelection] = useState<{ chatId: number; ids: number[] } | null>(null);
  const [menu, setMenu] = useState<{ chatId: number; id: number } | null>(null);
  const [editing, setEditing] = useState<{ chatId: number; id: number; content: string } | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [highlightId, setHighlightId] = useState<number | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [screenReader, setScreenReader] = useState(false);
  const forwardSession = useRef(createForwardSession());

  const chatRef = useRef<number | null>(chatId);
  chatRef.current = chatId;
  const messagesRef = useRef<T[]>(messages);
  messagesRef.current = messages;

  const replyTarget = reply && reply.chatId === chatId ? reply.quote : null;
  const replyRef = useRef(replyTarget);
  replyRef.current = replyTarget;
  const selectedIds = useMemo(
    () => (selection && selection.chatId === chatId ? selection.ids : []),
    [selection, chatId],
  );
  const selectionMode = selectedIds.length > 0;

  const meta = chatId ? metaRef.current.get(chatId) : undefined;
  const capabilities = meta?.capabilities ?? (chatId ? DEFAULT_SECURE_CAPABILITIES : NO_CAPABILITIES);
  const hasMore = !!meta?.hasMore && capabilities.supported;

  const bump = useCallback(() => setMetaVersion((v) => v + 1), []);

  // -------------------------------------------------------------------------
  // Timers
  // -------------------------------------------------------------------------
  const timers = useRef<Record<string, Timer | undefined>>({});
  const clearTimer = useCallback((name: string) => {
    const t = timers.current[name];
    if (t) clearTimeout(t);
    timers.current[name] = undefined;
  }, []);
  const setTimer = useCallback(
    (name: string, ms: number, run: () => void) => {
      clearTimer(name);
      timers.current[name] = setTimeout(() => {
        timers.current[name] = undefined;
        run();
      }, ms);
    },
    [clearTimer],
  );
  useEffect(() => {
    const all = timers.current;
    return () => {
      Object.values(all).forEach((t) => t && clearTimeout(t));
    };
  }, []);

  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isScreenReaderEnabled()
      .then((on) => alive && setScreenReader(!!on))
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('screenReaderChanged', (on) => setScreenReader(!!on));
    return () => {
      alive = false;
      sub?.remove?.();
    };
  }, []);

  // -------------------------------------------------------------------------
  // Data helpers
  // -------------------------------------------------------------------------
  const chatMessages = useCallback((id: number | null = chatRef.current): T[] => {
    return id ? messagesRef.current.filter((m) => m.secure_chat_id === id) : [];
  }, []);

  const findMessage = useCallback(
    (messageId: number) => chatMessages().find((m) => Number(m.id) === messageId) ?? null,
    [chatMessages],
  );

  const quoteCache = useCallback((id: number) => {
    let cache = quoteCacheRef.current.get(id);
    if (!cache) {
      cache = new Map();
      quoteCacheRef.current.set(id, cache);
    }
    return cache;
  }, []);

  const sanitize = useCallback(
    (id: number, list: T[]): T[] => {
      const deleted = deletedRef.current.get(id);
      const kept = deleted?.size ? applyDeletions(list, deleted) : list;
      return resolveReplies(kept, quoteCache(id));
    },
    [quoteCache],
  );

  /**
   * Record capabilities and paging from a newest-page response.
   * `retain` keeps already loaded older pages in the result; `merged` means the
   * screen merges rows itself and keeps them.
   */
  const ingestHistory = useCallback(
    (id: number, response: any, parsed: T[], mode: 'replace' | 'retain' | 'merged' = 'replace'): T[] => {
      const key = Number(id);
      const prev = metaRef.current.get(key);
      const caps = capabilitiesFromHistory(response);
      let rows = sanitize(key, parsed);
      let next: ChatMeta = { capabilities: caps, hasMore: parseHasMore(response), paged: false };
      if (mode !== 'replace' && prev?.paged && next.hasMore) {
        const shown = chatMessages(key);
        if (mode === 'retain') {
          const merged = retainOlderMessages(shown, rows);
          if (merged) {
            rows = merged;
            next = { capabilities: caps, hasMore: prev.hasMore, paged: true };
          }
        } else {
          const first = oldestMessage(rows);
          const oldest = oldestMessage(shown);
          if (first && oldest && compareMessages(oldest, first) < 0) {
            next = { capabilities: caps, hasMore: prev.hasMore, paged: true };
          }
        }
      }
      metaRef.current.set(key, next);
      bump();
      return rows;
    },
    [bump, chatMessages, sanitize],
  );

  /** True when a deleted message should stay hidden, e.g. from a late socket echo. */
  const isDeleted = useCallback(
    (id: number, messageId: number) => !!deletedRef.current.get(Number(id))?.has(Number(messageId)),
    [],
  );

  // -------------------------------------------------------------------------
  // Scrolling
  // -------------------------------------------------------------------------
  const scroll = useRef({ stick: true, userDriven: false, dragging: false });
  const jump = useRef<{ id: number; retries: number } | null>(null);

  const shouldAutoScroll = useCallback(() => !chatRef.current || (scroll.current.stick && !jump.current), []);

  const pinToBottom = useCallback(() => {
    jump.current = null;
    scroll.current = { stick: true, userDriven: false, dragging: false };
  }, []);

  // -------------------------------------------------------------------------
  // Reset on chat change
  // -------------------------------------------------------------------------
  const olderInFlight = useRef<{ chatId: number; promise: Promise<T[] | null> } | null>(null);
  const jumpSeq = useRef(0);
  const deleteRefreshSeq = useRef(0);

  useEffect(() => {
    setReply((r) => (r && r.chatId === chatId ? r : null));
    setSelection((s) => (s && s.chatId === chatId ? s : null));
    setMenu((m) => (m && m.chatId === chatId ? m : null));
    setEditing((e) => (e && e.chatId === chatId ? e : null));
    setPickerOpen(false);
    setHighlightId(null);
    setLoadingOlder(false);
    olderInFlight.current = null;
    jumpSeq.current += 1;
    deleteRefreshSeq.current += 1;
    ['delete', 'highlight', 'retry', 'jump', 'settle'].forEach(clearTimer);
    pinToBottom();
  }, [chatId, clearTimer, pinToBottom]);

  // -------------------------------------------------------------------------
  // Capabilities for chats opened without a history load
  // -------------------------------------------------------------------------
  const capsProbe = useRef<number | null>(null);
  useEffect(() => {
    if (!chatId || metaRef.current.has(chatId) || capsProbe.current === chatId) return;
    capsProbe.current = chatId;
    api
      .getChatMessages(chatId, { limit: 1, quiet: true })
      .then((res: any) => {
        if (!res?.success || metaRef.current.has(chatId)) return;
        metaRef.current.set(chatId, {
          capabilities: capabilitiesFromHistory(res),
          hasMore: parseHasMore(res),
          paged: false,
        });
        bump();
      })
      .catch(() => {})
      .finally(() => {
        if (capsProbe.current === chatId) capsProbe.current = null;
      });
  }, [chatId, bump]);

  // -------------------------------------------------------------------------
  // Unresolved quotes
  // -------------------------------------------------------------------------
  useEffect(() => {
    if (!chatId) return;
    const rows = messages.filter((m) => m.secure_chat_id === chatId);
    const cache = quoteCache(chatId);
    if (resolveReplies(rows, cache) !== rows) {
      opts.current.setMessages((prev) => resolveReplies(prev, cache));
    }
    for (const id of unresolvedReplyIds(rows)) {
      const key = `${chatId}:${id}`;
      if (cache.has(id) || quoteInFlightRef.current.has(key)) continue;
      quoteInFlightRef.current.add(key);
      api
        .getChatMessages(chatId, { messageId: id, quiet: true })
        .then((res: any) => {
          if (!res?.success) return;
          if (!cache.has(id)) cache.set(id, replyFromFetched(findFetchedMessage(res, id), id));
          if (chatRef.current === chatId) opts.current.setMessages((prev) => resolveReplies(prev, cache));
        })
        .catch(() => {})
        .finally(() => quoteInFlightRef.current.delete(key));
    }
  }, [chatId, messages, quoteCache]);

  // -------------------------------------------------------------------------
  // Delete hint
  // -------------------------------------------------------------------------
  const refreshCanDelete = useCallback(
    (id: number | string | null | undefined, reason: 'own_message' | 'receipts' | 'deleted') => {
      const target = toPositiveId(id);
      if (!target || target !== chatRef.current) return;
      if (!metaRef.current.get(target)?.capabilities.delete) return;
      setTimer('delete', DELETE_REFRESH_DEBOUNCE_MS, () => {
        if (chatRef.current !== target) return;
        const candidate = deleteCandidate(chatMessages(target), {
          currentUserId: opts.current.currentUserId,
          hasPendingSend: opts.current.hasPendingSend,
        });
        if (!candidate) return;
        // The send response usually beats this timer with the answer.
        if (reason === 'own_message' && candidate.can_delete !== undefined) return;
        // Receipts only move forward, so a refused hint stays refused.
        if (reason === 'receipts' && candidate.can_delete === false) return;
        const messageId = Number(candidate.id);
        const seq = ++deleteRefreshSeq.current;
        api
          .getChatMessages(target, { messageId, quiet: true })
          .then((res: any) => {
            if (!res?.success || seq !== deleteRefreshSeq.current || chatRef.current !== target) return;
            const fresh = findFetchedMessage(res, messageId);
            opts.current.setMessages((prev) => applyCanDelete(prev, messageId, fresh?.can_delete === true));
          })
          .catch(() => {});
      });
    },
    [chatMessages, setTimer],
  );

  const deletableId = useMemo(() => {
    if (!chatId || !capabilities.delete) return null;
    const rows = messages.filter((m) => m.secure_chat_id === chatId);
    const latest = latestMessage(rows);
    if (!latest) return null;
    return canDeleteMessage(latest, rows, { capabilities, currentUserId, hasPendingSend }) ? Number(latest.id) : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId, messages, capabilities, currentUserId, hasPendingSend, clock]);

  useEffect(() => {
    if (!deletableId) return;
    const msg = findMessage(deletableId);
    if (!msg) return;
    setTimer('expiry', deleteWindowRemainingMs(msg) + 250, () => setClock((c) => c + 1));
    return () => clearTimer('expiry');
  }, [deletableId, findMessage, setTimer, clearTimer]);

  // -------------------------------------------------------------------------
  // Deletion
  // -------------------------------------------------------------------------
  const handleDeleted = useCallback(
    (id: number, messageId: number) => {
      let deleted = deletedRef.current.get(id);
      if (!deleted) {
        deleted = new Set();
        deletedRef.current.set(id, deleted);
      }
      if (deleted.has(messageId)) return;
      deleted.add(messageId);
      quoteCache(id).set(messageId, { id: messageId, available: false });

      opts.current.onMessageDeleted(id, messageId);
      if (chatRef.current === id) {
        // Rows from another source can share ids, so only touch this chat's rows.
        const drop = (prev: T[]) =>
          prev.some((m) => m.secure_chat_id === id) ? removeDeletedMessage(prev, messageId) : prev;
        messagesRef.current = drop(messagesRef.current);
        opts.current.setMessages(drop);
        setReply((r) => (r && r.quote.id === messageId ? null : r));
        setMenu((m) => (m && m.id === messageId ? null : m));
        setSelection((s) => (s && s.ids.includes(messageId) ? { ...s, ids: s.ids.filter((x) => x !== messageId) } : s));
        refreshCanDelete(id, 'deleted');
      }
      api
        .getChatMessages(id, { limit: 1, quiet: true })
        .then((res: any) => {
          if (!res?.success || !Array.isArray(res.messages)) return;
          opts.current.onPreviewRefresh(id, res.messages[res.messages.length - 1] ?? null);
        })
        .catch(() => {});
    },
    [quoteCache, refreshCanDelete],
  );

  const handleDeletedEvent = useCallback(
    (data: any) => {
      const event = parseDeletedEvent(data);
      if (event) handleDeleted(event.chatId, event.messageId);
    },
    [handleDeleted],
  );

  const deleting = useRef(new Set<number>());
  const performDelete = useCallback(
    async (id: number, messageId: number) => {
      if (deleting.current.has(messageId)) return;
      deleting.current.add(messageId);
      try {
        const res: any = await api.deleteChatMessage(id, messageId);
        if (!res?.success) throw toSecureChatApiError(res || {}, deleteErrorMessage(null));
        handleDeleted(id, messageId);
        Toast.show({ type: 'success', text1: 'Message deleted' });
      } catch (e) {
        const code = errorCodeOf(e);
        if (code === 'MESSAGE_NOT_FOUND') {
          handleDeleted(id, messageId);
          return;
        }
        if (code && chatRef.current === id) {
          deleteRefreshSeq.current += 1;
          opts.current.setMessages((prev) => applyCanDelete(prev, messageId, false));
        }
        Toast.show({ type: 'error', text1: "Couldn't delete", text2: deleteErrorMessage(code), visibilityTime: 4000 });
      } finally {
        deleting.current.delete(messageId);
      }
    },
    [handleDeleted],
  );

  const confirmDelete = useCallback(
    (id: number, messageId: number) => {
      Alert.alert('Delete message?', 'This message will be deleted for everyone in this chat.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => void performDelete(id, messageId) },
      ]);
    },
    [performDelete],
  );

  const editingId = editing && editing.chatId === chatId ? editing.id : null;
  const cancelEdit = useCallback(() => setEditing(null), []);
  const setEditingContent = useCallback((content: string) => {
    setEditing((prev) => (prev ? { ...prev, content } : prev));
  }, []);
  const saveEdit = useCallback(async () => {
    const current = editing;
    const id = chatRef.current;
    if (!current || !id || current.chatId !== id) return;
    const content = current.content.trim();
    if (!content) {
      Toast.show({ type: 'error', text1: 'Message cannot be empty' });
      return;
    }
    try {
      const res: any = await api.editChatMessage(id, current.id, content);
      if (!res?.success) throw toSecureChatApiError(res || {}, editErrorMessage(null));
      const updated = res.message || {};
      opts.current.setMessages((prev) =>
        prev.map((m) =>
          Number(m.id) === current.id
            ? {
                ...m,
                ...updated,
                content,
                is_edited: true,
                can_delete: typeof updated.can_delete === 'boolean' ? updated.can_delete : m.can_delete,
              }
            : m,
        ),
      );
      setEditing(null);
      Toast.show({ type: 'success', text1: 'Message updated' });
      api
        .getChatMessages(id, { limit: 1, quiet: true })
        .then((preview: any) => {
          if (!preview?.success || !Array.isArray(preview.messages)) return;
          opts.current.onPreviewRefresh(id, preview.messages[preview.messages.length - 1] ?? null);
        })
        .catch(() => {});
    } catch (e) {
      Toast.show({
        type: 'error',
        text1: "Couldn't edit",
        text2: editErrorMessage(errorCodeOf(e)),
        visibilityTime: 4000,
      });
    }
  }, [editing]);

  // -------------------------------------------------------------------------
  // Paging and jumping
  // -------------------------------------------------------------------------
  const loadOlder = useCallback((): Promise<T[] | null> => {
    const id = chatRef.current;
    if (!id) return Promise.resolve(null);
    if (olderInFlight.current?.chatId === id) return olderInFlight.current.promise;
    const current = metaRef.current.get(id);
    const oldest = oldestMessage(chatMessages(id));
    if (!current?.capabilities.supported || !current.hasMore || !oldest) return Promise.resolve(null);

    setLoadingOlder(true);
    const promise = (async (): Promise<T[] | null> => {
      try {
        const res: any = await api.getChatMessages(id, {
          beforeId: Number(oldest.id),
          limit: MESSAGE_PAGE_SIZE,
          quiet: true,
        });
        if (!res?.success || !Array.isArray(res.messages)) throw new Error('load failed');
        if (chatRef.current !== id) return null;
        const older = sanitize(id, res.messages.map((raw: any) => opts.current.mapMessage(raw, id)));
        const before = chatMessages(id);
        const merged = prependOlderMessages(before, older);
        const grew = merged.length > before.length;
        metaRef.current.set(id, { ...current, hasMore: grew && parseHasMore(res), paged: true });
        if (grew) {
          messagesRef.current = prependOlderMessages(messagesRef.current, older);
          opts.current.setMessages((prev) => resolveReplies(prependOlderMessages(prev, older)));
        }
        bump();
        return merged;
      } catch {
        return null;
      } finally {
        if (olderInFlight.current?.chatId === id) olderInFlight.current = null;
        if (chatRef.current === id) setLoadingOlder(false);
      }
    })();
    olderInFlight.current = { chatId: id, promise };
    return promise;
  }, [bump, chatMessages, sanitize]);

  const olderFailedAt = useRef(0);
  const loadOlderFromUser = useCallback(() => {
    const id = chatRef.current;
    if (olderInFlight.current || !id) return;
    scroll.current.stick = false;
    void loadOlder().then((rows) => {
      if (!rows && chatRef.current === id) {
        olderFailedAt.current = Date.now();
        scroll.current.userDriven = false;
        Toast.show({ type: 'error', text1: "Couldn't load earlier messages" });
      }
    });
  }, [loadOlder]);

  const highlight = useCallback(
    (messageId: number) => {
      setHighlightId(messageId);
      setTimer('highlight', HIGHLIGHT_MS, () => setHighlightId(null));
    },
    [setTimer],
  );

  const scrollToTarget = useCallback(
    (messageId: number, animated: boolean) => {
      scroll.current = { stick: false, userDriven: false, dragging: false };
      opts.current.cancelAutoScroll();
      jump.current = { id: messageId, retries: 0 };
      setTimer('settle', 2500, () => {
        jump.current = null;
      });
      try {
        opts.current.scrollToMessage(messageId, animated);
      } catch {
        /* The list changed underneath; nothing to do. */
      }
      highlight(messageId);
    },
    [highlight, setTimer],
  );

  const jumpToMessage = useCallback(
    async (messageId: number) => {
      const id = chatRef.current;
      if (!id) return;
      const seq = ++jumpSeq.current;
      if (findMessage(messageId)) {
        scrollToTarget(messageId, true);
        return;
      }
      scroll.current.stick = false;
      opts.current.cancelAutoScroll();
      for (let page = 0; page < MAX_JUMP_PAGES; page++) {
        if (!metaRef.current.get(id)?.hasMore) break;
        const rows = await loadOlder();
        if (seq !== jumpSeq.current || chatRef.current !== id) return;
        if (!rows) {
          Toast.show({ type: 'error', text1: "Couldn't load the original message" });
          return;
        }
        if (rows.some((m) => Number(m.id) === messageId)) {
          // Give the list a moment to render the new rows.
          setTimer('jump', 150, () => scrollToTarget(messageId, false));
          return;
        }
      }
      Toast.show({
        type: 'info',
        text1: metaRef.current.get(id)?.hasMore ? 'That message is too far back to show' : UNAVAILABLE_QUOTE_TEXT,
      });
    },
    [findMessage, loadOlder, scrollToTarget, setTimer],
  );

  /** Returns true when the failure belonged to a jump and was handled. */
  const onScrollToIndexFailed = useCallback(
    (info: { index: number; averageItemLength: number }) => {
      const target = jump.current;
      if (!target) return false;
      if (target.retries >= MAX_SCROLL_RETRIES) {
        jump.current = null;
        return true;
      }
      target.retries += 1;
      opts.current.scrollToOffset(Math.max(0, info.averageItemLength * info.index));
      setTimer('retry', 150, () => {
        if (jump.current !== target) return;
        try {
          opts.current.scrollToMessage(target.id, false);
        } catch {
          jump.current = null;
        }
      });
      return true;
    },
    [setTimer],
  );

  const trackScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const state = scroll.current;
      if (!state.userDriven) return;
      const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
      state.stick = isNearBottom(contentOffset.y, layoutMeasurement.height, contentSize.height);
      if (!state.stick) opts.current.cancelAutoScroll();
      const id = chatRef.current;
      const current = id ? metaRef.current.get(id) : undefined;
      if (
        !state.stick &&
        contentOffset.y < LOAD_OLDER_THRESHOLD_PX &&
        current?.hasMore &&
        current.capabilities.supported &&
        !olderInFlight.current &&
        Date.now() - olderFailedAt.current > 5000
      ) {
        loadOlderFromUser();
      }
    },
    [loadOlderFromUser],
  );

  const listProps = useMemo(
    () => ({
      scrollEventThrottle: 100,
      maintainVisibleContentPosition: MAINTAIN_POSITION,
      onScroll: trackScroll,
      onScrollBeginDrag: () => {
        clearTimer('drag');
        clearTimer('retry');
        jump.current = null;
        jumpSeq.current += 1;
        scroll.current.userDriven = true;
        scroll.current.dragging = true;
      },
      onScrollEndDrag: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        trackScroll(e);
        scroll.current.dragging = false;
        setTimer('drag', 300, () => {
          scroll.current.userDriven = false;
        });
      },
      onMomentumScrollBegin: () => {
        if (!scroll.current.userDriven) return;
        clearTimer('drag');
      },
      onMomentumScrollEnd: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        trackScroll(e);
        if (!scroll.current.dragging) scroll.current.userDriven = false;
      },
    }),
    [clearTimer, setTimer, trackScroll],
  );

  // -------------------------------------------------------------------------
  // Reply
  // -------------------------------------------------------------------------
  const startReply = useCallback((msg: T) => {
    const id = chatRef.current;
    if (!id || opts.current.canReply === false) return;
    const quote = buildReplyTo(msg);
    replyRef.current = quote;
    setReply({ chatId: id, quote });
    setTimeout(() => opts.current.focusComposer?.(), Platform.OS === 'ios' ? 300 : 50);
  }, []);

  const cancelReply = useCallback(() => {
    replyRef.current = null;
    setReply(null);
  }, []);

  /** Take the pending reply for a send to `id`, clearing the composer bar. */
  const takeReply = useCallback((id: number): ReplyTo | null => {
    const quote = Number(id) === chatRef.current ? replyRef.current : null;
    if (quote) {
      replyRef.current = null;
      setReply(null);
    }
    return quote;
  }, []);

  /** Put the reply back after a failed send. Returns replacement error text when relevant. */
  const restoreReply = useCallback(
    (id: number, quote: ReplyTo | null, error?: unknown): string | null => {
      if (!quote) return null;
      const key = Number(id);
      const gone = errorCodeOf(error) === 'REPLY_TARGET_UNAVAILABLE';
      if (gone) {
        if (chatRef.current === key) {
          opts.current.setMessages((prev) =>
            prev.map((m) => (m.reply_to?.id === quote.id ? { ...m, reply_to: { id: quote.id, available: false } } : m)),
          );
        }
        return REPLY_UNAVAILABLE_SEND_TEXT;
      }
      if (chatRef.current === key && !isDeleted(key, quote.id)) {
        setReply((r) => (r && r.chatId === key ? r : { chatId: key, quote }));
      }
      return null;
    },
    [isDeleted],
  );

  // -------------------------------------------------------------------------
  // Selection, copy, forward
  // -------------------------------------------------------------------------
  const startSelection = useCallback((msg: T) => {
    const id = chatRef.current;
    if (!id) return;
    Keyboard.dismiss();
    setSelection({ chatId: id, ids: [Number(msg.id)] });
  }, []);

  const clearSelection = useCallback(() => {
    setSelection(null);
    setPickerOpen(false);
  }, []);

  const toggleSelected = useCallback((messageId: number) => {
    const id = chatRef.current;
    if (!id) return;
    setSelection((s) => {
      if (!s || s.chatId !== id) return s;
      const next = toggleSelection(s.ids, messageId, MAX_FORWARD_MESSAGES);
      if (next.limitReached) {
        Toast.show({ type: 'info', text1: `You can select up to ${MAX_FORWARD_MESSAGES} messages` });
        return s;
      }
      return { chatId: id, ids: next.selected };
    });
  }, []);

  const copyMessages = useCallback(async (list: T[]) => {
    const text = buildCopyText(list, { currentUserId: opts.current.currentUserId });
    if (!text) return false;
    try {
      await Clipboard.setStringAsync(text);
      const copied = list.filter((m) => !!messageText(m)).length;
      Toast.show({ type: 'success', text1: copied > 1 ? `${copied} messages copied` : 'Copied to clipboard' });
      return true;
    } catch {
      Toast.show({ type: 'error', text1: 'Failed to copy' });
      return false;
    }
  }, []);

  const selectedMessages = useMemo(() => {
    if (!selectedIds.length) return [] as T[];
    const ids = new Set(selectedIds);
    return messages.filter((m) => m.secure_chat_id === chatId && ids.has(Number(m.id)));
  }, [messages, selectedIds, chatId]);

  useEffect(() => {
    if (pickerOpen && !selectionMode) setPickerOpen(false);
  }, [pickerOpen, selectionMode]);

  useEffect(() => {
    if (!selectionMode || !active) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      clearSelection();
      return true;
    });
    return () => sub.remove();
  }, [selectionMode, active, clearSelection]);

  const pickerOpenRef = useRef(pickerOpen);
  pickerOpenRef.current = pickerOpen;

  const handleForwarded = useCallback(
    (chats: ForwardedChat[]) => {
      const wasOpen = pickerOpenRef.current;
      clearSelection();
      opts.current.onForwarded(chats);
      if (chats.length === 1 && wasOpen) {
        afterModal(() => opts.current.onOpenChat(chats[0]));
      } else {
        Toast.show({
          type: 'success',
          text1: chats.length === 1 ? `Forwarded to ${chats[0].name}` : `Forwarded to ${chats.length} chats`,
        });
      }
    },
    [clearSelection],
  );

  // -------------------------------------------------------------------------
  // Menu
  // -------------------------------------------------------------------------
  const actionsFor = useCallback(
    (msg: T): SecureMessageActionId[] => {
      const id = chatRef.current;
      const caps = (id && metaRef.current.get(id)?.capabilities) || NO_CAPABILITIES;
      const o = opts.current;
      return availableActions(msg, {
        chatId: id,
        capabilities: caps,
        currentUserId: o.currentUserId,
        canReply: o.canReply,
        canCreateTask: !!o.onCreateTask,
        canShowInfo: !!o.onShowInfo,
        canDelete:
          msg.can_delete === true &&
          canDeleteMessage(msg, chatMessages(id), {
            capabilities: caps,
            currentUserId: o.currentUserId,
            hasPendingSend: o.hasPendingSend,
          }),
        canEdit: canEditMessage(msg, chatMessages(id), { currentUserId: o.currentUserId }),
      });
    },
    [chatMessages],
  );

  const runAction = useCallback(
    (action: string, messageId: number, fromMenu = false) => {
      const id = chatRef.current;
      const msg = findMessage(messageId);
      if (!id || !msg) return;
      const later = (run: () => void) => (fromMenu ? afterModal(run) : run());
      switch (action) {
        case 'reply':
          return startReply(msg);
        case 'copy':
          void copyMessages([msg]);
          return;
        case 'forward':
        case 'select':
          return startSelection(msg);
        case 'create_task':
          return opts.current.onCreateTask?.(msg);
        case 'info':
          return later(() => opts.current.onShowInfo?.(msg));
        case 'edit':
          return later(() => {
            setEditing({ chatId: id, id: messageId, content: messageText(msg) });
          });
        case 'delete':
          return later(() => confirmDelete(id, messageId));
        case 'jump':
          if (isAvailableReply(msg.reply_to)) void jumpToMessage(msg.reply_to.id);
          return;
      }
      if (action.startsWith('file:')) {
        const fileId = Number(action.slice(5));
        const att = msg.attachments?.find((a) => Number(a.file_id) === fileId);
        if (att) opts.current.onOpenAttachment?.(fileId, att.name || 'Attachment');
      } else if (action.startsWith('link:')) {
        Linking.openURL(action.slice(5)).catch(() => {});
      }
    },
    [confirmDelete, copyMessages, findMessage, jumpToMessage, startReply, startSelection],
  );

  const lastMenuAt = useRef(0);
  const openMenu = useCallback(
    (messageId: number) => {
      const id = chatRef.current;
      // The row gesture and a child's onLongPress can both fire for one press.
      if (!id || Date.now() - lastMenuAt.current < 600) return;
      const msg = findMessage(messageId);
      if (!msg || !actionsFor(msg).length) return;
      lastMenuAt.current = Date.now();
      Keyboard.dismiss();
      setMenu({ chatId: id, id: messageId });
      if (msg.can_delete === undefined && isOwnSecureMessage(msg, opts.current.currentUserId)) {
        refreshCanDelete(id, 'own_message');
      }
    },
    [actionsFor, findMessage, refreshCanDelete],
  );

  const menuItems: ActionMenuItem[] = useMemo(() => {
    if (!menu || menu.chatId !== chatId) return [];
    const msg = messages.find((m) => m.secure_chat_id === chatId && Number(m.id) === menu.id);
    if (!msg) return [];
    return actionsFor(msg).map((action) => ({
      id: action,
      label: ACTION_LABELS[action],
      icon: ACTION_ICONS[action],
      destructive: action === 'delete',
      onPress: () => {
        if (chatRef.current === menu.chatId) runAction(action, menu.id, true);
      },
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menu, chatId, messages, actionsFor, runAction, deletableId, metaVersion]);

  // -------------------------------------------------------------------------
  // Props for the shared components
  // -------------------------------------------------------------------------
  const canReply = capabilities.reply && options.canReply !== false;

  const isActionable = (msg: T) => isActionableMessage(msg, chatId);

  const rowProps = (msg: T, baseLabel: string): Omit<SwipeableMessageRowProps, 'children'> => {
    const id = Number(msg.id);
    const enabled = isActionableMessage(msg, chatId);
    let label = baseLabel;
    const extra: MessageRowAction[] = [];
    if (enabled && screenReader) {
      const parts = [baseLabel];
      if (msg.is_forwarded) parts.unshift('Forwarded');
      if (msg.reply_to) {
        const q = quoteDisplay(msg.reply_to, currentUserId);
        parts.push(q.state === 'available' ? `In reply to ${q.sender}: ${q.text}` : q.text);
      }
      for (const att of msg.attachments || []) parts.push(`Attachment ${att.name || ''}`.trim());
      label = parts.join('. ');
      for (const action of actionsFor(msg)) extra.push({ name: action, label: ACTION_LABELS[action] });
      if (isAvailableReply(msg.reply_to)) extra.push({ name: 'jump', label: 'Go to original message' });
      if (options.onOpenAttachment) {
        for (const att of msg.attachments || []) {
          extra.push({ name: `file:${att.file_id}`, label: `Open ${att.name || 'attachment'}` });
        }
      }
      const links = new Set(splitChatLinks(msg.content || '').map((p) => p.url).filter(Boolean) as string[]);
      links.forEach((url) => extra.push({ name: `link:${url}`, label: `Open link ${url}` }));
    }
    return {
      enabled,
      canReply: enabled && canReply,
      canForward: enabled && capabilities.forward,
      selectionMode,
      selected: selectedIds.includes(id),
      highlighted: highlightId === id,
      screenReader,
      accessibilityLabel: label,
      accessibilityActions: extra,
      onReply: () => runAction('reply', id),
      onForward: () => runAction('forward', id),
      onLongPress: () => openMenu(id),
      onToggleSelect: () => toggleSelected(id),
      onAccessibilityAction: (name) => runAction(name, id),
    };
  };

  /** Long-press handler for touchable children inside a bubble. */
  const childLongPress = (msg: T): (() => void) | undefined =>
    isActionableMessage(msg, chatId) && !selectionMode ? () => openMenu(Number(msg.id)) : undefined;

  const listExtraData = useMemo(
    () => ({ selectedIds, highlightId, metaVersion, deletableId, screenReader, chatId, canReply, editingId }),
    [selectedIds, highlightId, metaVersion, deletableId, screenReader, chatId, canReply, editingId],
  );

  const onJump = useCallback((id: number) => void jumpToMessage(id), [jumpToMessage]);

  return {
    enabled: !!chatId,
    capabilities,
    replyTarget,
    editingId,
    editingContent: editing && editing.chatId === chatId ? editing.content : '',
    setEditingContent,
    saveEdit,
    cancelEdit,
    selectionMode,
    hasMore,
    loadingOlder,
    listProps,
    listExtraData,
    ingestHistory,
    isDeleted,
    shouldAutoScroll,
    pinToBottom,
    onScrollToIndexFailed,
    loadOlder: loadOlderFromUser,
    refreshCanDelete,
    handleDeletedEvent,
    /** Call for every live message in the open chat. */
    handleLiveMessage: (id: number, msg: ActionableMessage) => {
      if (sameUser(msg.sender_id, opts.current.currentUserId)) refreshCanDelete(id, 'own_message');
    },
    takeReply,
    restoreReply,
    clearSelection,
    isActionable,
    rowProps,
    childLongPress,
    quoteProps: (msg: T) => ({
      currentUserId,
      onPress: onJump,
      onLongPress: childLongPress(msg),
      disabled: selectionMode,
    }),
    replyBarProps: {
      reply: selectionMode ? null : replyTarget,
      currentUserId,
      onCancel: cancelReply,
      onPress: onJump,
    },
    selectionBarProps: {
      count: selectedIds.length,
      canCopy: hasCopyableText(selectedMessages),
      canForward: capabilities.forward,
      onCancel: clearSelection,
      onCopy: () => {
        void copyMessages(selectedMessages).then((ok) => ok && clearSelection());
      },
      onForward: () => setPickerOpen(true),
    },
    menuProps: {
      visible: menuItems.length > 0,
      items: menuItems,
      onClose: () => setMenu(null),
    },
    pickerProps: {
      visible: pickerOpen && selectionMode,
      sourceChatId: chatId,
      messageIds: selectedIds,
      currentUserId,
      excludeUserId: options.sourceUserId ?? null,
      excludeWorkspaceId: options.sourceWorkspaceId ?? null,
      session: forwardSession.current,
      onClose: () => setPickerOpen(false),
      onMessagesChange: (ids: number[]) => {
        if (chatId) setSelection({ chatId, ids });
      },
      onForwarded: handleForwarded,
    },
  };
}

export type SecureMessageActions<T extends ActionableMessage> = ReturnType<typeof useSecureMessageActions<T>>;
