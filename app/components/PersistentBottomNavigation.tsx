import { Ionicons } from '@expo/vector-icons';
import { usePathname, useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { DeviceEventEmitter, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { getSecureChatUnreadBadge } from '../../utils/appIconBadge';
import { SECURE_CHAT_UNREAD_EVENT } from '../../utils/secureChatUnread';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTabletLayout } from '../../hooks/useTabletLayout';
import { useThemeColors } from '../../hooks/useThemeColors';
import { shouldShowPersistentBottomNav } from '../../utils/persistentBottomNavInset';
import { TABLET_SIDE_RAIL_WIDTH } from '../../utils/tabletLayout';
import { isPrimaryShellRouteActive, navigatePrimaryShell } from '../../utils/tabNavigation';

interface TabItem {
  name: string;
  label: string;
  icon: string;
  route: string;
}

const tabs: TabItem[] = [
  {
    name: 'home',
    label: 'Home',
    icon: 'home',
    route: '/(tabs)',
  },
  {
    name: 'documents',
    label: 'Documents',
    icon: 'document-text',
    route: '/(tabs)/documents',
  },
  {
    name: 'chats',
    label: 'Chats',
    icon: 'chatbubbles',
    route: '/(tabs)/chats',
  },
  {
    name: 'calendar',
    label: 'Calendar',
    icon: 'calendar-outline',
    route: '/calendar',
  },
  {
    name: 'help',
    label: 'Help',
    icon: 'help-circle',
    route: '/(tabs)/help',
  },
];

export default function PersistentBottomNavigation() {
  const router = useRouter();
  const pathname = usePathname();
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const { isTablet } = useTabletLayout();
  const [secureChatUnread, setSecureChatUnread] = useState(getSecureChatUnreadBadge);

  useEffect(() => {
    const sub = DeviceEventEmitter.addListener(SECURE_CHAT_UNREAD_EVENT, (count: number) => {
      setSecureChatUnread(Math.max(0, Number(count) || 0));
    });
    setSecureChatUnread(getSecureChatUnreadBadge());
    return () => sub.remove();
  }, []);

  if (!shouldShowPersistentBottomNav(pathname)) {
    return null;
  }

  const handleTabPress = (route: string) => {
    // navigate (not push) so tab switches don't stack duplicate history entries
    navigatePrimaryShell(router, route, pathname);
  };

  const activeColor = colors.isDark ? '#fff' : '#007AFF';
  const inactiveColor = colors.isDark ? colors.textLight : '#999';
  const surface = colors.isDark ? colors.headerBackground : '#fff';

  if (isTablet) {
    return (
      <View
        style={[
          styles.rail,
          {
            width: TABLET_SIDE_RAIL_WIDTH,
            backgroundColor: surface,
            borderRightColor: colors.border,
            paddingTop: Math.max(insets.top, 12),
            paddingBottom: Math.max(insets.bottom, 12),
          },
        ]}
        accessibilityRole="tablist"
      >
        {tabs.map((tab) => {
          const active = isPrimaryShellRouteActive(pathname, tab.route);
          const color = active ? activeColor : inactiveColor;
          return (
            <TouchableOpacity
              key={tab.name}
              style={[styles.railTab, active && styles.railTabActive]}
              onPress={() => handleTabPress(tab.route)}
              activeOpacity={0.7}
              accessibilityLabel={`${tab.label}, tab`}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
            >
              <View>
                <Ionicons name={tab.icon as any} size={24} color={color} />
                {tab.name === 'chats' && secureChatUnread > 0 ? (
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>{secureChatUnread > 99 ? '99+' : String(secureChatUnread)}</Text>
                  </View>
                ) : null}
              </View>
              <Text
                style={[styles.railLabel, { color }]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.65}
              >
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    );
  }

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: surface,
          borderTopColor: colors.border,
          paddingBottom: Math.max(insets.bottom, 5),
        },
      ]}
      accessibilityRole="tablist"
    >
      {tabs.map((tab) => {
        const active = isPrimaryShellRouteActive(pathname, tab.route);
        const color = active ? activeColor : inactiveColor;
        return (
          <TouchableOpacity
            key={tab.name}
            style={styles.tab}
            onPress={() => handleTabPress(tab.route)}
            activeOpacity={0.7}
            accessibilityLabel={`${tab.label}, tab`}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
          >
            <View>
              <Ionicons name={tab.icon as any} size={22} color={color} />
              {tab.name === 'chats' && secureChatUnread > 0 ? (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{secureChatUnread > 99 ? '99+' : String(secureChatUnread)}</Text>
                </View>
              ) : null}
            </View>
            <Text
              style={[styles.label, { color }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.65}
            >
              {tab.label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    borderTopWidth: 1,
    paddingTop: 5,
    minHeight: 56,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
    paddingHorizontal: 1,
    minWidth: 0,
  },
  label: {
    fontSize: 10,
    fontWeight: '500',
    marginTop: 2,
  },
  rail: {
    alignSelf: 'stretch',
    flexShrink: 0,
    borderRightWidth: StyleSheet.hairlineWidth,
    alignItems: 'stretch',
    justifyContent: 'flex-start',
    gap: 4,
    zIndex: 100,
  },
  railTab: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    paddingHorizontal: 4,
    borderRadius: 12,
    marginHorizontal: 6,
  },
  railTabActive: {
    backgroundColor: 'rgba(0, 122, 255, 0.12)',
  },
  railLabel: {
    fontSize: 10,
    fontWeight: '600',
    marginTop: 4,
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: -10,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 4,
    backgroundColor: '#E53935',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    color: '#fff',
    fontSize: 9,
    fontWeight: '700',
  },
});
