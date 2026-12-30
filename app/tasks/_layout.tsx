import { Redirect, Stack } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';
import { PlanAppGate } from '../../components/PlanUpgradeNotice';
import { useVisibleApps } from '../../contexts/VisibleAppsContext';

export default function TasksLayout() {
  const { loaded, isHomeAppVisible } = useVisibleApps();

  if (!loaded) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator />
      </View>
    );
  }

  if (!isHomeAppVisible('tasks')) {
    return <Redirect href="/(tabs)" />;
  }

  return (
    <PlanAppGate webKey="tasks" title="Tasks">
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="create" />
        <Stack.Screen name="board/[id]" />
        <Stack.Screen name="[id]" />
      </Stack>
    </PlanAppGate>
  );
}
