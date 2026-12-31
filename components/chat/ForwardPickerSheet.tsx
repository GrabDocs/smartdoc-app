import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemeColors } from '../../hooks/useThemeColors';
import { apiService as api } from '../../services/api';
import {
  MAX_FORWARD_MESSAGES,
  MAX_FORWARD_TARGETS,
  blockedReasonText,
  createForwardSession,
  destinationFromTarget,
  executeForward,
  forwardErrorMessage,
  newDestinationsFromSearch,
  parseForwardTargets,
  toggleDestination,
  uniqueBlockedFiles,
  withoutBlockedMessages,
  type BlockedForwardFile,
  type ForwardDestination,
  type ForwardSession,
  type ForwardTarget,
  type ForwardedChat,
} from '../../utils/secureChatActions';
import UserAvatar from '../UserAvatar';

type Props = {
  visible: boolean;
  sourceChatId: number | null;
  messageIds: number[];
  currentUserId?: number | string | null;
  /** The other person or workspace of the source chat, which cannot be a destination. */
  excludeUserId?: number | null;
  excludeWorkspaceId?: number | null;
  /** Keeps retry state alive while the picker is closed. */
  session?: ForwardSession;
  onClose: () => void;
  onMessagesChange: (messageIds: number[]) => void;
  onForwarded: (chats: ForwardedChat[]) => void;
};

const forwardApi = {
  startChat: (body: { type: 'direct' | 'workspace'; user_id?: number; workspace_id?: number }) => api.startUserChat(body),
  forward: (chatId: number, body: { message_ids: number[]; target_chat_ids: number[]; request_id: string }) =>
    api.forwardChatMessages(chatId, body),
};

export default function ForwardPickerSheet(props: Props) {
  const { visible, sourceChatId, messageIds, currentUserId, excludeUserId, excludeWorkspaceId } = props;
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const [targets, setTargets] = useState<ForwardTarget[]>([]);
  const [newDestinations, setNewDestinations] = useState<ForwardDestination[]>([]);
  const [canStartNew, setCanStartNew] = useState(false);
  const [maxTargets, setMaxTargets] = useState(MAX_FORWARD_TARGETS);
  const [maxMessages, setMaxMessages] = useState(MAX_FORWARD_MESSAGES);
  const [selected, setSelected] = useState<ForwardDestination[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<BlockedForwardFile[]>([]);

  const localSession = useRef<ForwardSession>(createForwardSession());
  const knownTargets = useRef<Map<number, ForwardTarget>>(new Map());
  const loadSeq = useRef(0);
  const sendingRef = useRef(false);
  const latest = useRef(props);
  latest.current = props;

  useEffect(() => {
    loadSeq.current += 1;
    if (!visible) return;
    knownTargets.current = new Map();
    setQuery('');
    setTargets([]);
    setNewDestinations([]);
    setSelected([]);
    setCanStartNew(false);
    setError(null);
    setBlocked([]);
    setLoadError(null);
    setLoading(true);
  }, [visible, sourceChatId]);

  useEffect(() => {
    if (!visible || !sourceChatId) return;
    const q = query.trim();
    const seq = ++loadSeq.current;
    setLoading(true);
    setLoadError(null);
    const timer = setTimeout(async () => {
      try {
        const res: any = await api.getChatForwardTargets(sourceChatId, q);
        if (seq !== loadSeq.current) return;
        if (!res?.success) throw new Error(res?.error || 'load failed');
        const page = parseForwardTargets(res, sourceChatId);
        page.targets.forEach((t) => knownTargets.current.set(t.id, t));
        setTargets(page.targets);
        setCanStartNew(page.canStartNew);
        setMaxTargets(page.maxTargets);
        setMaxMessages(page.maxMessages);
        let found: ForwardDestination[] = [];
        if (page.canStartNew && q) {
          try {
            const search: any = await api.searchUsersForChat(q);
            found = newDestinationsFromSearch(search, Array.from(knownTargets.current.values()), {
              currentUserId,
              excludeUserId,
              excludeWorkspaceId,
            });
          } catch {
            /* Existing chats are still usable. */
          }
        }
        if (seq !== loadSeq.current) return;
        setNewDestinations(found);
      } catch {
        if (seq !== loadSeq.current) return;
        setLoadError("Couldn't load chats.");
      } finally {
        if (seq === loadSeq.current) setLoading(false);
      }
    }, q ? 300 : 0);
    return () => clearTimeout(timer);
  }, [visible, sourceChatId, query, reloadToken, currentUserId, excludeUserId, excludeWorkspaceId]);

  const close = useCallback(() => {
    if (!sendingRef.current) latest.current.onClose();
  }, []);

  const toggle = (dest: ForwardDestination) => {
    if (sendingRef.current) return;
    const next = toggleDestination(selected, dest, maxTargets);
    setBlocked([]);
    if (next.limitReached) {
      setError(`You can forward to up to ${maxTargets} chats at a time.`);
      return;
    }
    setError(null);
    setSelected(next.selected);
  };

  const submit = async (ids: number[]) => {
    if (sendingRef.current || !sourceChatId || !selected.length || !ids.length) return;
    if (ids.length > maxMessages) {
      setError(`You can forward up to ${maxMessages} messages at a time.`);
      return;
    }
    sendingRef.current = true;
    setSending(true);
    setError(null);
    setBlocked([]);
    Keyboard.dismiss();
    try {
      const outcome = await executeForward(forwardApi, props.session || localSession.current, sourceChatId, ids, selected);
      if (outcome.ok) {
        latest.current.onForwarded(outcome.chats);
      } else if (latest.current.sourceChatId === sourceChatId) {
        setError(outcome.error);
        setBlocked(outcome.blocked);
        if (outcome.code === 'FORWARD_TARGET_UNAVAILABLE') setReloadToken((t) => t + 1);
      }
    } catch {
      setError(forwardErrorMessage(null));
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const remaining = withoutBlockedMessages(messageIds, blocked);
  const blockedFiles = uniqueBlockedFiles(blocked);

  const removeBlockedAndRetry = () => {
    if (!remaining.length) return;
    latest.current.onMessagesChange(remaining);
    void submit(remaining);
  };

  const renderRow = (dest: ForwardDestination) => {
    const checked = selected.some((d) => d.key === dest.key);
    const full = !checked && selected.length >= maxTargets;
    return (
      <TouchableOpacity
        key={dest.key}
        style={[styles.row, full && { opacity: 0.5 }]}
        onPress={() => toggle(dest)}
        disabled={sending}
        accessibilityRole="checkbox"
        accessibilityState={{ checked, disabled: sending }}
        accessibilityLabel={dest.subtitle ? `${dest.name}, ${dest.subtitle}` : dest.name}
      >
        <UserAvatar person={{ id: dest.workspaceId ?? dest.userId ?? dest.id, name: dest.name.replace(/^#/, '') }} size={38} />
        <View style={styles.rowBody}>
          <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>{dest.name}</Text>
          {dest.subtitle ? (
            <Text style={[styles.subtitle, { color: colors.textSecondary }]} numberOfLines={1}>{dest.subtitle}</Text>
          ) : null}
        </View>
        <Ionicons
          name={checked ? 'checkmark-circle' : 'ellipse-outline'}
          size={24}
          color={checked ? colors.tint : colors.textSecondary}
        />
      </TouchableOpacity>
    );
  };

  const canSend = selected.length > 0 && messageIds.length > 0 && !sending;
  const count = messageIds.length;

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={close}>
      <GestureHandlerRootView style={styles.overlay}>
        <KeyboardAvoidingView style={styles.overlayInner} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <TouchableOpacity style={styles.scrim} activeOpacity={1} onPress={close} accessible={false} />
          <View style={[styles.sheet, { backgroundColor: colors.background, paddingBottom: Math.max(insets.bottom, 12) }]}>
            <View style={styles.header}>
              <View style={styles.rowBody}>
                <Text style={[styles.title, { color: colors.text }]} accessibilityRole="header">Forward to</Text>
                <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
                  {count} {count === 1 ? 'message' : 'messages'} · up to {maxTargets} chats
                </Text>
              </View>
              <TouchableOpacity onPress={close} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
                <Ionicons name="close" size={24} color={colors.text} />
              </TouchableOpacity>
            </View>

            <View style={[styles.search, { backgroundColor: colors.inputBackground, borderColor: colors.border }]}>
              <Ionicons name="search" size={18} color={colors.textSecondary} />
              <TextInput
                style={[styles.searchInput, { color: colors.text }]}
                value={query}
                onChangeText={setQuery}
                placeholder={canStartNew ? 'Search chats, people, or workspaces' : 'Search chats'}
                placeholderTextColor={colors.textSecondary}
                underlineColorAndroid="transparent"
                autoCorrect={false}
                returnKeyType="search"
                accessibilityLabel="Search"
              />
              {query ? (
                <TouchableOpacity onPress={() => setQuery('')} hitSlop={8} accessibilityLabel="Clear search">
                  <Ionicons name="close-circle" size={18} color={colors.textSecondary} />
                </TouchableOpacity>
              ) : null}
            </View>

            <ScrollView style={styles.list} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
              {loadError ? (
                <View style={styles.centered}>
                  <Text style={{ color: colors.textSecondary }}>{loadError}</Text>
                  <TouchableOpacity onPress={() => setReloadToken((t) => t + 1)} style={styles.retry} accessibilityRole="button">
                    <Text style={{ color: colors.tint, fontWeight: '600' }}>Retry</Text>
                  </TouchableOpacity>
                </View>
              ) : loading && !targets.length && !newDestinations.length ? (
                <View style={styles.centered}>
                  <ActivityIndicator color={colors.primary} />
                </View>
              ) : (
                <>
                  {targets.length > 0 ? (
                    <Text style={[styles.section, { color: colors.textSecondary }]}>Chats</Text>
                  ) : null}
                  {targets.map((t) => renderRow(destinationFromTarget(t)))}
                  {newDestinations.length > 0 ? (
                    <Text style={[styles.section, { color: colors.textSecondary }]}>Start a new chat</Text>
                  ) : null}
                  {newDestinations.map(renderRow)}
                  {!targets.length && !newDestinations.length ? (
                    <View style={styles.centered}>
                      <Text style={{ color: colors.textSecondary, textAlign: 'center' }}>
                        {query.trim()
                          ? 'No matches found'
                          : canStartNew
                            ? 'No other chats yet. Search for a person or workspace.'
                            : 'No other chats available'}
                      </Text>
                    </View>
                  ) : null}
                  {canStartNew && !query.trim() && targets.length > 0 ? (
                    <Text style={[styles.hint, { color: colors.textSecondary }]}>
                      Search to find people or workspaces you haven't messaged.
                    </Text>
                  ) : null}
                </>
              )}
            </ScrollView>

            {error ? (
              <View
                style={[styles.errorBox, { backgroundColor: colors.isDark ? 'rgba(239,68,68,0.16)' : '#FEF2F2' }]}
                accessibilityLiveRegion="polite"
              >
                <Text style={[styles.errorText, { color: colors.isDark ? '#FCA5A5' : '#B91C1C' }]}>{error}</Text>
                {blockedFiles.length > 0 ? (
                  <>
                    <ScrollView style={styles.blockedList}>
                      {blockedFiles.map((b) => (
                        <View key={`${b.message_id}-${b.file_id ?? b.file_name}`} style={styles.blockedRow}>
                          <Text style={[styles.blockedName, { color: colors.text }]} numberOfLines={1}>{b.file_name}</Text>
                          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>{blockedReasonText(b.reason)}</Text>
                        </View>
                      ))}
                    </ScrollView>
                    {remaining.length > 0 ? (
                      <TouchableOpacity onPress={removeBlockedAndRetry} style={styles.retry} accessibilityRole="button">
                        <Text style={{ color: colors.tint, fontWeight: '600' }}>
                          Remove {count - remaining.length === 1 ? 'this message' : 'these messages'} and retry
                        </Text>
                      </TouchableOpacity>
                    ) : (
                      <Text style={[styles.subtitle, { color: colors.textSecondary, marginTop: 6 }]}>
                        Choose different chats or messages.
                      </Text>
                    )}
                  </>
                ) : null}
              </View>
            ) : null}

            <View style={[styles.footer, { borderTopColor: colors.border }]}>
              <Text style={[styles.summary, { color: selected.length ? colors.text : colors.textSecondary }]} numberOfLines={2}>
                {selected.length ? selected.map((d) => d.name).join(', ') : 'Select chats'}
              </Text>
              <TouchableOpacity
                style={[styles.send, { backgroundColor: canSend || sending ? colors.primary : colors.border }]}
                onPress={() => void submit(messageIds)}
                disabled={!canSend}
                accessibilityRole="button"
                accessibilityLabel="Forward"
                accessibilityState={{ disabled: !canSend, busy: sending }}
              >
                {sending ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Ionicons name="send" size={18} color={canSend ? '#fff' : colors.textSecondary} />
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  overlayInner: { flex: 1, justifyContent: 'flex-end' },
  scrim: { flex: 1, minHeight: 48 },
  sheet: { height: '80%', borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingTop: 16, paddingBottom: 10, gap: 8 },
  title: { fontSize: 18, fontWeight: '600' },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  searchInput: { flex: 1, fontSize: 15, paddingVertical: 10 },
  list: { flex: 1 },
  centered: { paddingVertical: 40, paddingHorizontal: 24, alignItems: 'center' },
  retry: { marginTop: 10, paddingVertical: 4 },
  section: { fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.4, paddingHorizontal: 20, paddingTop: 10, paddingBottom: 4 },
  hint: { fontSize: 13, textAlign: 'center', padding: 16 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 10, gap: 12 },
  rowBody: { flex: 1, minWidth: 0 },
  name: { fontSize: 15, fontWeight: '500' },
  subtitle: { fontSize: 12, marginTop: 2 },
  errorBox: { marginHorizontal: 16, marginVertical: 8, padding: 12, borderRadius: 10 },
  errorText: { fontSize: 14, fontWeight: '500' },
  blockedList: { maxHeight: 120, marginTop: 4 },
  blockedRow: { marginTop: 6 },
  blockedName: { fontSize: 13, fontWeight: '600' },
  footer: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth },
  summary: { flex: 1, fontSize: 14 },
  send: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
});
