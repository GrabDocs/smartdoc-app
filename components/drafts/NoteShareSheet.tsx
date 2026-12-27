import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemeColors } from '../../hooks/useThemeColors';
import { apiClient } from '../../services/api';
import { findInvalidEmails, invalidEmailsMessage, parseEmailList } from '../../utils/emailValidation';
import {
  formatShareDate,
  noteShareAccessLabel,
  noteShareRoleLabel,
  noteShareStatus,
  splitNoteShares,
  type NoteShare,
  type NoteShareAccess,
  type NoteShareRole,
} from '../../utils/noteShareLinks';
import { shareErrorMessage } from '../share/types';

type IconName = keyof typeof Ionicons.glyphMap;

const ROLES: { value: NoteShareRole; label: string; detail: string; icon: IconName }[] = [
  { value: 'viewer', label: 'Viewer', detail: 'Can read this note', icon: 'eye-outline' },
  { value: 'member', label: 'Editor', detail: 'Can read and edit this note', icon: 'create-outline' },
];

const ACCESS: { value: NoteShareAccess; label: string; detail: string; icon: IconName }[] = [
  { value: 'restricted', label: 'Sign-in required', detail: 'People must sign in to GrabDocs to open it', icon: 'lock-closed-outline' },
  { value: 'anyone', label: 'Anyone with the link', detail: 'Opens without a GrabDocs account', icon: 'globe-outline' },
];

const EXPIRY: { label: string; days: number | null | 'custom' }[] = [
  { label: 'Never', days: null },
  { label: '1 day', days: 1 },
  { label: '7 days', days: 7 },
  { label: '30 days', days: 30 },
  { label: 'Custom', days: 'custom' },
];

export default function NoteShareSheet({
  visible,
  fileId,
  title,
  onClose,
}: {
  visible: boolean;
  fileId: number;
  title: string;
  onClose: () => void;
}) {
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => makeStyles(colors), [colors]);

  const [shares, setShares] = useState<NoteShare[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [role, setRole] = useState<NoteShareRole>('viewer');
  const [access, setAccess] = useState<NoteShareAccess>('restricted');
  const [expiry, setExpiry] = useState<number | null | 'custom'>(null);
  const [customDays, setCustomDays] = useState('');
  const [copied, setCopied] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [emails, setEmails] = useState('');
  const [message, setMessage] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { active, inactive } = splitNoteShares(shares);
  const current = active[0];

  const load = useCallback(async () => {
    const res = (await apiClient.getFileExternalShares(fileId)) as { success?: boolean; shares?: NoteShare[]; message?: string };
    if (!res?.success) throw new Error(res?.message || 'Could not load share links');
    setShares(res.shares || []);
  }, [fileId]);

  useEffect(() => {
    if (!visible || !Number.isFinite(fileId)) return;
    let cancelled = false;
    setLoading(true);
    setLoadFailed(false);
    setShares([]);
    setError(null);
    setNotice(null);
    setReplacing(false);
    setEmailOpen(false);
    setCopied(false);
    setHistoryOpen(false);
    load()
      .catch((e) => {
        if (cancelled) return;
        setLoadFailed(true);
        setError(shareErrorMessage(e, 'Could not load share links'));
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [visible, fileId, load, attempt]);

  useEffect(() => () => {
    if (copyTimer.current) clearTimeout(copyTimer.current);
  }, []);

  const run = async (key: string, fallback: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      setError(shareErrorMessage(e, fallback));
    } finally {
      setBusy(null);
    }
  };

  const create = () => {
    let days: number | undefined;
    if (expiry === 'custom') {
      days = parseInt(customDays, 10);
      if (!Number.isFinite(days) || days < 1 || days > 3650) {
        setError('Enter a number of days between 1 and 3650.');
        return;
      }
    } else if (expiry) {
      days = expiry;
    }
    void run('create', 'Could not create the link', async () => {
      const res = (await apiClient.createFileShareLink(fileId, {
        role,
        general_access: access,
        expires_in_days: days,
        ...(current?.phone_verification_required && current.phone_number
          ? { phone_verification_required: true, phone_number: current.phone_number }
          : {}),
      })) as { link?: string; id?: number; expires_at?: string | null; message?: string; replaced_previous?: boolean };
      if (!res?.link) throw new Error(res?.message || 'Could not create the link');
      try {
        await load();
      } catch {
        setShares((prev) => [
          { id: res.id ?? -1, share_type: 'link', role, general_access: access, is_active: true, expires_at: res.expires_at, share_url: res.link },
          ...prev.map((s) => (s.share_type === 'link' ? { ...s, is_active: false } : s)),
        ]);
      }
      setReplacing(false);
      setNotice(res.replaced_previous ? 'New link created. The old link no longer works.' : 'Link created.');
    });
  };

  const copy = async (url: string) => {
    try {
      await Clipboard.setStringAsync(url);
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Could not copy the link.');
    }
  };

  const systemShare = async (url: string) => {
    try {
      await Share.share(Platform.OS === 'ios' ? { url, message: title } : { message: `${title}\n${url}` });
    } catch (e) {
      const msg = shareErrorMessage(e, '');
      if (!/did not share|cancel|dismiss|abort/i.test(msg)) setError('Could not open sharing.');
    }
  };

  const sendEmail = () => {
    const url = current?.share_url;
    if (!url) return;
    const list = parseEmailList(emails);
    if (!list.length) {
      setError('Enter at least one email address.');
      return;
    }
    const invalid = findInvalidEmails(list);
    if (invalid.length) {
      setError(invalidEmailsMessage(invalid));
      return;
    }
    void run('email', 'Could not send the email', async () => {
      await apiClient.sendFileShareLinkEmail(fileId, { share_link: url, emails: list, message: message.trim() || undefined });
      setEmails('');
      setMessage('');
      setEmailOpen(false);
      setNotice(`Sent to ${list.length} ${list.length === 1 ? 'person' : 'people'}.`);
    });
  };

  const revoke = (share: NoteShare) =>
    Alert.alert('Revoke link?', 'Anyone using this link will lose access.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Revoke',
        style: 'destructive',
        onPress: () =>
          void run(`revoke-${share.id}`, 'Could not revoke the link', async () => {
            await apiClient.revokeFileShare(fileId, share.id);
            await load();
            setEmailOpen(false);
            setNotice('Link revoked.');
          }),
      },
    ]);

  const remove = (share: NoteShare) =>
    Alert.alert('Delete this link?', 'It will be removed from the history.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () =>
          void run(`delete-${share.id}`, 'Could not delete the link', async () => {
            await apiClient.deleteFileShare(fileId, share.id);
            setShares((prev) => prev.filter((s) => s.id !== share.id));
          }),
      },
    ]);

  const startReplace = () => {
    if (!current) return;
    setRole(current.role === 'member' || current.role === 'admin' ? 'member' : 'viewer');
    setAccess(current.general_access === 'restricted' ? 'restricted' : 'anyone');
    setExpiry(null);
    setCustomDays('');
    setNotice(null);
    setError(null);
    setReplacing(true);
  };

  const option = (selected: boolean, icon: IconName, label: string, detail: string, onPress: () => void) => (
    <Pressable
      key={label}
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      style={[styles.option, selected && styles.optionActive]}
    >
      <Ionicons name={icon} size={20} color={selected ? colors.tint : colors.textSecondary} />
      <View style={styles.flex}>
        <Text style={styles.optionLabel}>{label}</Text>
        <Text style={styles.optionDetail}>{detail}</Text>
      </View>
      <Ionicons name={selected ? 'radio-button-on' : 'radio-button-off'} size={20} color={selected ? colors.tint : colors.textLight} />
    </Pressable>
  );

  const action = (icon: IconName, label: string, onPress: () => void, primary = false) => (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.action, primary && styles.actionPrimary, pressed && styles.pressed]}
    >
      <Ionicons name={icon} size={18} color={primary ? '#fff' : colors.text} />
      <Text style={[styles.actionText, primary && { color: '#fff' }]}>{label}</Text>
    </Pressable>
  );

  const showForm = !loading && !loadFailed && (!current || replacing);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + 12 }]}>
          <View style={styles.grabber} />
          <View style={styles.header}>
            {replacing ? (
              <Pressable onPress={() => setReplacing(false)} hitSlop={8} accessibilityLabel="Back">
                <Ionicons name="chevron-back" size={22} color={colors.text} />
              </Pressable>
            ) : null}
            <View style={styles.flex}>
              <Text style={styles.title}>{replacing ? 'Replace link' : 'Share note'}</Text>
              <Text style={styles.subtitle} numberOfLines={1}>{title}</Text>
            </View>
            <Pressable onPress={onClose} hitSlop={8} style={styles.close} accessibilityRole="button" accessibilityLabel="Close">
              <Ionicons name="close" size={20} color={colors.textSecondary} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            {notice ? (
              <View style={[styles.banner, { backgroundColor: `${colors.success}1f` }]}>
                <Ionicons name="checkmark-circle" size={18} color={colors.success} />
                <Text style={styles.bannerText}>{notice}</Text>
              </View>
            ) : null}
            {error ? (
              <View style={[styles.banner, { backgroundColor: `${colors.error}1a` }]}>
                <Ionicons name="alert-circle" size={18} color={colors.error} />
                <Text style={styles.bannerText}>{error}</Text>
              </View>
            ) : null}

            {loading ? <ActivityIndicator style={{ marginVertical: 40 }} color={colors.tint} /> : null}
            {loadFailed ? (
              <Pressable style={styles.primary} onPress={() => setAttempt((n) => n + 1)}>
                <Text style={styles.primaryText}>Try again</Text>
              </Pressable>
            ) : null}

            {!loading && current && !replacing ? (
              <>
                <View style={styles.card}>
                  <View style={styles.row}>
                    <View style={styles.badge}>
                      <Ionicons name="link" size={18} color={colors.tint} />
                    </View>
                    <View style={styles.flex}>
                      <Text style={styles.optionLabel}>{noteShareRoleLabel(current.role)} link</Text>
                      <Text style={styles.optionDetail}>
                        {noteShareAccessLabel(current.general_access)}
                        {' · '}
                        {current.expires_at ? `Expires ${formatShareDate(current.expires_at)}` : 'Never expires'}
                        {current.phone_verification_required ? ' · Phone check' : ''}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.url} numberOfLines={1} selectable>{current.share_url}</Text>
                  <View style={styles.actions}>
                    {action(copied ? 'checkmark' : 'copy-outline', copied ? 'Copied' : 'Copy', () => void copy(current.share_url!), true)}
                    {action('share-outline', 'Share', () => void systemShare(current.share_url!))}
                    {action('mail-outline', 'Email', () => setEmailOpen((o) => !o))}
                  </View>
                </View>

                {emailOpen ? (
                  <View style={styles.card}>
                    <Text style={styles.section}>Send by email</Text>
                    <TextInput
                      style={[styles.input, styles.multiline]}
                      value={emails}
                      onChangeText={setEmails}
                      placeholder="Email addresses, separated by commas"
                      placeholderTextColor={colors.textSecondary}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      multiline
                    />
                    <TextInput
                      style={[styles.input, styles.multiline]}
                      value={message}
                      onChangeText={setMessage}
                      placeholder="Add a message (optional)"
                      placeholderTextColor={colors.textSecondary}
                      multiline
                    />
                    <Pressable style={[styles.primary, !!busy && styles.disabled]} disabled={!!busy} onPress={sendEmail}>
                      {busy === 'email' ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>Send email</Text>}
                    </Pressable>
                  </View>
                ) : null}

                <View style={styles.manage}>
                  <Pressable style={styles.manageRow} onPress={startReplace} disabled={!!busy}>
                    <Ionicons name="refresh-outline" size={18} color={colors.text} />
                    <View style={styles.flex}>
                      <Text style={styles.manageText}>Change settings</Text>
                      <Text style={styles.optionDetail}>Creates a new link and turns off this one</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
                  </Pressable>
                  <Pressable style={[styles.manageRow, styles.manageDivider]} onPress={() => revoke(current)} disabled={!!busy}>
                    {busy === `revoke-${current.id}` ? (
                      <ActivityIndicator size="small" color={colors.error} />
                    ) : (
                      <Ionicons name="ban-outline" size={18} color={colors.error} />
                    )}
                    <Text style={[styles.manageText, { color: colors.error }]}>Revoke link</Text>
                  </Pressable>
                </View>

                {active.slice(1).map((s) => (
                  <View key={s.id} style={styles.historyRow}>
                    <View style={styles.flex}>
                      <Text style={styles.manageText}>{noteShareRoleLabel(s.role)} link</Text>
                      <Text style={styles.optionDetail}>{noteShareAccessLabel(s.general_access)}</Text>
                    </View>
                    <Pressable hitSlop={8} onPress={() => void copy(s.share_url!)} accessibilityLabel="Copy link">
                      <Ionicons name="copy-outline" size={18} color={colors.text} />
                    </Pressable>
                    <Pressable hitSlop={8} onPress={() => revoke(s)} accessibilityLabel="Revoke link">
                      <Ionicons name="ban-outline" size={18} color={colors.error} />
                    </Pressable>
                  </View>
                ))}
              </>
            ) : null}

            {showForm ? (
              <>
                <Text style={styles.section}>Permission</Text>
                <View style={styles.group}>
                  {ROLES.map((r) => option(role === r.value, r.icon, r.label, r.detail, () => setRole(r.value)))}
                </View>

                <Text style={styles.section}>Who can open it</Text>
                <View style={styles.group}>
                  {ACCESS.map((a) => option(access === a.value, a.icon, a.label, a.detail, () => setAccess(a.value)))}
                </View>

                <Text style={styles.section}>Expires</Text>
                <View style={styles.chips}>
                  {EXPIRY.map((e) => {
                    const on = expiry === e.days;
                    return (
                      <Pressable
                        key={e.label}
                        onPress={() => setExpiry(e.days)}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: on }}
                        style={[styles.chip, on && styles.chipActive]}
                      >
                        <Text style={[styles.chipText, on && { color: '#fff' }]}>{e.label}</Text>
                      </Pressable>
                    );
                  })}
                </View>
                {expiry === 'custom' ? (
                  <View style={styles.row}>
                    <TextInput
                      style={[styles.input, { width: 100 }]}
                      value={customDays}
                      onChangeText={(t) => setCustomDays(t.replace(/\D/g, '').slice(0, 4))}
                      keyboardType="number-pad"
                      placeholder="14"
                      placeholderTextColor={colors.textSecondary}
                      autoFocus
                    />
                    <Text style={styles.manageText}>days</Text>
                  </View>
                ) : null}

                <Pressable style={[styles.primary, !!busy && styles.disabled]} disabled={!!busy} onPress={create} accessibilityRole="button">
                  {busy === 'create' ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <>
                      <Ionicons name="link-outline" size={18} color="#fff" />
                      <Text style={styles.primaryText}>{replacing ? 'Replace link' : 'Create link'}</Text>
                    </>
                  )}
                </Pressable>
              </>
            ) : null}

            {!loading && !replacing && inactive.length ? (
              <View>
                <Pressable style={styles.historyToggle} onPress={() => setHistoryOpen((o) => !o)} accessibilityRole="button">
                  <Text style={styles.historyToggleText}>Past links ({inactive.length})</Text>
                  <Ionicons name={historyOpen ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textSecondary} />
                </Pressable>
                {historyOpen
                  ? inactive.map((s) => (
                      <View key={s.id} style={styles.historyRow}>
                        <View style={styles.flex}>
                          <Text style={styles.manageText}>
                            {noteShareRoleLabel(s.role)} link · {noteShareStatus(s) === 'expired' ? 'Expired' : 'Revoked'}
                          </Text>
                          {s.created_at ? <Text style={styles.optionDetail}>Created {formatShareDate(s.created_at)}</Text> : null}
                        </View>
                        <Pressable hitSlop={8} onPress={() => remove(s)} disabled={!!busy} accessibilityLabel="Delete past link">
                          {busy === `delete-${s.id}` ? (
                            <ActivityIndicator size="small" color={colors.textSecondary} />
                          ) : (
                            <Ionicons name="trash-outline" size={18} color={colors.textSecondary} />
                          )}
                        </Pressable>
                      </View>
                    ))
                  : null}
              </View>
            ) : null}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function makeStyles(c: ReturnType<typeof useThemeColors>) {
  const tintBg = c.isDark ? 'rgba(59,130,246,0.16)' : '#eff6ff';
  return StyleSheet.create({
    flex: { flex: 1, minWidth: 0 },
    pressed: { opacity: 0.7 },
    disabled: { opacity: 0.5 },
    backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' },
    sheet: {
      width: '100%',
      maxWidth: 560,
      alignSelf: 'center',
      maxHeight: '90%',
      backgroundColor: c.card,
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
    },
    grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: c.border, marginTop: 8 },
    header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 18, paddingTop: 12, paddingBottom: 12 },
    title: { fontSize: 18, fontWeight: '700', color: c.text },
    subtitle: { fontSize: 13, color: c.textSecondary, marginTop: 2 },
    close: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: c.surface },
    body: { paddingHorizontal: 18, paddingBottom: 12, gap: 12 },
    banner: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 10 },
    bannerText: { flex: 1, color: c.text, fontSize: 13 },
    section: { fontSize: 12, fontWeight: '700', color: c.textSecondary, textTransform: 'uppercase', letterSpacing: 0.6, marginTop: 4 },
    group: { gap: 8 },
    option: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: c.border },
    optionActive: { borderColor: c.tint, backgroundColor: tintBg },
    optionLabel: { fontSize: 15, fontWeight: '600', color: c.text },
    optionDetail: { fontSize: 12, color: c.textSecondary, marginTop: 2 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: c.border },
    chipActive: { backgroundColor: c.primary, borderColor: c.primary },
    chipText: { fontSize: 13, fontWeight: '600', color: c.text },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    input: {
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 15,
      color: c.text,
      backgroundColor: c.inputBackground,
    },
    multiline: { minHeight: 64, textAlignVertical: 'top' },
    primary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: c.primary, borderRadius: 12, paddingVertical: 14, marginTop: 4 },
    primaryText: { color: '#fff', fontSize: 15, fontWeight: '700' },
    card: { gap: 12, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface },
    badge: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: tintBg },
    url: { fontSize: 13, color: c.textSecondary, backgroundColor: c.card, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 9, overflow: 'hidden' },
    actions: { flexDirection: 'row', gap: 8 },
    action: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 11, borderRadius: 10, borderWidth: 1, borderColor: c.border, backgroundColor: c.card },
    actionPrimary: { backgroundColor: c.primary, borderColor: c.primary },
    actionText: { fontSize: 14, fontWeight: '600', color: c.text },
    manage: { borderRadius: 14, borderWidth: 1, borderColor: c.border, overflow: 'hidden' },
    manageRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
    manageDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border },
    manageText: { fontSize: 14, fontWeight: '600', color: c.text },
    historyToggle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8 },
    historyToggleText: { fontSize: 13, fontWeight: '600', color: c.textSecondary },
    historyRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border },
  });
}
