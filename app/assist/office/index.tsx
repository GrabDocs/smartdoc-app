import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, TouchableOpacity, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import AppBackButton from '../../../components/AppBackButton';
import AppHeaderIcon, { appHeaderActionsStyle, appHeaderButtonStyle } from '../../../components/AppHeaderIcon';
import AppHeaderTitle from '../../../components/AppHeaderTitle';
import { PlanFeatureGate } from '../../../components/PlanUpgradeNotice';
import {
  Card,
  EmptyState,
  kitStyles,
  ListRow,
  Notice,
  Segmented,
  useScreenPalette,
} from '../../../components/ui/screenKit';
import { getOfficeConversations } from '../../../services/assistApi';
import {
  formatAssistWhen,
  officeApiError,
  officeApiStatus,
  officeCallMediaLabel,
  officeOutcomeLabel,
  officeUnavailableMessage,
} from '../../../utils/assistOfficeUi';
import { maskPhoneNumber, maskTranscriptPhones } from '../../../utils/phoneUtils';
import { persistentBottomNavContentPad } from '../../../utils/persistentBottomNavInset';

type Tab = 'calls' | 'sms' | 'email';

const TABS: readonly { key: Tab; label: string }[] = [
  { key: 'calls', label: 'Calls' },
  { key: 'sms', label: 'SMS' },
  { key: 'email', label: 'Email' },
];

function OfficeAssistantScreen() {
  const router = useRouter();
  const palette = useScreenPalette();
  const insets = useSafeAreaInsets();
  const listBottomPad = persistentBottomNavContentPad(insets.bottom);
  const [tab, setTab] = useState<Tab>('calls');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [calls, setCalls] = useState<any[]>([]);
  const [smsThreads, setSmsThreads] = useState<any[]>([]);
  const [emailThreads, setEmailThreads] = useState<any[]>([]);

  const load = useCallback(async () => {
    try {
      const res = await getOfficeConversations();
      setCalls(res?.calls || []);
      setSmsThreads(res?.sms_threads || []);
      setEmailThreads(res?.email_threads || []);
      setError(null);
    } catch (err) {
      setError(officeUnavailableMessage(officeApiStatus(err), 'home', officeApiError(err)));
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const empty =
    tab === 'calls'
      ? { icon: 'call-outline' as const, title: 'No office calls yet', body: 'Calls the assistant answers will show up here.' }
      : tab === 'sms'
        ? { icon: 'chatbubble-outline' as const, title: 'No SMS conversations yet', body: 'Customer texts the assistant handles will show up here.' }
        : { icon: 'mail-outline' as const, title: 'No email conversations yet', body: 'Customer emails the assistant handles will show up here.' };

  return (
    <SafeAreaView style={[kitStyles.flex, { backgroundColor: palette.screen }]} edges={['top', 'left', 'right']}>
      <View style={kitStyles.header}>
        <AppBackButton />
        <AppHeaderTitle>Office Assistant</AppHeaderTitle>
        <View style={appHeaderActionsStyle}>
          <TouchableOpacity
            style={appHeaderButtonStyle}
            onPress={() => router.push('/assist/settings' as any)}
            accessibilityLabel="Settings"
            accessibilityRole="button"
          >
            <AppHeaderIcon name="settings-outline" color={palette.accent} />
          </TouchableOpacity>
        </View>
      </View>
      <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
        <Segmented options={TABS} value={tab} onChange={setTab} palette={palette} />
      </View>
      {loading ? (
        <ActivityIndicator style={{ marginTop: 30 }} color={palette.accent} />
      ) : (
        <ScrollView
          style={kitStyles.flex}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: listBottomPad }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
        >
          {error ? <Notice text={error} actionLabel="Try again" onAction={() => void refresh()} palette={palette} /> : null}
          {!error && tab === 'calls' ? (
            calls.length ? (
              <Card palette={palette}>
                {calls.map((call, index) => {
                  const party = maskPhoneNumber(call.from_number || '');
                  const when = formatAssistWhen(call.started_at);
                  const outcome = officeOutcomeLabel(call.outcome);
                  const detail = ['Inbound', party, when, outcome, officeCallMediaLabel(call)].filter(Boolean).join(' · ');
                  return (
                    <ListRow
                      key={call.id}
                      first={index === 0}
                      icon="call-outline"
                      title={maskTranscriptPhones(call.headline) || party || 'Office call'}
                      detail={detail}
                      onPress={() => router.push(`/assist/office/calls/${call.id}` as any)}
                      palette={palette}
                    />
                  );
                })}
              </Card>
            ) : (
              <EmptyState {...empty} palette={palette} />
            )
          ) : null}
          {!error && tab === 'sms' ? (
            smsThreads.length ? (
              <Card palette={palette}>
                {smsThreads.map((thread, index) => (
                  <ListRow
                    key={thread.id}
                    first={index === 0}
                    icon="chatbubble-outline"
                    title={maskPhoneNumber(thread.peer_number) || 'SMS'}
                    detail={[`${thread.message_count || 0} messages`, formatAssistWhen(thread.updated_at)].filter(Boolean).join(' · ')}
                    onPress={() => router.push(`/assist/office/sms/${thread.id}` as any)}
                    palette={palette}
                  />
                ))}
              </Card>
            ) : (
              <EmptyState {...empty} palette={palette} />
            )
          ) : null}
          {!error && tab === 'email' ? (
            emailThreads.length ? (
              <Card palette={palette}>
                {emailThreads.map((thread, index) => (
                  <ListRow
                    key={thread.id}
                    first={index === 0}
                    icon="mail-outline"
                    title={thread.subject || 'Email'}
                    detail={[thread.sender, `${thread.message_count || 0} messages`, formatAssistWhen(thread.updated_at)].filter(Boolean).join(' · ')}
                    onPress={() => router.push(`/assist/office/email/${thread.id}` as any)}
                    palette={palette}
                  />
                ))}
              </Card>
            ) : (
              <EmptyState {...empty} palette={palette} />
            )
          ) : null}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

export default function OfficeAssistantRoute() {
  return (
    <PlanFeatureGate feature="feature_office_assistant" title="Office Assistant">
      <OfficeAssistantScreen />
    </PlanFeatureGate>
  );
}
