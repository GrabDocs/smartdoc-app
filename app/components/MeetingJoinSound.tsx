/**
 * MeetingJoinSound — peer join/leave listener for Reach (mobile only).
 * Uses @100mslive/react-native-hms useHMSPeerUpdates.
 *
 * Join also plays a chime (respects phone silent / DND via modules/meeting-chime).
 * Only render when HMSPrebuilt is available (not Expo Go).
 */
import { useCallback, useRef } from 'react';
import { playMeetingJoinChime } from '../../modules/meeting-chime';

/** Collapse a burst of joins (e.g. peer list replay) into one chime. */
const CHIME_COOLDOWN_MS = 1500;
/** Ignore duplicate join/leave for the same peer within this window. */
const PEER_DEDUPE_MS = 2000;

interface MeetingJoinSoundProps {
  enabled: boolean;
  onPeerJoined?: (peerName: string) => void;
  onPeerLeft?: (peerName: string) => void;
}

type PeerUpdatePayload = {
  peer?: { peerID?: string; name?: string; isLocal?: boolean };
  type?: string;
};

function normalizePeerUpdateType(type: string | undefined): string {
  return (type || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_');
}

function isRemotePeerJoined(data: PeerUpdatePayload): boolean {
  if (data.peer?.isLocal === true) return false;
  const t = normalizePeerUpdateType(data.type);
  return t === 'PEER_JOINED' || t.endsWith('_PEER_JOINED') || t === 'PEER_JOIN';
}

function isRemotePeerLeft(data: PeerUpdatePayload): boolean {
  if (data.peer?.isLocal === true) return false;
  const t = normalizePeerUpdateType(data.type);
  return (
    t === 'PEER_LEFT' ||
    t.endsWith('_PEER_LEFT') ||
    t === 'PEER_LEAVE' ||
    t === 'PEER_REMOVED' ||
    t === 'PEER_LEFT_ROOM'
  );
}

/**
 * Renders nothing — only sets up the peer join/leave listener.
 * Must be used when in a meeting (HMSPrebuilt is rendered).
 */
export function MeetingJoinSound({
  enabled,
  onPeerJoined,
  onPeerLeft,
}: MeetingJoinSoundProps): null {
  const recentJoinIdsRef = useRef<Set<string>>(new Set());
  const recentLeaveIdsRef = useRef<Set<string>>(new Set());
  const lastChimeAtRef = useRef(0);

  const handlePeerUpdate = useCallback(
    (data: PeerUpdatePayload) => {
      if (!enabled || !data?.peer) return;

      const peerId = data.peer.peerID ?? data.peer.name ?? 'unknown';
      const peerName = (data.peer.name || '').trim() || 'Someone';

      if (isRemotePeerJoined(data)) {
        if (recentJoinIdsRef.current.has(peerId)) return;
        recentJoinIdsRef.current.add(peerId);
        setTimeout(() => {
          recentJoinIdsRef.current.delete(peerId);
        }, PEER_DEDUPE_MS);

        onPeerJoined?.(peerName);

        const now = Date.now();
        if (now - lastChimeAtRef.current >= CHIME_COOLDOWN_MS) {
          lastChimeAtRef.current = now;
          playMeetingJoinChime();
        }
        return;
      }

      if (isRemotePeerLeft(data)) {
        if (recentLeaveIdsRef.current.has(peerId)) return;
        recentLeaveIdsRef.current.add(peerId);
        setTimeout(() => {
          recentLeaveIdsRef.current.delete(peerId);
        }, PEER_DEDUPE_MS);

        onPeerLeft?.(peerName);
      }
    },
    [enabled, onPeerJoined, onPeerLeft],
  );

  // useHMSPeerUpdates must be called unconditionally (hooks rule).
  // This component is only rendered when HMSPrebuilt is available.
  const { useHMSPeerUpdates } = require('@100mslive/react-native-hms');
  useHMSPeerUpdates(handlePeerUpdate, [enabled, handlePeerUpdate]);

  return null;
}
