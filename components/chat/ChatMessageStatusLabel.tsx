import React from 'react';
import { Text, View } from 'react-native';

/** Edited / Deleted captions sit on the chat background, outside the bubble. */
export default function ChatMessageStatusLabel({
  own,
  edited,
  deleted,
  time,
  color,
}: {
  own?: boolean;
  edited?: boolean;
  deleted?: boolean;
  time?: string | null;
  color: string;
}) {
  if (!edited && !deleted) return null;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignSelf: own ? 'flex-end' : 'flex-start',
        alignItems: 'center',
        gap: 6,
        marginTop: 2,
        paddingHorizontal: 4,
      }}
    >
      {deleted ? (
        <Text style={{ fontSize: 12, fontStyle: 'italic', color }}>Deleted</Text>
      ) : (
        <Text style={{ fontSize: 12, color }}>Edited</Text>
      )}
      {deleted && time ? <Text style={{ fontSize: 11, color }}>{time}</Text> : null}
    </View>
  );
}
