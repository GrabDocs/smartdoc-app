import { Dimensions } from 'react-native';
import { isTabletWidth } from './tabletLayout';

/** Matches app/components/PersistentBottomNavigation styles. */
const TAB_BAR_MIN_HEIGHT = 56;
const TAB_BAR_PADDING_TOP = 5;

function shellUsesSideRail(): boolean {
  return isTabletWidth(Dimensions.get('window').width);
}

const TAB_ROOTS = new Set(['index', 'documents', 'chats', 'help', 'settings']);

/** List and hub screens. Exact match only — nested create/detail/edit stays off. */
const EXTRA_SHELL_EXACT = new Set([
  '/clients',
  '/workspaces',
  '/email-sync',
  '/intake',
  '/upload-links',
  '/bookmarks/manage',
  '/assist',
  '/assist/calls',
  '/analytics/dashboard',
  '/notifications',
  '/billing',
  '/calendar/scheduling',
  '/calendar/meeting-poll',
  '/drafts/recent',
  '/signatures',
  '/tasks',
]);

function normalizePath(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

/** Bottom bar on main shell routes and other browse lists. Nested task screens stay off. */
export function shouldShowPersistentBottomNav(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const p = normalizePath(pathname);

  if (EXTRA_SHELL_EXACT.has(p)) return true;

  // Main calendar list/shell — not create/detail/edit/etc.
  if (p === '/calendar') return true;
  if (p.startsWith('/calendar/')) return false;

  // Notes list — not edit / nested screens. Recent notes is in EXTRA_SHELL_EXACT.
  if (p === '/drafts') return true;
  if (p.startsWith('/drafts/')) return false;

  // Expo Router may include or omit the "(tabs)" group in usePathname().
  if (p === '/' || p === '/index' || p === '/(tabs)' || p === '/(tabs)/' || p === '/(tabs)/index') {
    return true;
  }

  if (p.startsWith('/(tabs)/')) {
    const root = p.replace(/^\/\(tabs\)\//, '').split('/')[0] || 'index';
    return TAB_ROOTS.has(root);
  }

  // Ungrouped tab paths: "/documents", "/chats", …
  const root = p.replace(/^\//, '').split('/')[0] || '';
  return TAB_ROOTS.has(root);
}

/** Total height of PersistentBottomNavigation (for sheet bottom anchoring). */
export function persistentBottomNavInset(safeAreaBottom: number): number {
  // Tablet shell uses a side rail — only clear the home-indicator / safe area.
  if (shellUsesSideRail()) {
    return Math.max(safeAreaBottom, 16);
  }
  return TAB_BAR_MIN_HEIGHT + TAB_BAR_PADDING_TOP + Math.max(safeAreaBottom, 5);
}

/**
 * Scroll padding so the last row clears the bar.
 * Pass true when the parent SafeAreaView already includes the bottom edge.
 */
export function persistentBottomNavContentPad(
  safeAreaBottom: number,
  safeAreaAlreadyApplied = false,
): number {
  const full = persistentBottomNavInset(safeAreaBottom);
  const clearance = safeAreaAlreadyApplied ? Math.max(0, full - safeAreaBottom) : full;
  return clearance + 16;
}
