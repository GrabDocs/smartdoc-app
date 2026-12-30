import { Redirect, Stack, useGlobalSearchParams, usePathname } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';
import { PlanAppGate } from '../../components/PlanUpgradeNotice';
import { useVisibleApps } from '../../contexts/VisibleAppsContext';
import { hasPlanFeature } from '../../utils/planFeatures';

export default function AssistLayout() {
  const { loaded, isHomeAppVisible, planLockCtx } = useVisibleApps();
  const pathname = usePathname();
  const params = useGlobalSearchParams<{ owner_user_id?: string | string[] }>();
  const recordingAllowed = hasPlanFeature(planLockCtx, 'feature_call_recording');
  const path = pathname || '';
  const ownerParam = Array.isArray(params.owner_user_id) ? params.owner_user_id[0] : params.owner_user_id;
  const viewingSharedCalls = Boolean(ownerParam);
  const onPhoneCalls = path === '/assist/calls' || path.startsWith('/assist/calls/');
  const allowCalls = Boolean(onPhoneCalls && (recordingAllowed || viewingSharedCalls));

  if (!loaded) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator />
      </View>
    );
  }

  if (!isHomeAppVisible('assist')) {
    return <Redirect href="/(tabs)" />;
  }

  return (
    <PlanAppGate webKey="grabdocs_assist" title="Assist" skip={allowCalls}>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="ask" />
        <Stack.Screen name="calls/index" />
        <Stack.Screen name="calls/[id]" />
        <Stack.Screen name="office/index" />
        <Stack.Screen name="office/calls/[id]" />
        <Stack.Screen name="office/sms/[id]" />
        <Stack.Screen name="office/email/[id]" />
        <Stack.Screen name="people" />
        <Stack.Screen name="settings" />
        <Stack.Screen name="setup" />
      </Stack>
    </PlanAppGate>
  );
}
