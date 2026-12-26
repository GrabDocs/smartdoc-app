import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { useVisibleApps } from '../../contexts/VisibleAppsContext';
import { createTaskHref } from '../../utils/createTaskHref';

export default function CreateTaskLink({
  label = 'Tasks',
  title,
  description,
  due_at,
  board,
  client_id,
  source_type,
  source_id,
  color = '#7C3AED',
}: {
  label?: string;
  title?: string;
  description?: string;
  due_at?: string | null;
  board?: number | null;
  client_id?: number | null;
  source_type?: string;
  source_id?: number;
  color?: string;
}) {
  const router = useRouter();
  const { isHomeAppVisible } = useVisibleApps();
  if (!isHomeAppVisible('tasks')) return null;
  return (
    <TouchableOpacity
      onPress={() =>
        router.push(
          createTaskHref({ title, description, due_at, board, client_id, source_type, source_id }) as any,
        )
      }
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <Ionicons name="list-outline" size={16} color={color} />
        <Text style={{ color, fontWeight: '600' }}>{label}</Text>
      </View>
    </TouchableOpacity>
  );
}
