import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import { usePathname, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { auth, db } from '../config/firebase';
import { useAuth } from '../context/AuthContext';
import { useRole } from '../context/RoleContext';
import { useTheme } from '../context/ThemeContext';
import {
  getActiveAppLocale,
  markNotificationPromptDismissed,
  NOTIFICATION_PRE_PERMISSION_COPY,
  playNotificationChime,
  registerForPushNotificationsAsync,
  requestSystemNotificationPermissionAndSaveToken,
  setNotificationPrePromptDialogHandler,
  triggerBrowserDesktopNotification,
} from '../services/notificationService';
import { handleSafeClose } from '../utils/navigation';
import { getPublicDisplayName } from '../utils/privacy';
import { safeOnSnapshot } from '../utils/safeFirestore';
import { openWhatsAppContact } from '../utils/whatsapp';

interface GlobalHeaderProps {
  showBack?: boolean;
  onBackPress?: () => void;
  title?: string;
  greeting?: string;
}

export interface InAppNotificationAction {
  id: 'view_agenda' | 'offer_slot' | 'view_wallet' | 'view_bookings' | 'contact_client' | 'rate_booking' | 'view_review';
  label: string;
}

export interface InAppNotificationItem {
  id: string;
  recipientId: string;
  userId: string;
  senderId?: string;
  title: string;
  body: string;
  type:
    | 'NEW_BOOKING'
    | 'BOOKING_CONFIRMED'
    | 'BOOKING_RESCHEDULED'
    | 'BOOKING_CANCELLED_LATE'
    | 'BOOKING_CANCELLED_ON_TIME'
    | 'BOOKING_COMPLETED_REVIEW'
    | 'SELLER_SLOT_PROPOSAL'
    | 'NEW_REVIEW'
    | 'MARKET_REVIEW'
    | 'SERVICE_REVIEW'
    | 'booking'
    | 'booking_created'
    | 'booking_rescheduled'
    | 'booking_cancelled_late'
    | 'booking_cancelled_on_time'
    | 'seller_slot_proposal'
    | 'order'
    | 'review';
  bookingId?: string;
  orderId?: string;
  productId?: string;
  reviewId?: string;
  referenceId: string;
  clientId?: string;
  clientName?: string;
  serviceTitle?: string;
  amount?: number;
  suggestedActions?: InAppNotificationAction[];
  read: boolean;
  createdAtMs: number;
  timeLabel: string;
  icon: string;
}

// Registro global en memoria para evitar disparar Toasts/Notificaciones duplicadas entre pestañas
const initializedUsers = new Set<string>();
const announcedNotificationIds = new Set<string>();

const formatRelativeTime = (createdAt: any): { ms: number; label: string } => {
  let ms = 0;
  if (createdAt?.toMillis && typeof createdAt.toMillis === 'function') {
    ms = createdAt.toMillis();
  } else if (typeof createdAt?.seconds === 'number') {
    ms = createdAt.seconds * 1000;
  } else if (typeof createdAt === 'number') {
    ms = createdAt;
  } else if (typeof createdAt === 'string') {
    const parsed = Date.parse(createdAt);
    if (!Number.isNaN(parsed)) ms = parsed;
  }

  if (!ms) {
    return { ms: Date.now(), label: 'Ahora' };
  }

  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return { ms, label: 'Ahora' };
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return { ms, label: `Hace ${diffMin} min` };
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return { ms, label: `Hace ${diffHours} h` };
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return { ms, label: 'Ayer' };
  return { ms, label: `Hace ${diffDays} días` };
};

const getNotificationIcon = (
  type: InAppNotificationItem['type'],
  title: string
): string => {
  if (
    type === 'review' ||
    type === 'NEW_REVIEW' ||
    type === 'MARKET_REVIEW' ||
    type === 'SERVICE_REVIEW' ||
    type === 'BOOKING_COMPLETED_REVIEW'
  ) {
    return 'star';
  }
  if (type === 'BOOKING_CANCELLED_LATE' || type === 'booking_cancelled_late') {
    return 'account-balance-wallet';
  }
  if (type === 'BOOKING_CANCELLED_ON_TIME' || type === 'booking_cancelled_on_time') {
    return 'event-busy';
  }
  if (
    type === 'BOOKING_RESCHEDULED' ||
    type === 'booking_rescheduled' ||
    type === 'SELLER_SLOT_PROPOSAL' ||
    type === 'seller_slot_proposal'
  ) {
    return 'update';
  }
  if (type === 'NEW_BOOKING' || type === 'BOOKING_CONFIRMED' || type === 'booking_created') return 'event-available';
  if (type === 'order') {
    return title.toLowerCase().includes('camino') ||
      title.toLowerCase().includes('envío') ||
      title.toLowerCase().includes('despach')
      ? 'local-shipping'
      : 'shopping-bag';
  }
  if (title.toLowerCase().includes('cancel')) return 'event-busy';
  if (title.toLowerCase().includes('reprogram')) return 'update';
  return 'event-available';
};

export const GlobalHeader: React.FC<GlobalHeaderProps> = ({
  showBack = false,
  onBackPress,
  title,
  greeting,
}) => {
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { activeMode, profileImage } = useRole();
  const { colors } = useTheme();
  const { user, userData } = useAuth();
  const safeTopPadding = Math.max(insets.top, Platform.OS === 'web' ? 12 : 24) + 8;

  const [isNotifModalVisible, setNotifModalVisible] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isMarkingAllRead, setIsMarkingAllRead] = useState(false);
  const autoMarkedNotifIdsRef = useRef<Set<string>>(new Set());
  const [notifications, setNotifications] = useState<InAppNotificationItem[]>(
    []
  );
  const [activeToast, setActiveToast] = useState<InAppNotificationItem | null>(
    null
  );
  const [prePromptModal, setPrePromptModal] = useState<{
    title: string;
    message: string;
    confirmText: string;
    cancelText: string;
    onConfirm: () => Promise<void>;
    onDismiss?: () => Promise<void>;
  } | null>(null);
  const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    // Sincronización silenciosa del push token solo si el permiso ya fue concedido (`granted`).
    // No se dispara ningún modal/banner de permisos al navegar entre pantallas o módulos;
    // la activación manual queda en Perfil / Configuración.
    const uid = auth.currentUser?.uid || user?.uid;
    if (uid) {
      const locale = getActiveAppLocale(userData?.country);
      registerForPushNotificationsAsync(uid, locale, {
        allowInteractivePrompt: false,
      }).catch(() => {});
    }
    return () => {
      setNotificationPrePromptDialogHandler(null);
    };
  }, [user?.uid, userData?.country]);

  const showFloatingToast = (notifItem: InAppNotificationItem) => {
    if (toastTimeoutRef.current) {
      clearTimeout(toastTimeoutRef.current);
    }
    setActiveToast(notifItem);
    toastTimeoutRef.current = setTimeout(() => {
      setActiveToast(null);
    }, 5500);
  };

  useEffect(() => {
    return () => {
      if (toastTimeoutRef.current) {
        clearTimeout(toastTimeoutRef.current);
      }
    };
  }, []);

  // Listener en tiempo real sobre `notifications` filtrado por `recipientId == uid` y `userId == uid`
  useEffect(() => {
    const uid = user?.uid || auth.currentUser?.uid;
    if (!uid) {
      setNotifications([]);
      setUnreadCount(0);
      return;
    }

    let byRecipientMap: Record<string, InAppNotificationItem> = {};
    let byUserMap: Record<string, InAppNotificationItem> = {};
    let unreadRecipientIds: Set<string> = new Set();
    let unreadUserIds: Set<string> = new Set();

    const recomputeUnreadBadge = (mergedList: InAppNotificationItem[]) => {
      const unionIds = new Set<string>([...unreadRecipientIds, ...unreadUserIds]);
      mergedList.forEach((n) => {
        if (!n.read) unionIds.add(n.id);
      });
      // Excluir cualquiera que ya figure leída en la lista sincronizada
      mergedList.forEach((n) => {
        if (n.read) unionIds.delete(n.id);
      });
      setUnreadCount(unionIds.size);
    };

    const parseNotifDoc = (docSnap: any): InAppNotificationItem => {
      const data = docSnap.data() || {};
      const rawType = String(data?.type || 'booking');
      const allowedTypes: InAppNotificationItem['type'][] = [
        'NEW_BOOKING',
        'BOOKING_CONFIRMED',
        'BOOKING_RESCHEDULED',
        'BOOKING_CANCELLED_LATE',
        'BOOKING_CANCELLED_ON_TIME',
        'BOOKING_COMPLETED_REVIEW',
        'SELLER_SLOT_PROPOSAL',
        'NEW_REVIEW',
        'MARKET_REVIEW',
        'SERVICE_REVIEW',
        'booking',
        'booking_created',
        'booking_rescheduled',
        'booking_cancelled_late',
        'booking_cancelled_on_time',
        'seller_slot_proposal',
        'order',
        'review',
      ];
      const resolvedType = (
        allowedTypes.includes(rawType as any) ? rawType : 'booking'
      ) as InAppNotificationItem['type'];
      const resolvedTitle = String(data?.title || 'Notificación Noon').trim();
      const resolvedBody = String(data?.body || data?.message || '').trim();
      const { ms, label } = formatRelativeTime(data?.createdAt);
      const isRead = Boolean(data?.read === true);

      return {
        id: docSnap.id,
        recipientId: String(data?.recipientId || data?.userId || uid),
        userId: String(data?.userId || data?.recipientId || uid),
        senderId: data?.senderId ? String(data.senderId) : undefined,
        title: resolvedTitle,
        body: resolvedBody,
        type: resolvedType,
        bookingId: data?.bookingId ? String(data.bookingId) : undefined,
        orderId: data?.orderId ? String(data.orderId) : undefined,
        productId: data?.productId ? String(data.productId) : undefined,
        reviewId: data?.reviewId ? String(data.reviewId) : undefined,
        referenceId: String(data?.orderId || data?.bookingId || data?.referenceId || ''),
        clientId: data?.clientId ? String(data.clientId) : undefined,
        clientName: data?.clientName ? String(data.clientName) : undefined,
        serviceTitle: data?.serviceTitle ? String(data.serviceTitle) : undefined,
        amount: typeof data?.amount === 'number' ? data.amount : undefined,
        suggestedActions: Array.isArray(data?.suggestedActions)
          ? data.suggestedActions
          : undefined,
        read: isRead,
        createdAtMs: ms,
        timeLabel: label,
        icon: getNotificationIcon(resolvedType, resolvedTitle),
      };
    };

    const syncNotifications = (snapshotForChanges?: any) => {
      const isInitialSnapshotForUser = !initializedUsers.has(uid);
      const list = Object.values({ ...byUserMap, ...byRecipientMap });
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);

      if (isInitialSnapshotForUser) {
        list.forEach((n) => announcedNotificationIds.add(n.id));
        initializedUsers.add(uid);
      } else if (snapshotForChanges) {
        snapshotForChanges.docChanges().forEach((change: any) => {
          if (change.type === 'added') {
            const docId = change.doc.id;
            if (!announcedNotificationIds.has(docId)) {
              announcedNotificationIds.add(docId);
              const found = list.find((n) => n.id === docId);
              if (found && !found.read) {
                showFloatingToast(found);
                playNotificationChime();
                if (Platform.OS === 'web') {
                  triggerBrowserDesktopNotification(found.title, found.body);
                }
              }
            }
          }
        });
      }

      recomputeUnreadBadge(list);
      setNotifications(list);
    };

    try {
      // Listeners dedicados en tiempo real para el badge de la campana (`read == false`):
      // tanto por `recipientId == uid` como por `userId == uid`
      const qUnreadBadgeRecipient = query(
        collection(db, 'notifications'),
        where('recipientId', '==', uid),
        where('read', '==', false)
      );
      const qUnreadBadgeUser = query(
        collection(db, 'notifications'),
        where('userId', '==', uid),
        where('read', '==', false)
      );
      const qByRecipient = query(
        collection(db, 'notifications'),
        where('recipientId', '==', uid)
      );
      const qByUser = query(
        collection(db, 'notifications'),
        where('userId', '==', uid)
      );

      const unsubUnreadBadgeRecipient = safeOnSnapshot(
        qUnreadBadgeRecipient,
        (snapshot) => {
          const ids = new Set<string>();
          snapshot.forEach((docSnap: any) => {
            ids.add(docSnap.id);
          });
          unreadRecipientIds = ids;
          const mergedList = Object.values({ ...byUserMap, ...byRecipientMap });
          recomputeUnreadBadge(mergedList);
        },
        'GlobalHeader:notifications:unreadBadgeRecipient',
        () => {
          unreadRecipientIds = new Set();
        }
      );

      const unsubUnreadBadgeUser = safeOnSnapshot(
        qUnreadBadgeUser,
        (snapshot) => {
          const ids = new Set<string>();
          snapshot.forEach((docSnap: any) => {
            ids.add(docSnap.id);
          });
          unreadUserIds = ids;
          const mergedList = Object.values({ ...byUserMap, ...byRecipientMap });
          recomputeUnreadBadge(mergedList);
        },
        'GlobalHeader:notifications:unreadBadgeUser',
        () => {
          unreadUserIds = new Set();
        }
      );

      const unsubRecipient = safeOnSnapshot(
        qByRecipient,
        (snapshot) => {
          const next: Record<string, InAppNotificationItem> = {};
          snapshot.forEach((docSnap: any) => {
            next[docSnap.id] = parseNotifDoc(docSnap);
          });
          byRecipientMap = next;
          syncNotifications(snapshot);
        },
        'GlobalHeader:notifications:recipientId'
      );

      const unsubUser = safeOnSnapshot(
        qByUser,
        (snapshot) => {
          const next: Record<string, InAppNotificationItem> = {};
          snapshot.forEach((docSnap: any) => {
            next[docSnap.id] = parseNotifDoc(docSnap);
          });
          byUserMap = next;
          syncNotifications(snapshot);
        },
        'GlobalHeader:notifications:userId'
      );

      return () => {
        unsubUnreadBadgeRecipient();
        unsubUnreadBadgeUser();
        unsubRecipient();
        unsubUser();
      };
    } catch (e) {
      console.error('[GlobalHeader:notifications] Error inicializando listeners:', e);
    }
  }, [user?.uid, auth.currentUser?.uid]);

  const currentUserPhoto =
    userData?.photoURL ||
    (userData as any)?.profileImage ||
    auth.currentUser?.photoURL ||
    user?.photoURL ||
    profileImage;

  const getGreeting = () => {
    if (greeting) return greeting;
    const currentUser = auth.currentUser;
    const userName = getPublicDisplayName(
      userData || {
        displayName: currentUser?.displayName || user?.displayName,
      },
      'Usuario'
    );
    return `Hola, ${userName} 👋`;
  };

  const getRoleLabel = (): 'CLIENTE' | 'PROFESIONAL' | 'VENDEDOR' => {
    const normalizedPath = String(pathname || '').toLowerCase();
    if (
      normalizedPath.startsWith('/seller') ||
      normalizedPath.includes('/seller-dashboard')
    ) {
      return 'VENDEDOR';
    }
    if (
      normalizedPath.startsWith('/pro/') ||
      normalizedPath.includes('/(tabs-pro)') ||
      normalizedPath.startsWith('/professional-schedule')
    ) {
      return 'PROFESIONAL';
    }
    if (activeMode === 'seller') return 'VENDEDOR';
    if (activeMode === 'professional') return 'PROFESIONAL';
    return 'CLIENTE';
  };

  const handleBrandPress = () => {
    setActiveToast(null);
    setNotifModalVisible(false);
    router.replace('/roles' as any);
  };

  const handleAvatarPress = () => {
    router.push('/(tabs)/profile' as any);
  };

  const handleSafeBackPress = () => {
    if (onBackPress) {
      onBackPress();
      return;
    }
    const defaultFallback =
      activeMode === 'seller' || activeMode === 'professional'
        ? '/(tabs)'
        : '/(tabs)/market';
    handleSafeClose(router, defaultFallback);
  };

  const markOneAsRead = async (item: InAppNotificationItem) => {
    setActiveToast(null);
    if (!item.read && item.id !== 'welcome_notif') {
      setNotifications((prev) =>
        prev.map((n) => (n.id === item.id ? { ...n, read: true } : n))
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));
      try {
        await updateDoc(doc(db, 'notifications', item.id), {
          read: true,
          readAt: serverTimestamp(),
        });
      } catch (err) {
        console.error('[GlobalHeader:markOneAsRead] Error marcando notificación como leída:', err);
      }
    }
  };

  const handleQuickActionPress = async (
    item: InAppNotificationItem,
    actionId: InAppNotificationAction['id']
  ) => {
    await markOneAsRead(item);
    setNotifModalVisible(false);

    if (actionId === 'view_agenda') {
      router.push('/(tabs)/bookings' as any);
    } else if (actionId === 'view_wallet') {
      router.push(
        (activeMode === 'seller' ? '/(tabs)/seller-dashboard' : '/(tabs)/profile') as any
      );
    } else if (actionId === 'offer_slot') {
      router.push({
        pathname: '/notifications',
        params: { proposeForNotifId: item.id },
      } as any);
    } else if (actionId === 'rate_booking') {
      router.push({
        pathname: '/(tabs)/bookings',
        params: item.bookingId ? { rateBookingId: item.bookingId } : {},
      } as any);
    } else if (actionId === 'view_review') {
      const uid = auth.currentUser?.uid || user?.uid;
      if (
        item.type === 'MARKET_REVIEW' ||
        Boolean(item.orderId) ||
        Boolean(item.productId) ||
        activeMode === 'seller'
      ) {
        router.push((activeMode === 'seller' ? '/(tabs)/seller-dashboard' : `/store/${uid || 'v1'}`) as any);
      } else if (uid) {
        router.push({
          pathname: '/salon/[id]',
          params: { id: uid, section: 'reviews' },
        } as any);
      }
    } else if (actionId === 'contact_client') {
      openWhatsAppContact({
        professionalName: item.clientName || 'Cliente Noon',
        serviceTitle: item.serviceTitle || 'tu turno en Noon',
      });
    } else {
      router.push('/(tabs)/bookings' as any);
    }
  };

  const handleNotificationItemPress = async (item: InAppNotificationItem) => {
    await markOneAsRead(item);
    setNotifModalVisible(false);

    if (item.type === 'BOOKING_COMPLETED_REVIEW') {
      router.push({
        pathname: '/(tabs)/bookings',
        params: item.bookingId ? { rateBookingId: item.bookingId } : {},
      } as any);
    } else if (
      item.type === 'BOOKING_CANCELLED_LATE' ||
      item.type === 'booking_cancelled_late'
    ) {
      router.push(
        (activeMode === 'seller' ? '/(tabs)/seller-dashboard' : '/(tabs)/profile') as any
      );
    } else if (
      item.type === 'NEW_BOOKING' ||
      item.type === 'BOOKING_CONFIRMED' ||
      item.type === 'BOOKING_RESCHEDULED' ||
      item.type === 'BOOKING_CANCELLED_ON_TIME' ||
      item.type === 'SELLER_SLOT_PROPOSAL' ||
      item.type === 'booking' ||
      item.type === 'booking_created' ||
      item.type === 'booking_rescheduled' ||
      item.type === 'booking_cancelled_on_time' ||
      item.type === 'seller_slot_proposal'
    ) {
      router.push('/(tabs)/bookings' as any);
    } else if (item.type === 'order') {
      if (activeMode === 'seller') {
        router.push('/(tabs)/seller-dashboard' as any);
      } else {
        router.push('/(tabs)/market' as any);
      }
    } else if (
      item.type === 'MARKET_REVIEW' ||
      item.type === 'SERVICE_REVIEW' ||
      item.type === 'NEW_REVIEW' ||
      item.type === 'review'
    ) {
      const uid = auth.currentUser?.uid || user?.uid;
      const isMarketReview =
        item.type === 'MARKET_REVIEW' ||
        Boolean(item.orderId) ||
        Boolean(item.productId);
      if (isMarketReview) {
        if (activeMode === 'seller') {
          router.push('/(tabs)/seller-dashboard' as any);
        } else if (uid) {
          router.push(`/store/${uid}` as any);
        }
      } else if (uid) {
        router.push({
          pathname: '/salon/[id]',
          params: { id: uid, section: 'reviews' },
        } as any);
      }
    }
  };

  const markAllAsRead = async () => {
    if (isMarkingAllRead) return;
    const unreadItems = notifications.filter(
      (n) => !n.read && n.id !== 'welcome_notif'
    );
    if (unreadItems.length === 0) return;

    setIsMarkingAllRead(true);
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    setUnreadCount(0);

    try {
      // Ejecutar en lotes atómicos `writeBatch` (máx. 450 escrituras por batch en Firestore)
      for (let i = 0; i < unreadItems.length; i += 450) {
        const chunk = unreadItems.slice(i, i + 450);
        const batch = writeBatch(db);
        chunk.forEach((n) => {
          batch.update(doc(db, 'notifications', n.id), {
            read: true,
            readAt: serverTimestamp(),
          });
        });
        await batch.commit();
      }
    } catch (err) {
      console.error('[GlobalHeader:markAllAsRead] Error en writeBatch:', err);
    } finally {
      setIsMarkingAllRead(false);
    }
  };

  // Al abrir el modal de notificaciones (`isNotifModalVisible === true`), marcar automáticamente
  // todas las notificaciones con `read === false` mediante `writeBatch` en Firestore
  // para limpiar el badge de la campanita en tiempo real sin requerir clic manual.
  useEffect(() => {
    if (!isNotifModalVisible) {
      autoMarkedNotifIdsRef.current.clear();
      return;
    }

    const pendingUnread = notifications.filter(
      (n) =>
        !n.read &&
        n.id !== 'welcome_notif' &&
        !autoMarkedNotifIdsRef.current.has(n.id)
    );
    if (pendingUnread.length === 0) return;

    pendingUnread.forEach((n) => autoMarkedNotifIdsRef.current.add(n.id));
    setActiveToast(null);
    setNotifications((prev) =>
      prev.map((n) =>
        pendingUnread.some((u) => u.id === n.id) ? { ...n, read: true } : n
      )
    );
    setUnreadCount(0);

    let cancelled = false;
    (async () => {
      try {
        for (let i = 0; i < pendingUnread.length; i += 450) {
          const chunk = pendingUnread.slice(i, i + 450);
          const batch = writeBatch(db);
          chunk.forEach((n) => {
            batch.update(doc(db, 'notifications', n.id), {
              read: true,
              readAt: serverTimestamp(),
            });
          });
          await batch.commit();
        }
      } catch (err) {
        if (!cancelled) {
          console.error(
            '[GlobalHeader:autoMarkOnOpen] Error actualizando read=true en writeBatch:',
            err
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isNotifModalVisible, notifications]);

  return (
    <View
      style={[
        styles.headerContainer,
        {
          paddingTop: safeTopPadding,
          backgroundColor: colors.cardBackground,
          borderBottomColor: colors.border,
        },
      ]}
    >
      {/* BANNER FLOTANTE (TOAST) EN TIEMPO REAL */}
      {activeToast && (
        <View
          style={[
            styles.floatingToast,
            {
              top: safeTopPadding,
              backgroundColor: colors.cardBackground,
              borderColor: colors.primary,
            },
          ]}
        >
          <TouchableOpacity
            style={styles.floatingToastInner}
            activeOpacity={0.9}
            onPress={() => handleNotificationItemPress(activeToast)}
          >
            <View
              style={[
                styles.toastIconCircle,
                { backgroundColor: colors.primary },
              ]}
            >
              <MaterialIcons
                name={activeToast.icon as any}
                size={18}
                color="#FFFFFF"
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text
                style={[styles.toastTitle, { color: colors.textPrimary }]}
                numberOfLines={1}
              >
                {activeToast.title}
              </Text>
              <Text
                style={[styles.toastBody, { color: colors.textSecondary }]}
                numberOfLines={2}
              >
                {activeToast.body}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => setActiveToast(null)}
              style={{ padding: 4 }}
            >
              <MaterialIcons
                name="close"
                size={18}
                color={colors.textSecondary}
              />
            </TouchableOpacity>
          </TouchableOpacity>
        </View>
      )}

      <View style={[styles.leftSection, !title && styles.leftSectionFlexible]}>
        {showBack ? (
          <TouchableOpacity
            style={[
              styles.iconButton,
              {
                backgroundColor: colors.background,
                borderColor: colors.border,
              },
            ]}
            onPress={handleSafeBackPress}
          >
            <MaterialIcons
              name="arrow-back"
              size={22}
              color={colors.textPrimary}
            />
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={styles.brandBox}
            onPress={handleBrandPress}
            activeOpacity={0.7}
            hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
            accessibilityRole="button"
            accessibilityLabel="Volver al selector de modo de Noon"
          >
            <Text style={[styles.logoText, { color: colors.primary }]}>
              NOON
            </Text>
            {/* Badge Dinámico según Modo Activo (CLIENTE / PROFESIONAL / VENDEDOR) */}
            <View
              style={[
                styles.roleBadge,
                {
                  backgroundColor: colors.primarySoft,
                  borderColor: colors.primary,
                },
              ]}
            >
              <Text
                style={[styles.roleBadgeText, { color: colors.primary }]}
                numberOfLines={1}
              >
                {getRoleLabel()}
              </Text>
            </View>
          </TouchableOpacity>
        )}

        {!showBack && !title && (
          <View style={styles.greetingBox}>
            <Text
              style={[styles.greetingText, { color: colors.textPrimary }]}
              numberOfLines={1}
            >
              {getGreeting()}
            </Text>
          </View>
        )}
      </View>

      {/* Título Limpio y Centrado */}
      {title && (
        <View style={styles.centerTitleContainer}>
          <Text
            style={[styles.headerTitle, { color: colors.textPrimary }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.78}
          >
            {title}
          </Text>
        </View>
      )}

      <View style={styles.rightSection}>
        {/* Campana de Notificaciones con Badge Numérico Rojo de No Leídas (!read) */}
        <TouchableOpacity
          style={[
            styles.iconButton,
            { backgroundColor: colors.background, borderColor: colors.border },
          ]}
          onPress={() => setNotifModalVisible(true)}
        >
          <MaterialIcons
            name={unreadCount > 0 ? 'notifications' : 'notifications-none'}
            size={22}
            color={unreadCount > 0 ? colors.primary : colors.textPrimary}
          />
          {unreadCount > 0 && (
            <View style={styles.notificationBadge}>
              <Text style={styles.notificationBadgeText}>
                {unreadCount > 99 ? '99+' : unreadCount}
              </Text>
            </View>
          )}
        </TouchableOpacity>

        {/* Avatar Redondeado - Clic navega directamente al Perfil */}
        <TouchableOpacity
          style={[styles.avatarButton, { borderColor: colors.primary }]}
          onPress={handleAvatarPress}
          activeOpacity={0.8}
        >
          <Image
            source={{ uri: currentUserPhoto }}
            style={styles.avatarImage}
          />
        </TouchableOpacity>
      </View>

      {/* MODAL NOTIFICACIONES EN TIEMPO REAL */}
      <Modal
        visible={isNotifModalVisible}
        transparent={true}
        animationType="slide"
      >
        <View
          style={[styles.modalOverlay, { backgroundColor: colors.overlay }]}
        >
          <View
            style={[
              styles.modalCard,
              {
                backgroundColor: colors.cardBackground,
                borderColor: colors.border,
              },
            ]}
          >
            <View style={[styles.modalHeaderRow, { paddingHorizontal: 16, paddingTop: 18, paddingBottom: 10, marginBottom: 0 }]}>
              <View
                style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}
              >
                <MaterialIcons
                  name="notifications"
                  size={24}
                  color={colors.primary}
                />
                <Text
                  style={[styles.modalTitle, { color: colors.textPrimary }]}
                  numberOfLines={1}
                >
                  Notificaciones
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setNotifModalVisible(false)}
                style={{ padding: 4 }}
              >
                <MaterialIcons
                  name="close"
                  size={24}
                  color={colors.textSecondary}
                />
              </TouchableOpacity>
            </View>

            {/* BARRA DE ACCIÓN SUPERIOR FIJA: contador a la izquierda + píldora "Marcar leídas" a la derecha */}
            <View
              style={[
                styles.notifActionBar,
                {
                  backgroundColor: colors.background,
                  borderTopColor: colors.border,
                  borderBottomColor: colors.border,
                },
              ]}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, marginRight: 8 }}>
                {unreadCount > 0 ? (
                  <View style={[styles.statusDotPink, { backgroundColor: colors.primary }]} />
                ) : (
                  <Ionicons name="checkmark-circle" size={16} color={colors.success} />
                )}
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: '700',
                    color: unreadCount > 0 ? colors.textPrimary : colors.textSecondary,
                  }}
                  numberOfLines={1}
                >
                  {unreadCount > 0
                    ? unreadCount === 1
                      ? 'Tenés 1 sin leer'
                      : `Tenés ${unreadCount} sin leer`
                    : 'Todas al día'}
                </Text>
              </View>

              <TouchableOpacity
                onPress={markAllAsRead}
                disabled={unreadCount === 0 || isMarkingAllRead}
                activeOpacity={0.8}
                style={[
                  styles.markReadPill,
                  {
                    backgroundColor:
                      unreadCount > 0 ? colors.primarySoft : colors.cardBackground,
                    borderColor: unreadCount > 0 ? colors.primary : colors.border,
                    opacity: unreadCount > 0 ? 1 : 0.45,
                  },
                ]}
              >
                {isMarkingAllRead ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <>
                    <Ionicons
                      name="checkmark-done"
                      size={16}
                      color={unreadCount > 0 ? colors.primary : colors.textSecondary}
                      style={{ marginRight: 5 }}
                    />
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: 'bold',
                        color: unreadCount > 0 ? colors.primary : colors.textSecondary,
                      }}
                      numberOfLines={1}
                    >
                      Marcar leídas
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              style={{ maxHeight: 380 }}
              contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8 }}
            >
              {notifications.length === 0 ? (
                <View
                  style={[
                    styles.notifItem,
                    {
                      backgroundColor: colors.background,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.notifIconBox,
                      { backgroundColor: colors.primarySoft },
                    ]}
                  >
                    <MaterialIcons
                      name="notifications-active"
                      size={20}
                      color={colors.primary}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text
                      style={[styles.notifTitle, { color: colors.textPrimary }]}
                    >
                      👋 Todo al día en Noon
                    </Text>
                    <Text
                      style={[
                        styles.notifMsg,
                        { color: colors.textSecondary },
                      ]}
                    >
                      Cuando recibas nuevos turnos, ventas, códigos de envío o
                      reseñas, aparecerán aquí al instante.
                    </Text>
                  </View>
                </View>
              ) : (
                notifications.map((item) => (
                  <TouchableOpacity
                    key={item.id}
                    activeOpacity={0.8}
                    onPress={() => handleNotificationItemPress(item)}
                    style={[
                      styles.notifItem,
                      {
                        backgroundColor: !item.read
                          ? colors.primarySoft
                          : colors.cardBackground,
                        borderColor: !item.read
                          ? colors.primary
                          : colors.border,
                        borderLeftWidth: !item.read ? 4 : 1,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.notifIconBox,
                        {
                          backgroundColor: !item.read
                            ? colors.primary
                            : colors.background,
                        },
                      ]}
                    >
                      <MaterialIcons
                        name={item.icon as any}
                        size={20}
                        color={!item.read ? '#FFFFFF' : colors.textSecondary}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 6,
                        }}
                      >
                        <Text
                          style={[
                            styles.notifTitle,
                            {
                              color: colors.textPrimary,
                              flex: 1,
                              fontWeight: !item.read ? '800' : '600',
                            },
                          ]}
                        >
                          {item.title}
                        </Text>
                        {!item.read && (
                          <View
                            style={{
                              width: 9,
                              height: 9,
                              borderRadius: 4.5,
                              backgroundColor: colors.primary,
                            }}
                          />
                        )}
                      </View>
                      <Text
                        style={[
                          styles.notifMsg,
                          { color: colors.textSecondary },
                        ]}
                      >
                        {item.body}
                      </Text>
                      <Text
                        style={[
                          styles.notifTime,
                          { color: colors.textSecondary },
                        ]}
                      >
                        {item.timeLabel}
                      </Text>

                      {Array.isArray(item.suggestedActions) &&
                        item.suggestedActions.length > 0 && (
                          <View
                            style={{
                              flexDirection: 'row',
                              flexWrap: 'wrap',
                              gap: 6,
                              marginTop: 8,
                            }}
                          >
                            {item.suggestedActions.map((act) => (
                              <TouchableOpacity
                                key={act.id}
                                onPress={() => handleQuickActionPress(item, act.id)}
                                style={{
                                  paddingHorizontal: 10,
                                  paddingVertical: 5,
                                  borderRadius: 8,
                                  backgroundColor:
                                    act.id === 'offer_slot'
                                      ? colors.primary
                                      : colors.cardBackground,
                                  borderWidth: 1,
                                  borderColor: colors.primary,
                                }}
                              >
                                <Text
                                  style={{
                                    fontSize: 11,
                                    fontWeight: 'bold',
                                    color:
                                      act.id === 'offer_slot'
                                        ? '#FFFFFF'
                                        : colors.primary,
                                  }}
                                >
                                  {act.label}
                                </Text>
                              </TouchableOpacity>
                            ))}
                          </View>
                        )}
                    </View>
                  </TouchableOpacity>
                ))
              )}
            </ScrollView>

            <View style={{ paddingHorizontal: 16, paddingBottom: 18, paddingTop: 6 }}>
              <TouchableOpacity
                style={[
                  styles.closeBtn,
                  {
                    backgroundColor: colors.primarySoft,
                    borderColor: colors.primary,
                    borderWidth: 1,
                    marginBottom: 8,
                    marginTop: 4,
                  },
                ]}
                onPress={() => {
                  setNotifModalVisible(false);
                  router.push('/notifications' as any);
                }}
              >
                <Text style={[styles.closeBtnText, { color: colors.primary }]}>
                  Abrir Centro de Notificaciones
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.closeBtn, { backgroundColor: colors.primary, marginTop: 0 }]}
                onPress={() => setNotifModalVisible(false)}
              >
                <Text style={styles.closeBtnText}>Cerrar</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* DIÁLOGO PREVIO EXPLICATIVO (SOLO SI SE INVOCA EXPLÍCITAMENTE) */}
      <Modal
        visible={Boolean(prePromptModal)}
        transparent={true}
        animationType="fade"
        onRequestClose={async () => {
          const dismissFn = prePromptModal?.onDismiss;
          setPrePromptModal(null);
          await markNotificationPromptDismissed();
          if (dismissFn) await dismissFn();
        }}
      >
        <View
          style={[
            styles.modalOverlay,
            {
              backgroundColor: colors.overlay,
              justifyContent: 'center',
              paddingHorizontal: 24,
            },
          ]}
        >
          <View
            style={{
              backgroundColor: colors.cardBackground,
              borderColor: colors.border,
              borderWidth: 1,
              borderRadius: 24,
              padding: 24,
              alignItems: 'center',
            }}
          >
            <View
              style={{
                width: 56,
                height: 56,
                borderRadius: 28,
                backgroundColor: colors.primarySoft,
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: 14,
              }}
            >
              <MaterialIcons
                name="notifications-active"
                size={28}
                color={colors.primary}
              />
            </View>
            <Text
              style={{
                fontSize: 18,
                fontWeight: 'bold',
                color: colors.textPrimary,
                textAlign: 'center',
                marginBottom: 10,
              }}
            >
              {prePromptModal?.title ||
                NOTIFICATION_PRE_PERMISSION_COPY.es.title}
            </Text>
            <Text
              style={{
                fontSize: 14,
                lineHeight: 20,
                color: colors.textSecondary,
                textAlign: 'center',
                marginBottom: 20,
              }}
            >
              {prePromptModal?.message ||
                NOTIFICATION_PRE_PERMISSION_COPY.es.message}
            </Text>

            <TouchableOpacity
              style={{
                width: '100%',
                backgroundColor: colors.primary,
                paddingVertical: 14,
                borderRadius: 14,
                alignItems: 'center',
                marginBottom: 10,
              }}
              onPress={async () => {
                const confirmFn = prePromptModal?.onConfirm;
                setPrePromptModal(null);
                if (confirmFn) {
                  await confirmFn();
                } else {
                  const uid = auth.currentUser?.uid || user?.uid;
                  await requestSystemNotificationPermissionAndSaveToken(uid);
                }
              }}
              activeOpacity={0.85}
            >
              <Text
                style={{
                  color: '#FFFFFF',
                  fontSize: 15,
                  fontWeight: 'bold',
                }}
              >
                {prePromptModal?.confirmText ||
                  NOTIFICATION_PRE_PERMISSION_COPY.es.confirmText}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={{
                paddingVertical: 8,
                alignItems: 'center',
              }}
              onPress={async () => {
                const dismissFn = prePromptModal?.onDismiss;
                setPrePromptModal(null);
                await markNotificationPromptDismissed();
                if (dismissFn) await dismissFn();
              }}
            >
              <Text
                style={{
                  color: colors.textSecondary,
                  fontSize: 13,
                  fontWeight: '600',
                }}
              >
                {prePromptModal?.cancelText ||
                  NOTIFICATION_PRE_PERMISSION_COPY.es.cancelText}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  headerContainer: {
    paddingBottom: 12,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    borderBottomWidth: 1,
    zIndex: 100,
    position: 'relative',
  },
  floatingToast: {
    position: 'absolute',
    top: 12,
    left: 16,
    right: 16,
    borderRadius: 16,
    borderWidth: 1.5,
    padding: 12,
    zIndex: 9999,
    elevation: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
  },
  floatingToastInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  toastIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toastTitle: {
    fontSize: 13,
    fontWeight: 'bold',
    marginBottom: 2,
  },
  toastBody: {
    fontSize: 12,
    lineHeight: 15,
  },
  leftSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  leftSectionFlexible: {
    flex: 1,
    minWidth: 0,
    flexShrink: 1,
  },
  brandBox: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 36,
    paddingVertical: 4,
    paddingRight: 2,
    flexShrink: 0,
  },
  logoText: {
    fontFamily: 'monospace',
    fontSize: 20,
    fontWeight: '900',
    letterSpacing: -0.8,
  },
  roleBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 8,
    marginLeft: 6,
    borderWidth: 1,
    flexShrink: 0,
  },
  roleBadgeText: {
    fontSize: 8.5,
    fontWeight: '900',
    letterSpacing: 0.35,
  },
  greetingBox: {
    justifyContent: 'center',
    flexShrink: 1,
    minWidth: 0,
  },
  greetingText: {
    fontSize: 13,
    fontWeight: '700',
  },
  centerTitleContainer: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    textAlign: 'center',
  },
  rightSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    position: 'relative',
  },
  notificationBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: '#EF4444',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  notificationBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '900',
  },
  avatarButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 2,
    overflow: 'hidden',
  },
  avatarImage: {
    width: '100%',
    height: '100%',
  },

  /* Modal Notificaciones */
  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalCard: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 0,
    overflow: 'hidden',
    borderTopWidth: 1,
  },
  notifActionBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderBottomWidth: 1,
  },
  statusDotPink: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  markReadPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 18,
    borderWidth: 1,
    minHeight: 34,
  },
  modalHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: 'bold',
  },
  notifItem: {
    flexDirection: 'row',
    gap: 12,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 10,
  },
  notifIconBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notifTitle: {
    fontSize: 14,
    fontWeight: 'bold',
    marginBottom: 2,
  },
  notifMsg: {
    fontSize: 12,
    lineHeight: 16,
    marginBottom: 4,
  },
  notifTime: {
    fontSize: 10,
  },
  closeBtn: {
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 12,
  },
  closeBtnText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 15,
  },
});
