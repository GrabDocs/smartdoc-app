// Polyfill for URL in React Native (required for socket.io)
import 'react-native-url-polyfill/auto';

import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as DocumentPicker from 'expo-document-picker';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { USER_CHAT_OPEN_OWNER, clearOpenSecureChatOwner, isViewingOpenSecureChat, setOpenSecureChatId } from '../utils/openSecureChat';
import { ackOpenSecureChat, ackSecureChatDelivered, ackSecureChatThrough, latestSecureChatMessageId, nextSecureChatUnreadCount } from '../utils/secureChatReceipts';
import { ackSecureChatListDeliveries, receiveSecureChatMessage } from '../utils/secureChatReceive';
import {
    AccessibilityInfo,
    ActivityIndicator,
    Alert,
    AppState,
    Dimensions,
    FlatList,
    Keyboard,
    KeyboardAvoidingView,
    Modal,
    Platform,
    RefreshControl,
    ScrollView,
    SectionList,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    TouchableWithoutFeedback,
    View
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Swipeable, RectButton } from 'react-native-gesture-handler';
import Toast from 'react-native-toast-message';
import { io, Socket } from 'socket.io-client';
import ActionMenuModal, { type ActionMenuItem } from '../components/ActionMenuModal';
import { ACCEPTED_DOCUMENT_MIME_TYPES } from '../components/signatures/DocumentSourcePicker';
import { validateFileAgainstUploadSettings } from '../utils/userPreferences';
import ChatConnectivityBanner from '../components/ChatConnectivityBanner';
import ClientsButton from '../components/clients/ClientsButton';
import { hydrateAllLinkedClientsCache, hydrateLinkedClientsCache } from '../utils/clientsLinkedCache';
import GeneralFileViewerModal from '../components/GeneralFileViewerModal';
import ChatLinkedText from '../components/ChatLinkedText';
import ChatReceiptTicks from '../components/ChatReceiptTicks';
import { secureChatPreview } from '../utils/secureChatSend';
import { chatLinkColor } from '../utils/chatMessageLinks';
import { API_BASE_URL, STORAGE_KEYS } from '../constants/Config';
import { useLimitError } from '../contexts/LimitErrorContext';
import { useTheme } from '../contexts/ThemeContext';
import { useChatConnectivity } from '../hooks/useChatConnectivity';
import { userChatFavoritesStorageKey } from '../services/userScopedCache';
import {
  historyResponseFromMessagesCache,
  hydrateUserChatScreenCache,
  invalidateUserChatMessagesCache,
  readUserChatMessagesCache,
  readUserMessagesListCache,
  writeUserChatMessagesCache,
  writeUserMessagesListCache,
} from '../utils/userChatScreenCache';
import { useThemeColors } from '../hooks/useThemeColors';
import { apiService as api } from '../services/api';
import { secureStorage } from '../utils/storage';
import { extractLimitErrorData, getErrorResponseData } from '../utils/limitErrorUtils';
import ChatComposerInput from '../components/ChatComposerInput';
import ForwardPickerSheet from '../components/chat/ForwardPickerSheet';
import MessageQuote, { ForwardedLabel } from '../components/chat/MessageQuote';
import MessageSelectionBar from '../components/chat/MessageSelectionBar';
import ReplyComposerBar from '../components/chat/ReplyComposerBar';
import SwipeableMessageRow, { MessageListGestureRoot, OlderMessagesHeader } from '../components/chat/SwipeableMessageRow';
import { useSecureMessageActions, type SecureMessageActions } from '../hooks/useSecureMessageActions';
import {
  chatSupportsMessageActions,
  findSectionLocation,
  mergeSecureMessage,
  parseSecureMessage,
  previewPatch,
  sourceChatExclusions,
  taskTitleFromMessage,
  type ForwardedChat,
  type SecureMessageActionFields,
} from '../utils/secureChatActions';
import MessageReceiptsSheet from '../components/chat/MessageReceiptsSheet';
import ChatMessageStatusLabel from '../components/chat/ChatMessageStatusLabel';
import PhoneNumberInput from '../components/PhoneNumberInput';
import { getChatNetworkErrorMessage, isNetworkError } from '../utils/networkErrors';
import { isValidEmail } from '../utils/emailValidation';
import { isValidPhoneNumber } from '../utils/phoneUtils';
import { senderInviteBannerText, showInviteDeliveryToastMobile } from '../utils/inviteDeliveryFeedback';
import {
  anchoredPopoverCardStyle,
  anchoredPopoverOverlayStyle,
} from '../utils/dialogSurfaceStyles';
import { GrabDocsAttachPicker } from './email-sync/_components/GrabDocsAttachPicker';
import { useAuth } from './context/auth';
import { useVisibleApps } from '../contexts/VisibleAppsContext';
import PlanUpgradeNotice, { PlanAppGate } from '../components/PlanUpgradeNotice';
import { usePlanFeature } from '../hooks/usePlanFeature';

import AppBackButton, { APP_BACK_BUTTON_SLOT } from '../components/AppBackButton';
import AppHeaderIcon from '../components/AppHeaderIcon';
import AppHeaderTitle from '../components/AppHeaderTitle';
import { truncateAppHeaderTitle } from '../utils/chatTitleDisplay';
import UserAvatar from '../components/UserAvatar';
import { chatAvatarPerson } from '../utils/userAvatar';
import { getReachParticipantDisplayName } from '../utils/reachDisplayName';

interface ChatParticipant {
  id: number;
  username: string;
  email: string;
  firstName?: string;
  lastName?: string;
  first_name?: string;
  last_name?: string;
  name?: string;
  user?: ChatParticipant | null;
  user_id?: number | null;
}

interface Workspace {
  id: number;
  name: string;
  slug: string;
}

interface Chat {
  id: number;
  title: string;
  type: 'user_direct' | 'workspace' | 'direct';
  participants: ChatParticipant[];
  last_message: string;
  updated_at: string;
  created_at: string;
  unread_count?: number;
  last_message_sender_id?: number | null;
  last_message_receipt_status?: 'sent' | 'delivered' | 'read' | null;
  workspace?: Workspace;
  invite_pending?: boolean;
  secure_message_invite_id?: number | null;
  invitee_label?: string | null;
  invite_notify_in_app?: boolean;
  display_name?: string;
  is_archived?: boolean;
  /** Server chat type; `type` folds meeting chats into 'workspace'. */
  raw_type?: string;
}

// Storage key helpers scoped per authenticated user
const ANDROID_TEXT_INPUT_PROPS =
  Platform.OS === 'android' ? { underlineColorAndroid: 'transparent' as const } : {};

interface ChatAttachment {
  file_id: number;
  name: string;
  mimeType?: string;
}

interface ChatMessage extends SecureMessageActionFields {
  id: number;
  content: string;
  sender: ChatParticipant | null;
  is_own_message: boolean;
  created_at: string;
  /** Sender user id; used at render so sent messages always show on the right even before profile loads */
  sender_id?: number | null;
  /** sent | delivered | read — own messages only */
  receipt_status?: 'sent' | 'delivered' | 'read' | null;
  /** Peer counts for own messages (read ⊆ delivered) */
  receipt_counts?: { read: number; delivered: number; total: number } | null;
  attachments?: ChatAttachment[];
  is_edited?: boolean;
  is_deleted?: boolean;
}

interface StagedAttachment {
  id: string;
  name: string;
  mimeType?: string;
  file_id?: number;
  uri?: string;
  status: 'uploading' | 'ready' | 'failed';
  error?: string;
}

function mapSecureMessage(
  raw: any,
  chatId: number,
  currentUserId: string | number | null | undefined,
  extra: Partial<Parameters<typeof parseSecureMessage>[1]> = {},
): ChatMessage {
  return parseSecureMessage(raw, { chatId, currentUserId, ...extra });
}

function UserChatScreen() {
  const router = useRouter();
  const { isHomeAppVisible } = useVisibleApps();
  const canStartChat = usePlanFeature('feature_secure_messaging');
  const params = useLocalSearchParams();
  const colors = useThemeColors();
  const { isDark, setTheme } = useTheme();
  const insets = useSafeAreaInsets();
  const { user: authUser } = useAuth();
  const { showLimitError } = useLimitError();
  const {
    offlineBannerVisible,
    bannerText,
    sendDisabled: connectivitySendDisabled,
    confirmSend,
    recordNetworkFailure,
    clearNetworkFailures,
  } = useChatConnectivity();

  const persistFavoriteChats = useCallback(async (ids: Set<number>) => {
    const key = userChatFavoritesStorageKey(authUser?.id);
    if (!key) return;
    await AsyncStorage.setItem(key, JSON.stringify(Array.from(ids)));
  }, [authUser?.id]);

  const USER_CHAT_PAGE_SIZE = 20;

  const [chats, setChats] = useState<Chat[]>([]);
  const [listMode, setListMode] = useState<'active' | 'archived'>('active');
  const [selectedChat, setSelectedChat] = useState<Chat | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const selectedChatRef = useRef<Chat | null>(null);
  selectedChatRef.current = selectedChat;
  const messagesRef = useRef<ChatMessage[]>([]);
  messagesRef.current = messages;
  const secureActionsRef = useRef<SecureMessageActions<ChatMessage> | null>(null);
  const [screenFocused, setScreenFocused] = useState(true);
  useFocusEffect(
    useCallback(() => {
      setScreenFocused(true);
      return () => setScreenFocused(false);
    }, [])
  );
  useFocusEffect(
    useCallback(() => {
      setOpenSecureChatId(selectedChat?.id ?? null, USER_CHAT_OPEN_OWNER);
      if (selectedChat?.id) {
        void ackOpenSecureChat(selectedChat.id, messagesRef.current);
      }
      return () => clearOpenSecureChatOwner(USER_CHAT_OPEN_OWNER);
    }, [selectedChat?.id])
  );
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      const chatId = selectedChatRef.current?.id;
      if (chatId && isViewingOpenSecureChat(chatId)) {
        void ackOpenSecureChat(chatId, messagesRef.current);
      }
    });
    return () => sub.remove();
  }, []);
  const [newMessage, setNewMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [listHydrated, setListHydrated] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const openedRouteChatIdRef = useRef<number | null>(null);
  const [messagesListVisible, setMessagesListVisible] = useState(true);
  const initialPinRef = useRef(false);
  const messagesLoadSeqRef = useRef(0);
  const chatMoreButtonRef = useRef<View>(null);
  const [chatMenuVisible, setChatMenuVisible] = useState(false);
  const [chatMenuAnchor, setChatMenuAnchor] = useState({ top: 0, right: 0 });
  const [attachedFiles, setAttachedFiles] = useState<StagedAttachment[]>([]);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [showGrabDocsPicker, setShowGrabDocsPicker] = useState(false);
  const [viewerFileId, setViewerFileId] = useState<number | null>(null);
  const [viewerFileName, setViewerFileName] = useState<string | undefined>(undefined);

  // Pagination for the chat list
  const [chatOffset, setChatOffset] = useState(0);
  const [hasMoreChats, setHasMoreChats] = useState(false);
  const chatOffsetRef = useRef(0);
  const hasMoreChatsRef = useRef(false);
  chatOffsetRef.current = chatOffset;
  hasMoreChatsRef.current = hasMoreChats;
  const [isLoadingMoreChats, setIsLoadingMoreChats] = useState(false);
  /** Ignore stale getChats responses when switching active ↔ archived quickly. */
  const chatsLoadSeqRef = useRef(0);
  const listModeRef = useRef(listMode);
  listModeRef.current = listMode;
  const [sendingMessage, setSendingMessage] = useState(false);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [userProfile, setUserProfile] = useState<any>(null);
  const currentUserIdRef = useRef<string | number | null>(null);
  currentUserIdRef.current = authUser?.id ?? userProfile?.id ?? null;
  const [searchQuery, setSearchQuery] = useState('');
  const [users, setUsers] = useState<ChatParticipant[]>([]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [isNewChat, setIsNewChat] = useState(false);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [receiptSheetMessageId, setReceiptSheetMessageId] = useState<number | null>(null);
  const [receiptSheetRefreshToken, setReceiptSheetRefreshToken] = useState(0);
  const [inviteEmail, setInviteEmail] = useState('');
  const [invitePhone, setInvitePhone] = useState('');
  const [inviteSmsConsent, setInviteSmsConsent] = useState(false);
  const [inviteSubmitting, setInviteSubmitting] = useState(false);
  const [inviteSenderBanner, setInviteSenderBanner] = useState<string | null>(null);
  const [mentionQuery, setMentionQuery] = useState('');
  const [showMentionResults, setShowMentionResults] = useState(false);
  const [mentionResults, setMentionResults] = useState<any[]>([]);
  const [selectedRecipient, setSelectedRecipient] = useState<{ type: 'user' | 'workspace'; data: any } | null>(null);
  const messageInputRef = useRef<TextInput>(null);
  
  // Keyboard tracking for Android
  const [keyboardTop, setKeyboardTop] = useState<number | null>(null);
  const inputContainerRef = useRef<View>(null);

  // Swipe and menu state
  const [favoriteChatIds, setFavoriteChatIds] = useState<Set<number>>(new Set());
  const [menuChatId, setMenuChatId] = useState<number | null>(null);
  const swipingChatId = useRef<number | null>(null);
  const chatSwipeableRefs = useRef<Map<number, Swipeable>>(new Map());

  // Socket connection
  const socketRef = useRef<Socket | null>(null);
  const socketInitCancelledRef = useRef(false);
  const messagesListRef = useRef<SectionList>(null);
  const chatsRef = useRef<Chat[]>([]);
  chatsRef.current = chats;
  const loadMessagesRef = useRef<(chatId: number) => Promise<void>>(async () => {});
  const skipNextFocusReloadRef = useRef(true);
  const [isConnected, setIsConnected] = useState(false);
  const [otherUserOnline, setOtherUserOnline] = useState(false);
  const [typingUsers, setTypingUsers] = useState<{ [userId: number]: string }>({}); // userId -> username

  // Track keyboard so we can push input above it and scroll to last message when it opens
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const keyboardShowListener = Keyboard.addListener(showEvent, (e) => {
      setKeyboardTop(e.endCoordinates.screenY);
    });
    const keyboardHideListener = Keyboard.addListener(hideEvent, () => {
      setKeyboardTop(null);
    });
    return () => {
      keyboardShowListener.remove();
      keyboardHideListener.remove();
    };
  }, []);

  // Initialize socket connection
  useEffect(() => {
    socketInitCancelledRef.current = false;
    initializeSocket();
    return () => {
      socketInitCancelledRef.current = true;
      // Clean up typing timeout
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
      }
      // Disconnect socket
      if (socketRef.current) {
        socketRef.current.removeAllListeners();
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      scrollToBottomTimersRef.current.forEach(t => clearTimeout(t));
      scrollToBottomTimersRef.current = [];
    };
  }, []);

  // Join user room when socket is connected and userProfile is available
  useEffect(() => {
    if (socketRef.current && isConnected && userProfile?.id) {
      socketRef.current.emit('join_user_room', { user_id: userProfile.id });
    }
  }, [isConnected, userProfile?.id]);

  // Join chat room when chat is selected
  useEffect(() => {
    if (selectedChat && socketRef.current && !isNewChat && isConnected) {
      // Leave previous room
      socketRef.current.emit('leave_chat_room', { chat_id: selectedChat.id });
      // Reset online status when leaving
      setOtherUserOnline(false);
      socketRef.current.emit('join_chat_room', { chat_id: selectedChat.id });
      // Request participant online status
      socketRef.current.emit('get_chat_participants_status', { chatId: selectedChat.id });
    } else {
      setOtherUserOnline(false);
    }
  }, [selectedChat, isNewChat, isConnected]);

  // Load users and workspaces for @ mention
  useEffect(() => {
    if (isNewChat) {
      loadMentionResults('');
    }
  }, [isNewChat]);

  // Handle @ mention in message input
  useEffect(() => {
    if (isNewChat && newMessage) {
      const lastAtIndex = newMessage.lastIndexOf('@');
      if (lastAtIndex !== -1) {
        const afterAt = newMessage.substring(lastAtIndex + 1);
        const spaceIndex = afterAt.indexOf(' ');
        if (spaceIndex === -1) {
          // Still typing after @
          const query = afterAt.toLowerCase();
          setMentionQuery(query);
          setShowMentionResults(true);
          loadMentionResults(query);
        } else {
          setShowMentionResults(false);
        }
      } else {
        setShowMentionResults(false);
      }
    } else {
      setShowMentionResults(false);
    }
  }, [newMessage, isNewChat]);

  const initializeSocket = async () => {
    try {
      const token = await secureStorage.getItem(STORAGE_KEYS.AUTH_TOKEN);
      if (!token || socketInitCancelledRef.current) return;

      const isLocalApi = /localhost|127\.0\.0\.1|192\.168\.|10\.\d+\./.test(API_BASE_URL);
      const socket = io(API_BASE_URL, {
        auth: { token },
        transports: isLocalApi ? ['polling', 'websocket'] : ['websocket'],
        upgrade: isLocalApi,
        reconnection: true,
        reconnectionDelay: 1000,
        reconnectionAttempts: 5,
        timeout: 20000,
        // Explicitly use default namespace to match backend
        path: '/socket.io/',
      });


      socket.on('connect', () => {
        setIsConnected(true);
        
        // Join user room first (required for receiving messages)
        // Use state setter to get latest userProfile
        setUserProfile(currentProfile => {
          if (currentProfile?.id) {
            socket.emit('join_user_room', { user_id: currentProfile.id });
          }
          return currentProfile;
        });
        
        // Use state setter to get latest selectedChat
        setSelectedChat(currentChat => {
          // Rejoin chat room if we have a selected chat
          if (currentChat && !isNewChat) {
            socket.emit('join_chat_room', { chat_id: currentChat.id });
          }
          return currentChat;
        });
      });

      socket.on('disconnect', () => {
        setIsConnected(false);
      });

      socket.on('new_chat_message', (data: any) => {
        const incomingUserId = currentUserIdRef.current;
        if (incomingUserId != null) {
          void receiveSecureChatMessage(incomingUserId, data);
        }
        // Always update chat list first
        const incomingChatId = Number(data.chat_id);
        const applyIncomingChat = (incomingChat?: Chat | null) => {
          setChats(prev => {
            const previewPatch = {
              last_message: secureChatPreview(data.message).substring(0, 50),
              updated_at: data.message.created_at,
              last_message_sender_id: data.message.sender_id ?? data.message.sender?.id ?? null,
              last_message_receipt_status:
                currentUserIdRef.current != null &&
                Number(data.message.sender_id ?? data.message.sender?.id) === Number(currentUserIdRef.current)
                  ? (data.message.receipt_status || 'sent')
                  : null,
            };
            const existing = prev.some(chat => Number(chat.id) === incomingChatId);
            if (existing) {
              return prev.map(chat =>
                Number(chat.id) === incomingChatId
                  ? {
                      ...chat,
                      ...previewPatch,
                      unread_count: nextSecureChatUnreadCount(chat.unread_count, {
                        isOwnMessage:
                          currentUserIdRef.current != null &&
                          Number(data.message.sender_id ?? data.message.sender?.id) === Number(currentUserIdRef.current),
                        isViewingChat: isViewingOpenSecureChat(data.chat_id),
                      }),
                    }
                  : chat,
              );
            }
            if (!incomingChat) return prev;
            return [{
              ...incomingChat,
              ...previewPatch,
              unread_count: nextSecureChatUnreadCount(incomingChat.unread_count, {
                isOwnMessage:
                  currentUserIdRef.current != null &&
                  Number(data.message.sender_id ?? data.message.sender?.id) === Number(currentUserIdRef.current),
                isViewingChat: isViewingOpenSecureChat(data.chat_id),
              }),
            }, ...prev];
          });
        };
        applyIncomingChat();
        if (!chatsRef.current.some(chat => Number(chat.id) === incomingChatId)) {
          void api.getChatMessages(incomingChatId, { quiet: true, limit: 1 }).then((response: any) => {
            const chatMeta = response?.chat || response?.data?.chat;
            if (!chatMeta) return;
            applyIncomingChat(rawChatToChat({
              ...chatMeta,
              id: incomingChatId,
              latest_message: data.message || chatMeta.latest_message,
            }));
          }).catch(() => {});
        }
        
        // Use state setters with function form to access latest values
        setSelectedChat(currentChat => {
          setUserProfile(currentProfile => {
            // Only add to messages if this is the currently selected chat
            if (Number(data.chat_id) === Number(currentChat?.id)) {
              const userId = currentUserIdRef.current ?? currentProfile?.id;
              const chatId = Number(data.chat_id);
              if (secureActionsRef.current?.isDeleted(chatId, Number(data.message.id))) return currentProfile;
              const newMsg = mapSecureMessage(data.message, chatId, userId, { fromSocket: true });
              const isOwnMessage = newMsg.is_own_message;
              
              // Prevent duplicates and update existing messages with correct ownership
              setMessages(prev => {
                const existingIndex = prev.findIndex(msg => msg.id === newMsg.id);
                if (existingIndex !== -1) {
                  // Message exists - update it if ownership changed
                  const existing = prev[existingIndex];
                  if (existing.is_own_message !== newMsg.is_own_message) {
                    const updated = [...prev];
                    updated[existingIndex] = mergeSecureMessage(existing, newMsg);
                    return updated;
                  }
                  return prev;
                }
                return [...prev, newMsg];
              });
              secureActionsRef.current?.handleLiveMessage(chatId, newMsg);
              if (!isOwnMessage) {
                const senderName = newMsg.sender?.username || data.message.sender?.username || 'Someone';
                AccessibilityInfo.announceForAccessibilityWithOptions(`New message from ${senderName}`, { queue: true });
                if (newMsg.id && isViewingOpenSecureChat(data.chat_id)) {
                  void ackSecureChatThrough(data.chat_id, newMsg.id);
                }
              }
              if (secureActionsRef.current?.shouldAutoScroll() ?? true) scrollToBottom();
              
              // If message is from another user, they're definitely online
              if (!isOwnMessage) {
                setOtherUserOnline(true);
              }
            }
            return currentProfile;
          });
          return currentChat;
        });
      });

      socket.on('chat_message_deleted', (data: any) => {
        secureActionsRef.current?.handleDeletedEvent(data);
      });

      socket.on('chat_message_edited', (data: any) => {
        const chatId = Number(data?.chat_id);
        const edited = data?.message;
        if (!edited?.id) return;
        setMessages((prev) => {
          if (!prev.some((m) => Number(m.id) === Number(edited.id) && Number(m.secure_chat_id) === chatId)) {
            return prev;
          }
          return prev.map((m) =>
            Number(m.id) === Number(edited.id)
              ? { ...m, ...mapSecureMessage(edited, chatId, currentUserIdRef.current, { fromSocket: true }), is_edited: true }
              : m,
          );
        });
        void api.getChatMessages(chatId, { limit: 1, quiet: true }).then((preview: any) => {
          if (!preview?.success || !Array.isArray(preview.messages)) return;
          const latest = preview.messages[preview.messages.length - 1] ?? null;
          const patch = previewPatch(latest, currentUserIdRef.current);
          setChats((prev) => prev.map((chat) => (Number(chat.id) === chatId ? { ...chat, ...patch } : chat)));
        }).catch(() => {});
      });

      socket.on('chat_receipts_updated', (data: any) => {
        const chatId =
          typeof data?.chat_id === 'string' ? parseInt(data.chat_id, 10) : data?.chat_id;
        const actorId =
          typeof data?.actor_user_id === 'string'
            ? parseInt(data.actor_user_id, 10)
            : data?.actor_user_id;
        if (currentUserIdRef.current != null && actorId === currentUserIdRef.current) {
          return;
        }
        if (chatId != null) {
          void (async () => {
            try {
              const response = await api.getChatMessages(chatId);
              if (!response.success || !(response as any).messages) return;
              const freshMessages = (response as any).messages as any[];
              const latest = freshMessages[freshMessages.length - 1];
              if (!latest) return;
              const ownId = currentUserIdRef.current;
              const latestSender = latest.sender_id ?? latest.sender?.id;
              setChats((prev) =>
                prev.map((chat) =>
                  chat.id === Number(chatId)
                    ? {
                        ...chat,
                        last_message_sender_id: latestSender ?? chat.last_message_sender_id,
                        last_message_receipt_status:
                          ownId != null && Number(latestSender) === Number(ownId)
                            ? latest.receipt_status || 'sent'
                            : null,
                      }
                    : chat
                )
              );
            } catch {
              /* non-fatal */
            }
          })();
        }
        setSelectedChat((currentChat) => {
          if (currentChat?.id == null || Number(chatId) !== Number(currentChat.id)) {
            return currentChat;
          }
          secureActionsRef.current?.refreshCanDelete(currentChat.id, 'receipts');
          void (async () => {
            try {
              const response = await api.getChatMessages(currentChat.id);
              if (!response.success || !(response as any).messages) return;
              const byId = new Map<number, any>(
                (response as any).messages.map((m: any) => [Number(m.id), m])
              );
              setMessages((prev) =>
                prev.map((msg) => {
                  const fresh = byId.get(Number(msg.id));
                  if (!fresh) return msg;
                  return {
                    ...msg,
                    receipt_status: msg.is_own_message
                      ? fresh.receipt_status || msg.receipt_status || 'sent'
                      : null,
                    receipt_counts: msg.is_own_message
                      ? fresh.receipt_counts || msg.receipt_counts || null
                      : null,
                  };
                })
              );
              setReceiptSheetMessageId((openId) => {
                if (openId != null) {
                  setReceiptSheetRefreshToken((t) => t + 1);
                }
                return openId;
              });
            } catch {
              /* non-fatal */
            }
          })();
          return currentChat;
        });
      });

      socket.on('chat_typing', (data: any) => {
        // Use state setter with function form to access latest selectedChat
        setSelectedChat(currentChat => {
          if (data.chat_id === currentChat?.id && data.user_id !== userProfile?.id) {
            // If user is typing, they're definitely online
            setOtherUserOnline(true);
            
            // Update typing users
            if (data.is_typing) {
              // Try to get username from multiple sources (same as web)
              let displayName: string | null = null;
              
              // 1. Check participants first
              const participant = currentChat?.participants?.find((p: any) => 
                p.id === data.user_id || p.user_id === data.user_id
              );
              
              if (participant) {
                const user = participant.user || participant;
                if (user.firstName && user.lastName) {
                  displayName = `${user.firstName} ${user.lastName}`.trim();
                } else if (user.username) {
                  displayName = user.username;
                } else if (user.name) {
                  displayName = user.name;
                }
              }
              
              // 2. Check messages for sender info (fallback) - use state setter to get latest
              if (!displayName) {
                setMessages(currentMessages => {
                  if (currentMessages.length > 0) {
                    const reversed = [...currentMessages].reverse();
                    const matchedMsg = reversed.find((m) => 
                      m.sender && (m.sender.id === data.user_id || (m.sender as any).user_id === data.user_id)
                    );
                    if (matchedMsg && matchedMsg.sender) {
                      const sender = matchedMsg.sender as any;
                      if (sender.firstName && sender.lastName) {
                        displayName = `${sender.firstName} ${sender.lastName}`.trim();
                      } else if (sender.username) {
                        displayName = sender.username;
                      } else if (sender.name) {
                        displayName = sender.name;
                      }
                    }
                  }
                  return currentMessages;
                });
              }
              
              const username = displayName || 'Someone';
              setTypingUsers(prev => ({ ...prev, [data.user_id]: username }));
            } else {
              setTypingUsers(prev => {
                const updated = { ...prev };
                delete updated[data.user_id];
                return updated;
              });
            }
          }
          return currentChat;
        });
      });

      // Listen for user online/offline events
      socket.on('user_online', (data: any) => {
        if (selectedChat && data.chat_id === selectedChat.id && data.user_id !== userProfile?.id) {
          setOtherUserOnline(true);
        }
      });

      socket.on('user_offline', (data: any) => {
        if (selectedChat && data.chat_id === selectedChat.id && data.user_id !== userProfile?.id) {
          setOtherUserOnline(false);
        }
      });

      // Listen for participant online status when joining chat
      socket.on('chat_participants_status', (data: any) => {
        if (selectedChat && data.chat_id === selectedChat.id) {
          // Check if any other participant is online
          const hasOnlineParticipant = data.participants?.some((p: any) => 
            p.user_id !== userProfile?.id && p.is_online
          );
          setOtherUserOnline(hasOnlineParticipant || false);
        }
      });

      socket.on('error', (error: any) => {
        console.error('Socket error:', error);
        // Don't fail the app if socket fails - chat will still work without real-time updates
      });

      socket.on('connect_error', (error: any) => {
        console.warn('Socket connection error (chat will work without real-time updates):', error.message);
        // Gracefully handle connection errors - chat still works via polling
      });

      if (socketInitCancelledRef.current) {
        socket.removeAllListeners();
        socket.disconnect();
        return;
      }
      socketRef.current = socket;
      
    } catch (error) {
      console.warn('Failed to initialize socket (chat will work without real-time updates):', error);
      // Don't throw - allow chat to work without WebSocket
    }
  };

  const scrollToBottomTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const scrollToBottom = (animated = true) => {
    scrollToBottomTimersRef.current.forEach(t => clearTimeout(t));
    scrollToBottomTimersRef.current = [];
    const pinningOpen = initialPinRef.current;
    const useAnimated = pinningOpen ? false : animated;
    const attempt = () => {
      const list = messagesListRef.current;
      if (!list) return;
      const scrollResponder = (list as any).getScrollResponder?.();
      if (scrollResponder?.scrollToEnd) {
        scrollResponder.scrollToEnd({ animated: useAnimated });
      }
    };
    attempt();
    scrollToBottomTimersRef.current.push(setTimeout(attempt, 16));
    scrollToBottomTimersRef.current.push(setTimeout(() => {
      attempt();
      if (pinningOpen) {
        initialPinRef.current = false;
        setMessagesListVisible(true);
      }
    }, pinningOpen ? 32 : 600));
  };

  const restoreCachedHistory = (chatId: number, cached: NonNullable<ReturnType<typeof readUserChatMessagesCache<ChatMessage>>>) => {
    if (!secureActionsRef.current) return cached.messages;
    return secureActionsRef.current.ingestHistory(
      chatId,
      historyResponseFromMessagesCache(cached),
      cached.messages,
      'replace',
    );
  };

  const beginChatOpen = async (chatId: number) => {
    messagesLoadSeqRef.current += 1;
    initialPinRef.current = true;
    await Promise.all([
      hydrateUserChatScreenCache(authUser?.id),
      hydrateLinkedClientsCache(authUser?.id, 'user_chat', chatId),
    ]);
    const cached = readUserChatMessagesCache<ChatMessage>(authUser?.id, chatId);
    if (cached) {
      setMessages(restoreCachedHistory(chatId, cached));
      setMessagesLoading(false);
      setMessagesListVisible(false);
      secureActionsRef.current?.pinToBottom();
    } else {
      setMessages([]);
      setMessagesLoading(true);
      setMessagesListVisible(false);
    }
  };

  const findChatForOpen = (chatId: number): Chat | undefined => {
    return (
      chatsRef.current.find((c) => Number(c.id) === Number(chatId)) ||
      readUserMessagesListCache<Chat>(authUser?.id, 'active')?.chats.find((c) => Number(c.id) === Number(chatId)) ||
      readUserMessagesListCache<Chat>(authUser?.id, 'archived')?.chats.find((c) => Number(c.id) === Number(chatId))
    );
  };

  useEffect(() => {
    void hydrateUserChatScreenCache(authUser?.id);
    loadUserProfile();
    loadWorkspaces();
    loadFavorites();
  }, [authUser?.id]);

  // Load favorites from storage
  const loadFavorites = async () => {
    try {
      const key = userChatFavoritesStorageKey(authUser?.id);
      if (!key) {
        setFavoriteChatIds(new Set());
        return;
      }
      const stored = await AsyncStorage.getItem(key);
      if (stored) {
        const favoriteIds = JSON.parse(stored);
        setFavoriteChatIds(new Set(favoriteIds));
      }
    } catch (error) {
      console.error('Failed to load favorites:', error);
    }
  };

  // Sort chats to show favorites first
  const sortedChats = useMemo(() => {
    const favoriteChats = chats.filter(chat => favoriteChatIds.has(chat.id));
    const otherChats = chats.filter(chat => !favoriteChatIds.has(chat.id));
    
    // Sort each group by updated_at (most recent first). Naive UTC ISO → treat as UTC.
    const activityTs = (raw?: string) => {
      if (!raw) return 0;
      const s = String(raw).trim();
      const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(s);
      const t = Date.parse(hasTz ? s : `${s}Z`);
      return Number.isFinite(t) ? t : 0;
    };
    const sortByDate = (a: Chat, b: Chat) => activityTs(b.updated_at) - activityTs(a.updated_at);
    
    return [...favoriteChats.sort(sortByDate), ...otherChats.sort(sortByDate)];
  }, [chats, favoriteChatIds]);

  // Handle route params to open specific chat (e.g., from workspace screen)
  useEffect(() => {
    if (!params.chatId && !params.workspaceId) {
      return; // No params to handle
    }

    const handleRouteParams = async () => {
      // If chatId is provided, find and select it (or create minimal chat and load messages)
      if (params.chatId) {
        const chatId = parseInt(params.chatId as string);
        if (openedRouteChatIdRef.current === chatId && Number(selectedChatRef.current?.id) === chatId) {
          router.setParams({});
          return;
        }
        openedRouteChatIdRef.current = chatId;
        await Promise.all([
          hydrateUserChatScreenCache(authUser?.id),
          hydrateLinkedClientsCache(authUser?.id, 'user_chat', chatId),
        ]);
        let known = findChatForOpen(chatId) || chats.find(c => c.id === chatId);
        if (!known || !known.participants?.length || known.title === 'Chat') {
          try {
            const messagesResponse = await api.getChatMessages(chatId, { quiet: true });
            const chatMeta = (messagesResponse as any).chat || (messagesResponse as any).data?.chat;
            if (chatMeta) {
              known = rawChatToChat({
                ...(known || {}),
                ...chatMeta,
                id: chatId,
                display_name: chatMeta.display_name || known?.title || chatMeta.title,
              });
            }
          } catch {
            /* keep cache/stub and fill after open */
          }
        }
        const chatType = (params.chatType === 'workspace' ? 'workspace' : 'user_direct') as 'user_direct' | 'workspace';
        const workspaceName = (params.workspaceName as string) || '';
        const chatToOpen: Chat = known || {
          id: chatId,
          title: chatType === 'workspace' && workspaceName ? `#${workspaceName}` : '',
          type: chatType,
          participants: [],
          last_message: '',
          updated_at: new Date().toISOString(),
          created_at: new Date().toISOString(),
          unread_count: 0,
          workspace: params.workspaceId && params.workspaceName
            ? { id: parseInt(params.workspaceId as string), name: params.workspaceName as string, slug: '' }
            : undefined,
        };
        setSelectedChat(chatToOpen);
        selectedChatRef.current = chatToOpen;
        setOpenSecureChatId(chatId, USER_CHAT_OPEN_OWNER);
        setIsNewChat(false);
        await beginChatOpen(chatId);
        loadMessages(chatId);
        if (!known || !known.participants?.length || known.title === 'Chat') {
          void (async () => {
            try {
              const messagesResponse = await api.getChatMessages(chatId, { quiet: true });
              const chatMeta = (messagesResponse as any).chat || (messagesResponse as any).data?.chat;
              if (chatMeta && Number(selectedChatRef.current?.id) === chatId) {
                const fresh = rawChatToChat({
                  ...(selectedChatRef.current || {}),
                  ...chatMeta,
                  id: chatId,
                  display_name: chatMeta.display_name || selectedChatRef.current?.title || chatMeta.title,
                });
                setSelectedChat((prev) => (prev && Number(prev.id) === chatId ? { ...prev, ...fresh } : prev));
                selectedChatRef.current = selectedChatRef.current
                  ? { ...selectedChatRef.current, ...fresh }
                  : fresh;
                return;
              }
            } catch {
              /* fall through to paged list lookup */
            }
            for (const archivedOnly of [false, true]) {
              let offset = 0;
              for (let page = 0; page < 25; page++) {
                try {
                  const listResponse = await api.getChats(USER_CHAT_PAGE_SIZE, offset, archivedOnly);
                  const rows = Array.isArray((listResponse as any)?.chats) ? (listResponse as any).chats : [];
                  const raw = rows.find((c: any) => Number(c.id) === chatId);
                  if (raw && Number(selectedChatRef.current?.id) === chatId) {
                    const fresh = rawChatToChat(raw);
                    setSelectedChat((prev) => (prev && Number(prev.id) === chatId ? { ...prev, ...fresh } : prev));
                    selectedChatRef.current = selectedChatRef.current
                      ? { ...selectedChatRef.current, ...fresh }
                      : fresh;
                    return;
                  }
                  if (!(listResponse as any)?.pagination?.has_more || rows.length === 0) break;
                  offset += USER_CHAT_PAGE_SIZE;
                } catch {
                  break;
                }
              }
            }
          })();
        }
        router.setParams({});
        return;
      }
      
      // If workspace params exist, start/find the workspace chat
      if (params.workspaceId && params.workspaceName) {
        const workspaceId = parseInt(params.workspaceId as string);
        const workspaceName = params.workspaceName as string;
        
        try {
          const response = await api.startUserChat({
            type: 'workspace',
            workspace_id: workspaceId
          });
          
          if (response.success && (response as any).chat) {
            const chatData = (response as any).chat;
            
            // Format title as #{workspace.name} like web version
            const title = chatData.display_name?.startsWith('#') 
              ? chatData.display_name 
              : `#${workspaceName}`;
            
            const newChat: Chat = {
              id: chatData.id,
              title: title,
              type: 'workspace' as const,
              participants: chatData.participants || [],
              last_message: secureChatPreview(chatData.latest_message) || 'No messages yet',
              updated_at: chatData.last_message_at || new Date().toISOString(),
              created_at: chatData.created_at || new Date().toISOString(),
              unread_count: chatData.unread_count || 0,
              workspace: chatData.workspace_id ? { 
                id: chatData.workspace_id, 
                name: workspaceName, 
                slug: chatData.workspace?.slug || '' 
              } : undefined,
            };
            
            // Add to chats list if not already there
            setChats(prev => {
              const exists = prev.find(c => c.id === newChat.id);
              if (exists) {
                return prev;
              }
              return [newChat, ...prev];
            });
            
            setSelectedChat(newChat);
            selectedChatRef.current = newChat;
            setOpenSecureChatId(newChat.id, USER_CHAT_OPEN_OWNER);
            await beginChatOpen(chatData.id);
            loadMessages(chatData.id);
          }
        } catch (error: any) {
          console.error('Error starting workspace chat:', error);
          Alert.alert('Error', error.message || 'Failed to start workspace chat');
        } finally {
          // Clear params
          router.setParams({});
        }
      }
    };

    // Run immediately: for chatId we can load messages even if chat isn't in list (minimal chat + loadMessages)
    handleRouteParams();
  }, [params.chatId, params.chatType, params.workspaceId, params.workspaceName, chats.length]);

  const loadUserProfile = async () => {
    try {
      const response = await api.getUserProfile();
      
      // Extract user data from response - could be response.data or response.data.data
      const userData = response.data || response;
      if (userData) {
        setUserProfile(userData);
      }
    } catch (error) {
      console.error('Failed to load user profile:', error);
    }
  };

  const rawChatToChat = (chat: any): Chat => {
    let title = chat.display_name || 'Untitled Chat';
    if (chat.type === 'workspace' && chat.workspace) {
      title = `#${chat.workspace.name}`;
    } else if (chat.type === 'workspace' && chat.display_name && !chat.display_name.startsWith('#')) {
      title = `#${chat.display_name}`;
    }
    return {
      id: chat.id,
      title,
      type: chat.type === 'direct' ? 'user_direct' as const : 'workspace' as const,
      raw_type: chat.type || undefined,
      participants: chat.participants || [],
      last_message: secureChatPreview(chat.latest_message) || 'No messages yet',
      updated_at: chat.last_message_at || new Date().toISOString(),
      created_at: chat.created_at || new Date().toISOString(),
      unread_count: chat.unread_count || 0,
      last_message_sender_id: chat.latest_message?.sender_id ?? chat.latest_message?.sender?.id ?? null,
      last_message_receipt_status: chat.latest_message?.receipt_status ?? null,
      workspace: chat.workspace_id ? {
        id: chat.workspace_id,
        name: chat.workspace?.name || chat.display_name?.replace(/^#/, '') || 'Workspace',
        slug: chat.workspace?.slug || ''
      } : undefined,
      invite_pending: !!chat.invite_pending,
      secure_message_invite_id: chat.secure_message_invite_id ?? null,
      invitee_label: chat.invitee_label ?? null,
      invite_notify_in_app: !!chat.invite_notify_in_app,
      display_name: chat.display_name,
      is_archived: !!chat.is_archived,
    };
  };

  const loadChats = useCallback(async (mode: 'active' | 'archived' = listModeRef.current) => {
    const seq = ++chatsLoadSeqRef.current;
    const archivedOnly = mode === 'archived';
    const cached = readUserMessagesListCache<Chat>(authUser?.id, mode);
    const keepVisibleList = Boolean(cached?.chats.length) || chatsRef.current.length > 0;
    try {
      if (!keepVisibleList) setLoading(true);
      const response = await api.getChats(USER_CHAT_PAGE_SIZE, 0, archivedOnly);
      if (seq !== chatsLoadSeqRef.current) return;
      if (response.success && Array.isArray((response as any).chats)) {
        const rawChats = ((response as any).chats as any[]).filter(
          (c) => !!c.is_archived === archivedOnly,
        );
        void ackSecureChatListDeliveries(authUser?.id, rawChats);
        const nextChats = rawChats.map(rawChatToChat);
        const firstPageIds = new Set(nextChats.map((c) => c.id));
        const preservedTail = chatsRef.current.filter((c) => !firstPageIds.has(c.id));
        const mergedChats = preservedTail.length > 0 ? [...nextChats, ...preservedTail] : nextChats;
        const hasMore = preservedTail.length > 0
          ? hasMoreChatsRef.current || ((response as any).pagination?.has_more ?? false)
          : ((response as any).pagination?.has_more ?? false);
        const nextOffset = preservedTail.length > 0 ? Math.max(chatOffsetRef.current, USER_CHAT_PAGE_SIZE) : USER_CHAT_PAGE_SIZE;
        setChats(mergedChats);
        setHasMoreChats(hasMore);
        setChatOffset(nextOffset);
        writeUserMessagesListCache(authUser?.id, mode, {
          chats: mergedChats,
          hasMore,
          offset: nextOffset,
        });
        // Merge server favorites so web favorites show on mobile
        setFavoriteChatIds(prev => {
          const next = new Set(prev);
          rawChats.forEach((c: any) => {
            if (c.is_favorite) next.add(Number(c.id));
          });
          persistFavoriteChats(next);
          return next;
        });
      } else if (!keepVisibleList) {
        // Don't keep the previous mode's list under the wrong title.
        setChats([]);
        setHasMoreChats(false);
        setChatOffset(0);
      }
    } catch (error) {
      console.error('Failed to load chats:', error);
      if (seq === chatsLoadSeqRef.current && !keepVisibleList) {
        setChats([]);
        setHasMoreChats(false);
        setChatOffset(0);
      }
    } finally {
      if (seq === chatsLoadSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [authUser?.id, persistFavoriteChats]);

  useLayoutEffect(() => {
    let cancelled = false;
    const applyCachedList = () => {
      const cached = readUserMessagesListCache<Chat>(authUser?.id, listMode);
      if (cached) {
        setChats(cached.chats);
        setHasMoreChats(cached.hasMore);
        setChatOffset(cached.offset);
        setLoading(false);
        return true;
      }
      setChats([]);
      setChatOffset(0);
      setHasMoreChats(false);
      return false;
    };
    applyCachedList();
    if (readUserMessagesListCache<Chat>(authUser?.id, listMode)) setListHydrated(true);
    void (async () => {
      await Promise.all([
        hydrateUserChatScreenCache(authUser?.id),
        hydrateAllLinkedClientsCache(authUser?.id),
      ]);
      if (cancelled) return;
      const restored = applyCachedList();
      setListHydrated(true);
      if (!restored) setLoading(true);
      void loadChats(listMode);
    })();
    return () => {
      cancelled = true;
    };
  }, [listMode, authUser?.id, loadChats]);

  useEffect(() => {
    if (loading || !listHydrated) return;
    writeUserMessagesListCache(authUser?.id, listMode, {
      chats,
      hasMore: hasMoreChats,
      offset: chatOffset,
    });
  }, [authUser?.id, chatOffset, chats, hasMoreChats, listHydrated, listMode, loading]);

  useEffect(() => {
    const open = selectedChatRef.current;
    if (!open) return;
    const fresh = chats.find((c) => Number(c.id) === Number(open.id));
    if (!fresh) return;
    if (open.participants.length === 0 || !open.title || open.title === 'Chat' || open.title !== fresh.title) {
      const next = { ...open, ...fresh };
      setSelectedChat(next);
      selectedChatRef.current = next;
    }
  }, [chats, selectedChat?.id]);

  const loadMoreChats = async () => {
    if (isLoadingMoreChats || !hasMoreChats) return;
    const mode = listModeRef.current;
    const archivedOnly = mode === 'archived';
    const seq = chatsLoadSeqRef.current;
    setIsLoadingMoreChats(true);
    try {
      const response = await api.getChats(USER_CHAT_PAGE_SIZE, chatOffset, archivedOnly);
      if (seq !== chatsLoadSeqRef.current || listModeRef.current !== mode) return;
      if (response.success && Array.isArray((response as any).chats)) {
        const rawChats = ((response as any).chats as any[]).filter(
          (c) => !!c.is_archived === archivedOnly,
        );
        void ackSecureChatListDeliveries(authUser?.id, rawChats);
        const newChats = rawChats.map(rawChatToChat);
        setChats(prev => {
          const existing = new Set(prev.map(c => c.id));
          return [...prev, ...newChats.filter(c => !existing.has(c.id))];
        });
        setHasMoreChats((response as any).pagination?.has_more ?? false);
        setChatOffset(prev => prev + USER_CHAT_PAGE_SIZE);
        setFavoriteChatIds(prev => {
          const next = new Set(prev);
          rawChats.forEach((c: any) => {
            if (c.is_favorite) next.add(Number(c.id));
          });
          persistFavoriteChats(next);
          return next;
        });
      }
    } catch (error) {
      console.error('loadMoreChats failed:', error);
    } finally {
      setIsLoadingMoreChats(false);
    }
  };

  const handleOpenChatMenu = useCallback(() => {
    chatMoreButtonRef.current?.measureInWindow((x, y, width, height) => {
      const screenWidth = Dimensions.get('window').width;
      setChatMenuAnchor({ top: y + height + 6, right: screenWidth - x - width });
      setChatMenuVisible(true);
    });
  }, []);

  const handleArchiveSelectedChat = useCallback(async () => {
    if (!selectedChat) return;
    const chatId = selectedChat.id;
    const currentlyArchived = !!selectedChat.is_archived || listMode === 'archived';
    try {
      if (currentlyArchived) {
        await api.unarchiveUserChat(chatId);
        Toast.show({ type: 'success', text1: 'Chat restored' });
      } else {
        await api.archiveUserChat(chatId);
        Toast.show({ type: 'success', text1: 'Chat archived' });
      }
      setSelectedChat(null);
      setMessages([]);
      setAttachedFiles([]);
      setChats((prev) => prev.filter((c) => c.id !== chatId));
      await loadChats(listMode);
    } catch (error: any) {
      Alert.alert('Error', error?.message || 'Failed to update chat');
    }
  }, [selectedChat, listMode, loadChats]);

  const uploadPickedFile = useCallback(async (asset: {
    uri: string;
    name: string;
    mimeType?: string | null;
  }) => {
    const localId = `up-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const name = asset.name || 'file';
    const mimeType = asset.mimeType || 'application/octet-stream';
    setAttachedFiles((prev) => [
      ...prev,
      { id: localId, name, mimeType, uri: asset.uri, status: 'uploading' },
    ]);
    try {
      const formData = new FormData();
      formData.append('files', {
        uri: asset.uri,
        name,
        type: mimeType,
      } as any);
      formData.append('useAdvancedClassification', 'true');
      const response = await api.uploadFileWithProgressPolling(formData, undefined, { filename: name });
      const fileId =
        (response as any)?.file?.id ??
        (response as any)?.uploaded_files?.[0]?.id ??
        (Array.isArray((response as any)?.files) ? (response as any).files[0]?.id : undefined);
      if (!fileId) throw new Error('Upload finished without a file id');
      setAttachedFiles((prev) =>
        prev.map((att) =>
          att.id === localId
            ? { ...att, file_id: Number(fileId), status: 'ready', error: undefined }
            : att
        )
      );
    } catch (error: any) {
      const limitData = extractLimitErrorData(getErrorResponseData(error));
      if (limitData) showLimitError(limitData);
      setAttachedFiles((prev) =>
        prev.map((att) =>
          att.id === localId
            ? {
                ...att,
                status: 'failed',
                error: error?.message || 'Upload failed',
                file_id: undefined,
              }
            : att
        )
      );
    }
  }, [showLimitError]);

  const pickDeviceFiles = useCallback(async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        copyToCacheDirectory: true,
        multiple: true,
        type: [...ACCEPTED_DOCUMENT_MIME_TYPES],
      });
      if (result.canceled || !result.assets?.length) return;
      for (const asset of result.assets) {
        const name = asset.name || 'file';
        try {
          validateFileAgainstUploadSettings({
            name,
            size: asset.size || 0,
            type: asset.mimeType || undefined,
          });
        } catch (validationError: any) {
          Alert.alert('Attach', validationError?.message || 'File type is not allowed');
          continue;
        }
        await uploadPickedFile({
          uri: asset.uri,
          name,
          mimeType: asset.mimeType,
        });
      }
    } catch (error: any) {
      Alert.alert('Attach', error?.message || 'Could not pick files');
    }
  }, [uploadPickedFile]);

  const addLibraryAttachments = useCallback((picks: { id: number; name: string }[]) => {
    setAttachedFiles((prev) => {
      const existing = new Set(prev.map((a) => a.file_id).filter(Boolean) as number[]);
      const next = [...prev];
      for (const pick of picks) {
        if (existing.has(pick.id)) continue;
        existing.add(pick.id);
        next.push({
          id: `lib-${pick.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          file_id: pick.id,
          name: pick.name,
          mimeType: 'application/octet-stream',
          status: 'ready',
        });
      }
      return next;
    });
    setShowGrabDocsPicker(false);
  }, []);

  const attachMenuItems: ActionMenuItem[] = useMemo(
    () => [
      {
        id: 'device',
        label: 'From this device',
        icon: 'phone-portrait-outline',
        onPress: async () => {
          setShowAttachMenu(false);
          await pickDeviceFiles();
        },
      },
      {
        id: 'gd',
        label: 'From GrabDocs',
        icon: 'folder-outline',
        onPress: () => {
          setShowAttachMenu(false);
          setShowGrabDocsPicker(true);
        },
      },
    ],
    [pickDeviceFiles]
  );

  const attachmentsBlockingSend = attachedFiles.some(
    (a) => a.status === 'uploading' || a.status === 'failed' || !a.file_id
  );

  const loadMentionResults = async (query: string) => {
    try {
      const response = await api.searchUsersForChat(query);
      if (response.success) {
        const results: any[] = [];
        const myId = currentUserIdRef.current;
        // Add users (exclude self — cannot start a chat with yourself)
        if ((response as any).users) {
          (response as any).users.forEach((user: any) => {
            if (myId != null && String(user.id) === String(myId)) return;
            results.push({ type: 'user', data: user });
          });
        }
        // Add workspaces
        if ((response as any).workspaces) {
          (response as any).workspaces.forEach((workspace: any) => {
            results.push({ type: 'workspace', data: workspace });
          });
        }
        setMentionResults(results);
      }
    } catch (error) {
      console.error('Failed to load mention results:', error);
    }
  };

  const loadWorkspaces = async () => {
    try {
      const response = await (api as any).getMobileWorkspaces();
      if (response.success && response.data) {
        const workspacesData = Array.isArray(response.data) ? response.data : (response.data.workspaces || []);
        setWorkspaces(workspacesData);
      }
    } catch (error) {
      console.error('Failed to load workspaces:', error);
    }
  };

  const loadMessages = async (chatId: number) => {
    const seq = messagesLoadSeqRef.current;
    await hydrateUserChatScreenCache(authUser?.id);
    if (seq !== messagesLoadSeqRef.current) return;
    const cached = readUserChatMessagesCache<ChatMessage>(authUser?.id, chatId);
    if (
      cached &&
      Number(selectedChatRef.current?.id) === Number(chatId) &&
      messagesRef.current.length === 0
    ) {
      setMessages(restoreCachedHistory(chatId, cached));
      setMessagesLoading(false);
      setMessagesListVisible(false);
    }
    const keepVisibleMessages =
      (cached != null) ||
      (Number(selectedChatRef.current?.id) === Number(chatId) && messagesRef.current.length > 0);
    try {
      if (!keepVisibleMessages) setMessagesLoading(true);
      
      // Ensure userProfile is loaded before determining message ownership
      if (!userProfile) {
        await loadUserProfile();
      }
      
      const response = await api.getChatMessages(chatId);
      if (seq !== messagesLoadSeqRef.current) return;
      if (Number(selectedChatRef.current?.id) !== Number(chatId)) return;
      if (response.success && (response as any).messages) {
        // Use auth user id first (available immediately) so sent messages are always on the right on first open
        const userId = currentUserIdRef.current ?? userProfile?.id;
        const parsedMessages: ChatMessage[] = (response as any).messages.map((msg: any) =>
          mapSecureMessage(msg, chatId, userId)
        );
        const convertedMessages = secureActionsRef.current
          ? secureActionsRef.current.ingestHistory(chatId, response, parsedMessages, 'retain')
          : parsedMessages;
        if (secureActionsRef.current?.shouldAutoScroll() ?? true) {
          secureActionsRef.current?.pinToBottom();
        }
        setMessages(convertedMessages);
        writeUserChatMessagesCache(authUser?.id, chatId, convertedMessages, {
          hasMore: !!(response as any).pagination?.has_more,
          capabilities: (response as any).capabilities,
          pagination: (response as any).pagination,
        });
        const chatMeta = (response as any).chat || (response as any).data?.chat;
        if (chatMeta && Number(selectedChatRef.current?.id) === Number(chatId)) {
          const mapped = rawChatToChat({
            ...(selectedChatRef.current || {}),
            ...chatMeta,
            id: chatId,
            display_name: chatMeta.display_name || selectedChatRef.current?.title || chatMeta.title,
          });
          setSelectedChat((prev) => (prev && Number(prev.id) === Number(chatId) ? { ...prev, ...mapped } : prev));
          selectedChatRef.current = selectedChatRef.current
            ? { ...selectedChatRef.current, ...mapped }
            : mapped;
        }
        const throughId = latestSecureChatMessageId(convertedMessages);
        if (throughId) {
          void ackSecureChatDelivered(chatId, throughId);
        }
        if (isViewingOpenSecureChat(chatId)) {
          void ackOpenSecureChat(chatId, convertedMessages);
          setChats(prev => prev.map(chat => chat.id === chatId ? { ...chat, unread_count: 0 } : chat));
        }
      } else {
        console.warn(`⚠️ No messages found for chat ${chatId}`);
        setMessages([]);
        writeUserChatMessagesCache(authUser?.id, chatId, [], { hasMore: false });
        initialPinRef.current = false;
        setMessagesListVisible(true);
      }
    } catch (error: any) {
      if (seq !== messagesLoadSeqRef.current) return;
      console.error(`❌ Failed to load messages for chat ${chatId}:`, error.message || error);
      // If chat doesn't exist, clear messages, refresh chat list, and navigate back
      if (error.message?.includes('Chat not found') || 
          error.message?.includes('404') || 
          error.message?.includes('not found') ||
          error.response?.status === 404) {
        console.warn(`⚠️ Chat ${chatId} not found, refreshing chat list and clearing selection`);
        invalidateUserChatMessagesCache(authUser?.id, chatId);
        setMessages([]);
        setSelectedChat(null);
        setIsNewChat(false);
        setMessagesListVisible(true);
        // Refresh the chat list to remove stale chat IDs
        loadChats();
        // Show user-friendly message
        Alert.alert('Chat Not Found', 'This chat may have been deleted or you no longer have access to it.');
      } else if (!keepVisibleMessages) {
        // Show error for other cases
        Alert.alert('Error', error.message || 'Failed to load messages. Please try again.');
        initialPinRef.current = false;
        setMessagesListVisible(true);
      }
    } finally {
      if (seq === messagesLoadSeqRef.current) {
        setMessagesLoading(false);
      }
    }
  };
  loadMessagesRef.current = loadMessages;

  const handleChatPress = (chat: Chat) => {
    const nextChat = listMode === 'archived' ? { ...chat, is_archived: true } : chat;
    void (async () => {
      await hydrateLinkedClientsCache(authUser?.id, 'user_chat', nextChat.id);
      setSelectedChat(nextChat);
      selectedChatRef.current = nextChat;
      setOpenSecureChatId(nextChat.id, USER_CHAT_OPEN_OWNER);
      setIsNewChat(false);
      setSelectedRecipient(null);
      setAttachedFiles([]);
      await beginChatOpen(chat.id);
      loadMessages(chat.id);
    })();
  };

  const handleNewChat = () => {
    setIsNewChat(true);
    setSelectedChat(null);
    setMessages([]);
    setNewMessage('');
    setSelectedRecipient(null);
    setShowMentionResults(false);
    setTimeout(() => {
      messageInputRef.current?.focus();
    }, 100);
  };

  const handleInviteSubmit = async () => {
    const em = inviteEmail.trim();
    const ph = invitePhone.trim();
    if (!em && !ph) {
      Alert.alert('Invite', 'Enter an email or phone number');
      return;
    }
    if (em && !isValidEmail(em)) {
      Alert.alert('Invite', 'Enter a valid email address (e.g. name@example.com)');
      return;
    }
    if (ph && !isValidPhoneNumber(ph)) {
      Alert.alert('Invite', 'Enter a valid phone number');
      return;
    }
    if (ph && !inviteSmsConsent) {
      Alert.alert('Invite', 'Confirm you have permission to text this number');
      return;
    }
    setInviteSubmitting(true);
    try {
      const res = await api.inviteSecureMessage({
        email: em || undefined,
        phone: ph || undefined,
        smsConsent: ph ? inviteSmsConsent : false,
      });
      if (res.success) {
        showInviteDeliveryToastMobile(res as any, Toast);
        setInviteSenderBanner(senderInviteBannerText(res as any));
        setShowInviteModal(false);
        setInviteEmail('');
        setInvitePhone('');
        setInviteSmsConsent(false);
        if ((res as any).chat) {
          const invitedChat = rawChatToChat((res as any).chat);
          setSelectedChat(invitedChat);
          selectedChatRef.current = invitedChat;
          setOpenSecureChatId(invitedChat.id, USER_CHAT_OPEN_OWNER);
          setIsNewChat(false);
        }
        loadChats();
      } else {
        Alert.alert('Invite', (res as any).error || 'Failed to send invite');
      }
    } catch (e: any) {
      Alert.alert('Invite', e?.message || 'Failed to send invite');
    } finally {
      setInviteSubmitting(false);
    }
  };

  useEffect(() => {
    void (async () => {
      try {
        const res = await api.getSecureMessageInvitesPendingForMe();
        const list = (res as any)?.invitations || [];
        if (list.length > 0) {
          Alert.alert(
            'Secure Messaging invitation',
            `${list[0].inviter_display_name} invited you to securely message them.`,
            [
              { text: 'Later', style: 'cancel' },
              {
                text: 'Accept',
                onPress: async () => {
                  try {
                    const acc = await api.acceptSecureMessageInvite({ invitation_id: list[0].id });
                    if (acc.success && (acc as any).chat?.id) {
                      Toast.show({ type: 'success', text1: 'Invitation accepted' });
                      const acceptedChat = (acc as any).chat;
                      setSelectedChat(acceptedChat);
                      selectedChatRef.current = acceptedChat;
                      setOpenSecureChatId(acceptedChat.id, USER_CHAT_OPEN_OWNER);
                      loadChats();
                      void beginChatOpen(acceptedChat.id).then(() => loadMessages(acceptedChat.id));
                    }
                  } catch (err: any) {
                    Alert.alert('Error', err?.message || 'Could not accept');
                  }
                },
              },
            ],
          );
        }
      } catch {
        /* ignore */
      }
    })();
  }, []);

  const handleSelectRecipient = (recipient: { type: 'user' | 'workspace'; data: any }) => {
    if (recipient.type === 'user') {
      const myId = currentUserIdRef.current;
      if (myId != null && String(recipient.data?.id) === String(myId)) {
        return;
      }
    }
    setSelectedRecipient(recipient);
    setShowMentionResults(false);
    // Remove @ mention from message
    const lastAtIndex = newMessage.lastIndexOf('@');
    if (lastAtIndex !== -1) {
      setNewMessage(newMessage.substring(0, lastAtIndex));
    }
  };

  const handleStartChat = async () => {
    if (!selectedRecipient) {
      Alert.alert('Error', 'Please select a user or workspace by typing @ and selecting from the list');
      return;
    }
    if (selectedRecipient.type === 'user') {
      const myId = currentUserIdRef.current;
      if (myId != null && String(selectedRecipient.data?.id) === String(myId)) {
        Alert.alert('Error', 'You cannot start a chat with yourself');
        return;
      }
    }

    try {
      const response = await api.startUserChat({
        type: selectedRecipient.type === 'user' ? 'direct' : 'workspace',
        user_id: selectedRecipient.type === 'user' ? selectedRecipient.data.id : undefined,
        workspace_id: selectedRecipient.type === 'workspace' ? selectedRecipient.data.id : undefined,
      });

      if (response.success && (response as any).chat) {
        const newChat: Chat = {
          id: (response as any).chat.id,
          title: (response as any).chat.display_name || (selectedRecipient.type === 'user' ? (selectedRecipient.data.first_name || selectedRecipient.data.username || 'User') : selectedRecipient.data.name || 'Workspace Chat'),
          type: selectedRecipient.type === 'user' ? 'user_direct' : 'workspace',
          participants: (response as any).chat.participants || [],
          last_message: 'Send a secure message',
          updated_at: new Date().toISOString(),
          created_at: new Date().toISOString(),
          unread_count: 0,
          workspace: selectedRecipient.type === 'workspace' ? selectedRecipient.data : undefined,
        };
        
        setChats(prev => [newChat, ...prev]);
        setIsNewChat(false);
        setSelectedChat(newChat);
        selectedChatRef.current = newChat;
        setOpenSecureChatId(newChat.id, USER_CHAT_OPEN_OWNER);
        setSelectedRecipient(null);
        setNewMessage('');
        void beginChatOpen(newChat.id).then(() => loadMessages(newChat.id));
      }
    } catch (error) {
      console.error('Failed to create chat:', error);
      Alert.alert('Error', 'Failed to create chat');
    }
  };

  const handleSendMessage = async () => {
    console.log('📤 [USER-CHAT] ===== handleSendMessage CALLED =====');
    console.log('📤 [USER-CHAT] isNewChat:', isNewChat);
    console.log('📤 [USER-CHAT] selectedRecipient:', selectedRecipient);
    console.log('📤 [USER-CHAT] selectedChat:', selectedChat);
    console.log('📤 [USER-CHAT] newMessage:', newMessage);

    if (selectedChat?.invite_pending) {
      Alert.alert('Invite pending', 'They must accept the invitation before you can send messages.');
      return;
    }
    
    // If in new chat mode and no recipient selected, try to start chat
    if (isNewChat && !selectedRecipient) {
      console.log('⚠️ [USER-CHAT] Cannot send - new chat but no recipient selected');
      Alert.alert('Select Recipient', 'Type @ and select a user or workspace to start the chat');
      return;
    }

    // If in new chat mode with recipient, start the chat first
    if (isNewChat && selectedRecipient) {
      console.log('📤 [USER-CHAT] Starting new chat first, then sending message');
      await handleStartChat();
      // After chat is created, send the message if there's one
      if (newMessage.trim()) {
        // Wait a bit for chat to be created, then send
        setTimeout(async () => {
          const chat = chats.find(c => 
            (selectedRecipient.type === 'user' && c.type === 'user_direct') ||
            (selectedRecipient.type === 'workspace' && c.type === 'workspace')
          );
          if (chat) {
            await sendMessageToChat(chat.id, newMessage.trim());
            setNewMessage('');
          }
        }, 500);
      }
      return;
    }

    // Normal message sending (text and/or attachments)
    if (!selectedChat || (!newMessage.trim() && attachedFiles.length === 0)) {
      console.log('⚠️ [USER-CHAT] Cannot send - missing chat or empty message:', {
        hasSelectedChat: !!selectedChat,
        hasMessage: !!newMessage.trim(),
        messageLength: newMessage.trim().length,
        attachmentCount: attachedFiles.length,
      });
      return;
    }
    if (attachedFiles.length > 0 && attachmentsBlockingSend) {
      Alert.alert('Attachments', 'Wait for uploads to finish, or remove failed ones before sending.');
      return;
    }
    console.log('📤 [USER-CHAT] Proceeding with normal message send');
    await sendMessageToChat(selectedChat.id, newMessage.trim());
  };

  const sendMessageToChat = async (chatId: number, messageText: string) => {
    const canProceed = await confirmSend();
    if (!canProceed) return;

    const stagedSnapshot = [...attachedFiles];
    if (
      stagedSnapshot.length > 0 &&
      stagedSnapshot.some((a) => a.status !== 'ready' || !a.file_id)
    ) {
      Alert.alert('Attachments', 'Wait for uploads to finish, or remove failed ones before sending.');
      return;
    }

    console.log('📤 [USER-CHAT] ===== SENDING MESSAGE =====');
    console.log('📤 [USER-CHAT] Chat ID:', chatId);
    console.log('📤 [USER-CHAT] Message text:', messageText);
    console.log('📤 [USER-CHAT] Attachments:', stagedSnapshot.length);
    console.log('📤 [USER-CHAT] User ID:', userProfile?.id);
    console.log('📤 [USER-CHAT] User profile:', userProfile);
    
    setSendingMessage(true);

    // Emit typing stopped
    if (socketRef.current && userProfile?.id) {
      console.log('📤 [USER-CHAT] Emitting typing stopped event');
      socketRef.current.emit('user_typing', { 
        chat_id: chatId,
        user_id: userProfile.id,
        is_typing: false
      });
    }

    const attachmentMetadata =
      stagedSnapshot.length > 0
        ? {
            attachments: stagedSnapshot.map((att) => ({
              name: att.name,
              mimeType: att.mimeType || 'application/octet-stream',
              file_id: Number(att.file_id),
            })),
          }
        : undefined;

    const replyTo = secureActionsRef.current?.takeReply(chatId) ?? null;

    try {
      console.log('📤 [USER-CHAT] Calling API to send message...');
      const response = await api.sendChatMessageToChat(messageText, chatId, attachmentMetadata, replyTo?.id);
      console.log('📤 [USER-CHAT] API response received:', {
        success: response.success,
        hasMessage: !!(response as any).message,
        messageId: (response as any).message?.id,
        messageContent: (response as any).message?.content,
        senderId: (response as any).message?.sender_id
      });
      
      if (response.success && (response as any).message) {
        const newMsg = (response as any).message;
        const userId = currentUserIdRef.current ?? userProfile?.id;
        const messageObj = mapSecureMessage(newMsg, chatId, userId, {
          fallbackAttachments: attachmentMetadata?.attachments as ChatAttachment[] | undefined,
          fallbackReplyTo: replyTo,
        });
        
        // Add message locally. The socket copy may arrive first without the delete hint.
        setMessages(prev => {
          const existingIndex = prev.findIndex(msg => msg.id === messageObj.id);
          if (existingIndex !== -1) {
            const updated = [...prev];
            updated[existingIndex] = mergeSecureMessage(prev[existingIndex], messageObj);
            return updated;
          }
          return [...prev, messageObj];
        });
        secureActionsRef.current?.pinToBottom();
        AccessibilityInfo.announceForAccessibility('Message sent');
        scrollToBottom();
        
        setChats(prev => prev.map(chat => 
          chat.id === chatId 
            ? {
                ...chat,
                last_message: (secureChatPreview({ content: newMsg.content, attachments: stagedSnapshot }) || '📎 Attachment').substring(0, 50),
                updated_at: newMsg.created_at || new Date().toISOString(),
                last_message_sender_id: userProfile?.id ?? null,
                last_message_receipt_status: newMsg.receipt_status || 'sent',
              }
            : chat
        ));
        clearNetworkFailures();
      } else {
        secureActionsRef.current?.restoreReply(chatId, replyTo, response);
      }
      setNewMessage('');
      setAttachedFiles([]);
      console.log('📤 [USER-CHAT] Message sent successfully, cleared input');
    } catch (error: any) {
      // The draft stays in the composer on failure; bring the reply back with it.
      const replyError = secureActionsRef.current?.restoreReply(chatId, replyTo, error);
      if (replyError) {
        Toast.show({ type: 'error', text1: "Couldn't send message", text2: replyError, visibilityTime: 4000 });
        return;
      }
      const limitData = extractLimitErrorData(getErrorResponseData(error));
      if (limitData) {
        showLimitError(limitData);
        return;
      }
      if (isNetworkError(error)) {
        recordNetworkFailure();
      }
      console.error('❌ [USER-CHAT] Failed to send message:', error);
      console.error('❌ [USER-CHAT] Error details:', {
        message: error?.message,
        response: error?.response?.data,
        status: error?.response?.status,
        chatId,
        messageText,
        userId: userProfile?.id
      });
      Toast.show({
        type: 'error',
        text1: "Couldn't send message",
        text2: getChatNetworkErrorMessage(error),
        visibilityTime: 4000,
      });
    } finally {
      setSendingMessage(false);
      console.log('📤 [USER-CHAT] Send operation completed (success or error)');
    }
  };

  const newMessageRef = useRef('');
  const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  
  const handleTyping = (text: string) => {
    newMessageRef.current = text;
    setNewMessage(text);
    
    // Emit typing event (only if in existing chat)
    if (selectedChat && !isNewChat && socketRef.current && userProfile?.id) {
      // Clear existing timeout
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
      }
      
      const chatId = selectedChat.id;
      const userId = userProfile.id;
      
      // Emit typing started
      socketRef.current.emit('user_typing', { 
        chat_id: chatId,
        user_id: userId,
        is_typing: true
      });
      
      // Auto-stop typing after 3 seconds of inactivity
      typingTimeoutRef.current = setTimeout(() => {
        if (socketRef.current && userProfile?.id) {
          socketRef.current.emit('user_typing', { 
            chat_id: chatId,
            user_id: userId,
            is_typing: false
          });
        }
      }, 3000);
    }
  };


  /** Parse backend timestamp (UTC); if no timezone, treat as UTC so display shows local time. */
  const parseBackendTime = (dateString: string): Date => {
    if (!dateString) return new Date(0);
    const hasTimezone = dateString.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(dateString);
    const iso = hasTimezone ? dateString : (dateString.includes('T') ? dateString + 'Z' : dateString);
    return new Date(iso);
  };

  const formatMessageTime = (dateString: string) => {
    try {
      const date = parseBackendTime(dateString);
      if (isNaN(date.getTime())) return '';
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch (error) {
      return '';
    }
  };

  const formatChatTime = (dateString: string) => {
    try {
      const date = parseBackendTime(dateString);
      if (isNaN(date.getTime())) return 'Unknown';
      return formatRelativeDate(date);
    } catch (error) {
      return 'Unknown';
    }
  };

  const formatRelativeDate = (date: Date) => {
    const now = new Date();
    const diffInMinutes = Math.floor((now.getTime() - date.getTime()) / (1000 * 60));
    
    if (diffInMinutes < -1) {
      const currentYear = now.getFullYear();
      const dateYear = date.getFullYear();
      
      if (dateYear === currentYear) {
        return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      } else {
        return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
      }
    }
    
    if (diffInMinutes < 1) return 'Now';
    if (diffInMinutes < 60) return `${diffInMinutes}m`;
    if (diffInMinutes < 1440) return `${Math.floor(diffInMinutes / 60)}h`;
    
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    if (date.toDateString() === yesterday.toDateString()) {
      return 'Yesterday';
    }
    
    const weekAgo = new Date(now);
    weekAgo.setDate(weekAgo.getDate() - 7);
    if (date > weekAgo) {
      return date.toLocaleDateString('en-US', { weekday: 'short' });
    }
    
    const currentYear = now.getFullYear();
    const dateYear = date.getFullYear();
    
    if (dateYear === currentYear) {
      return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    } else {
      return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    }
  };

  const filteredChats = useMemo(() => {
    const wantArchived = listMode === 'archived';
    // Defense in depth: never show the other mode's rows if a stale fetch sneaks in.
    const chatsToFilter = sortedChats.filter((c) => !!c.is_archived === wantArchived);
    if (!searchQuery.trim()) return chatsToFilter;
    const query = searchQuery.toLowerCase();
    return chatsToFilter.filter(chat => {
      if (chat.title?.toLowerCase().includes(query)) return true;
      if (chat.display_name?.toLowerCase().includes(query)) return true;
      if (chat.invitee_label?.toLowerCase().includes(query)) return true;
      if (chat.last_message?.toLowerCase().includes(query)) return true;
      if (chat.workspace?.name?.toLowerCase().includes(query)) return true;
      return (chat.participants || []).some((p) => {
        const name = `${p.username || ''} ${p.email || ''}`.toLowerCase();
        return name.includes(query);
      });
    });
  }, [sortedChats, searchQuery, listMode]);

  /** Section label for date grouping in conversation: Today, Yesterday, or "Monday, 10 Feb" (with year if different). */
  const getDateSectionLabel = (timestamp: number): string => {
    const d = new Date(timestamp);
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const yesterdayStart = todayStart - 24 * 60 * 60 * 1000;
    const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    if (dayStart >= todayStart) return 'Today';
    if (dayStart >= yesterdayStart) return 'Yesterday';
    const dayName = d.toLocaleDateString('en-US', { weekday: 'long' });
    const dayMonth = d.toLocaleDateString('en-US', { day: 'numeric', month: 'short' });
    if (d.getFullYear() !== now.getFullYear()) {
      return `${dayName}, ${dayMonth} ${d.getFullYear()}`;
    }
    return `${dayName}, ${dayMonth}`;
  };

  /** Messages grouped by date for conversation (oldest first: Monday, ..., Yesterday, Today). */
  const messageSections = useMemo(() => {
    const list = messages || [];
    const byLabel = new Map<string, ChatMessage[]>();
    for (const msg of list) {
      const ts = parseBackendTime(msg.created_at || '').getTime();
      const label = getDateSectionLabel(ts);
      if (!byLabel.has(label)) byLabel.set(label, []);
      byLabel.get(label)!.push(msg);
    }
    const sections: { title: string; data: ChatMessage[] }[] = [];
    const restLabels = Array.from(byLabel.keys()).filter(l => l !== 'Today' && l !== 'Yesterday');
    restLabels.sort((a, b) => {
      const dataA = byLabel.get(a)!;
      const dataB = byLabel.get(b)!;
      const maxTsA = Math.max(...dataA.map(m => parseBackendTime(m.created_at).getTime()));
      const maxTsB = Math.max(...dataB.map(m => parseBackendTime(m.created_at).getTime()));
      return maxTsA - maxTsB; // oldest first
    });
    restLabels.forEach(title => sections.push({ title, data: byLabel.get(title)! }));
    if (byLabel.has('Yesterday')) sections.push({ title: 'Yesterday', data: byLabel.get('Yesterday')! });
    if (byLabel.has('Today')) sections.push({ title: 'Today', data: byLabel.get('Today')! });
    return sections;
  }, [messages]);

  const messageSectionsRef = useRef(messageSections);
  messageSectionsRef.current = messageSections;
  chatsRef.current = chats;

  const forwardedChatRow = (target: ForwardedChat): Chat => {
    const latest = target.messages[target.messages.length - 1];
    const existing = chatsRef.current.find((c) => Number(c.id) === target.chatId) || findChatForOpen(target.chatId);
    const patch = latest ? previewPatch(latest, currentUserIdRef.current) : {};
    if (existing) return { ...existing, ...patch };
    const now = new Date().toISOString();
    const isWorkspace = target.chatType === 'workspace';
    return {
      id: target.chatId,
      title: isWorkspace && !target.name.startsWith('#') ? `#${target.name}` : target.name,
      display_name: target.name,
      type: isWorkspace ? 'workspace' : 'user_direct',
      raw_type: target.chatType,
      participants: [],
      last_message: '',
      updated_at: now,
      created_at: now,
      unread_count: 0,
      workspace: isWorkspace && target.workspaceId
        ? { id: target.workspaceId, name: target.name.replace(/^#/, ''), slug: '' }
        : undefined,
      ...patch,
    };
  };

  const secureChatId = !isNewChat && selectedChat && chatSupportsMessageActions(selectedChat) ? Number(selectedChat.id) : null;
  const secureActions = useSecureMessageActions<ChatMessage>({
    chatId: secureChatId,
    messages,
    setMessages,
    currentUserId: currentUserIdRef.current,
    mapMessage: (raw, chatId) => mapSecureMessage(raw, chatId, currentUserIdRef.current),
    scrollToMessage: (messageId, animated) => {
      const location = findSectionLocation(messageSectionsRef.current, messageId);
      if (!location || !messagesListRef.current) return false;
      // SectionList counts the section header as item 0.
      messagesListRef.current.scrollToLocation({
        sectionIndex: location.sectionIndex,
        itemIndex: location.itemIndex + 1,
        viewPosition: 0.5,
        animated,
      });
      return true;
    },
    scrollToOffset: (offset) => {
      (messagesListRef.current as any)?.getScrollResponder?.()?.scrollTo?.({ y: offset, animated: false });
    },
    cancelAutoScroll: () => {
      scrollToBottomTimersRef.current.forEach(t => clearTimeout(t));
      scrollToBottomTimersRef.current = [];
    },
    onMessageDeleted: (_chatId, messageId) => {
      setReceiptSheetMessageId((openId) => (openId === messageId ? null : openId));
    },
    onPreviewRefresh: (chatId, latest) => {
      const patch = previewPatch(latest, currentUserIdRef.current);
      setChats(prev => prev.map(chat => (Number(chat.id) === chatId ? { ...chat, ...patch } : chat)));
    },
    onForwarded: (targets) => {
      const rows = targets.map(forwardedChatRow);
      setChats(prev => {
        const byId = new Map(rows.map((r) => [r.id, r]));
        const updated = prev.map((c) => byId.get(Number(c.id)) ?? c);
        const added = listModeRef.current === 'active'
          ? rows.filter((r) => !prev.some((c) => Number(c.id) === r.id))
          : [];
        return [...added, ...updated];
      });
      if (targets.some((t) => !chatsRef.current.some((c) => Number(c.id) === t.chatId))) {
        // Fill in participants for chats that were not in the list.
        void Promise.all(targets.map(async (target) => {
          try {
            const response = await api.getChatMessages(target.chatId, { quiet: true });
            const chatMeta = (response as any).chat || (response as any).data?.chat;
            if (!chatMeta) return null;
            return rawChatToChat({
              ...chatMeta,
              id: target.chatId,
              display_name: chatMeta.display_name || chatMeta.title || target.name,
            });
          } catch {
            return null;
          }
        })).then((rows) => {
          const fresh = new Map(rows.filter((row): row is Chat => !!row).map((row) => [Number(row.id), row]));
          if (!fresh.size) return;
          setChats(prev => prev.map((c) => {
            const f = fresh.get(Number(c.id));
            return f ? { ...c, ...f } : c;
          }));
          setSelectedChat(cur => {
            const f = cur ? fresh.get(Number(cur.id)) : undefined;
            return cur && f ? { ...cur, ...f } : cur;
          });
        });
      }
    },
    onOpenChat: (target) => {
      setNewMessage('');
      setTypingUsers({});
      setReceiptSheetMessageId(null);
      handleChatPress(forwardedChatRow(target));
      if (!forwardedChatRow(target).participants?.length) {
        void api.getChatMessages(target.chatId, { quiet: true }).then((response: any) => {
          const chatMeta = response?.chat || response?.data?.chat;
          if (!chatMeta || Number(selectedChatRef.current?.id) !== Number(target.chatId)) return;
          const mapped = rawChatToChat({
            ...(selectedChatRef.current || {}),
            ...chatMeta,
            id: target.chatId,
            display_name: chatMeta.display_name || selectedChatRef.current?.title || chatMeta.title,
          });
          setSelectedChat((prev) => (prev && Number(prev.id) === Number(target.chatId) ? { ...prev, ...mapped } : prev));
          selectedChatRef.current = selectedChatRef.current
            ? { ...selectedChatRef.current, ...mapped }
            : mapped;
        }).catch(() => {});
      }
    },
    onCreateTask: isHomeAppVisible('tasks')
      ? (msg) => {
          router.push(
            `/tasks/create?title=${encodeURIComponent(taskTitleFromMessage(msg))}&source_type=chat_message&source_id=${msg.id}` as any,
          );
        }
      : undefined,
    onShowInfo: (msg) => setReceiptSheetMessageId(msg.id),
    onOpenAttachment: (fileId, name) => {
      setViewerFileId(fileId);
      setViewerFileName(name);
    },
    focusComposer: () => messageInputRef.current?.focus(),
    canReply: !selectedChat?.invite_pending,
    hasPendingSend: sendingMessage,
    active: screenFocused,
    ...sourceChatExclusions(selectedChat, currentUserIdRef.current),
  });
  secureActionsRef.current = secureActions;

  const autoScrollToBottom = (animated = true) => {
    if (secureActionsRef.current?.shouldAutoScroll() ?? true) scrollToBottom(animated);
  };

  useEffect(() => {
    if (messageSections.length === 0) {
      if (!messagesLoading && selectedChat) {
        initialPinRef.current = false;
        setMessagesListVisible(true);
      }
      return;
    }
    const last = messageSections[messageSections.length - 1];
    if (!last?.data.length) return;
    autoScrollToBottom(false);
  }, [messageSections, messagesLoading, selectedChat]);

  useEffect(() => {
    const chatId = selectedChat?.id;
    if (!chatId || messagesLoading) return;
    writeUserChatMessagesCache(authUser?.id, chatId, messages);
  }, [authUser?.id, messages, messagesLoading, selectedChat?.id]);

  useFocusEffect(
    useCallback(() => {
      if (skipNextFocusReloadRef.current) {
        skipNextFocusReloadRef.current = false;
        return;
      }
      const openChatId = selectedChatRef.current?.id;
      if (openChatId) {
        void loadMessagesRef.current(openChatId);
        return;
      }
      void loadChats(listModeRef.current);
    }, [loadChats])
  );

  // When keyboard opens, scroll so last message stays visible above the keyboard
  useEffect(() => {
    if (keyboardTop == null) return;
    const t = setTimeout(() => autoScrollToBottom(false), 150);
    return () => clearTimeout(t);
  }, [keyboardTop]);

  // Handle add/remove favorite (syncs with web via PUT unified-history/user_<id>/favorite)
  const handleToggleFavorite = async (chatId: number) => {
    const isFavorite = favoriteChatIds.has(chatId);
    const nextFavorite = !isFavorite;
    try {
      await api.setUnifiedChatFavorite(`user_${chatId}`, nextFavorite);

      const newFavorites = new Set(favoriteChatIds);
      if (nextFavorite) {
        newFavorites.add(chatId);
      } else {
        newFavorites.delete(chatId);
      }
      await persistFavoriteChats(newFavorites);
      setFavoriteChatIds(newFavorites);

      setMenuChatId(null);
      const swipeableRef = chatSwipeableRefs.current.get(chatId);
      if (swipeableRef) {
        swipeableRef.close();
      }
    } catch (error: any) {
      Alert.alert('Error', error.message || 'Failed to update favorite');
    }
  };

  // Delete chat handler
  const handleDeleteChat = async (chatId: number) => {
    Alert.alert(
      'Delete Chat',
      'Are you sure you want to delete this chat?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              // Try to delete via backend API
              try {
                const success = await api.deleteUserChat(chatId);
                
                if (success.success !== false) {
                  // Leave WebSocket room for the deleted chat
                  if (socketRef.current && selectedChat?.id === chatId) {
                    socketRef.current.emit('leave_chat_room', { chat_id: chatId });
                  }
                  
                  // Remove from local chats list
                  setChats(prev => prev.filter(chat => chat.id !== chatId));
                  
                  // Remove from favorites if it was favorited
                  if (favoriteChatIds.has(chatId)) {
                    const newFavorites = new Set(favoriteChatIds);
                    newFavorites.delete(chatId);
                    await persistFavoriteChats(newFavorites);
                    setFavoriteChatIds(newFavorites);
                  }
                  
                  // If this was the selected chat, clear selection and messages
                  if (selectedChat?.id === chatId) {
                    setSelectedChat(null);
                    setMessages([]);
                  }
                  
                  // Close any open swipeables
                  chatSwipeableRefs.current.forEach(ref => {
                    if (ref) {
                      ref.close();
                    }
                  });
                } else {
                  Alert.alert('Error', 'Failed to delete chat');
                }
              } catch (error: any) {
                // If backend doesn't support deletion (405 Method Not Allowed), 
                // just remove from local list temporarily
                if (error.message?.includes('405') || error.response?.status === 405) {
                  // Remove from local chats list (will reappear on refresh)
                  setChats(prev => prev.filter(chat => chat.id !== chatId));
                  
                  // Remove from favorites if it was favorited
                  if (favoriteChatIds.has(chatId)) {
                    const newFavorites = new Set(favoriteChatIds);
                    newFavorites.delete(chatId);
                    await persistFavoriteChats(newFavorites);
                    setFavoriteChatIds(newFavorites);
                  }
                  
                  // If this was the selected chat, clear selection
                  if (selectedChat?.id === chatId) {
                    setSelectedChat(null);
                    setMessages([]);
                  }
                  
                  // Close any open swipeables
                  chatSwipeableRefs.current.forEach(ref => {
                    if (ref) {
                      ref.close();
                    }
                  });
                } else {
                  // Other errors - show error message
                  Alert.alert('Error', error.message || 'Failed to delete chat');
                }
              }
            } catch (error: any) {
              Alert.alert('Error', error.message || 'Failed to delete chat');
            }
          }
        }
      ]
    );
  };

  // Render menu action for chat swipeable
  const renderChatMenuAction = (chatId: number) => {
    return (
      <View style={dynamicStyles.menuActionContainer}>
        <RectButton
          style={dynamicStyles.menuActionButton}
          onPress={() => {
            setMenuChatId(chatId);
          }}
        >
          <Ionicons name="ellipsis-vertical" size={24} color="#fff" />
          <Text style={dynamicStyles.menuActionText}>More</Text>
        </RectButton>
      </View>
    );
  };

  // Render chat menu modal
  const renderChatMenuModal = () => {
    if (!menuChatId) return null;
    
    return (
      <Modal
        visible={menuChatId !== null}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setMenuChatId(null)}
      >
        <TouchableOpacity
          style={dynamicStyles.chatMenuModal}
          activeOpacity={1}
          onPress={() => setMenuChatId(null)}
        >
          <View style={dynamicStyles.chatMenuContent} onStartShouldSetResponder={() => true}>
            <TouchableOpacity
              style={dynamicStyles.chatMenuItem}
              onPress={() => {
                handleToggleFavorite(menuChatId);
              }}
              activeOpacity={0.7}
            >
              <Ionicons 
                name={favoriteChatIds.has(menuChatId) ? "star" : "star-outline"} 
                size={20} 
                color={favoriteChatIds.has(menuChatId) ? "#FFD700" : "#007AFF"} 
              />
              <Text style={dynamicStyles.chatMenuItemText}>
                {favoriteChatIds.has(menuChatId) ? "Remove from Favorite" : "Add to Favorite"}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={dynamicStyles.chatMenuItem}
              onPress={async () => {
                const chatId = menuChatId;
                setMenuChatId(null);
                const swipeableRef = chatSwipeableRefs.current.get(chatId);
                if (swipeableRef) swipeableRef.close();
                try {
                  if (listMode === 'archived') {
                    await api.unarchiveUserChat(chatId);
                    Toast.show({ type: 'success', text1: 'Chat restored' });
                  } else {
                    await api.archiveUserChat(chatId);
                    Toast.show({ type: 'success', text1: 'Chat archived' });
                  }
                  setChats((prev) => prev.filter((c) => c.id !== chatId));
                  if (selectedChat?.id === chatId) {
                    setSelectedChat(null);
                    setMessages([]);
                  }
                } catch (error: any) {
                  Alert.alert('Error', error?.message || 'Failed to update chat');
                }
              }}
              activeOpacity={0.7}
            >
              <Ionicons
                name={listMode === 'archived' ? 'arrow-undo-outline' : 'archive-outline'}
                size={20}
                color="#007AFF"
              />
              <Text style={dynamicStyles.chatMenuItemText}>
                {listMode === 'archived' ? 'Unarchive' : 'Archive'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={dynamicStyles.chatMenuItem}
              onPress={() => {
                setMenuChatId(null);
                // Close swipeable first
                const swipeableRef = chatSwipeableRefs.current.get(menuChatId);
                if (swipeableRef) {
                  swipeableRef.close();
                }
                // Then show delete confirmation
                setTimeout(() => {
                  handleDeleteChat(menuChatId);
                }, 300);
              }}
              activeOpacity={0.7}
            >
              <Ionicons name="trash-outline" size={20} color="#FF3B30" />
              <Text style={[dynamicStyles.chatMenuItemText, dynamicStyles.chatMenuItemDanger]}>Delete</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>
    );
  };

  const dynamicStyles = useMemo(() => StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-start',
      gap: 4,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
      minHeight: 56,
      backgroundColor: colors.headerBackground,
    },
    headerTitle: {
      fontSize: 20,
      fontWeight: 'bold',
      color: colors.text,
    },
    headerSubtitle: {
      fontSize: 12,
      color: colors.textSecondary,
      marginTop: 0,
    },
    backButton: {
      padding: 8,
      marginTop: 4,
    },
    /** Matches Financials headerActions / headerButton (no gap; spacing from padding). */
    headerActions: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    newChatButton: {
      padding: 8,
      marginTop: 4,
    },
    searchContainer: {
      paddingHorizontal: 16,
      paddingVertical: 8,
      backgroundColor: colors.card,
    },
    searchInputContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: colors.isDark ? colors.surface : '#E4E8ED',
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.isDark ? colors.border : '#C5CDD6',
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    searchIcon: {
      marginRight: 8,
    },
    searchInput: {
      flex: 1,
      fontSize: 14,
      color: colors.text,
      padding: 0,
      backgroundColor: 'transparent',
    },
    chatsList: {
      flex: 1,
    },
    chatListSectionHeader: {
      paddingHorizontal: 16,
      paddingVertical: 10,
      paddingTop: 16,
      backgroundColor: colors.background,
    },
    chatListSectionHeaderText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textSecondary || '#666',
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },
    messageDateSectionHeader: {
      paddingVertical: 12,
      paddingHorizontal: 16,
      alignItems: 'center',
      backgroundColor: colors.background,
    },
    messageDateSectionHeaderText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textSecondary || '#666',
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },
    chatItem: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    chatAvatar: {
      width: 48,
      height: 48,
      borderRadius: 24,
      backgroundColor: colors.surface,
      justifyContent: 'center',
      alignItems: 'center',
      marginRight: 12,
    },
    chatContent: {
      flex: 1,
    },
    chatItemHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 3,
    },
    chatTitle: {
      fontSize: 16,
      fontWeight: '600',
      color: colors.text,
      flex: 1,
    },
    chatTime: {
      fontSize: 11,
      color: colors.textSecondary,
      marginLeft: 8,
    },
    chatFooter: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    lastMessage: {
      fontSize: 14,
      color: colors.textSecondary,
      flex: 1,
    },
    unreadBadge: {
      backgroundColor: '#007AFF',
      borderRadius: 8,
      minWidth: 18,
      height: 18,
      justifyContent: 'center',
      alignItems: 'center',
      marginLeft: 6,
    },
    unreadText: {
      color: '#fff',
      fontSize: 11,
      fontWeight: 'bold',
    },
    emptyContainer: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      padding: 32,
    },
    emptyText: {
      fontSize: 16,
      color: colors.textSecondary,
      textAlign: 'center',
      marginTop: 16,
    },
    messagesList: {
      flex: 1,
    },
    messageItem: {
      paddingHorizontal: 16,
      paddingVertical: 1, // Minimal vertical padding
      width: '100%',
    },
    myMessage: {
      alignItems: 'flex-end',
      justifyContent: 'flex-end',
    },
    otherMessage: {
      alignItems: 'flex-start',
      justifyContent: 'flex-start',
    },
    senderName: {
      fontSize: 12,
      color: colors.textSecondary,
      marginBottom: 4,
      marginLeft: 0,
      paddingLeft: 4,
    },
    messageBubble: {
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 18,
      marginVertical: 0, // Minimal vertical margin
    },
    myMessageBubble: {
      backgroundColor: '#007AFF',
    },
    otherMessageBubble: {
      backgroundColor: colors.isDark ? '#2f3338' : '#D5DAE1',
      borderWidth: 1,
      borderColor: colors.isDark ? '#3f444a' : '#B4BCC7',
    },
    messageText: {
      fontSize: 16, // WhatsApp standard size
      lineHeight: 24, // 1.5x line height for better readability
      flexWrap: 'wrap',
      wordWrap: 'break-word',
      maxWidth: '100%',
      includeFontPadding: false, // Remove extra padding on Android
      textAlignVertical: 'top', // Align text to top for better multi-line display
    },
    myMessageText: {
      color: '#fff',
    },
    otherMessageText: {
      color: colors.text,
    },
    messageTime: {
      fontSize: 11,
      marginTop: 1,
      alignSelf: 'flex-end',
    },
    myMessageTime: {
      color: 'rgba(255, 255, 255, 0.7)',
    },
    otherMessageTime: {
      color: colors.textSecondary,
    },
    receiptMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-end',
      marginTop: 1,
      gap: 4,
    },
    receiptTick: {
      fontSize: 11,
      opacity: 0.85,
      letterSpacing: -1,
    },
    receiptSummary: {
      fontSize: 10,
      opacity: 0.85,
    },
    inputContainer: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      paddingHorizontal: 16,
      paddingVertical: 6,
      borderTopWidth: 0,
      backgroundColor: 'transparent',
    },
    connectivityBanner: {
      marginHorizontal: 0,
    },
    connectivityBannerText: {
      color: colors.text,
    },
    composerBox: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'flex-end',
      backgroundColor: colors.isDark ? colors.surface : '#E4E8ED',
      borderRadius: 25,
      borderWidth: 1,
      borderColor: colors.isDark ? colors.border : '#C5CDD6',
      padding: 4,
      gap: 4,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: colors.isDark ? 0.25 : 0.06,
      shadowRadius: 8,
      elevation: 2,
    },
    messageInputShell: {
      flex: 1,
      overflow: 'hidden',
    },
    messageInput: {
      backgroundColor: 'transparent',
      borderRadius: 0,
      color: colors.text,
      textAlignVertical: 'top',
      includeFontPadding: false,
      ...(Platform.OS === 'android' ? { borderWidth: 0 } : {}),
    },
    composerSendWrap: {
      marginBottom: 2,
    },
    sendButton: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: colors.primary,
      justifyContent: 'center',
      alignItems: 'center',
    },
    sendButtonIdle: {
      backgroundColor: colors.border,
    },
    modalOverlay: {
      flex: 1,
      backgroundColor: 'rgba(0, 0, 0, 0.5)',
      justifyContent: 'center',
      alignItems: 'center',
    },
    modalContent: {
      backgroundColor: colors.card,
      borderRadius: 12,
      padding: 20,
      width: '80%',
      maxHeight: '80%',
    },
    modalTitle: {
      fontSize: 18,
      fontWeight: '600',
      color: colors.text,
      marginBottom: 16,
    },
    optionItem: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 12,
      paddingHorizontal: 16,
      borderRadius: 8,
      marginBottom: 8,
      backgroundColor: colors.surface,
    },
    selectedOption: {
      backgroundColor: colors.primary + '20',
    },
    optionText: {
      fontSize: 14,
      color: colors.text,
      marginLeft: 12,
    },
    typingIndicator: {
      paddingHorizontal: 16,
      paddingVertical: 4,
    },
    typingText: {
      fontSize: 13,
      fontStyle: 'italic',
      color: colors.textSecondary,
    },
    createButton: {
      backgroundColor: '#007AFF',
      borderRadius: 8,
      paddingVertical: 12,
      alignItems: 'center',
      marginTop: 16,
    },
    createButtonText: {
      color: '#fff',
      fontSize: 16,
      fontWeight: '600',
    },
    mentionResultsContainer: {
      backgroundColor: colors.card,
      borderTopWidth: 1,
      borderTopColor: colors.border,
      maxHeight: 200,
    },
    mentionItem: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    mentionAvatar: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: colors.surface,
      justifyContent: 'center',
      alignItems: 'center',
      marginRight: 12,
    },
    mentionName: {
      fontSize: 16,
      fontWeight: '600',
      color: colors.text,
      marginBottom: 2,
    },
    mentionEmail: {
      fontSize: 12,
      color: colors.textSecondary,
    },
    menuActionContainer: {
      justifyContent: 'center',
      alignItems: 'center',
      width: 80,
      height: '100%',
    },
    menuActionButton: {
      backgroundColor: '#666',
      justifyContent: 'center',
      alignItems: 'center',
      width: 80,
      height: '100%',
      paddingHorizontal: 12,
      flexDirection: 'row',
      gap: 4,
    },
    menuActionText: {
      color: '#fff',
      fontSize: 14,
      fontWeight: '600',
    },
    chatMenuModal: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      backgroundColor: 'rgba(0, 0, 0, 0.5)',
    },
    chatMenuContent: {
      backgroundColor: colors.card || '#fff',
      borderRadius: 12,
      padding: 8,
      minWidth: 200,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.25,
      shadowRadius: 4,
      elevation: 5,
    },
    chatMenuItem: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 12,
      paddingHorizontal: 16,
      borderRadius: 8,
    },
    chatMenuItemText: {
      fontSize: 16,
      color: colors.text || '#000',
      marginLeft: 12,
    },
    chatMenuItemDanger: {
      color: '#FF3B30',
    },
    popoverOverlay: anchoredPopoverOverlayStyle(isDark),
    popoverCard: anchoredPopoverCardStyle(colors, isDark),
    popoverItem: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 14,
      paddingHorizontal: 16,
    },
    popoverItemBorder: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    popoverItemIcon: { marginRight: 12 },
    popoverItemText: { fontSize: 16, color: colors.text, flex: 1 },
    attachChipRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      paddingHorizontal: 12,
      paddingTop: 8,
      paddingBottom: 4,
    },
    attachChip: {
      flexDirection: 'row',
      alignItems: 'center',
      maxWidth: '100%',
      borderRadius: 10,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      backgroundColor: colors.card,
      paddingHorizontal: 10,
      paddingVertical: 8,
      gap: 6,
    },
    attachChipText: {
      flexShrink: 1,
      fontSize: 13,
      color: colors.text,
      maxWidth: 180,
    },
    messageAttachment: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginBottom: 6,
      paddingVertical: 4,
    },
    messageAttachmentText: {
      fontSize: 14,
      textDecorationLine: 'underline',
      flexShrink: 1,
    },
    composerAttachBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      marginBottom: 2,
      justifyContent: 'center',
      alignItems: 'center',
    },
  }), [colors, insets, isDark]);

  const canSendMessage =
    !sendingMessage &&
    !connectivitySendDisabled &&
    !selectedChat?.invite_pending &&
    (!!newMessage.trim() || attachedFiles.length > 0) &&
    !(attachedFiles.length > 0 && attachmentsBlockingSend);

  const renderMessageItem = ({ item }: { item: ChatMessage }) => {
    const isOwnMessage =
      currentUserIdRef.current != null && item.sender_id != null
        ? String(item.sender_id) === String(currentUserIdRef.current)
        : item.is_own_message;
    const preview = (item.content || '').trim().substring(0, 80);
    const msgLabel = item.is_deleted
      ? 'Deleted message'
      : isOwnMessage
      ? `Your message${preview ? `: ${preview}${preview.length >= 80 ? '…' : ''}` : ''}`
      : `Message from ${item.sender?.username || 'unknown'}${preview ? `: ${preview}${preview.length >= 80 ? '…' : ''}` : ''}`;
    const atts = item.is_deleted ? [] : item.attachments || [];
    const onLongPress = secureActions.childLongPress(item);
    const selecting = secureActions.selectionMode;
    const editingThis = secureActions.editingId === Number(item.id);
    if (item.is_deleted) {
      const tombstone = (
        <View
          style={[dynamicStyles.messageItem, isOwnMessage ? dynamicStyles.myMessage : dynamicStyles.otherMessage]}
          role="listitem"
          accessibilityLabel="Deleted message"
        >
          <ChatMessageStatusLabel
            own={isOwnMessage}
            deleted
            time={formatMessageTime(item.created_at)}
            color={colors.textSecondary || '#666'}
          />
        </View>
      );
      return tombstone;
    }
    const row = (
      <View
        style={[dynamicStyles.messageItem, isOwnMessage ? dynamicStyles.myMessage : dynamicStyles.otherMessage]}
        role="listitem"
        accessibilityLabel={msgLabel}
      >
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', maxWidth: '82%', gap: 8 }}>
          {!isOwnMessage && item.sender ? (
            <UserAvatar person={item.sender} size={28} />
          ) : null}
        <View style={{ maxWidth: '100%', flexShrink: 1 }}>
          {!isOwnMessage && item.sender && (
            <Text style={dynamicStyles.senderName}>
              {getReachParticipantDisplayName(item.sender) || item.sender.username}
            </Text>
          )}
          <View
            style={[
              dynamicStyles.messageBubble,
              isOwnMessage ? dynamicStyles.myMessageBubble : dynamicStyles.otherMessageBubble,
            ]}
          >
            {item.is_forwarded ? <ForwardedLabel own={isOwnMessage} /> : null}
            {item.reply_to ? (
              <MessageQuote reply={item.reply_to} own={isOwnMessage} {...secureActions.quoteProps(item)} />
            ) : null}
            {atts.map((att) => (
              <TouchableOpacity
                key={`${item.id}-${att.file_id}`}
                style={dynamicStyles.messageAttachment}
                disabled={selecting}
                onLongPress={onLongPress}
                delayLongPress={400}
                onPress={() => {
                  setViewerFileId(att.file_id);
                  setViewerFileName(att.name);
                }}
              >
                <Ionicons
                  name="document-attach-outline"
                  size={16}
                  color={chatLinkColor(isOwnMessage, !!colors.isDark)}
                />
                <Text
                  style={[
                    dynamicStyles.messageAttachmentText,
                    { color: chatLinkColor(isOwnMessage, !!colors.isDark) },
                  ]}
                  numberOfLines={2}
                >
                  {att.name}
                </Text>
              </TouchableOpacity>
            ))}
            {editingThis ? (
              <View>
                <TextInput
                  value={secureActions.editingContent}
                  onChangeText={secureActions.setEditingContent}
                  multiline
                  autoFocus
                  style={[
                    dynamicStyles.messageText,
                    isOwnMessage ? dynamicStyles.myMessageText : dynamicStyles.otherMessageText,
                    { minWidth: 160, padding: 0 },
                  ]}
                />
                <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 12, marginTop: 6 }}>
                  <TouchableOpacity onPress={secureActions.cancelEdit}>
                    <Text style={{ color: isOwnMessage ? '#fff' : colors.primary, fontSize: 13 }}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => void secureActions.saveEdit()}>
                    <Text style={{ color: isOwnMessage ? '#fff' : colors.primary, fontSize: 13, fontWeight: '600' }}>Save</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : !!item.content && (
              <ChatLinkedText
                text={item.content}
                own={isOwnMessage}
                style={[
                  dynamicStyles.messageText,
                  isOwnMessage ? dynamicStyles.myMessageText : dynamicStyles.otherMessageText,
                ]}
                linksDisabled={selecting}
                onLongPress={secureActions.enabled ? onLongPress : () => {
                  if (!item.id || item.id < 1) return;
                  if (!isHomeAppVisible('tasks')) return;
                  router.push(
                    `/tasks/create?title=${encodeURIComponent(item.content.replace(/\s+/g, ' ').trim().slice(0, 80))}&source_type=chat_message&source_id=${item.id}` as any,
                  );
                }}
              />
            )}
            {isOwnMessage ? (
              <TouchableOpacity
                style={dynamicStyles.receiptMetaRow}
                onPress={() => setReceiptSheetMessageId(item.id)}
                onLongPress={onLongPress}
                delayLongPress={400}
                disabled={selecting}
                accessibilityRole="button"
                accessibilityLabel={
                  item.receipt_status === 'read'
                    ? 'Read. Show who read this message'
                    : item.receipt_status === 'delivered'
                      ? 'Delivered. Show delivery details'
                      : 'Sent. Show delivery details'
                }
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text
                  style={[
                    dynamicStyles.messageTime,
                    dynamicStyles.myMessageTime,
                    { marginTop: 0 },
                  ]}
                >
                  {formatMessageTime(item.created_at)}
                </Text>
                <ChatReceiptTicks status={item.receipt_status} />
                {item.receipt_counts &&
                item.receipt_counts.total > 1 &&
                item.receipt_counts.read > 0 &&
                item.receipt_status !== 'read' ? (
                  <Text style={[dynamicStyles.receiptSummary, dynamicStyles.myMessageTime]}>
                    Seen by {item.receipt_counts.read}
                  </Text>
                ) : null}
              </TouchableOpacity>
            ) : (
              <Text
                style={[
                  dynamicStyles.messageTime,
                  dynamicStyles.otherMessageTime,
                ]}
              >
                {formatMessageTime(item.created_at)}
              </Text>
            )}
          </View>
          {item.is_edited ? (
            <ChatMessageStatusLabel own={isOwnMessage} edited color={colors.textSecondary || '#666'} />
          ) : null}
        </View>
        </View>
      </View>
    );
    if (!secureActions.enabled) return row;
    return <SwipeableMessageRow {...secureActions.rowProps(item, msgLabel)}>{row}</SwipeableMessageRow>;
  };

  const renderStagedAttachments = () =>
    attachedFiles.length === 0 ? null : (
      <View style={dynamicStyles.attachChipRow}>
        {attachedFiles.map((att) => (
          <View key={att.id} style={dynamicStyles.attachChip}>
            {att.status === 'uploading' ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <Ionicons
                name={att.status === 'failed' ? 'alert-circle-outline' : 'document-outline'}
                size={16}
                color={att.status === 'failed' ? '#FF3B30' : colors.text}
              />
            )}
            <Text style={dynamicStyles.attachChipText} numberOfLines={2}>
              {att.name}
              {att.status === 'failed'
                ? ` · ${att.error || 'failed'}`
                : att.status === 'uploading'
                  ? ' · uploading'
                  : ''}
            </Text>
            {att.status === 'failed' && att.uri ? (
              <TouchableOpacity
                onPress={() => {
                  setAttachedFiles((prev) => prev.filter((a) => a.id !== att.id));
                  void uploadPickedFile({ uri: att.uri!, name: att.name, mimeType: att.mimeType });
                }}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityRole="button"
                accessibilityLabel={`Retry ${att.name}`}
              >
                <Text style={{ color: colors.primary, fontSize: 13, fontWeight: '700' }}>Retry</Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity
              onPress={() => setAttachedFiles((prev) => prev.filter((a) => a.id !== att.id))}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Ionicons name="close-circle" size={18} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>
        ))}
      </View>
    );

  const renderComposer = () => secureActions.selectionMode ? (
    <MessageSelectionBar {...secureActions.selectionBarProps} />
  ) : (
    <>
      <ReplyComposerBar {...secureActions.replyBarProps} />
      {renderStagedAttachments()}
      <View
        ref={inputContainerRef}
        style={[
          dynamicStyles.inputContainer,
          { zIndex: 10 },
          keyboardTop != null && {
            marginBottom: Math.max(0, Dimensions.get('window').height - insets.bottom - keyboardTop),
          },
        ]}
      >
        <View style={dynamicStyles.composerBox}>
        {!isNewChat && selectedChat && !selectedChat.invite_pending ? (
          <TouchableOpacity
            style={dynamicStyles.composerAttachBtn}
            onPress={() => setShowAttachMenu(true)}
            accessibilityRole="button"
            accessibilityLabel="Attach files"
            hitSlop={4}
            disabled={sendingMessage || connectivitySendDisabled}
          >
            <Ionicons name="attach" size={22} color={colors.textSecondary} />
          </TouchableOpacity>
        ) : (
          <View style={{ width: 8 }} />
        )}
        <ChatComposerInput
          ref={messageInputRef}
          shellStyle={dynamicStyles.messageInputShell}
          inputStyle={dynamicStyles.messageInput}
          placeholder={
            isNewChat
              ? 'Type @ to search for a user or workspace...'
              : selectedChat?.invite_pending
                ? 'Invite pending — messaging disabled'
                : 'Type a message...'
          }
          placeholderTextColor={colors.textSecondary}
          value={newMessage}
          onChangeText={handleTyping}
          editable={!connectivitySendDisabled && !selectedChat?.invite_pending}
          returnKeyType="default"
          maxLength={4000}
        />
        <View style={dynamicStyles.composerSendWrap}>
          <TouchableOpacity
            style={[dynamicStyles.sendButton, !canSendMessage && !sendingMessage && dynamicStyles.sendButtonIdle]}
            onPress={handleSendMessage}
            disabled={!canSendMessage && !selectedRecipient}
            hitSlop={4}
            accessibilityRole="button"
            accessibilityLabel="Send message"
          >
            {sendingMessage ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <Ionicons name="arrow-up" size={20} color={canSendMessage ? '#fff' : colors.textSecondary} />
            )}
          </TouchableOpacity>
        </View>
        </View>
      </View>
    </>
  );

  const inviteBannerCopy =
    (selectedChat?.invite_notify_in_app ? senderInviteBannerText(selectedChat) : null) ||
    inviteSenderBanner;
  const renderInviteSenderBanner = () => {
    if (!inviteBannerCopy) return null;
    const dismissable = !selectedChat?.invite_notify_in_app;
    return (
      <View
        style={{
          backgroundColor: isDark ? '#082F49' : '#E0F2FE',
          borderBottomWidth: 1,
          borderBottomColor: isDark ? '#075985' : '#7DD3FC',
          paddingHorizontal: 12,
          paddingVertical: 10,
          flexDirection: 'row',
          alignItems: 'flex-start',
          gap: 8,
        }}
      >
        <Text
          style={{
            flex: 1,
            fontSize: 13,
            color: isDark ? '#E0F2FE' : '#0C4A6E',
            lineHeight: 18,
          }}
        >
          {inviteBannerCopy}
        </Text>
        {dismissable ? (
          <TouchableOpacity
            onPress={() => setInviteSenderBanner(null)}
            hitSlop={8}
            accessibilityLabel="Dismiss"
          >
            <Ionicons name="close" size={18} color={isDark ? '#7DD3FC' : '#0369A1'} />
          </TouchableOpacity>
        ) : null}
      </View>
    );
  };

  if (isNewChat && !canStartChat) {
    return (
      <SafeAreaView style={dynamicStyles.container} edges={['top', 'bottom']}>
        <View style={dynamicStyles.header}>
          <AppBackButton onPress={() => {
            setIsNewChat(false);
            setSelectedRecipient(null);
            setNewMessage('');
            setAttachedFiles([]);
          }} />
          <AppHeaderTitle>New chat</AppHeaderTitle>
        </View>
        <View style={{ padding: 16 }}>
          <PlanUpgradeNotice feature="feature_secure_messaging" label="Starting new chats" />
        </View>
      </SafeAreaView>
    );
  }

  if (isNewChat || selectedChat) {
    return (
      <SafeAreaView style={dynamicStyles.container} edges={['top', 'bottom']}>
        <View style={dynamicStyles.header}>
          <AppBackButton onPress={() => {
            if (secureActions.selectionMode) {
              secureActions.clearSelection();
              return;
            }
            if (selectedChat || isNewChat) {
              // If in a chat, go back to chat list
              messagesLoadSeqRef.current += 1;
              initialPinRef.current = false;
              setMessagesListVisible(true);
              setSelectedChat(null);
              setIsNewChat(false);
              setSelectedRecipient(null);
              setNewMessage('');
              setAttachedFiles([]);
              setReceiptSheetMessageId(null);
            } else {
              // If on chat list, go back to previous screen
              router.back();
            }
          }} />
          {!isNewChat && selectedChat && selectedChat.participants !== undefined ? (
            <TouchableOpacity
              style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 }}
              onPress={() => {
                router.push({
                  pathname: '/user-chat/participants',
                  params: {
                    chatId: selectedChat.id.toString(),
                  },
                });
              }}
              activeOpacity={0.7}
            >
              <UserAvatar person={chatAvatarPerson(selectedChat, userProfile?.id)} size={32} />
              <View style={{ flex: 1, minWidth: 0 }}>
              <AppHeaderTitle fill={false} shrink={false}>
                {truncateAppHeaderTitle(selectedChat?.display_name || selectedChat?.title || '')}
              </AppHeaderTitle>
              <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'nowrap', gap: 8, marginTop: 2 }}>
                {selectedChat.participants.length > 0 ? (
                <View
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 3, flexShrink: 0 }}
                  accessible
                  accessibilityLabel={`${selectedChat.participants.length} participant${selectedChat.participants.length !== 1 ? 's' : ''}`}
                >
                  <Ionicons name="person-outline" size={13} color={colors.textSecondary} />
                  <Text style={dynamicStyles.headerSubtitle}>
                    {selectedChat.participants.length}
                  </Text>
                </View>
                ) : null}
                {isConnected && otherUserOnline && (
                  <View
                    accessibilityLabel="Online"
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 4,
                      backgroundColor: '#22C55E',
                      flexShrink: 0,
                    }}
                  />
                )}
                {(selectedChat.type === 'user_direct' || selectedChat.type === 'direct') ? (
                  <ClientsButton itemType="user_chat" itemId={selectedChat.id} compact allowCreate />
                ) : null}
              </View>
              </View>
            </TouchableOpacity>
          ) : (
              <View style={{ flex: 1, minWidth: 0, alignItems: 'flex-start', justifyContent: 'center' }}>
              <AppHeaderTitle fill={false} shrink={false}>
                {isNewChat
                  ? 'New Message'
                  : truncateAppHeaderTitle(selectedChat?.display_name || selectedChat?.title || '')}
              </AppHeaderTitle>
              {!isNewChat && selectedChat && (selectedChat.type === 'user_direct' || selectedChat.type === 'direct') ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 2 }}>
                  <ClientsButton itemType="user_chat" itemId={selectedChat.id} compact allowCreate />
                </View>
              ) : null}
              {selectedChat?.invite_pending && (
                <Text style={{ fontSize: 11, color: '#B45309', marginTop: 2 }}>
                  {selectedChat.invite_notify_in_app
                    ? 'Invite pending · no email sent · notified in app'
                    : 'Invite pending · messaging disabled'}
                </Text>
              )}
              {isNewChat && selectedRecipient && (
                <Text style={{ fontSize: 12, color: colors.textSecondary, marginTop: 2 }}>
                  {selectedRecipient.type === 'user' ? selectedRecipient.data.username : selectedRecipient.data.name}
                </Text>
              )}
            </View>
          )}
          {!isNewChat && selectedChat && (
            <View style={dynamicStyles.headerActions}>
              <TouchableOpacity 
                onPress={() => {
                  setRefreshing(true);
                  loadMessages(selectedChat.id).finally(() => setRefreshing(false));
                }}
                style={dynamicStyles.newChatButton}
                disabled={refreshing}
              >
                <AppHeaderIcon name="refresh" color={refreshing ? '#999' : '#007AFF'} />
              </TouchableOpacity>
              <TouchableOpacity
                ref={chatMoreButtonRef}
                onPress={handleOpenChatMenu}
                style={dynamicStyles.newChatButton}
                accessibilityLabel="More options"
                accessibilityRole="button"
              >
                <AppHeaderIcon name="ellipsis-horizontal-circle" color="#007AFF" />
              </TouchableOpacity>
            </View>
          )}
          {isNewChat && <View style={{ width: APP_BACK_BUTTON_SLOT }} />}
        </View>
        {renderInviteSenderBanner()}

        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={undefined}
          enabled={Platform.OS === 'ios'}
          keyboardVerticalOffset={0}
        >
        <View style={{ flex: 1 }}>
          {isNewChat ? (
            <View style={dynamicStyles.emptyContainer}>
              <Ionicons name="chatbubbles-outline" size={64} color={colors.textSecondary} />
              <Text style={dynamicStyles.emptyText}>
                {selectedRecipient 
                  ? (selectedRecipient.type === 'user'
                      ? (selectedRecipient.data.first_name || selectedRecipient.data.username || 'User')
                      : selectedRecipient.data.name)
                  : 'Type @ to find teammates or workspaces to message privately'}
              </Text>
            </View>
          ) : messagesLoading && messages.length === 0 ? (
            <View style={dynamicStyles.emptyContainer}>
              <ActivityIndicator size="large" color="#007AFF" />
            </View>
          ) : (
            <MessageListGestureRoot enabled>
            <SectionList
              ref={messagesListRef}
              sections={messageSections}
              accessibilityRole="list"
              accessibilityLabel="Chat messages"
              renderItem={renderMessageItem}
              extraData={secureActions.listExtraData}
              {...secureActions.listProps}
              ListHeaderComponent={
                secureActions.hasMore || secureActions.loadingOlder ? (
                  <OlderMessagesHeader visible={secureActions.hasMore} loading={secureActions.loadingOlder} onPress={secureActions.loadOlder} />
                ) : null
              }
              keyExtractor={(item) => item.id.toString()}
              renderSectionHeader={({ section: { title } }) => (
                <View style={dynamicStyles.messageDateSectionHeader}>
                  <Text style={dynamicStyles.messageDateSectionHeaderText}>{title}</Text>
                </View>
              )}
              onScrollToIndexFailed={(info) => {
                if (secureActions.onScrollToIndexFailed(info)) return;
                setTimeout(() => autoScrollToBottom(false), 400);
              }}
              stickySectionHeadersEnabled={false}
              style={[dynamicStyles.messagesList, { opacity: messagesListVisible ? 1 : 0 }]}
              contentContainerStyle={{ paddingBottom: 16 }}
              refreshControl={
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={() => {
                    if (secureActions.hasMore || secureActions.loadingOlder) secureActions.loadOlder();
                    else if (selectedChat) loadMessages(selectedChat.id);
                  }}
                />
              }
              onContentSizeChange={() => autoScrollToBottom(false)}
              onLayout={() => autoScrollToBottom(false)}
            />
            </MessageListGestureRoot>
          )}
          
          {/* Typing Indicator */}
          {!isNewChat && Object.keys(typingUsers).length > 0 && (
            <View style={dynamicStyles.typingIndicator}>
              <Text style={dynamicStyles.typingText}>
                {Object.values(typingUsers).join(', ')} {Object.keys(typingUsers).length === 1 ? 'is' : 'are'} typing...
              </Text>
            </View>
          )}
        </View>

        {/* Mention Results - Show above input */}
        {showMentionResults && mentionResults.length > 0 && (
          <View style={dynamicStyles.mentionResultsContainer}>
            <FlatList
              data={mentionResults}
              keyExtractor={(item, index) => `${item.type}-${item.data.id}-${index}`}
              renderItem={({ item }) => (
                <TouchableOpacity
                  style={dynamicStyles.mentionItem}
                  onPress={() => handleSelectRecipient(item)}
                >
                  {item.type === 'user' ? (
                    <UserAvatar person={item.data} size={40} style={{ marginRight: 12 }} />
                  ) : (
                    <View style={dynamicStyles.mentionAvatar}>
                      <Ionicons name="people" size={20} color="#007AFF" />
                    </View>
                  )}
                  <View style={{ flex: 1 }}>
                    <Text style={dynamicStyles.mentionName}>
                      {item.type === 'user'
                        ? (getReachParticipantDisplayName(item.data) || item.data.username)
                        : item.data.name}
                    </Text>
                    {item.type === 'user' && item.data.email && (
                      <Text style={dynamicStyles.mentionEmail}>{item.data.email}</Text>
                    )}
                  </View>
                </TouchableOpacity>
              )}
              style={{ maxHeight: 200 }}
            />
          </View>
        )}

        <ChatConnectivityBanner
          visible={offlineBannerVisible}
          text={bannerText}
          tintColor={colors.tint ?? colors.primary ?? '#007AFF'}
          textColor={colors.text}
          borderColor={colors.border}
          style={dynamicStyles.connectivityBanner}
          textStyle={dynamicStyles.connectivityBannerText}
        />

        {renderComposer()}
        </KeyboardAvoidingView>


        <ActionMenuModal {...secureActions.menuProps} />
        <ForwardPickerSheet {...secureActions.pickerProps} />
        <ActionMenuModal
          visible={showAttachMenu}
          title="Attach"
          items={attachMenuItems}
          onClose={() => setShowAttachMenu(false)}
        />
        <GrabDocsAttachPicker
          visible={showGrabDocsPicker}
          onClose={() => setShowGrabDocsPicker(false)}
          onAddFiles={addLibraryAttachments}
        />
        {viewerFileId != null ? (
          <GeneralFileViewerModal
            visible
            fileId={viewerFileId}
            title={viewerFileName}
            onClose={() => {
              setViewerFileId(null);
              setViewerFileName(undefined);
            }}
          />
        ) : null}

        <Modal
          visible={chatMenuVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setChatMenuVisible(false)}
        >
          <TouchableWithoutFeedback onPress={() => setChatMenuVisible(false)}>
            <View style={dynamicStyles.popoverOverlay}>
              <View style={[dynamicStyles.popoverCard, { top: chatMenuAnchor.top, right: chatMenuAnchor.right }]}>
                <TouchableOpacity
                  style={[dynamicStyles.popoverItem, dynamicStyles.popoverItemBorder]}
                  onPress={() => {
                    setChatMenuVisible(false);
                    void setTheme(isDark ? 'light' : 'dark');
                  }}
                >
                  <Ionicons
                    name={isDark ? 'sunny-outline' : 'moon-outline'}
                    size={20}
                    color={colors.text}
                    style={dynamicStyles.popoverItemIcon}
                  />
                  <Text style={dynamicStyles.popoverItemText}>
                    {isDark ? 'Light Background' : 'Dark Background'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={dynamicStyles.popoverItem}
                  onPress={() => {
                    setChatMenuVisible(false);
                    void handleArchiveSelectedChat();
                  }}
                >
                  <Ionicons
                    name={
                      selectedChat?.is_archived || listMode === 'archived'
                        ? 'arrow-undo-outline'
                        : 'archive-outline'
                    }
                    size={20}
                    color={colors.text}
                    style={dynamicStyles.popoverItemIcon}
                  />
                  <Text style={dynamicStyles.popoverItemText}>
                    {selectedChat?.is_archived || listMode === 'archived' ? 'Unarchive' : 'Archive'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </TouchableWithoutFeedback>
        </Modal>
        <MessageReceiptsSheet
          visible={receiptSheetMessageId != null}
          chatId={selectedChat?.id ?? null}
          messageId={receiptSheetMessageId}
          refreshToken={receiptSheetRefreshToken}
          onClose={() => setReceiptSheetMessageId(null)}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={dynamicStyles.container} edges={['top']}>
      <View style={dynamicStyles.header}>
        <AppBackButton onPress={() => {
          if (listMode === 'archived') {
            setListMode('active');
            return;
          }
          router.back();
        }} />
        <AppHeaderTitle>{listMode === 'archived' ? 'Archived' : 'Messages'}</AppHeaderTitle>
        <View style={dynamicStyles.headerActions}>
          <TouchableOpacity 
            onPress={() => {
              setRefreshing(true);
              void loadChats(listMode);
            }}
            style={dynamicStyles.newChatButton}
            disabled={refreshing}
          >
            <AppHeaderIcon name="refresh" color={refreshing ? '#999' : '#007AFF'} />
          </TouchableOpacity>
          {listMode === 'active' ? (
            <>
              <TouchableOpacity
                onPress={() => setListMode('archived')}
                style={dynamicStyles.newChatButton}
                accessibilityLabel="Archived conversations"
              >
                <AppHeaderIcon name="archive-outline" color="#007AFF" />
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setShowInviteModal(true)} style={dynamicStyles.newChatButton}>
                <AppHeaderIcon name="person-add-outline" color="#007AFF" />
              </TouchableOpacity>
              <TouchableOpacity onPress={handleNewChat} style={dynamicStyles.newChatButton}>
                <AppHeaderIcon name="add" color="#007AFF" />
              </TouchableOpacity>
            </>
          ) : null}
        </View>
      </View>
      {renderInviteSenderBanner()}

      <View style={dynamicStyles.searchContainer}>
        <View style={dynamicStyles.searchInputContainer}>
          <Ionicons name="search" size={20} color={colors.textSecondary} style={dynamicStyles.searchIcon} />
          <TextInput
            {...ANDROID_TEXT_INPUT_PROPS}
            style={dynamicStyles.searchInput}
            placeholder="Search conversations..."
            placeholderTextColor={colors.textSecondary}
            value={searchQuery}
            onChangeText={setSearchQuery}
            returnKeyType="search"
            onSubmitEditing={() => Keyboard.dismiss()}
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => setSearchQuery('')} style={dynamicStyles.searchIcon}>
              <Ionicons name="close-circle" size={20} color={colors.textSecondary} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {!listHydrated && chats.length === 0 ? (
        <View style={dynamicStyles.emptyContainer} />
      ) : loading ? (
        <View style={dynamicStyles.emptyContainer}>
          <ActivityIndicator size="large" color="#007AFF" />
        </View>
      ) : filteredChats.length === 0 ? (
        <View style={dynamicStyles.emptyContainer}>
          <Ionicons name="chatbubbles-outline" size={64} color={colors.textSecondary} />
          <Text style={dynamicStyles.emptyText}>
            {searchQuery
              ? 'No conversations found'
              : listMode === 'archived'
                ? 'No archived conversations'
                : 'No conversations yet\nStart a new chat to get started'}
          </Text>
        </View>
      ) : (
        <FlatList
          data={filteredChats}
          renderItem={({ item }) => (
            <Swipeable
              ref={(ref) => {
                if (ref) {
                  chatSwipeableRefs.current.set(item.id, ref);
                } else {
                  chatSwipeableRefs.current.delete(item.id);
                }
              }}
              renderRightActions={() => renderChatMenuAction(item.id)}
              onSwipeableWillOpen={() => {
                swipingChatId.current = item.id;
                // Close other swipeables when one opens
                chatSwipeableRefs.current.forEach((ref, id) => {
                  if (id !== item.id && ref) {
                    ref.close();
                  }
                });
              }}
              onSwipeableClose={() => {
                // Reset swipe flag immediately when closing
                if (swipingChatId.current === item.id) {
                  swipingChatId.current = null;
                }
              }}
              overshootRight={false}
              rightThreshold={40}
              friction={2}
              overshootFriction={8}
              containerStyle={{ backgroundColor: 'transparent' }}
            >
              <View style={{ backgroundColor: colors.card || '#fff', width: '100%' }}>
                <TouchableOpacity 
                  style={dynamicStyles.chatItem} 
                  activeOpacity={0.7}
                  onPress={() => {
                    // Don't open chat if we just swiped this specific chat
                    if (swipingChatId.current !== item.id) {
                      handleChatPress(item);
                    }
                  }}
                >
                  <UserAvatar
                    person={chatAvatarPerson(item, userProfile?.id)}
                    size={48}
                    style={{ marginRight: 12 }}
                  />
                  <View style={dynamicStyles.chatContent}>
                    <View style={dynamicStyles.chatItemHeader}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                        <Text style={dynamicStyles.chatTitle} numberOfLines={1}>
                          {item.display_name || item.title}
                        </Text>
                        {item.invite_pending && (
                          <Text style={{ marginLeft: 6, fontSize: 10, color: '#B45309' }}>Pending</Text>
                        )}
                        {favoriteChatIds.has(item.id) && (
                          <Ionicons name="star" size={16} color="#FFD700" style={{ marginLeft: 6 }} />
                        )}
                      </View>
                      <Text style={dynamicStyles.chatTime}>{formatChatTime(item.updated_at)}</Text>
                    </View>
                    <View style={dynamicStyles.chatFooter}>
                      <Text style={dynamicStyles.lastMessage} numberOfLines={2}>{item.last_message}</Text>
                      {userProfile?.id != null &&
                      item.last_message_sender_id != null &&
                      Number(item.last_message_sender_id) === Number(userProfile.id) ? (
                        <Text
                          style={[
                            dynamicStyles.receiptTick,
                            { color: colors.textSecondary, marginLeft: 6 },
                            item.last_message_receipt_status === 'read' && { color: '#0EA5E9', opacity: 1 },
                          ]}
                        >
                          {item.last_message_receipt_status === 'delivered' ||
                          item.last_message_receipt_status === 'read'
                            ? '✓✓'
                            : '✓'}
                        </Text>
                      ) : Number(item.unread_count || 0) > 0 ? (
                        <View style={dynamicStyles.unreadBadge}>
                          <Text style={dynamicStyles.unreadText}>{String(item.unread_count)}</Text>
                        </View>
                      ) : null}
                    </View>
                  </View>
                </TouchableOpacity>
              </View>
            </Swipeable>
          )}
          keyExtractor={(item) => item.id.toString()}
          style={dynamicStyles.chatsList}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void loadChats(listMode);
              }}
            />
          }
          onEndReached={() => {
            if (!searchQuery.trim() && hasMoreChats) {
              loadMoreChats();
            }
          }}
          onEndReachedThreshold={0.3}
          ListFooterComponent={
            isLoadingMoreChats ? (
              <ActivityIndicator
                size="small"
                color={colors.primary}
                style={{ marginVertical: 16 }}
              />
            ) : null
          }
        />
      )}

      {renderChatMenuModal()}

      <MessageReceiptsSheet
        visible={receiptSheetMessageId != null}
        chatId={null}
        messageId={receiptSheetMessageId}
        refreshToken={receiptSheetRefreshToken}
        onClose={() => setReceiptSheetMessageId(null)}
      />

      <Modal visible={showInviteModal} animationType="slide" transparent onRequestClose={() => setShowInviteModal(false)}>
        <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)' }}>
          <View style={{ flex: 1 }} />
          <View
            style={{
              backgroundColor: colors.background,
              borderTopLeftRadius: 16,
              borderTopRightRadius: 16,
              maxHeight: '85%',
              // Lift sheet above keyboard (same keyboardTop tracking as the chat composer).
              marginBottom:
                keyboardTop != null
                  ? Math.max(0, Dimensions.get('window').height - keyboardTop)
                  : 0,
              paddingBottom: keyboardTop != null ? 16 : Math.max(insets.bottom, 16),
            }}
          >
            <ScrollView
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ padding: 20, gap: 12 }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={{ flex: 1, fontSize: 18, fontWeight: '600', color: colors.text }}>Invite to Secure Messaging</Text>
                <TouchableOpacity
                  onPress={() => setShowInviteModal(false)}
                  accessibilityLabel="Close"
                  hitSlop={8}
                >
                  <Ionicons name="close" size={22} color={colors.text} />
                </TouchableOpacity>
              </View>
              <Text style={{ fontSize: 13, color: colors.textSecondary }}>
                Invite by email or SMS. Message content is never included.
              </Text>
              <TextInput
                {...ANDROID_TEXT_INPUT_PROPS}
                style={{ borderWidth: 1, borderColor: colors.textSecondary, borderRadius: 8, padding: 12, color: colors.text }}
                placeholder="Email"
                placeholderTextColor={colors.textSecondary}
                value={inviteEmail}
                onChangeText={setInviteEmail}
                keyboardType="email-address"
                autoCapitalize="none"
              />
              <PhoneNumberInput
                value={invitePhone}
                onChange={setInvitePhone}
                placeholder="Phone number"
              />
              {!!invitePhone.trim() && (
                <TouchableOpacity
                  onPress={() => setInviteSmsConsent((v) => !v)}
                  style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}
                >
                  <Ionicons
                    name={inviteSmsConsent ? 'checkbox' : 'square-outline'}
                    size={22}
                    color="#007AFF"
                  />
                  <Text style={{ flex: 1, fontSize: 12, color: colors.textSecondary }}>
                    I have permission to contact this number by SMS for a GrabDocs invite.
                  </Text>
                </TouchableOpacity>
              )}
              <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 12, marginTop: 8 }}>
                <TouchableOpacity onPress={() => setShowInviteModal(false)}>
                  <Text style={{ color: colors.textSecondary, fontSize: 16 }}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={handleInviteSubmit} disabled={inviteSubmitting}>
                  <Text style={{ color: '#007AFF', fontSize: 16, fontWeight: '600' }}>
                    {inviteSubmitting ? 'Sending…' : 'Send invite'}
                  </Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

    </SafeAreaView>
  );
}

export default function UserChatRoute() {
  return (
    <PlanAppGate webKey="chat" title="Secure Messaging">
      <UserChatScreen />
    </PlanAppGate>
  );
}

