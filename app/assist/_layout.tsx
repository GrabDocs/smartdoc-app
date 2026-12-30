import { Redirect, Stack, usePathname } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';
import { PlanAppGate } from '../../components/PlanUpgradeNotice';
import { useVisibleApps } from '../../contexts/VisibleAppsContext';
import { hasPlanFeature } from '../../utils/planFeatures';

export default function AssistLayout() {
  const { loaded, isHomeAppVisible, planLockCtx } = useVisibleApps();
  const pathname = usePathname();
  const recordingAllowed = hasPlanFeature(planLockCtx, 'feature_call_recording');
  const allowCalls = Boolean(pathname?.includes('/assist/calls') && recordingAllowed);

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
        <Stack.Screen name="people" />
        <Stack.Screen name="settings" />
        <Stack.Screen name="setup" />
      </Stack>
    </PlanAppGate>
  );
}
