import * as Clipboard from 'expo-clipboard';
import React, { useState } from 'react';
import MaskedPhone from '../MaskedPhone';
import { maskPhoneNumber } from '../../utils/phoneUtils';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { Card, ListRow, Notice, SectionHeader, Segmented, useScreenPalette } from '../ui/screenKit';

type ForwardClient = 'iphone' | 'android' | 'carrier';

const CLIENTS: { key: ForwardClient; label: string }[] = [
  { key: 'iphone', label: 'iPhone' },
  { key: 'android', label: 'Android' },
  { key: 'carrier', label: 'Carrier' },
];

const FORWARD_STEPS: Record<ForwardClient, (capture: string) => string[]> = {
  iphone: (capture) => [
    'Open Settings → Phone → Call Forwarding.',
    'Turn Call Forwarding on.',
    `Enter ${capture} as the forward-to number.`,
    'Save. New calls to your personal number go to GrabDocs, then ring your eSIM.',
  ],
  android: (capture) => [
    'Open the Phone app → ⋮ → Settings → Calling accounts / Calls → Call forwarding.',
    'Choose Always forward (or your carrier’s unconditional forwarding).',
    `Enter ${capture}.`,
    'Confirm. Test by calling your personal number from another phone.',
  ],
  carrier: (capture) => [
    'Open your carrier app or account site (AT&T, T-Mobile, Verizon, etc.).',
    'Find Call Forwarding for your personal line.',
    `Set always forward to ${capture}.`,
    'Save. Keep 911 on your normal dialer. Assist is not an emergency service.',
  ],
};

const RING_STEPS = [
  'Assist rings your account’s verified phone.',
  'If that line is an eSIM, check that it rings when dialed.',
  'To change the number, go to Settings → Profile → Phone.',
  'Then come back here to finish forwarding.',
];

export default function CallsSetupGuide({ captureNumber }: { captureNumber: string | null }) {
  const palette = useScreenPalette();
  const [client, setClient] = useState<ForwardClient>('iphone');

  if (!captureNumber) {
    return (
      <Notice
        text="Choose a GrabDocs number first"
        detail="Pick your included number in Assist settings. The forwarding steps show up here after that."
        palette={palette}
      />
    );
  }

  const renderSteps = (steps: string[]) => (
    <View style={styles.steps}>
      {steps.map((step, i) => (
        <View key={step} style={styles.step}>
          <Text style={[styles.text, { color: palette.muted }]}>{i + 1}.</Text>
          <Text style={[styles.text, styles.stepText, { color: palette.text }]}>{step}</Text>
        </View>
      ))}
    </View>
  );

  return (
    <View style={styles.root}>
      <View>
        <Card palette={palette}>
          <ListRow
            first
            icon="copy-outline"
            title="Capture number"
            detail="Your GrabDocs number. Tap to copy."
            onPress={async () => {
              await Clipboard.setStringAsync(captureNumber);
              Alert.alert('Copied', maskPhoneNumber(captureNumber));
            }}
            trailing={<MaskedPhone phone={captureNumber} color={palette.text} muted={palette.muted} />}
            palette={palette}
          />
        </Card>
        <Text style={[styles.text, styles.note, { color: palette.muted }]}>
          Forward your personal number to this one. Don&apos;t use it as the phone Assist rings.
        </Text>
      </View>

      <View>
        <SectionHeader label="Forward your calls" palette={palette} />
        <Segmented options={CLIENTS} value={client} onChange={setClient} palette={palette} />
        {renderSteps(FORWARD_STEPS[client](maskPhoneNumber(captureNumber)))}
      </View>

      <View>
        <SectionHeader label="The phone Assist rings" palette={palette} />
        {renderSteps(RING_STEPS)}
      </View>

      <Text style={[styles.text, { color: palette.muted }]}>
        Callers hear: “This call may be recorded by GrabDocs Assist for the account holder.” They can hang up to decline.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 24, paddingTop: 8 },
  text: { fontSize: 14, lineHeight: 20 },
  note: { marginTop: 8 },
  steps: { gap: 8, marginTop: 8, paddingHorizontal: 4 },
  step: { flexDirection: 'row', gap: 8 },
  stepText: { flex: 1 },
});
