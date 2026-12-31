import { useLocalSearchParams } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AppBackButton from '../../../../components/AppBackButton';
import AppHeaderTitle from '../../../../components/AppHeaderTitle';
import { PlanFeatureGate } from '../../../../components/PlanUpgradeNotice';
import OfficeThreadView from '../../../../components/assist/OfficeThreadView';
import { kitStyles, useScreenPalette } from '../../../../components/ui/screenKit';
import { getOfficeSmsThread } from '../../../../services/assistApi';
import { officeApiError, officeApiStatus, officeUnavailableMessage } from '../../../../utils/assistOfficeUi';
import { maskPhoneNumber } from '../../../../utils/phoneUtils';

function OfficeSmsThreadScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const palette = useScreenPalette();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState('SMS');
  const [messages, setMessages] = useState<any[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await getOfficeSmsThread(Number(id));
        if (!cancelled) {
          setTitle(maskPhoneNumber(res?.thread?.peer_number) || 'SMS');
          setMessages(res?.messages || []);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) setError(officeUnavailableMessage(officeApiStatus(err), 'sms', officeApiError(err)));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id]);

  return (
    <SafeAreaView style={[kitStyles.flex, { backgroundColor: palette.screen }]} edges={['top']}>
      <View style={kitStyles.header}>
        <AppBackButton />
        <AppHeaderTitle>{title}</AppHeaderTitle>
      </View>
      {loading ? (
        <ActivityIndicator style={{ marginTop: 30 }} color={palette.accent} />
      ) : error ? (
        <Text style={{ padding: 16, color: palette.muted }}>{error}</Text>
      ) : (
        <OfficeThreadView messages={messages} />
      )}
    </SafeAreaView>
  );
}

export default function OfficeSmsThreadRoute() {
  return (
    <PlanFeatureGate feature="feature_office_assistant" title="SMS">
      <OfficeSmsThreadScreen />
    </PlanFeatureGate>
  );
}
