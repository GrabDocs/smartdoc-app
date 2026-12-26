import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import {
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemeColors } from '../../hooks/useThemeColors';
import { apiService } from '../../services/api';

interface DriveConnectIntroModalProps {
  visible: boolean;
  onDismissed: () => void;
}

/** Lightweight one-time Drive Connect intro for feature-complete returning users. */
export default function DriveConnectIntroModal({
  visible,
  onDismissed,
}: DriveConnectIntroModalProps) {
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [saving, setSaving] = useState(false);

  const handleSkip = async () => {
    try {
      setSaving(true);
      await apiService.completeDriveConnectSetup({ skipped: true });
      onDismissed();
    } catch {
      // Keep the intro up so a failed save can be retried.
    } finally {
      setSaving(false);
    }
  };

  const handleConnect = () => {
    router.push('/grabdocs-connect?onboarding=1');
  };

  return (
    <Modal
      visible={visible}
      animationType="fade"
      transparent
      supportedOrientations={['portrait', 'portrait-upside-down', 'landscape', 'landscape-left', 'landscape-right']}
    >
      <View style={[styles.backdrop, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <View style={[styles.card, { backgroundColor: colors.background }]}>
          <Text style={[styles.title, { color: colors.text }]}>
            Connect your cloud storage
          </Text>
          <Text style={[styles.body, { color: colors.text }]}>
            Connect Google Drive, Dropbox, or OneDrive to work with your existing documents
            directly in GrabDocs. You can do this later from Settings → Drive Connect.
          </Text>
          <TouchableOpacity
            style={styles.primaryBtn}
            onPress={handleConnect}
            disabled={saving}
          >
            <Text style={styles.primaryBtnText}>Connect a drive</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.secondaryBtn}
            onPress={() => void handleSkip()}
            disabled={saving}
          >
            <Text style={[styles.secondaryBtnText, { color: colors.text }]}>
              {saving ? 'Saving...' : 'Skip for now'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  card: {
    borderRadius: 16,
    padding: 20,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 8,
  },
  body: {
    fontSize: 14,
    lineHeight: 20,
    opacity: 0.8,
    marginBottom: 16,
  },
  primaryBtn: {
    backgroundColor: '#007AFF',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  primaryBtnText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 16,
  },
  secondaryBtn: {
    marginTop: 12,
    paddingVertical: 10,
    alignItems: 'center',
  },
  secondaryBtnText: {
    fontWeight: '600',
    fontSize: 15,
    opacity: 0.85,
  },
});
