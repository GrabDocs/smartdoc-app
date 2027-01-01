import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useAuth } from '../../app/context/auth';
import { useVisibleApps } from '../../contexts/VisibleAppsContext';
import { useThemeColors } from '../../hooks/useThemeColors';
import {
  getClientsCount,
  getClientsForItem,
  prefetchClientsPicker,
  setItemClients,
} from '../../services/clientsApi';
import {
  hydrateLinkedClientsCache,
  readLinkedClientsCache,
  writeLinkedClientsCache,
} from '../../utils/clientsLinkedCache';
import ClientPickerModal from './ClientPickerModal';

export interface ClientsButtonProps {
  selectedClientIds?: number[];
  onChange?: (ids: number[]) => void;
  itemType?: string;
  itemId?: number;
  allowCreate?: boolean;
  multi?: boolean;
  compact?: boolean;
  label?: string;
  /**
   * When true (default for video_call), once this item already has clients
   * the picker is disabled — meeting client links are permanent.
   */
  lockWhenSet?: boolean;
}

export default function ClientsButton({
  selectedClientIds,
  onChange,
  itemType,
  itemId,
  allowCreate = true,
  multi = true,
  compact = true,
  label = 'Clients',
  lockWhenSet,
}: ClientsButtonProps) {
  const colors = useThemeColors();
  const { user } = useAuth();
  const { isHomeAppVisible } = useVisibleApps();
  const clientsFeatureVisible = isHomeAppVisible('clients');
  const [count, setCount] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState<number[]>(() => {
    if (selectedClientIds) return selectedClientIds;
    return readLinkedClientsCache(user?.id, itemType, itemId) || [];
  });
  const controlledRef = useRef(selectedClientIds !== undefined);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (selectedClientIds === undefined) return;
    controlledRef.current = true;
    setIds(selectedClientIds);
  }, [selectedClientIds]);

  useEffect(() => {
    if (!clientsFeatureVisible) {
      setCount(null);
      return;
    }
    let cancelled = false;
    void prefetchClientsPicker()
      .then((data) => {
        if (!cancelled) setCount(data.count);
      })
      .catch(() => {
        void getClientsCount()
          .then((c) => {
            if (!cancelled) setCount(c);
          })
          .catch(() => {
            if (!cancelled) setCount(0);
          });
      });
    return () => {
      cancelled = true;
    };
  }, [clientsFeatureVisible]);

  const loadLinked = useCallback(async () => {
    if (!itemType || itemId == null) return;
    try {
      const clients = await getClientsForItem(itemType, itemId);
      const next = clients.map((c) => c.id);
      setIds(next);
      writeLinkedClientsCache(user?.id, itemType, itemId, next);
      onChangeRef.current?.(next);
    } catch {
      /* ignore */
    }
  }, [itemType, itemId, user?.id]);

  useLayoutEffect(() => {
    if (!itemType || itemId == null) return;
    const cached = readLinkedClientsCache(user?.id, itemType, itemId);
    if (cached) setIds(cached);
    let cancelled = false;
    void hydrateLinkedClientsCache(user?.id, itemType, itemId).then((idsFromDisk) => {
      if (!cancelled && idsFromDisk) setIds(idsFromDisk);
    });
    return () => {
      cancelled = true;
    };
  }, [itemType, itemId, user?.id]);

  useEffect(() => {
    if (!clientsFeatureVisible) return;
    if (!itemType || itemId == null) return;
    if (controlledRef.current && selectedClientIds && selectedClientIds.length > 0) return;
    void loadLinked();
  }, [clientsFeatureVisible, itemType, itemId, loadLinked, selectedClientIds]);

  const locked =
    (lockWhenSet ?? itemType === 'video_call') && ids.length > 0 && itemType != null && itemId != null;

  const handleSave = async (nextIds: number[]) => {
    if (locked) {
      Alert.alert('Clients', 'Clients for this meeting cannot be changed once set.');
      return;
    }
    setIds(nextIds);
    onChangeRef.current?.(nextIds);
    writeLinkedClientsCache(user?.id, itemType, itemId, nextIds);
    if (itemType && itemId != null) {
      await setItemClients({
        client_ids: nextIds,
        item_type: itemType,
        item_id: itemId,
      });
      try {
        setCount(await getClientsCount());
      } catch {
        /* ignore */
      }
    }
  };

  if (!clientsFeatureVisible) return null;
  if (count === 0 && !allowCreate) return null;

  const badge = ids.length;

  return (
    <>
      <TouchableOpacity
        onPress={() => {
          if (locked) {
            Alert.alert('Clients', 'Clients for this meeting cannot be changed once set.');
            return;
          }
          setOpen(true);
          if (itemType && itemId != null) void loadLinked();
        }}
        style={compact ? styles.compact : [styles.full, { backgroundColor: colors.card }]}
        hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
        disabled={locked}
      >
        <Ionicons name="people-outline" size={compact ? 16 : 18} color={locked ? '#0D9488' : colors.textSecondary} />
        <Text style={[compact ? styles.compactLabel : styles.fullLabel, { color: locked ? '#0D9488' : colors.textSecondary }]}>
          {label}
        </Text>
        {badge > 0 ? (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{badge}</Text>
          </View>
        ) : null}
      </TouchableOpacity>

      {!locked ? (
        <ClientPickerModal
          isOpen={open}
          onClose={() => setOpen(false)}
          selectedClientIds={ids}
          onChange={(next) => {
            setIds(next);
            onChangeRef.current?.(next);
          }}
          onSave={
            itemType && itemId != null
              ? async (next) => {
                  try {
                    await handleSave(next);
                  } catch (err: any) {
                    Alert.alert('Error', err?.message || 'Failed to update clients');
                    throw err;
                  }
                }
              : undefined
          }
          allowCreate={allowCreate}
          multi={multi}
          forceShow
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  compact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  full: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  compactLabel: { fontSize: 12, fontWeight: '500' },
  fullLabel: { fontSize: 14, fontWeight: '500' },
  badge: {
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#0D9488',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  badgeText: { color: '#fff', fontSize: 10, fontWeight: '700' },
});
