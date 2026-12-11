/**
 * Detects speech while the local mic is muted and notifies the parent so the
 * meeting screen can show an in-call banner (not a Modal — Modals eat touches).
 *
 * Mute state: parallel ON_TRACK_UPDATE subscriber (same safe path as
 * MeetingHmsReconnectBridge — never steals Room Kit's enableEvent).
 *
 * Speech level: native MeetingChime mic meter when available; falls back to
 * ON_SPEAKER local level if the SDK still reports it while muted.
 */
import React, { useEffect, useRef } from 'react';
import { NativeModules, Platform } from 'react-native';

import {
  pollMeetingMicLevel,
  startMeetingMicLevelMonitor,
  stopMeetingMicLevelMonitor,
} from '../../modules/meeting-chime';

type NativeSub = { remove: () => void };

type NativeListenerApi = {
  addListener: (
    id: string,
    eventType: string,
    listener: (...args: unknown[]) => void
  ) => NativeSub;
};

let nativeListenerCache: NativeListenerApi | null | undefined;
let eventNamesCache:
  | { sdkId: string; trackUpdate: string; speaker: string }
  | null
  | undefined;

function getNativeListener(): NativeListenerApi | null {
  if (nativeListenerCache !== undefined) return nativeListenerCache;
  try {
    /* eslint-disable @typescript-eslint/no-require-imports */
    nativeListenerCache = require('@100mslive/react-native-hms/src/classes/HMSNativeEventListener')
      .default as NativeListenerApi;
    /* eslint-enable @typescript-eslint/no-require-imports */
  } catch {
    try {
      /* eslint-disable @typescript-eslint/no-require-imports */
      nativeListenerCache = require('@100mslive/react-native-hms/lib/commonjs/classes/HMSNativeEventListener')
        .default as NativeListenerApi;
      /* eslint-enable @typescript-eslint/no-require-imports */
    } catch {
      nativeListenerCache = null;
    }
  }
  return nativeListenerCache;
}

function getEventNames(): { sdkId: string; trackUpdate: string; speaker: string } | null {
  if (eventNamesCache !== undefined) return eventNamesCache;
  try {
    /* eslint-disable @typescript-eslint/no-require-imports */
    const hmsPkg = require('@100mslive/react-native-hms') as {
      HMSUpdateListenerActions?: { ON_TRACK_UPDATE?: string; ON_SPEAKER?: string };
    };
    /* eslint-enable @typescript-eslint/no-require-imports */
    const trackUpdate = hmsPkg.HMSUpdateListenerActions?.ON_TRACK_UPDATE;
    const speaker = hmsPkg.HMSUpdateListenerActions?.ON_SPEAKER;
    if (!trackUpdate || !speaker) {
      eventNamesCache = null;
      return null;
    }
    eventNamesCache = { sdkId: '12345', trackUpdate, speaker };
  } catch {
    eventNamesCache = null;
  }
  return eventNamesCache;
}

const RMS_THRESHOLD = 0.05;
const SPEAKER_LEVEL_THRESHOLD = 20; // HMS speaker.level is typically 0–100-ish
const SPEAK_FRAMES_REQUIRED = 4;
const POLL_MS = 80;
const COOLDOWN_MS = 10000;
const START_DELAY_MS = 500;

type TrackPayload = {
  peer?: { isLocal?: boolean };
  track?: { type?: string; kind?: string; isMute?: boolean };
};

type SpeakerPayload = {
  speakers?: Array<{
    level?: number;
    peer?: { isLocal?: boolean };
  }>;
};

export type MeetingSpeakingWhileMutedBridgeProps = {
  enabled: boolean;
  onSpeakWhileMuted: () => void;
};

export function MeetingSpeakingWhileMutedBridge({
  enabled,
  onSpeakWhileMuted,
}: MeetingSpeakingWhileMutedBridgeProps) {
  const onSpeakRef = useRef(onSpeakWhileMuted);
  onSpeakRef.current = onSpeakWhileMuted;

  const mutedRef = useRef(true); // join defaults to mutedAudio: true
  const speakFramesRef = useRef(0);
  const lastToastAtRef = useRef(0);
  const meterStartedRef = useRef(false);

  useEffect(() => {
    if (Platform.OS === 'web' || !enabled) return;

    const nativeListener = getNativeListener();
    const events = getEventNames();
    if (!nativeListener?.addListener || !events) return;

    let cancelled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let startTimer: ReturnType<typeof setTimeout> | null = null;

    const maybeFire = () => {
      if (!mutedRef.current) {
        speakFramesRef.current = 0;
        return;
      }
      const now = Date.now();
      if (now - lastToastAtRef.current < COOLDOWN_MS) return;
      speakFramesRef.current += 1;
      if (speakFramesRef.current < SPEAK_FRAMES_REQUIRED) return;
      speakFramesRef.current = 0;
      lastToastAtRef.current = now;
      onSpeakRef.current();
    };

    const onTrack = (...args: unknown[]) => {
      const data = args[0] as TrackPayload | undefined;
      if (!data?.peer?.isLocal) return;
      const kind = (data.track?.type || data.track?.kind || '').toLowerCase();
      if (kind && kind !== 'audio') return;
      if (typeof data.track?.isMute === 'boolean') {
        mutedRef.current = data.track.isMute;
        if (!data.track.isMute) speakFramesRef.current = 0;
      }
    };

    const onSpeaker = (...args: unknown[]) => {
      if (!mutedRef.current) return;
      // If native meter is running, prefer it — avoid double-firing from both paths.
      if (meterStartedRef.current) return;
      const data = args[0] as SpeakerPayload | undefined;
      const local = data?.speakers?.find((s) => s.peer?.isLocal === true);
      const level = typeof local?.level === 'number' ? local.level : 0;
      if (level >= SPEAKER_LEVEL_THRESHOLD) maybeFire();
      else speakFramesRef.current = 0;
    };

    const subTrack = nativeListener.addListener(events.sdkId, events.trackUpdate, onTrack);
    const subSpeaker = nativeListener.addListener(events.sdkId, events.speaker, onSpeaker);

    startTimer = setTimeout(() => {
      if (cancelled) return;
      const started = startMeetingMicLevelMonitor();
      meterStartedRef.current = started;
      if (!started) return;
      pollTimer = setInterval(() => {
        if (cancelled || !mutedRef.current) {
          speakFramesRef.current = 0;
          return;
        }
        const rms = pollMeetingMicLevel();
        if (rms >= RMS_THRESHOLD) maybeFire();
        else speakFramesRef.current = 0;
      }, POLL_MS);
    }, START_DELAY_MS);

    return () => {
      cancelled = true;
      if (startTimer) clearTimeout(startTimer);
      if (pollTimer) clearInterval(pollTimer);
      stopMeetingMicLevelMonitor();
      meterStartedRef.current = false;
      subTrack?.remove?.();
      subSpeaker?.remove?.();
      speakFramesRef.current = 0;
    };
  }, [enabled]);

  return null;
}

/** Unmute local audio via HMS native module (Room Kit default SDK id). */
export function unmuteLocalHmsAudio(): boolean {
  if (Platform.OS === 'web') return false;
  try {
    const HMSManager = NativeModules.HMSManager;
    if (!HMSManager?.setLocalMute) return false;
    HMSManager.setLocalMute({ isMute: false, id: '12345' });
    return true;
  } catch {
    return false;
  }
}
