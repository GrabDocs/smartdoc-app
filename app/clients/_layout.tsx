import { Stack } from 'expo-router';
import { PlanAppGate } from '../../components/PlanUpgradeNotice';

export default function ClientsLayout() {
  return (
    <PlanAppGate webKey="clients" title="My Clients">
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="[id]" />
      </Stack>
    </PlanAppGate>
  );
}
