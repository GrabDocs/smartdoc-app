import { Stack } from 'expo-router';
import { PlanAppGate } from '../../components/PlanUpgradeNotice';

export default function IntakeLayout() {
  return (
    <PlanAppGate webKey="intake" title="Intake">
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="create" />
        <Stack.Screen name="template/[id]" />
        <Stack.Screen
          name="schedules/[id]"
          options={{
            presentation: 'card',
            headerShown: false,
          }}
        />
        <Stack.Screen
          name="[id]"
          options={{
            presentation: 'card',
            headerShown: false,
          }}
        />
      </Stack>
    </PlanAppGate>
  );
}
