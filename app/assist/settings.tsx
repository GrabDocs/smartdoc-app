import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import MaskedPhone from '../../components/MaskedPhone';
import { maskPhoneNumber } from '../../utils/phoneUtils';
import { useNetworkState } from 'expo-network';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import AppBackButton from '../../components/AppBackButton';
import AppHeaderTitle from '../../components/AppHeaderTitle';
import CallsSetupGuide from '../../components/assist/CallsSetupGuide';
import {
  Card,
  dividerStyle,
  fieldStyle,
  kitStyles,
  ListRow,
  Notice,
  PrimaryButton,
  SecondaryButton,
  SectionHeader,
  Sheet,
  SheetOption,
  SwitchRow,
  TextAction,
  useScreenPalette,
} from '../../components/ui/screenKit';
import {
  archiveCursorsActive,
  archiveCursorsResumable,
  archiveCursorStoppable,
  formatArchiveCursorLine,
  assistConnectionStatusPills,
  cancelAssistArchive,
  dedupeArchiveCursorsForDisplay,
  getArchiveProgress,
  getAssistScheduleSettings,
  getAssistStatus,
  groupArchiveCursorsByMailbox,
  purchaseAssistNumber,
  resumeAssistArchive,
  retryAssistNumberSetup,
  saveAssistScheduleSettings,
  searchAssistNumbers,
  setupAssistCalls,
  startAssistTestCall,
  summarizeArchiveSync,
} from '../../services/assistApi';
import {
  createInboxAlias,
  emailSyncWorkspaceId,
  listInboxAliases,
  type EmailInboxAlias,
} from '../../services/emailSyncApi';
import PlanUpgradeNotice from '../../components/PlanUpgradeNotice';
import { usePlanFeature } from '../../hooks/usePlanFeature';
import { isNetworkError } from '../../utils/networkErrors';

const RESUMABLE_ARCHIVE = new Set(['paused_credits', 'paused_quota', 'cancelled', 'paused_disconnected']);

const SAVE_POLICIES = [
  { value: 'auto_when_complete', label: 'Add it right away', detail: 'As soon as your text or email has enough detail.' },
  { value: 'confirm_always', label: 'Ask me first', detail: 'Assist sends a summary and waits for you to reply YES.' },
] as const;

function errorText(e: any): string {
  return e?.response?.data?.message || e?.response?.data?.error || 'Check your connection and try again.';
}

type ScheduleDraft = {
  schedulePolicy: 'auto_when_complete' | 'confirm_always';
  scheduleSms: boolean;
  scheduleEmail: boolean;
};

export default function AssistSettingsScreen() {
  const router = useRouter();
  const palette = useScreenPalette();
  const insets = useSafeAreaInsets();
  const network = useNetworkState();
  const [status, setStatus] = useState<any>(null);
  const [progress, setProgress] = useState<any>(null);
  const progressGen = useRef(0);
  const [offline, setOffline] = useState(false);
  const [metaReady, setMetaReady] = useState(false);
  const smsScheduleAllowed = usePlanFeature('feature_schedule_by_text');
  const emailScheduleAllowed = usePlanFeature('feature_schedule_by_email');
  const recordingAllowed = usePlanFeature('feature_call_recording');
  const assistAllowed = usePlanFeature('feature_assist');

  const [schedulePolicy, setSchedulePolicy] = useState<'auto_when_complete' | 'confirm_always'>(
    'auto_when_complete',
  );
  const [scheduleSms, setScheduleSms] = useState(false);
  const [scheduleEmail, setScheduleEmail] = useState(true);
  const [savedSchedule, setSavedSchedule] = useState<ScheduleDraft>({
    schedulePolicy: 'auto_when_complete',
    scheduleSms: false,
    scheduleEmail: true,
  });
  const [scheduleCapture, setScheduleCapture] = useState<string | null>(null);
  const [scheduleOwnerPhone, setScheduleOwnerPhone] = useState<string | null>(null);
  const [schedulePhoneVerified, setSchedulePhoneVerified] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [schedulingAlias, setSchedulingAlias] = useState<EmailInboxAlias | null>(null);
  const [aliasBusy, setAliasBusy] = useState(false);
  const [detailsReady, setDetailsReady] = useState(false);
  const [numberDialogOpen, setNumberDialogOpen] = useState(false);
  const [areaCode, setAreaCode] = useState('');
  const [availableNumbers, setAvailableNumbers] = useState<
    { phone_number: string; friendly_name?: string; locality?: string; region?: string }[]
  >([]);
  const [selectedNumber, setSelectedNumber] = useState<string | null>(null);
  const [numberSearchLoading, setNumberSearchLoading] = useState(false);
  const [numberPurchaseLoading, setNumberPurchaseLoading] = useState(false);
  const [numberDialogError, setNumberDialogError] = useState<string | null>(null);
  const [setupRetryLoading, setSetupRetryLoading] = useState(false);
  const [scheduleSaving, setScheduleSaving] = useState(false);
  const [phoneBusy, setPhoneBusy] = useState(false);
  const [callsSaving, setCallsSaving] = useState(false);
  const [testCallBusy, setTestCallBusy] = useState(false);

  const applyScheduleFromServer = useCallback((schedule: any, st?: any) => {
    if (schedule?.settings) {
      const policy =
        (schedule.settings.schedule_write_policy as 'auto_when_complete' | 'confirm_always') ||
        'auto_when_complete';
      const capture = schedule.capture_number || st?.capture_number || null;
      const ownerPhone = schedule.settings.schedule_owner_phone || null;
      const verified = Boolean(schedule.settings.schedule_owner_phone_verified_at);
      const smsReady = Boolean(capture && ownerPhone && verified);
      const sms = smsReady && schedule.settings.schedule_sms_enabled === true;
      const email = schedule.settings.schedule_email_enabled !== false;
      setSchedulePolicy(policy);
      setScheduleSms(sms);
      setScheduleEmail(email);
      setSavedSchedule({ schedulePolicy: policy, scheduleSms: sms, scheduleEmail: email });
      setScheduleCapture(capture);
      setScheduleOwnerPhone(ownerPhone);
      setSchedulePhoneVerified(verified);
    } else {
      setScheduleCapture(st?.capture_number || null);
    }
  }, []);

  const loadSchedulingAlias = useCallback(async (assistWs?: number | null) => {
    try {
      const ids: number[] = [];
      try {
        const emailWs = await emailSyncWorkspaceId();
        if (Number.isFinite(emailWs)) ids.push(emailWs);
      } catch {
        // Fall through to the Assist workspace when the mailbox workspace is unavailable.
      }
      if (assistWs != null && Number.isFinite(assistWs) && !ids.includes(assistWs)) {
        ids.push(assistWs);
      }
      const lists = await Promise.all(ids.map((id) => listInboxAliases(id).catch(() => [] as EmailInboxAlias[])));
      const found =
        lists.flat().find((a) => a.purpose === 'scheduling' && a.is_active !== false) || null;
      setSchedulingAlias(found);
    } catch {
      // Alias list is optional; settings still works without it.
    }
  }, []);

  const loadSettings = useCallback(async () => {
    // Light status first so setup_completed survives flaky/offline detail fetches.
    try {
      const light = await getAssistStatus(undefined, { light: true });
      const {
        capture_number: _lightCapture,
        capture_phone: _lightPhone,
        settings: _lightSettings,
        workspace: _lightWorkspace,
        usage: _lightUsage,
        ...lightMeta
      } = light || {};
      setStatus((prev: any) => ({ ...(prev || {}), ...lightMeta }));
      setOffline(false);
    } catch (e: any) {
      if (isNetworkError(e)) setOffline(true);
    } finally {
      setMetaReady(true);
    }

    try {
      const gen = progressGen.current;
      const [st, prog, schedule] = await Promise.all([
        getAssistStatus(),
        getArchiveProgress().catch(() => null),
        getAssistScheduleSettings().catch(() => null),
      ]);
      setStatus(st);
      setDetailsReady(true);
      if (prog && gen === progressGen.current) setProgress(prog);
      setOffline(false);
      applyScheduleFromServer(schedule, st);
      const ws =
        schedule?.settings?.workspace_id ??
        st?.settings?.workspace_id ??
        st?.workspace?.id ??
        null;
      void loadSchedulingAlias(ws != null ? Number(ws) : null);
    } catch (e: any) {
      if (isNetworkError(e)) setOffline(true);
    }
  }, [applyScheduleFromServer, loadSchedulingAlias]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  // Refresh when connectivity returns without requiring a screen reopen.
  useEffect(() => {
    if (network.isConnected === true && offline) {
      void loadSettings();
    }
  }, [network.isConnected, offline, loadSettings]);

  const smsSchedulingReady = Boolean(
    scheduleCapture && scheduleOwnerPhone && schedulePhoneVerified,
  );
  const setupCompleted = Boolean(status?.setup_completed);
  const cursors = dedupeArchiveCursorsForDisplay(progress?.cursors || status?.cursors || []);
  const syncActive = archiveCursorsActive(cursors);
  const syncResumable = archiveCursorsResumable(cursors);
  const syncSummary = summarizeArchiveSync(cursors);
  const connectionPills = assistConnectionStatusPills(cursors, setupCompleted);
  const mailboxGroups = groupArchiveCursorsByMailbox(cursors);

  const scheduleDirty = useMemo(
    () =>
      schedulePolicy !== savedSchedule.schedulePolicy ||
      scheduleSms !== savedSchedule.scheduleSms ||
      scheduleEmail !== savedSchedule.scheduleEmail,
    [schedulePolicy, scheduleSms, scheduleEmail, savedSchedule],
  );

  useEffect(() => {
    if (!setupCompleted || (!syncActive && !syncResumable)) return undefined;
    const timer = setInterval(() => {
      const gen = progressGen.current;
      void getArchiveProgress()
        .then((prog) => {
          if (gen === progressGen.current) setProgress(prog);
        })
        .catch(() => undefined);
    }, 5000);
    return () => clearInterval(timer);
  }, [setupCompleted, syncActive, syncResumable]);

  const saveCalls = async () => {
    setCallsSaving(true);
    try {
      await setupAssistCalls({ forwarding_configured: true });
      Alert.alert(
        'Forwarding saved',
        'Place a test call to check it. For emergencies, call 911 from your normal dialer. Assist is not an emergency service.',
      );
      setStatus(await getAssistStatus());
    } catch (e: any) {
      Alert.alert('Not saved', errorText(e));
    } finally {
      setCallsSaving(false);
    }
  };

  const openNumberDialog = () => {
    setNumberDialogError(null);
    setAvailableNumbers([]);
    setSelectedNumber(null);
    setNumberDialogOpen(true);
  };

  const searchNumbers = async () => {
    if (numberSearchLoading) return;
    if (areaCode && areaCode.length !== 3) {
      setNumberDialogError('Enter a 3-digit US area code.');
      return;
    }
    setNumberSearchLoading(true);
    setNumberDialogError(null);
    setSelectedNumber(null);
    try {
      const res = await searchAssistNumbers(areaCode || undefined);
      const rows = res?.numbers || [];
      setAvailableNumbers(rows);
      if (!rows.length) {
        setNumberDialogError('No numbers were found. Try another area code.');
      }
    } catch (e: any) {
      setAvailableNumbers([]);
      setNumberDialogError(e?.response?.data?.error || 'Could not search for available numbers.');
    } finally {
      setNumberSearchLoading(false);
    }
  };

  const confirmNumber = async () => {
    if (!selectedNumber || numberPurchaseLoading) return;
    setNumberPurchaseLoading(true);
    setNumberDialogError(null);
    try {
      const res = await purchaseAssistNumber(selectedNumber);
      setNumberDialogOpen(false);
      setTimeout(() => Alert.alert(
        'Number added',
        res?.setup_pending
          ? 'GrabDocs is finishing setup for this number.'
          : 'Next, forward your calls to it. The steps are under Instructions.',
      ), 350);
      const st = await getAssistStatus();
      setStatus(st);
      setScheduleCapture(st?.capture_number || null);
    } catch (e: any) {
      const data = e?.response?.data || {};
      if (data.code === 'number_unavailable') {
        setNumberDialogError(data.error || 'That number is no longer available. Pick another number.');
        setAvailableNumbers((rows) => rows.filter((row) => row.phone_number !== selectedNumber));
        setSelectedNumber(null);
        return;
      }
      setNumberDialogError(data.error || 'Could not assign that number.');
    } finally {
      setNumberPurchaseLoading(false);
    }
  };

  const retryNumberSetup = async () => {
    if (setupRetryLoading) return;
    setSetupRetryLoading(true);
    try {
      await retryAssistNumberSetup();
      setStatus(await getAssistStatus());
    } catch (e: any) {
      Alert.alert('Setup retry', e?.response?.data?.error || 'Could not finish number setup');
    } finally {
      setSetupRetryLoading(false);
    }
  };

  const discardScheduleDraft = () => {
    setSchedulePolicy(savedSchedule.schedulePolicy);
    setScheduleSms(savedSchedule.scheduleSms);
    setScheduleEmail(savedSchedule.scheduleEmail);
  };

  const createSchedulingAddress = async () => {
    setAliasBusy(true);
    try {
      const ws = await emailSyncWorkspaceId();
      const created = await createInboxAlias({
        workspace_id: ws,
        purpose: 'scheduling',
        display_name: 'Assist scheduling',
      });
      setSchedulingAlias(created);
      if (created?.alias_address) {
        await Clipboard.setStringAsync(created.alias_address);
        Alert.alert(
          'Scheduling address ready',
          `${created.alias_address}\n\nCopied. Forward appointment emails here from your verified account email.`,
        );
      }
    } catch (e: any) {
      Alert.alert(
        'Could not create address',
        e?.response?.data?.message || e?.response?.data?.error || 'Failed',
      );
    } finally {
      setAliasBusy(false);
    }
  };

  const ringDisplay = status?.verified_phone || status?.settings?.ring_number || null;
  const hasVerifiedPhone = Boolean(status?.has_verified_phone && ringDisplay);
  const captureNumber = status?.capture_number || null;
  const capturePhone = status?.capture_phone;
  const setupDisabled = offline && !setupCompleted;
  const needsAttention = connectionPills.some((pill) => pill.tone === 'warn');
  const schedulePhoneReady = Boolean(scheduleOwnerPhone && schedulePhoneVerified);

  const saveSchedule = async () => {
    setScheduleSaving(true);
    try {
      const res = await saveAssistScheduleSettings({
        schedule_write_policy: schedulePolicy,
        schedule_sms_enabled: smsScheduleAllowed && smsSchedulingReady && scheduleSms,
        schedule_email_enabled: emailScheduleAllowed && scheduleEmail,
      });
      applyScheduleFromServer(res, status);
    } catch (e: any) {
      Alert.alert('Changes not saved', errorText(e));
    } finally {
      setScheduleSaving(false);
    }
  };

  /** Turn the texting phone off, or back on with the verified account phone. */
  const updateSchedulePhone = async (enable: boolean) => {
    setPhoneBusy(true);
    try {
      const res: any = await saveAssistScheduleSettings(enable ? { schedule_sms_enabled: true } : { schedule_owner_phone: '' });
      const saved = res?.settings || {};
      setScheduleOwnerPhone(saved.schedule_owner_phone || null);
      setSchedulePhoneVerified(Boolean(saved.schedule_owner_phone_verified_at));
      const sms =
        Boolean(scheduleCapture && saved.schedule_owner_phone && saved.schedule_owner_phone_verified_at) &&
        saved.schedule_sms_enabled === true;
      setScheduleSms(sms);
      setSavedSchedule((prev) => ({ ...prev, scheduleSms: sms }));
    } catch (e: any) {
      Alert.alert(
        enable ? "Couldn't use your phone" : "Couldn't remove the phone",
        e?.response?.data?.message || e?.response?.data?.error
          || (enable ? 'Verify your account phone in Settings first.' : 'Check your connection and try again.'),
      );
    } finally {
      setPhoneBusy(false);
    }
  };

  const confirmRemoveSchedulePhone = () => {
    Alert.alert('Stop scheduling by text?', 'Assist will ignore texts from this phone until you turn it back on. Scheduling by email is not affected.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Stop', style: 'destructive', onPress: () => void updateSchedulePhone(false) },
    ]);
  };

  const stopImport = () => {
    Alert.alert('Stop importing mail?', 'Older mail and new mail both stop until you resume. Mail already imported stays in Assist.', [
      { text: 'Keep importing', style: 'cancel' },
      {
        text: 'Stop',
        style: 'destructive',
        onPress: () => {
          progressGen.current += 1;
          const gen = progressGen.current;
          setProgress((prev: any) => ({
            ...(prev || {}),
            cursors: (prev?.cursors || status?.cursors || []).map((c: any) =>
              archiveCursorStoppable(c) ? { ...c, status: 'cancelled' } : c,
            ),
          }));
          void cancelAssistArchive()
            .then(() => getArchiveProgress().catch(() => null))
            .then((prog) => {
              if (prog && gen === progressGen.current) setProgress(prog);
            })
            .catch(() => {
              Alert.alert('Import not stopped', 'Check your connection and try again.');
              void getArchiveProgress()
                .then((prog) => { if (gen === progressGen.current) setProgress(prog); })
                .catch(() => undefined);
            });
        },
      },
    ]);
  };

  const resumeImport = () => {
    progressGen.current += 1;
    const gen = progressGen.current;
    void resumeAssistArchive()
      .then(() => getArchiveProgress())
      .then((prog) => {
        if (gen === progressGen.current) setProgress(prog);
      })
      .catch(() => Alert.alert('Import not resumed', 'Check your connection and try again.'));
  };

  const testCall = async () => {
    setTestCallBusy(true);
    try {
      await startAssistTestCall();
      Alert.alert('Calling you now', 'Answer the call on your ring number to finish the test.');
    } catch (e: any) {
      Alert.alert("Couldn't place the test call", e?.response?.data?.reason || 'Check your connection and try again.');
    } finally {
      setTestCallBusy(false);
    }
  };

  const copyAlias = async (address: string) => {
    await Clipboard.setStringAsync(address);
    Alert.alert('Copied', address);
  };

  const copyNumber = async (number: string) => {
    await Clipboard.setStringAsync(number);
    Alert.alert('Copied', maskPhoneNumber(number));
  };

  const openPhoneSettings = () => router.push({
    pathname: '/(tabs)/settings',
    params: { openPhone: '1', section: 'profile' },
  } as any);

  const renderMail = () => (
    <View style={kitStyles.section}>
      <SectionHeader label="Mail" palette={palette} />
      <Card palette={palette}>
        <ListRow
          first
          icon={needsAttention ? 'alert-circle-outline' : 'checkmark-circle-outline'}
          title={connectionPills.map((pill) => pill.label).join(' · ')}
          detail={syncSummary || 'Your mailbox is connected. Mail is imported in the background.'}
          detailLines={4}
          palette={palette}
        />
        {mailboxGroups.map((group) => (
          <ListRow
            key={group.label}
            icon="mail-outline"
            title={group.label}
            detail={group.cursors
              .map((c) => formatArchiveCursorLine({ ...c, mailbox_label: undefined, account_name: undefined }))
              .join('\n')}
            detailLines={4}
            palette={palette}
          />
        ))}
        {cursors.some((c: any) => RESUMABLE_ARCHIVE.has(c.status)) ? (
          <ListRow icon="play-outline" title="Resume importing" color={palette.accent} onPress={resumeImport} palette={palette} />
        ) : null}
        {cursors.some((c: any) => archiveCursorStoppable(c)) ? (
          <ListRow icon="stop-circle-outline" title="Stop importing" color={palette.danger} onPress={stopImport} palette={palette} />
        ) : null}
      </Card>
    </View>
  );

  const renderSchedule = () => (
    <>
      <View style={kitStyles.section}>
        <SectionHeader label="Schedule by text" palette={palette} />
        {!smsScheduleAllowed ? (
          <PlanUpgradeNotice feature="feature_schedule_by_text" compact />
        ) : (
        <Card palette={palette}>
          <SwitchRow
            first
            title="Text to schedule"
            detail={smsSchedulingReady
              ? `Text ${maskPhoneNumber(scheduleCapture)} from your phone to add an event.`
              : !scheduleCapture ? 'Choose a GrabDocs number for calls first.' : 'Add your verified phone below first.'}
            value={smsSchedulingReady && scheduleSms}
            onChange={(next) => { if (smsSchedulingReady) setScheduleSms(next); }}
            disabled={!smsSchedulingReady}
            palette={palette}
          />
          {smsSchedulingReady && scheduleCapture ? (
            <ListRow
              icon="copy-outline"
              title="Copy scheduling number"
              onPress={() => void copyNumber(scheduleCapture)}
              trailing={<MaskedPhone phone={scheduleCapture} color={palette.text} muted={palette.muted} />}
              palette={palette}
            />
          ) : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 12, gap: 12 }}>
            <Ionicons name="call-outline" size={20} color={palette.muted} />
            <View style={{ flex: 1, minWidth: 0 }}>
              {schedulePhoneReady ? (
                <MaskedPhone phone={scheduleOwnerPhone} color={palette.text} muted={palette.muted} textStyle={{ fontSize: 16, fontWeight: '500' }} />
              ) : (
                <Text style={{ color: palette.text, fontSize: 16, fontWeight: '500' }}>No phone set</Text>
              )}
              <Text style={{ color: palette.muted, fontSize: 13, marginTop: 2 }}>Only texts from this phone are accepted</Text>
            </View>
            <TextAction
              label={phoneBusy ? 'Saving…' : schedulePhoneReady ? 'Remove' : 'Use my phone'}
              disabled={phoneBusy || offline}
              onPress={schedulePhoneReady ? confirmRemoveSchedulePhone : () => void updateSchedulePhone(true)}
              palette={palette}
            />
          </View>
        </Card>
        )}
      </View>

      <View style={kitStyles.section}>
        <SectionHeader label="Schedule by email" palette={palette} />
        {!emailScheduleAllowed ? (
          <PlanUpgradeNotice feature="feature_schedule_by_email" compact />
        ) : (
        <Card palette={palette}>
          <SwitchRow
            first
            title="Email to schedule"
            detail="Forward an appointment from your account email and Assist adds it."
            value={scheduleEmail}
            onChange={setScheduleEmail}
            palette={palette}
          />
          {schedulingAlias?.alias_address ? (
            <>
              <ListRow
                icon="copy-outline"
                title={schedulingAlias.alias_address}
                detail="Tap to copy. Add a note above the forwarded email to tell Assist what to do."
                detailLines={3}
                onPress={() => void copyAlias(schedulingAlias.alias_address)}
                trailing={null}
                palette={palette}
              />
              <ListRow
                icon="settings-outline"
                title="Address settings"
                onPress={() => router.push(`/email-sync/alias/${schedulingAlias.id}` as any)}
                palette={palette}
              />
            </>
          ) : (
            <ListRow
              icon="add-circle-outline"
              title="Create a scheduling address"
              detail="The address you forward appointments to"
              busy={aliasBusy}
              disabled={offline}
              onPress={() => void createSchedulingAddress()}
              palette={palette}
            />
          )}
        </Card>
        )}
      </View>

      <View style={kitStyles.section}>
        <SectionHeader label="Before adding an event" palette={palette} />
        <Card palette={palette}>
          {SAVE_POLICIES.map((option, index) => {
            const on = schedulePolicy === option.value;
            return (
              <ListRow
                key={option.value}
                first={index === 0}
                title={option.label}
                detail={option.detail}
                onPress={() => setSchedulePolicy(option.value)}
                trailing={(
                  <Ionicons
                    name={on ? 'radio-button-on' : 'radio-button-off'}
                    size={22}
                    color={on ? palette.accent : palette.muted}
                    accessibilityLabel={on ? 'Selected' : 'Not selected'}
                  />
                )}
                palette={palette}
              />
            );
          })}
        </Card>
      </View>
    </>
  );

  const renderCalls = () => {
    if (!detailsReady) return <ActivityIndicator style={styles.callsLoading} color={palette.accent} />;
    if (!captureNumber) {
      return (
        <Card palette={palette}>
          <ListRow
            first
            icon="call-outline"
            title="Choose your GrabDocs number"
            detail="Your first number is included. Calls you forward to it are answered by Assist."
            onPress={openNumberDialog}
            palette={palette}
          />
        </Card>
      );
    }
    return (
      <>
        {capturePhone?.status === 'setup_pending' ? (
          <Notice
            text="Your number is still being set up"
            actionLabel={setupRetryLoading ? 'Trying again…' : 'Try again'}
            onAction={() => void retryNumberSetup()}
            palette={palette}
          />
        ) : null}
        {capturePhone?.status === 'grace' ? (
          <Notice
            text="Your Assist access has ended"
            detail={`This number is held for you ${capturePhone.grace_ends_at
              ? `until ${new Date(capturePhone.grace_ends_at).toLocaleDateString()}`
              : 'for 30 days'}.`}
            palette={palette}
          />
        ) : null}
        <Card palette={palette}>
          <TouchableOpacity
            onPress={() => void copyNumber(captureNumber)}
            style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 12, gap: 12 }}
          >
            <Ionicons name="call-outline" size={20} color={palette.muted} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <MaskedPhone phone={captureNumber} color={palette.text} muted={palette.muted} textStyle={{ fontSize: 16, fontWeight: '500' }} />
              <Text style={{ color: palette.muted, fontSize: 13, marginTop: 2 }}>Your GrabDocs number. Forward your calls here. Tap to copy.</Text>
            </View>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={openPhoneSettings}
            style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 12, gap: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border }}
          >
            <Ionicons name="phone-portrait-outline" size={20} color={palette.muted} />
            <View style={{ flex: 1, minWidth: 0 }}>
              {hasVerifiedPhone ? (
                <MaskedPhone phone={ringDisplay} color={palette.text} muted={palette.muted} textStyle={{ fontSize: 16, fontWeight: '500' }} />
              ) : (
                <Text style={{ color: palette.text, fontSize: 16, fontWeight: '500' }}>No verified phone yet</Text>
              )}
              <Text style={{ color: palette.muted, fontSize: 13, marginTop: 2 }}>The phone Assist rings. Tap to change it in Settings.</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={palette.muted} />
          </TouchableOpacity>
          <ListRow
            icon="checkmark-done-outline"
            title="I've set up forwarding"
            busy={callsSaving}
            disabled={!hasVerifiedPhone}
            onPress={() => void saveCalls()}
            trailing={null}
            palette={palette}
          />
          <ListRow icon="pulse-outline" title="Place a test call" busy={testCallBusy} onPress={() => void testCall()} trailing={null} palette={palette} />
        </Card>
      </>
    );
  };

  return (
    <SafeAreaView style={[kitStyles.flex, { backgroundColor: palette.screen }]} edges={['top', 'left', 'right']}>
      <View style={kitStyles.header}>
        <AppBackButton />
        <AppHeaderTitle>Assist settings</AppHeaderTitle>
        {setupCompleted && assistAllowed ? (
          <TextAction label="Edit setup" onPress={() => router.push('/assist/setup' as any)} palette={palette} />
        ) : null}
      </View>

      <ScrollView style={kitStyles.flex} contentContainerStyle={[kitStyles.content, { paddingBottom: scheduleDirty ? 24 : insets.bottom + 24 }]}>
        {offline ? (
          <Notice
            text="You're offline"
            detail={setupCompleted
              ? 'These are your last known settings. Import progress may be out of date.'
              : 'Connect to the internet to load Assist settings.'}
            actionLabel="Try again"
            onAction={() => void loadSettings()}
            palette={palette}
          />
        ) : null}

        {!metaReady ? <ActivityIndicator style={kitStyles.loading} color={palette.accent} /> : (
          <>
            {assistAllowed ? (
            <>
            {!setupCompleted ? (
              <View style={kitStyles.section}>
                <Card palette={palette}>
                  <ListRow
                    first
                    icon="construct-outline"
                    title="Finish Assist setup"
                    detail={setupDisabled ? 'Not available offline' : 'A few steps left before Assist can help.'}
                    disabled={setupDisabled}
                    onPress={() => router.push('/assist/setup' as any)}
                    palette={palette}
                  />
                </Card>
              </View>
            ) : renderMail()}

            {renderSchedule()}

            {!recordingAllowed ? (
              <View style={kitStyles.section}>
                <PlanUpgradeNotice feature="feature_call_recording" compact />
              </View>
            ) : status?.calls_enabled ? (
              <View style={kitStyles.section}>
                <SectionHeader label="Calls" palette={palette}>
                  <TextAction label="Instructions" onPress={() => setSetupOpen(true)} palette={palette} />
                </SectionHeader>
                {renderCalls()}
              </View>
            ) : null}

            <SectionHeader label="What happens to your data" palette={palette} />
            <Text style={[kitStyles.note, { color: palette.muted }]}>
              If you disconnect your mailbox, new mail stops coming in and mail already imported stays in Assist. If you delete
              your account, Assist data is deleted too. Files you saved separately are kept.
            </Text>
            </>
            ) : (
            <>
              <View style={kitStyles.section}>
                <PlanUpgradeNotice feature="feature_assist" compact />
              </View>
              {status?.office_number || status?.office_phone?.twilio_number ? (
                <View style={kitStyles.section}>
                  <SectionHeader label="Office Assistant number" palette={palette} />
                  <Card palette={palette}>
                    <ListRow
                      first
                      icon="call-outline"
                      title="Office number"
                      detail={maskPhoneNumber(status.office_number || status.office_phone?.twilio_number)}
                      palette={palette}
                    />
                  </Card>
                </View>
              ) : (
                <Text style={[kitStyles.note, { color: palette.muted }]}>
                  Open Office Assistant to review calls, texts, email, and spam. Office number and email setup is on the web Assist phone settings.
                </Text>
              )}
            </>
            )}
          </>
        )}
      </ScrollView>

      {scheduleDirty ? (
        <View style={[styles.footer, dividerStyle(palette), { backgroundColor: palette.card, paddingBottom: Math.max(insets.bottom, 12) }]}>
          <View style={kitStyles.flex}>
            <SecondaryButton label="Discard" disabled={scheduleSaving} onPress={discardScheduleDraft} palette={palette} />
          </View>
          <View style={kitStyles.flex}>
            <PrimaryButton label="Save changes" busy={scheduleSaving} onPress={() => void saveSchedule()} palette={palette} />
          </View>
        </View>
      ) : null}

      <Sheet
        visible={numberDialogOpen}
        title="Choose a number"
        onClose={() => setNumberDialogOpen(false)}
        footer={(
          <PrimaryButton
            label="Use this number"
            busy={numberPurchaseLoading}
            disabled={!selectedNumber}
            onPress={() => void confirmNumber()}
            palette={palette}
          />
        )}
        palette={palette}
      >
        <Text style={[styles.sheetText, { color: palette.muted }]}>
          US numbers with calls and texts. Your first number is included. A number isn&apos;t held for you until you choose it.
        </Text>
        <View style={styles.search}>
          <TextInput
            style={[fieldStyle(palette), kitStyles.flex]}
            placeholder="Area code"
            placeholderTextColor={palette.muted}
            accessibilityLabel="Area code"
            keyboardType="number-pad"
            maxLength={3}
            value={areaCode}
            onChangeText={(value) => setAreaCode(value.replace(/\D/g, '').slice(0, 3))}
          />
          <SecondaryButton label="Search" busy={numberSearchLoading} onPress={() => void searchNumbers()} palette={palette} />
        </View>
        {numberDialogError ? <Text style={[kitStyles.help, { color: palette.danger }]}>{numberDialogError}</Text> : null}
        {availableNumbers.map((row) => (
          <SheetOption
            key={row.phone_number}
            label={row.friendly_name || row.phone_number}
            detail={[row.locality, row.region].filter(Boolean).join(', ')}
            selected={selectedNumber === row.phone_number}
            onPress={() => setSelectedNumber(row.phone_number)}
            palette={palette}
          />
        ))}
      </Sheet>

      <Sheet visible={setupOpen} title="Set up calls" onClose={() => setSetupOpen(false)} palette={palette}>
        <CallsSetupGuide captureNumber={captureNumber} />
      </Sheet>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  callsLoading: { marginVertical: 24 },
  footer: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingTop: 12 },
  sheetText: { fontSize: 14, lineHeight: 20, marginBottom: 12 },
  search: { flexDirection: 'row', gap: 8, marginBottom: 8 },
});
