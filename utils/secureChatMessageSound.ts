import { Audio } from 'expo-av';
import { hasLiveReachMeetingMounted } from '../constants/reachMeeting';
import {
  incomingSecureChatSoundKey,
  shouldPlayIncomingSecureChatSound,
} from './secureChatMessageSoundKey';

let lastKey = '';
let lastAt = 0;
let playing = false;

/** Play a short in-app tone when a Secure Messaging chat arrives. */
export async function playIncomingSecureChatSound(payload?: {
  chat_id?: unknown;
  message_id?: unknown;
  message?: { id?: unknown; chat_id?: unknown } | null;
} | null): Promise<void> {
  const key = incomingSecureChatSoundKey(payload);
  const now = Date.now();
  if (!shouldPlayIncomingSecureChatSound(key, now, lastKey, lastAt)) {
    return;
  }
  lastKey = key;
  lastAt = now;
  if (playing) return;
  if (hasLiveReachMeetingMounted()) return;
  playing = true;
  try {
    const { sound } = await Audio.Sound.createAsync(
      require('../assets/sounds/secure-chat-message.wav'),
      { shouldPlay: true, volume: 0.8 },
    );
    sound.setOnPlaybackStatusUpdate((status) => {
      if (!status.isLoaded) return;
      if (status.didJustFinish) {
        void sound.unloadAsync();
        playing = false;
      }
    });
  } catch {
    playing = false;
  }
}
