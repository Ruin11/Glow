import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  collection,
  doc,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import { GlobalHeader } from '../components/GlobalHeader';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import {
  fetchSellerAvailabilityAndBusySlots,
  filterPastSlotsForDate,
  proposeNewBookingTimeInFirestore,
  SellerAvailabilityData,
} from '../services/bookingLifecycleService';
import { notifyClientSlotProposalInApp } from '../services/notificationService';
import { formatBookingDateTime } from '../utils/bookingUtils';
import { handleSafeClose } from '../utils/navigation';
import { getPublicDisplayName } from '../utils/privacy';
import { safeOnSnapshot } from '../utils/safeFirestore';
import { openWhatsAppContact } from '../utils/whatsapp';

interface NotificationAction {
  id: 'view_agenda' | 'offer_slot' | 'view_wallet' | 'view_bookings' | 'contact_client' | 'rate_booking' | 'view_review';
  label: string;
}

interface NotificationRecord {
  id: string;
  recipientId: string;
  title: string;
  body: string;
  type: string;
  bookingId?: string;
  orderId?: string;
  productId?: string;
  reviewId?: string;
  referenceId?: string;
  clientId?: string;
  clientName?: string;
  sellerId?: string;
  sellerName?: string;
  serviceTitle?: string;
  amount?: number;
  suggestedActions?: NotificationAction[];
  read: boolean;
  createdAtMs: number;
}

const formatRelativeLabel = (ms: number): string => {
  if (!ms) return 'Ahora';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'Ahora';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Hace ${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `Hace ${diffHours} h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Ayer';
  return `Hace ${diffDays} días`;
};

const getIconAndAccent = (type: string, primary: string, success: string) => {
  switch (type) {
    case 'BOOKING_CANCELLED_LATE':
    case 'booking_cancelled_late':
      return { icon: 'account-balance-wallet', color: success, soft: '#ECFDF5' };
    case 'BOOKING_CANCELLED_ON_TIME':
    case 'booking_cancelled_on_time':
      return { icon: 'event-busy', color: '#2563EB', soft: '#EFF6FF' };
    case 'BOOKING_RESCHEDULED':
    case 'booking_rescheduled':
    case 'SELLER_SLOT_PROPOSAL':
    case 'seller_slot_proposal':
      return { icon: 'update', color: '#D97706', soft: '#FEF3C7' };
    case 'NEW_BOOKING':
    case 'BOOKING_CONFIRMED':
    case 'booking_created':
    case 'booking':
      return { icon: 'event-available', color: primary, soft: '#FCE7F3' };
    case 'order':
      return { icon: 'shopping-bag', color: primary, soft: '#FCE7F3' };
    case 'BOOKING_COMPLETED_REVIEW':
    case 'NEW_REVIEW':
    case 'MARKET_REVIEW':
    case 'SERVICE_REVIEW':
    case 'review':
      return { icon: 'star', color: '#D97706', soft: '#FEF3C7' };
    default:
      return { icon: 'notifications', color: primary, soft: '#FCE7F3' };
  }
};

export default function NotificationsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ proposeForNotifId?: string }>();
  const { colors } = useTheme();
  const { user, userData } = useAuth();

  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterMode, setFilterMode] = useState<'all' | 'unread'>('all');
  const [isMarkingAllRead, setIsMarkingAllRead] = useState(false);
  const autoMarkedIdsRef = useRef<Set<string>>(new Set());

  // Modal para "Ofrecer nuevo horario" al cliente desde una notificación
  const [proposalNotif, setProposalNotif] = useState<NotificationRecord | null>(null);
  const [availability, setAvailability] = useState<SellerAvailabilityData | null>(null);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [selectedDateIso, setSelectedDateIso] = useState('');
  const [selectedTime, setSelectedTime] = useState('');
  const [proposalNote, setProposalNote] = useState('');
  const [sendingProposal, setSendingProposal] = useState(false);
  const [feedbackMessage, setFeedbackMessage] = useState('');

  useEffect(() => {
    const uid = user?.uid || auth.currentUser?.uid;
    if (!uid) {
      setNotifications([]);
      setLoading(false);
      return;
    }

    let byRecipient: Record<string, NotificationRecord> = {};
    let byUser: Record<string, NotificationRecord> = {};

    const parseDoc = (d: any): NotificationRecord => {
      const data = d.data() || {};
      const ms =
        data.createdAt?.toMillis?.() ||
        (typeof data.createdAt?.seconds === 'number'
          ? data.createdAt.seconds * 1000
          : Date.now());
      return {
        id: d.id,
        recipientId: String(data.recipientId || data.userId || uid),
        title: String(data.title || 'Notificación Noon').trim(),
        body: String(data.body || data.message || '').trim(),
        type: String(data.type || 'booking'),
        bookingId: data.bookingId ? String(data.bookingId) : undefined,
        orderId: data.orderId ? String(data.orderId) : undefined,
        productId: data.productId ? String(data.productId) : undefined,
        reviewId: data.reviewId ? String(data.reviewId) : undefined,
        referenceId: data.referenceId ? String(data.referenceId) : undefined,
        clientId: data.clientId ? String(data.clientId) : undefined,
        clientName: data.clientName ? String(data.clientName) : undefined,
        sellerId: data.sellerId ? String(data.sellerId) : undefined,
        sellerName: data.sellerName ? String(data.sellerName) : undefined,
        serviceTitle: data.serviceTitle ? String(data.serviceTitle) : undefined,
        amount: typeof data.amount === 'number' ? data.amount : undefined,
        suggestedActions: Array.isArray(data.suggestedActions)
          ? data.suggestedActions
          : undefined,
        read: Boolean(data.read === true),
        createdAtMs: ms,
      };
    };

    const sync = () => {
      const merged = Object.values({ ...byUser, ...byRecipient });
      merged.sort((a, b) => b.createdAtMs - a.createdAtMs);
      setNotifications(merged);
      setLoading(false);
    };

    const unsubRecipient = safeOnSnapshot(
      query(collection(db, 'notifications'), where('recipientId', '==', uid)),
      (snap: any) => {
        const next: Record<string, NotificationRecord> = {};
        snap.forEach((docSnap: any) => {
          next[docSnap.id] = parseDoc(docSnap);
        });
        byRecipient = next;
        sync();
      },
      'NotificationsScreen:recipientId',
      () => setLoading(false)
    );

    const unsubUser = safeOnSnapshot(
      query(collection(db, 'notifications'), where('userId', '==', uid)),
      (snap: any) => {
        const next: Record<string, NotificationRecord> = {};
        snap.forEach((docSnap: any) => {
          next[docSnap.id] = parseDoc(docSnap);
        });
        byUser = next;
        sync();
      },
      'NotificationsScreen:userId',
      () => setLoading(false)
    );

    return () => {
      unsubRecipient();
      unsubUser();
    };
  }, [user?.uid]);

  // Abrir directamente el modal de propuesta si viene desde el botón rápido de la campana
  useEffect(() => {
    if (!params.proposeForNotifId || notifications.length === 0) return;
    const match = notifications.find((n) => n.id === params.proposeForNotifId);
    if (match) {
      openOfferSlotModal(match);
    }
  }, [params.proposeForNotifId, notifications.length]);

  // Al abrir la pantalla de notificaciones, marcar automáticamente como leídas las pendientes en Firestore
  useEffect(() => {
    if (loading || notifications.length === 0) return;
    const pendingUnread = notifications.filter(
      (n) => !n.read && !autoMarkedIdsRef.current.has(n.id)
    );
    if (pendingUnread.length === 0) return;

    pendingUnread.forEach((n) => autoMarkedIdsRef.current.add(n.id));
    setNotifications((prev) =>
      prev.map((n) =>
        pendingUnread.some((u) => u.id === n.id) ? { ...n, read: true } : n
      )
    );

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
        console.error('[NotificationsScreen:autoMarkOnOpen] Error en writeBatch:', err);
      }
    })();
  }, [loading, notifications]);

  const markAsRead = async (notifId: string) => {
    setNotifications((prev) =>
      prev.map((n) => (n.id === notifId ? { ...n, read: true } : n))
    );
    try {
      await updateDoc(doc(db, 'notifications', notifId), {
        read: true,
        readAt: serverTimestamp(),
      });
    } catch (err) {
      console.error('[NotificationsScreen:markAsRead]', err);
    }
  };

  const markAllAsRead = async () => {
    if (isMarkingAllRead) return;
    const unread = notifications.filter((n) => !n.read);
    if (unread.length === 0) return;

    setIsMarkingAllRead(true);
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));

    try {
      for (let i = 0; i < unread.length; i += 450) {
        const chunk = unread.slice(i, i + 450);
        const batch = writeBatch(db);
        chunk.forEach((n) => {
          batch.update(doc(db, 'notifications', n.id), {
            read: true,
            readAt: serverTimestamp(),
          });
        });
        await batch.commit();
      }
      setFeedbackMessage('Todas tus notificaciones fueron marcadas como leídas.');
    } catch (err) {
      console.error('[NotificationsScreen:markAllAsRead] Error en writeBatch:', err);
    } finally {
      setIsMarkingAllRead(false);
    }
  };

  const handleNotificationCardPress = async (notif: NotificationRecord) => {
    if (!notif.read) {
      await markAsRead(notif.id);
    }

    if (notif.type === 'BOOKING_COMPLETED_REVIEW') {
      router.push({
        pathname: '/(tabs)/bookings',
        params: notif.bookingId ? { rateBookingId: notif.bookingId } : {},
      } as any);
    } else if (
      notif.type === 'BOOKING_CANCELLED_LATE' ||
      notif.type === 'booking_cancelled_late'
    ) {
      router.push('/(tabs)/profile' as any);
    } else if (notif.type === 'order') {
      router.push('/(tabs)/market' as any);
    } else if (
      notif.type === 'MARKET_REVIEW' ||
      notif.type === 'SERVICE_REVIEW' ||
      notif.type === 'NEW_REVIEW' ||
      notif.type === 'review'
    ) {
      const uid = user?.uid || auth.currentUser?.uid;
      const isMarketReview =
        notif.type === 'MARKET_REVIEW' ||
        Boolean(notif.orderId) ||
        Boolean(notif.productId);
      if (isMarketReview) {
        router.push((uid ? `/store/${uid}` : '/(tabs)/seller-dashboard') as any);
      } else if (uid) {
        router.push({
          pathname: '/salon/[id]',
          params: { id: uid, section: 'reviews' },
        } as any);
      }
    } else {
      router.push('/(tabs)/bookings' as any);
    }
  };

  const openOfferSlotModal = async (notif: NotificationRecord) => {
    const uid = user?.uid || auth.currentUser?.uid || '';
    setProposalNotif(notif);
    setProposalNote('');
    setSelectedTime('');
    setLoadingSlots(true);
    try {
      const avail = await fetchSellerAvailabilityAndBusySlots(uid);
      setAvailability(avail);
      const firstBookable =
        avail.days.find(
          (d) =>
            avail.workingDays.includes(d.name) &&
            !avail.blockedDates.includes(d.dateIso) &&
            filterPastSlotsForDate(d.dateIso, avail.timeSlots).length > 0
        ) ||
        avail.days.find(
          (d) => avail.workingDays.includes(d.name) && !avail.blockedDates.includes(d.dateIso)
        ) ||
        avail.days[0];
      if (firstBookable) setSelectedDateIso(firstBookable.dateIso);
    } finally {
      setLoadingSlots(false);
    }
  };

  const handleSendProposal = async () => {
    if (!proposalNotif || !selectedDateIso || !selectedTime) return;
    const uid = user?.uid || auth.currentUser?.uid || '';
    const sellerDisplayName = getPublicDisplayName(
      userData || { displayName: user?.displayName },
      'Profesional'
    );
    const proposedLabel = formatBookingDateTime(selectedDateIso, selectedTime);

    try {
      setSendingProposal(true);
      const targetBookingId = proposalNotif.bookingId || proposalNotif.referenceId || '';
      if (targetBookingId && targetBookingId.startsWith('booking_')) {
        await proposeNewBookingTimeInFirestore({
          bookingId: targetBookingId,
          proposedDateIso: selectedDateIso,
          proposedTime: selectedTime,
          proposalMessage: proposalNote.trim(),
        });
      } else if (targetBookingId && proposalNotif.bookingId) {
        try {
          await proposeNewBookingTimeInFirestore({
            bookingId: targetBookingId,
            proposedDateIso: selectedDateIso,
            proposedTime: selectedTime,
            proposalMessage: proposalNote.trim(),
          });
        } catch {
          if (proposalNotif.clientId) {
            await notifyClientSlotProposalInApp({
              bookingId: targetBookingId,
              clientId: proposalNotif.clientId,
              sellerId: uid,
              sellerName: sellerDisplayName,
              serviceTitle: proposalNotif.serviceTitle || 'tu turno',
              proposedDateLabel: proposedLabel,
              note: proposalNote.trim(),
            });
          }
        }
      } else if (proposalNotif.clientId) {
        await notifyClientSlotProposalInApp({
          bookingId: targetBookingId,
          clientId: proposalNotif.clientId,
          sellerId: uid,
          sellerName: sellerDisplayName,
          serviceTitle: proposalNotif.serviceTitle || 'tu turno',
          proposedDateLabel: proposedLabel,
          note: proposalNote.trim(),
        });
      }
      await markAsRead(proposalNotif.id);
      setProposalNotif(null);
      const msg = `Horario recomendado (${proposedLabel}) enviado a ${proposalNotif.clientName || 'el cliente'}.`;
      setFeedbackMessage(msg);
      if (Platform.OS !== 'web') {
        Alert.alert('Horario recomendado enviado', msg);
      }
    } catch (err: any) {
      const msg = err?.message || 'No se pudo enviar la propuesta de horario.';
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.alert(msg);
      } else {
        Alert.alert('Error', msg);
      }
    } finally {
      setSendingProposal(false);
    }
  };

  const handleAction = async (
    notif: NotificationRecord,
    actionId: NotificationAction['id']
  ) => {
    if (!notif.read) {
      markAsRead(notif.id);
    }
    if (actionId === 'view_agenda') {
      router.push('/(tabs)/bookings' as any);
    } else if (actionId === 'view_wallet') {
      router.push('/(tabs)/profile' as any);
    } else if (actionId === 'offer_slot') {
      openOfferSlotModal(notif);
    } else if (actionId === 'rate_booking') {
      router.push({
        pathname: '/(tabs)/bookings',
        params: notif.bookingId ? { rateBookingId: notif.bookingId } : {},
      } as any);
    } else if (actionId === 'view_review') {
      const uid = user?.uid || auth.currentUser?.uid;
      const isMarketReview =
        notif.type === 'MARKET_REVIEW' ||
        Boolean(notif.orderId) ||
        Boolean(notif.productId);
      if (isMarketReview) {
        router.push((uid ? `/store/${uid}` : '/(tabs)/seller-dashboard') as any);
      } else if (uid) {
        router.push({
          pathname: '/salon/[id]',
          params: { id: uid, section: 'reviews' },
        } as any);
      }
    } else if (actionId === 'contact_client') {
      openWhatsAppContact({
        professionalName: notif.clientName || 'Cliente Noon',
        serviceTitle: notif.serviceTitle || 'tu turno en Noon',
      });
    } else {
      router.push('/(tabs)/bookings' as any);
    }
  };

  const unreadCount = notifications.filter((n) => !n.read).length;
  const visibleList =
    filterMode === 'unread' ? notifications.filter((n) => !n.read) : notifications;
  const occupiedForDay =
    (selectedDateIso && availability?.occupiedSlotsByDate?.[selectedDateIso]) ||
    new Set<string>();
  const visibleProposalSlots = availability
    ? filterPastSlotsForDate(selectedDateIso, availability.timeSlots)
    : [];

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <GlobalHeader
        title="Notificaciones"
        showBack
        onBackPress={() => handleSafeClose(router, '/(tabs)')}
      />

      {/* BARRA DE ACCIÓN SUPERIOR FIJA DEBAJO DEL ENCABEZADO */}
      <View
        style={[
          styles.actionTopBar,
          {
            backgroundColor: colors.cardBackground,
            borderBottomColor: colors.border,
          },
        ]}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, marginRight: 8 }}>
          {unreadCount > 0 ? (
            <View style={[styles.unreadDot, { backgroundColor: colors.primary }]} />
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
            styles.markAllPill,
            {
              backgroundColor:
                unreadCount > 0 ? colors.primarySoft : colors.background,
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

      <View style={styles.filterBar}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <TouchableOpacity
            style={[
              styles.filterPill,
              { backgroundColor: colors.cardBackground, borderColor: colors.border },
              filterMode === 'all' && {
                backgroundColor: colors.primary,
                borderColor: colors.primary,
              },
            ]}
            onPress={() => setFilterMode('all')}
          >
            <Text
              style={[
                styles.filterText,
                { color: colors.textSecondary },
                filterMode === 'all' && { color: '#FFFFFF', fontWeight: 'bold' },
              ]}
            >
              Todas ({notifications.length})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.filterPill,
              { backgroundColor: colors.cardBackground, borderColor: colors.border },
              filterMode === 'unread' && {
                backgroundColor: colors.primary,
                borderColor: colors.primary,
              },
            ]}
            onPress={() => setFilterMode('unread')}
          >
            <Text
              style={[
                styles.filterText,
                { color: colors.textSecondary },
                filterMode === 'unread' && { color: '#FFFFFF', fontWeight: 'bold' },
              ]}
            >
              Sin leer ({unreadCount})
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {Boolean(feedbackMessage) && (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              backgroundColor: colors.successSoft,
              borderColor: colors.success,
              borderWidth: 1,
              borderRadius: 12,
              padding: 12,
              marginBottom: 12,
            }}
          >
            <MaterialIcons name="check-circle" size={20} color={colors.success} />
            <Text style={{ flex: 1, fontSize: 12, fontWeight: '600', color: colors.success }}>
              {feedbackMessage}
            </Text>
            <TouchableOpacity onPress={() => setFeedbackMessage('')}>
              <MaterialIcons name="close" size={18} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>
        )}

        {loading ? (
          <View style={{ paddingVertical: 40, alignItems: 'center' }}>
            <ActivityIndicator size="large" color={colors.primary} />
          </View>
        ) : visibleList.length === 0 ? (
          <View
            style={[
              styles.emptyCard,
              { backgroundColor: colors.cardBackground, borderColor: colors.border },
            ]}
          >
            <MaterialIcons name="notifications-none" size={44} color={colors.textSecondary} />
            <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
              {filterMode === 'unread'
                ? 'No tenés notificaciones sin leer'
                : 'Aún no tenés notificaciones'}
            </Text>
            <Text style={[styles.emptySub, { color: colors.textSecondary }]}>
              Cada reserva nueva, reprogramación o cancelación de turno aparecerá aquí en tiempo real.
            </Text>
          </View>
        ) : (
          visibleList.map((notif) => {
            const accent = getIconAndAccent(notif.type, colors.primary, colors.success);
            const actions: NotificationAction[] =
              notif.suggestedActions && notif.suggestedActions.length > 0
                ? notif.suggestedActions
                : [
                    { id: 'view_agenda', label: 'Ver agenda' },
                    ...(notif.clientId
                      ? [{ id: 'offer_slot' as const, label: 'Recomendar horario' }]
                      : []),
                  ];

            return (
              <TouchableOpacity
                key={notif.id}
                activeOpacity={0.88}
                onPress={() => handleNotificationCardPress(notif)}
                style={[
                  styles.card,
                  {
                    backgroundColor: !notif.read
                      ? colors.primarySoft
                      : colors.cardBackground,
                    borderColor: !notif.read ? colors.primary : colors.border,
                    borderLeftWidth: !notif.read ? 4 : 1,
                  },
                ]}
              >
                <View style={{ flexDirection: 'row', gap: 12 }}>
                  <View
                    style={[
                      styles.iconCircle,
                      { backgroundColor: accent.soft },
                    ]}
                  >
                    <MaterialIcons name={accent.icon as any} size={22} color={accent.color} />
                  </View>

                  <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <Text
                        style={[
                          styles.cardTitle,
                          {
                            color: colors.textPrimary,
                            flex: 1,
                            fontWeight: !notif.read ? '800' : '600',
                          },
                        ]}
                      >
                        {notif.title}
                      </Text>
                      {!notif.read && (
                        <View
                          style={[
                            styles.unreadDot,
                            { backgroundColor: colors.primary },
                          ]}
                        />
                      )}
                    </View>

                    <Text style={[styles.cardBody, { color: colors.textSecondary }]}>
                      {notif.body}
                    </Text>

                    <Text style={[styles.cardTime, { color: colors.textSecondary }]}>
                      {formatRelativeLabel(notif.createdAtMs)}
                    </Text>

                    <View style={styles.actionsRow}>
                      {actions.map((act) => (
                        <TouchableOpacity
                          key={act.id}
                          style={[
                            styles.actionChip,
                            {
                              backgroundColor:
                                act.id === 'offer_slot'
                                  ? colors.primary
                                  : colors.background,
                              borderColor: colors.primary,
                            },
                          ]}
                          onPress={() => handleAction(notif, act.id)}
                        >
                          <Text
                            style={{
                              fontSize: 12,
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
                  </View>
                </View>
              </TouchableOpacity>
            );
          })
        )}

        <View style={{ height: 40 }} />
      </ScrollView>

      {/* MODAL OFRECER NUEVO HORARIO AL CLIENTE */}
      <Modal
        visible={Boolean(proposalNotif)}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (!sendingProposal) setProposalNotif(null);
        }}
      >
        <View style={[styles.modalOverlay, { backgroundColor: colors.overlay }]}>
          <View
            style={[
              styles.modalSheet,
              { backgroundColor: colors.cardBackground, borderColor: colors.border },
            ]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                <MaterialIcons name="schedule-send" size={22} color={colors.primary} />
                <Text style={{ fontSize: 17, fontWeight: 'bold', color: colors.textPrimary }}>
                  Recomendar horario
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setProposalNotif(null)}
                disabled={sendingProposal}
              >
                <MaterialIcons name="close" size={22} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <Text style={{ fontSize: 12, color: colors.textSecondary, marginBottom: 12 }}>
              Cliente: <Text style={{ fontWeight: 'bold', color: colors.textPrimary }}>{proposalNotif?.clientName || 'Cliente Noon'}</Text>
              {proposalNotif?.serviceTitle ? ` • ${proposalNotif.serviceTitle}` : ''}
            </Text>

            {loadingSlots ? (
              <View style={{ paddingVertical: 24, alignItems: 'center' }}>
                <ActivityIndicator size="small" color={colors.primary} />
              </View>
            ) : availability ? (
              <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 300 }}>
                <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.textPrimary, marginBottom: 6 }}>
                  Día sugerido
                </Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
                  {availability.days.map((day) => {
                    const isWorking = availability.workingDays.includes(day.name);
                    const isBlocked = availability.blockedDates.includes(day.dateIso);
                    const isDisabledDay = !isWorking || isBlocked;
                    const isSelected = selectedDateIso === day.dateIso;
                    return (
                      <TouchableOpacity
                        key={day.dateIso}
                        disabled={isDisabledDay}
                        onPress={() => {
                          setSelectedDateIso(day.dateIso);
                          setSelectedTime('');
                        }}
                        style={{
                          width: 54,
                          paddingVertical: 8,
                          borderRadius: 10,
                          borderWidth: 1.5,
                          borderColor: isSelected ? colors.primary : colors.border,
                          backgroundColor: isSelected ? colors.primarySoft : colors.background,
                          alignItems: 'center',
                          marginRight: 8,
                          opacity: isDisabledDay ? 0.35 : 1,
                        }}
                      >
                        <Text style={{ fontSize: 11, color: isSelected ? colors.primary : colors.textSecondary }}>
                          {day.name}
                        </Text>
                        <Text style={{ fontSize: 16, fontWeight: 'bold', color: isSelected ? colors.primary : colors.textPrimary }}>
                          {day.number}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>

                <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.textPrimary, marginBottom: 6 }}>
                  Horario disponible
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
                  {visibleProposalSlots.map((slot) => {
                    const isOccupied = occupiedForDay.has(slot);
                    const isSelected = selectedTime === slot;
                    return (
                      <TouchableOpacity
                        key={slot}
                        disabled={isOccupied}
                        onPress={() => setSelectedTime(slot)}
                        style={{
                          paddingHorizontal: 12,
                          paddingVertical: 8,
                          borderRadius: 10,
                          borderWidth: 1.5,
                          borderColor: isSelected ? colors.primary : colors.border,
                          backgroundColor: isSelected
                            ? colors.primary
                            : isOccupied
                              ? '#F3F4F6'
                              : colors.background,
                          opacity: isOccupied ? 0.45 : 1,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 13,
                            fontWeight: '600',
                            color: isSelected ? '#FFFFFF' : colors.textPrimary,
                          }}
                        >
                          {slot}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.textPrimary, marginBottom: 6 }}>
                  Mensaje opcional
                </Text>
                <TextInput
                  style={{
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: colors.background,
                    color: colors.textPrimary,
                    borderRadius: 10,
                    padding: 10,
                    fontSize: 13,
                    marginBottom: 12,
                  }}
                  placeholder="Ej: ¡Hola! Te reservo este lugar si te sirve..."
                  placeholderTextColor={colors.textSecondary}
                  value={proposalNote}
                  onChangeText={setProposalNote}
                />
              </ScrollView>
            ) : null}

            <TouchableOpacity
              style={[
                styles.sendProposalBtn,
                { backgroundColor: colors.primary },
                (!selectedDateIso || !selectedTime || sendingProposal) && { opacity: 0.55 },
              ]}
              disabled={!selectedDateIso || !selectedTime || sendingProposal}
              onPress={handleSendProposal}
            >
              {sendingProposal ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: 'bold' }}>
                  Enviar Propuesta al Cliente
                </Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.sendProposalBtn, { backgroundColor: '#25D366', marginTop: 8 }]}
              onPress={() => {
                const label =
                  selectedDateIso && selectedTime
                    ? formatBookingDateTime(selectedDateIso, selectedTime)
                    : 'un nuevo horario disponible';
                openWhatsAppContact({
                  professionalName: proposalNotif?.clientName || 'Cliente',
                  serviceTitle: `${proposalNotif?.serviceTitle || 'Turno Noon'} (propuesta: ${label})`,
                });
              }}
            >
              <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: 'bold' }}>
                Coordinar por WhatsApp
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  actionTopBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  markAllPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 18,
    borderWidth: 1,
    minHeight: 34,
  },
  filterBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  filterPill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 18,
    borderWidth: 1,
  },
  filterText: { fontSize: 12 },
  content: { paddingHorizontal: 16, paddingBottom: 100 },
  emptyCard: {
    padding: 28,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    marginTop: 20,
  },
  emptyTitle: { fontSize: 16, fontWeight: 'bold', marginTop: 10, marginBottom: 4 },
  emptySub: { fontSize: 13, textAlign: 'center', lineHeight: 18 },
  card: {
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    marginBottom: 12,
  },
  iconCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: { fontSize: 14, fontWeight: 'bold', marginBottom: 3 },
  cardBody: { fontSize: 13, lineHeight: 18, marginBottom: 4 },
  cardTime: { fontSize: 11 },
  unreadDot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
  },
  actionChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
  },
  modalOverlay: {
    flex: 1,
    justifyContent: Platform.OS === 'web' ? 'center' : 'flex-end',
    alignItems: 'center',
    padding: Platform.OS === 'web' ? 16 : 0,
  },
  modalSheet: {
    width: '100%',
    maxWidth: 460,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderBottomLeftRadius: Platform.OS === 'web' ? 24 : 0,
    borderBottomRightRadius: Platform.OS === 'web' ? 24 : 0,
    padding: 20,
    borderWidth: 1,
  },
  sendProposalBtn: {
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
