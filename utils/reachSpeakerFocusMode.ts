/** Local-only speaker-focus preference for mobile Reach (does not write HMS session store). */

import { DeviceEventEmitter } from 'react-native';

export const REACH_SPEAKER_FOCUS_EVENT = 'grabdocs.reach.speakerFocusMode';

type Listener = (on: boolean) => void;

let speakerFocusMode = false;
const listeners = new Set<Listener>();

export function getReachSpeakerFocusMode(): boolean {
  return speakerFocusMode;
}

export function setReachSpeakerFocusMode(on: boolean): void {
  if (speakerFocusMode === on) return;
  speakerFocusMode = on;
  try {
    (global as any).__grabdocsSpeakerFocusMode = on;
  } catch {
    /* ignore */
  }
  DeviceEventEmitter.emit(REACH_SPEAKER_FOCUS_EVENT, on);
  listeners.forEach((l) => {
    try {
      l(on);
    } catch {
      /* ignore */
    }
  });
}

export function toggleReachSpeakerFocusMode(): boolean {
  setReachSpeakerFocusMode(!speakerFocusMode);
  return speakerFocusMode;
}

export function subscribeReachSpeakerFocusMode(listener: Listener): () => void {
  listeners.add(listener);
  const sub = DeviceEventEmitter.addListener(REACH_SPEAKER_FOCUS_EVENT, listener);
  return () => {
    listeners.delete(listener);
    sub.remove();
  };
}
