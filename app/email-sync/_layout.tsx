import { Stack } from 'expo-router';
import { PlanAppGate } from '../../components/PlanUpgradeNotice';

export default function EmailSyncLayout() {
  return (
    <PlanAppGate webKey="email_replies" title="Email Replies">
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="mailbox" />
        <Stack.Screen name="replies" />
        <Stack.Screen name="thread/[id]" />
        <Stack.Screen name="alias/[id]" />
        <Stack.Screen name="imports" />
      </Stack>
    </PlanAppGate>
  );
}
