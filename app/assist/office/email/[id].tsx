import { useLocalSearchParams } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AppBackButton from '../../../../components/AppBackButton';
import AppHeaderTitle from '../../../../components/AppHeaderTitle';
import { PlanFeatureGate } from '../../../../components/PlanUpgradeNotice';
import OfficeThreadView from '../../../../components/assist/OfficeThreadView';
import { kitStyles, useScreenPalette } from '../../../../components/ui/screenKit';
import { getOfficeEmailThread } from '../../../../services/assistApi';
import { officeApiError, officeApiStatus, officeUnavailableMessage } from '../../../../utils/assistOfficeUi';

function OfficeEmailThreadScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const palette = useScreenPalette();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState('Email');
  const [messages, setMessages] = useState<any[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await getOfficeEmailThread(Number(id));
        if (!cancelled) {
          setTitle(res?.thread?.subject || 'Email');
          setMessages(res?.messages || []);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) setError(officeUnavailableMessage(officeApiStatus(err), 'email', officeApiError(err)));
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
        <OfficeThreadView messages={messages} email />
      )}
    </SafeAreaView>
  );
}

export default function OfficeEmailThreadRoute() {
  return (
    <PlanFeatureGate feature="feature_office_assistant" title="Email">
      <OfficeEmailThreadScreen />
    </PlanFeatureGate>
  );
}
