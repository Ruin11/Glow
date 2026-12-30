import { MaterialIcons } from '@expo/vector-icons';
import { useLocalSearchParams, usePathname, useRouter } from 'expo-router';
import { collection, doc, increment, onSnapshot, query, serverTimestamp, Timestamp, updateDoc, where } from 'firebase/firestore';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { EmptyBookingsState } from '../components/EmptyBookingsState';
import { GlobalHeader } from '../components/GlobalHeader';
import { QRCheckInScannerModal } from '../components/QRCheckInScannerModal';
import { RatingModal } from '../components/RatingModal';
import { RecommendTimeModal } from '../components/RecommendTimeModal';
import { RescheduleBookingModal } from '../components/RescheduleBookingModal';
import {
  acceptProposedBookingTimeInFirestore,
  cancelBookingWith24hPolicy,
  rejectProposedBookingTimeInFirestore,
} from '../services/bookingLifecycleService';
import { auth, db } from '../config/firebase';
import { useAuth } from '../context/AuthContext';
import { Booking, RatingReviewData, useBooking } from '../context/BookingContext';
import { useTheme } from '../context/ThemeContext';
import {
  notifyBookingStatusChangeInApp,
  scheduleReviewReminderNotifications,
} from '../services/notificationService';
import {
  computeHoursUntilBookingRecord,
  processMercadoPagoRefund,
  settleNoShowBookingInFirestore,
} from '../services/paymentService';
import { submitReviewToFirestore } from '../services/reviewService';
import {
  cleanServiceTitle,
  formatPublicUserName,
  getPublicDisplayName,
} from '../utils/privacy';
import {
  buildLocalAppointmentDate,
  formatBookingDateTime,
  formatHoursRemainingLabel,
  formatPreviousBookingScheduleLabel,
  getBookingSortTimestampMs,
  getBookingStatusStyle,
  isConfirmedBookingStatus,
  isBookingQrEligible,
  isPastBookingStatus,
  isUpcomingBookingStatus,
  normalizeBookingStatus,
  resolveBookingAmounts,
  resolveSellerDisplayName,
  resolveSellerIdFromRecord,
  resolveServiceDurationMinutes,
  toLocalISODateString,
} from '../utils/bookingUtils';
import { safeOnSnapshot } from '../utils/safeFirestore';
import { openWhatsAppContact } from '../utils/whatsapp';

import { useRole } from '../context/RoleContext';

export default function BookingsScreen() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useLocalSearchParams<{
    justConfirmed?: string;
    bookingId?: string;
    rateBookingId?: string;
  }>();
  const { colors } = useTheme();
  const { user } = useAuth();
  const { role, activeMode } = useRole();
  const { bookings, submitBookingReview, getHoursUntilBooking, cancelBooking, rescheduleBooking } = useBooking();
  const [filterTab, setFilterTab] = useState<'Upcoming' | 'Past'>('Upcoming');
  const [showConfirmedBanner, setShowConfirmedBanner] = useState<boolean>(
    params.justConfirmed === '1' || Boolean(params.bookingId)
  );

  useEffect(() => {
    if (params.justConfirmed === '1' || Boolean(params.bookingId)) {
      setShowConfirmedBanner(true);
    }
  }, [params.justConfirmed, params.bookingId]);

  const isSeller =
    pathname?.includes('tabs-pro') ||
    activeMode === 'seller' ||
    activeMode === 'professional' ||
    role === 'Profesional' ||
    role === 'Proveedor';
  const isPro = isSeller;
  const isClient = !isSeller;

  // Estado para RatingModal
  const [selectedBookingToRate, setSelectedBookingToRate] = useState<Booking | null>(null);
  const [isSubmittingReview, setIsSubmittingReview] = useState<boolean>(false);
  const [locallyReviewedIds, setLocallyReviewedIds] = useState<string[]>([]);
  const autoOpenedRatingIdsRef = useRef<Set<string>>(new Set());
  const seenUpcomingIdsRef = useRef<Set<string>>(new Set());

  // Estado para Modal de QR Aislado por Reserva (Cliente: Ver QR)
  const [selectedBookingForQR, setSelectedBookingForQR] = useState<any | null>(null);

  // Estado para Modal de Escáner QR con Cámara (Profesional: Leer QR)
  const [selectedBookingForScanner, setSelectedBookingForScanner] = useState<any | null>(null);

  // Estado para Modal de Reprogramación (Cliente) y Recomendar Horario (Profesional)
  const [selectedBookingToReschedule, setSelectedBookingToReschedule] = useState<any | null>(null);
  const [selectedBookingToRecommend, setSelectedBookingToRecommend] = useState<any | null>(null);
  const [processingProposalId, setProcessingProposalId] = useState<string | null>(null);
  const [bookingToRejectProposal, setBookingToRejectProposal] = useState<any | null>(null);

  // Estado para Modal de Cancelación con política de 24 horas (CANCELLED_LATE vs CANCELLED_ON_TIME)
  const [selectedBookingForCancel, setSelectedBookingForCancel] = useState<{
    booking: any;
    hoursRemaining: number;
    isLate: boolean;
  } | null>(null);
  const [bookingCancelReason, setBookingCancelReason] = useState('');
  const [isProcessingBookingCancel, setIsProcessingBookingCancel] = useState(false);
  const [cancelErrorMsg, setCancelErrorMsg] = useState('');
  const [actionFeedbackBanner, setActionFeedbackBanner] = useState<string>('');

  // Escuchador reactivo de Firestore filtrado por cliente/profesional real
  const [firestoreBookings, setFirestoreBookings] = useState<any[]>([]);
  const [loadingBookings, setLoadingBookings] = useState<boolean>(true);
  const [agendaQueryError, setAgendaQueryError] = useState<string>('');
  const [agendaRetryKey, setAgendaRetryKey] = useState<number>(0);
  const [proPublicNamesByUid, setProPublicNamesByUid] = useState<Record<string, string>>({});

  // Escuchar nombres comerciales / reales de vendedores en users/{uid} para nunca mostrar genéricos ni emails
  useEffect(() => {
    const unsubUsers = onSnapshot(
      collection(db, 'users'),
      (snap) => {
        const namesMap: Record<string, string> = {};
        snap.forEach((uDoc) => {
          const d = uDoc.data();
          const resolved = getPublicDisplayName(d, '');
          if (resolved) {
            namesMap[uDoc.id] = resolved;
          }
        });
        setProPublicNamesByUid(namesMap);
      },
      () => { }
    );
    return () => unsubUsers();
  }, []);

  useEffect(() => {
    const uid = auth.currentUser?.uid || user?.uid;
    if (!uid) {
      setFirestoreBookings([]);
      setLoadingBookings(false);
      setAgendaQueryError('');
      return;
    }

    setLoadingBookings(true);
    setAgendaQueryError('');

    try {
      if (isSeller) {
        // Escuchar en tiempo real la colección `bookings` por el UID del profesional en todos los campos compatibles
        // (`sellerId`, `professionalId`, `proId`, `providerId`) sin `where('date', ...)` ni `orderBy` en Firestore.
        // El filtrado de estados y ordenamiento cronológico se ejecutan 100% en memoria.
        const fieldQueries: Array<{ key: 'sellerId' | 'professionalId' | 'proId' | 'providerId'; required: boolean }> = [
          { key: 'sellerId', required: true },
          { key: 'professionalId', required: false },
          { key: 'proId', required: false },
          { key: 'providerId', required: false },
        ];
        const docsByField: Record<string, Record<string, any>> = {
          sellerId: {},
          professionalId: {},
          proId: {},
          providerId: {},
        };
        const errorsByField: Record<string, any> = {};
        const respondedFields = new Set<string>();

        const syncMergedSellerBookings = () => {
          const mergedMap: Record<string, any> = {
            ...docsByField.providerId,
            ...docsByField.proId,
            ...docsByField.professionalId,
            ...docsByField.sellerId,
          };
          const mergedList = Object.values(mergedMap);
          setFirestoreBookings(mergedList);

          const hasAnySuccess =
            respondedFields.size > Object.keys(errorsByField).length;
          if (hasAnySuccess) {
            setAgendaQueryError('');
            setLoadingBookings(false);
          } else if (respondedFields.size === fieldQueries.length) {
            const primaryErr = errorsByField.sellerId || Object.values(errorsByField)[0];
            const errCode = primaryErr?.code ? ` (${primaryErr.code})` : '';
            setAgendaQueryError(
              `No se pudieron cargar los turnos de tu agenda${errCode}. Verificá tu conexión o las reglas de Firestore e intentá nuevamente.`
            );
            setLoadingBookings(false);
          }
        };

        const unsubscribers = fieldQueries.map(({ key }) => {
          const q = query(collection(db, 'bookings'), where(key, '==', uid));
          return onSnapshot(
            q,
            (snapshot) => {
              const next: Record<string, any> = {};
              snapshot.forEach((docSnap) => {
                next[docSnap.id] = { id: docSnap.id, ...docSnap.data() };
              });
              docsByField[key] = next;
              delete errorsByField[key];
              respondedFields.add(key);
              syncMergedSellerBookings();
            },
            (error) => {
              console.error(`[BookingsScreen:onSnapshot:${key}] Error consultando agenda profesional (uid=${uid}):`, error);
              errorsByField[key] = error;
              respondedFields.add(key);
              syncMergedSellerBookings();
            }
          );
        });

        return () => {
          unsubscribers.forEach((unsub) => {
            try {
              unsub();
            } catch {}
          });
        };
      }

      const qClient = query(
        collection(db, 'bookings'),
        where('clientId', '==', uid)
      );

      const unsubscribe = onSnapshot(
        qClient,
        (snapshot) => {
          const list: any[] = [];
          snapshot.forEach((docSnap) => {
            list.push({ id: docSnap.id, ...docSnap.data() });
          });
          setFirestoreBookings(list);
          setAgendaQueryError('');
          setLoadingBookings(false);
        },
        (error) => {
          console.error(`[BookingsScreen:onSnapshot:clientId] Error consultando Mis Turnos (uid=${uid}):`, error);
          const errCode = error?.code ? ` (${error.code})` : '';
          setAgendaQueryError(
            `No pudimos cargar tus turnos${errCode}. Revisá tu conexión e intentá nuevamente.`
          );
          setLoadingBookings(false);
        }
      );
      return () => unsubscribe();
    } catch (err: any) {
      console.error('[BookingsScreen:onSnapshot:setup] Error configurando listener de bookings:', err);
      setAgendaQueryError(
        err?.message || 'Ocurrió un error al conectar con la agenda de turnos.'
      );
      setLoadingBookings(false);
    }
  }, [user?.uid, auth.currentUser?.uid, isSeller, agendaRetryKey]);

  // Leer exclusivamente los documentos reales de la colección bookings en Firestore y purgar cualquier mock residual
  const mergedBookings = firestoreBookings
    .filter((fb) => {
      if (['bk_100', 'bk_101', 'bk_99'].includes(fb.id)) return false;
      return true;
    })
    .map((fb) => {
      const resolvedSellerId = resolveSellerIdFromRecord(fb);
      const resolvedSellerName = resolveSellerDisplayName(
        fb,
        proPublicNamesByUid,
        'Profesional'
      );
      const amounts = resolveBookingAmounts(fb);
      const resolvedDuration = resolveServiceDurationMinutes(fb, 60);
      const normalizedStatus = normalizeBookingStatus(fb.status || 'PENDING_PAYMENT');
      const cleanedServices = Array.isArray(fb.services)
        ? fb.services.map((s: any) => ({
          ...s,
          title: cleanServiceTitle(s.title || s.name, 'Servicio Noon'),
          name: cleanServiceTitle(s.name || s.title, 'Servicio Noon'),
        }))
        : fb.services;

      return {
        ...fb,
        id: fb.id,
        serviceTitle: cleanServiceTitle(
          fb.serviceTitle || fb.serviceName || fb.services?.[0]?.title,
          'Servicio Noon'
        ),
        serviceName: cleanServiceTitle(
          fb.serviceTitle || fb.serviceName || fb.services?.[0]?.title,
          'Servicio Noon'
        ),
        services: cleanedServices,
        duration: resolvedDuration,
        totalDuration: resolvedDuration,
        sellerId: resolvedSellerId,
        sellerName: resolvedSellerName,
        professional: resolvedSellerName,
        professionalId: resolvedSellerId,
        clientName: formatPublicUserName(fb.clientName, 'Cliente Noon'),
        date: fb.date || '',
        time: fb.time || '',
        status: normalizedStatus,
        reviewed: Boolean(fb.reviewed || fb.isReviewed || locallyReviewedIds.includes(fb.id)),
        reviewRating: fb.reviewRating,
        reviewComment: fb.reviewComment,
        review: fb.reviewed || fb.isReviewed || locallyReviewedIds.includes(fb.id)
          ? { rating: fb.reviewRating || 5, comment: fb.reviewComment || '' }
          : fb.review,
        totalAmount: amounts.totalAmount,
        depositAmount: amounts.depositAmount,
        remainingAmount: amounts.remainingAmount,
        depositPercentage: amounts.depositPercentage,
        paymentStatus: fb.paymentStatus || '',
        qrCodeId: fb.qrCodeId || '',
        qrToken: fb.qrToken || '',
        isHomeService: Boolean(fb.isHomeService),
        clientAddress: fb.clientAddress || '',
        clientAddressNotes: fb.clientAddressNotes || '',
        clientNeighborhood: fb.clientNeighborhood || '',
        homeDeliveryFee: Number(fb.homeDeliveryFee) || 0,
      };
    });

  // Detectar reserva completada sin calificar para mostrar banner recordatorio (solo para clientes)
  const unreviewedBooking = isClient
    ? mergedBookings.find((b) => b.status === 'COMPLETED' && !b.reviewed && !b.review)
    : null;

  // Ordenar lista cronológicamente por fecha real de cita en hora local
  mergedBookings.sort((a, b) => getBookingSortTimestampMs(a) - getBookingSortTimestampMs(b));

  // Separar en Próximos (solo confirmados/pagados aprobados) y Pasados en memoria.
  // Excluir estrictamente `PENDING_PAYMENT`, `PENDING` y `PAYMENT_FAILED` de los turnos confirmados.
  const upcomingBookings = mergedBookings.filter((b) => {
    if (!isUpcomingBookingStatus(b.status)) return false;
    const paySt = normalizeBookingStatus((b as any).paymentStatus);
    if (paySt && paySt !== 'APPROVED' && paySt !== 'PAID') return false;
    return true;
  });
  const pastBookings = mergedBookings.filter((b) => {
    const st = normalizeBookingStatus(b.status);
    if (st === 'PENDING_PAYMENT' || st === 'PENDING' || st === 'PAYMENT_FAILED') return false;
    return isPastBookingStatus(b.status);
  });

  const currentList = filterTab === 'Upcoming' ? upcomingBookings : pastBookings;

  // Para clientes: si un turno acaba de pasar en vivo a COMPLETED (tras Check-in QR del profesional)
  // o si se llega desde la notificación con `?rateBookingId=...`, abrir automáticamente el modal de calificación.
  useEffect(() => {
    if (!isClient) return;

    const currentUpcomingIds = new Set<string>(
      upcomingBookings.map((b) => String(b.id || ''))
    );

    const completedUnreviewed = mergedBookings.filter(
      (b) => b.status === 'COMPLETED' && !b.reviewed && !b.review
    );

    // 1. Apertura directa desde notificación (?rateBookingId=...)
    if (params.rateBookingId) {
      const target = completedUnreviewed.find(
        (b) => String(b.id) === String(params.rateBookingId)
      );
      if (target && !autoOpenedRatingIdsRef.current.has(target.id)) {
        autoOpenedRatingIdsRef.current.add(target.id);
        setFilterTab('Past');
        setSelectedBookingToRate(target as any);
      }
    }

    // 2. Transición en vivo de Próximo -> COMPLETED tras el escaneo QR del profesional
    const newlyCompleted = completedUnreviewed.find(
      (b) =>
        seenUpcomingIdsRef.current.has(String(b.id)) &&
        !autoOpenedRatingIdsRef.current.has(String(b.id))
    );
    if (newlyCompleted) {
      autoOpenedRatingIdsRef.current.add(String(newlyCompleted.id));
      setFilterTab('Past');
      setSelectedBookingToRate(newlyCompleted as any);
    }

    currentUpcomingIds.forEach((idVal) => seenUpcomingIdsRef.current.add(idVal));
  }, [isClient, params.rateBookingId, mergedBookings.length, upcomingBookings.length, pastBookings.length]);

  const headerTitle = isSeller ? 'Agenda' : 'Mis Turnos';

  const handleOpenRatingModal = (booking: any) => {
    setSelectedBookingToRate(booking);
  };

  const handleRatingSubmit = async (reviewData: RatingReviewData) => {
    if (!selectedBookingToRate || isSubmittingReview) return;

    const targetBooking = selectedBookingToRate;
    const targetBookingId = String(targetBooking.id || '').trim();
    const targetProId = resolveSellerIdFromRecord(targetBooking as any);

    try {
      setIsSubmittingReview(true);

      await submitReviewToFirestore({
        bookingId: targetBookingId,
        serviceId: targetBooking.serviceId || null,
        professionalId: targetProId || 'pro_default',
        targetId: targetProId || 'pro_default',
        clientId: auth?.currentUser?.uid || (targetBooking as any).clientId || 'client_default',
        clientName: formatPublicUserName(
          targetBooking.clientName || auth?.currentUser?.displayName,
          'Cliente Noon'
        ),
        serviceTitle:
          targetBooking.serviceName ||
          (targetBooking as any).services?.[0]?.title ||
          'Servicio',
        rating: Number(reviewData.rating),
        comment: reviewData.comment,
        praiseChips: reviewData.praiseChips,
        photoUrl: reviewData.photoUrl || null,
      });

      // Marcar localmente de inmediato para ocultar el banner superior "Calificá tu último servicio..."
      if (targetBookingId) {
        setLocallyReviewedIds((prev) =>
          prev.includes(targetBookingId) ? prev : [...prev, targetBookingId]
        );
        autoOpenedRatingIdsRef.current.add(targetBookingId);
        submitBookingReview(targetBookingId, reviewData);
      }

      // Cerrar el modal inmediatamente tras guardar en Firestore
      setSelectedBookingToRate(null);
      setActionFeedbackBanner(
        '¡Reseña publicada! Tu comentario ya es visible en el perfil del profesional.'
      );

      const navigateToProfessionalReviews = () => {
        if (targetProId && targetProId !== 'pro_default' && targetProId !== '1') {
          router.push({
            pathname: '/salon/[id]',
            params: {
              id: targetProId,
              section: 'reviews',
              justReviewed: '1',
            },
          } as any);
        } else {
          router.replace('/(tabs)' as any);
        }
      };

      if (Platform.OS === 'web') {
        navigateToProfessionalReviews();
      } else {
        Alert.alert(
          '¡Reseña publicada!',
          'Tu comentario ya es visible en el perfil del profesional.',
          [
            {
              text: 'Ver comentarios',
              onPress: navigateToProfessionalReviews,
            },
          ],
          { cancelable: true, onDismiss: navigateToProfessionalReviews }
        );
      }
    } catch (err: any) {
      console.error('Error al guardar la reseña:', err);
      const errMsg =
        err?.message || 'No pudimos publicar tu comentario. Intentalo de nuevo.';
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.alert(errMsg);
      } else {
        Alert.alert('Error', errMsg);
      }
    } finally {
      setIsSubmittingReview(false);
    }
  };

  const handleRatingClose = () => {
    if (selectedBookingToRate) {
      scheduleReviewReminderNotifications(
        selectedBookingToRate.professional || (selectedBookingToRate as any).proName || 'tu profesional',
        selectedBookingToRate.id
      );
    }
    setSelectedBookingToRate(null);
  };

  const handleWhatsAppPress = (professionalName: string, serviceName: string, phone?: string) => {
    openWhatsAppContact({
      phone,
      professionalName,
      serviceTitle: serviceName,
    });
  };

  const handleConfirmBookingCancel = async () => {
    if (!selectedBookingForCancel) return;
    const { booking: targetBooking, isLate } = selectedBookingForCancel;
    const defaultReason = isSeller
      ? 'Imprevisto en la agenda del profesional'
      : isLate
        ? 'Cancelación fuera de término (<24hs)'
        : 'Cancelación con más de 24 hs de anticipación';
    const cleanReason = bookingCancelReason.trim() || defaultReason;

    try {
      setIsProcessingBookingCancel(true);
      setCancelErrorMsg('');
      const res = await cancelBookingWith24hPolicy({
        bookingId: targetBooking.id,
        reason: cleanReason,
        actorRole: isSeller ? 'seller' : 'client',
      });
      cancelBooking(targetBooking.id, res.isLate);
      setSelectedBookingForCancel(null);
      setBookingCancelReason('');
      setActionFeedbackBanner(res.message);
      if (Platform.OS !== 'web') {
        Alert.alert(
          res.isLate ? 'Turno Cancelado (<24hs)' : 'Turno Cancelado en Término',
          res.message
        );
      }
    } catch (err: any) {
      const msg = err?.message || 'No se pudo procesar la cancelación del turno.';
      setCancelErrorMsg(msg);
    } finally {
      setIsProcessingBookingCancel(false);
    }
  };

  const handleAcceptProposedTime = async (targetBooking: any) => {
    if (!targetBooking?.id || processingProposalId) return;
    try {
      setProcessingProposalId(targetBooking.id);
      const res = await acceptProposedBookingTimeInFirestore(targetBooking.id);
      rescheduleBooking(res.bookingId, res.newDateIso, res.newTime);
      setActionFeedbackBanner(res.message);
      if (Platform.OS !== 'web') {
        Alert.alert('✅ Horario aceptado', res.message);
      }
    } catch (err: any) {
      const msg = err?.message || 'No se pudo aceptar el horario sugerido. Intentá nuevamente.';
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.alert(msg);
      } else {
        Alert.alert('Error', msg);
      }
    } finally {
      setProcessingProposalId(null);
    }
  };

  const handleConfirmRejectProposedTime = async () => {
    if (!bookingToRejectProposal?.id || processingProposalId) return;
    const target = bookingToRejectProposal;
    try {
      setProcessingProposalId(target.id);
      const res = await rejectProposedBookingTimeInFirestore(target.id);
      cancelBooking(target.id, false);
      setBookingToRejectProposal(null);
      setActionFeedbackBanner(res.message);
      if (Platform.OS !== 'web') {
        Alert.alert('💸 Turno cancelado sin penalidad', res.message);
      }
    } catch (err: any) {
      const msg = err?.message || 'No se pudo cancelar el turno. Intentá nuevamente.';
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.alert(msg);
      } else {
        Alert.alert('Error', msg);
      }
    } finally {
      setProcessingProposalId(null);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <GlobalHeader title={headerTitle} />

      {/* Tabs de Filtro por Rol */}
      <View style={styles.tabsWrapper}>
        <TouchableOpacity
          style={[
            styles.tabPill,
            { backgroundColor: colors.cardBackground, borderColor: colors.border },
            filterTab === 'Upcoming' && { backgroundColor: colors.primary, borderColor: colors.primary },
          ]}
          onPress={() => setFilterTab('Upcoming')}
        >
          <Text
            style={[
              styles.tabPillText,
              { color: colors.textSecondary },
              filterTab === 'Upcoming' && { color: '#FFFFFF', fontWeight: 'bold' },
            ]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.82}
          >
            {isSeller
              ? `🗓️ Próximos Turnos (${upcomingBookings.length})`
              : `🗓️ Próximos (${upcomingBookings.length})`}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.tabPill,
            { backgroundColor: colors.cardBackground, borderColor: colors.border },
            filterTab === 'Past' && { backgroundColor: colors.primary, borderColor: colors.primary },
          ]}
          onPress={() => setFilterTab('Past')}
        >
          <Text
            style={[
              styles.tabPillText,
              { color: colors.textSecondary },
              filterTab === 'Past' && { color: '#FFFFFF', fontWeight: 'bold' },
            ]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.82}
          >
            {isSeller
              ? `✅ Servicios Brindados (${pastBookings.length})`
              : `📜 Historial Pasado (${pastBookings.length})`}
          </Text>
        </TouchableOpacity>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
        {showConfirmedBanner && (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              backgroundColor: colors.successSoft,
              borderColor: colors.success,
              borderWidth: 1.5,
              padding: 14,
              borderRadius: 16,
              marginBottom: 14,
              gap: 10,
            }}
          >
            <MaterialIcons name="check-circle" size={26} color={colors.success} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 14, fontWeight: 'bold', color: colors.success }}>
                ¡Reserva confirmada! Tu turno ya figura en Mis Turnos
              </Text>
              <Text style={{ fontSize: 12, color: colors.textSecondary, marginTop: 2 }}>
                Presentá el código QR de tu turno al profesional el día de la atención.
              </Text>
            </View>
            <TouchableOpacity onPress={() => setShowConfirmedBanner(false)}>
              <MaterialIcons name="close" size={20} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>
        )}

        {Boolean(actionFeedbackBanner) && (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              backgroundColor: colors.primarySoft,
              borderColor: colors.primary,
              borderWidth: 1.5,
              padding: 12,
              borderRadius: 14,
              marginBottom: 14,
              gap: 10,
            }}
          >
            <MaterialIcons name="info" size={22} color={colors.primary} />
            <Text style={{ flex: 1, fontSize: 12, fontWeight: '600', color: colors.textPrimary, lineHeight: 17 }}>
              {actionFeedbackBanner}
            </Text>
            <TouchableOpacity onPress={() => setActionFeedbackBanner('')}>
              <MaterialIcons name="close" size={18} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>
        )}

        {/* Banner Recordatorio de Calificación Pendiente */}
        {unreviewedBooking && (
          <TouchableOpacity
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              backgroundColor: colors.primarySoft,
              borderColor: colors.primary,
              borderWidth: 1.5,
              padding: 14,
              borderRadius: 16,
              marginBottom: 14,
            }}
            onPress={() => setSelectedBookingToRate(unreviewedBooking)}
            activeOpacity={0.85}
          >
            <MaterialIcons name="star" size={28} color="#FFB800" />
            <View style={{ flex: 1, marginHorizontal: 10 }}>
              <Text style={{ fontSize: 14, fontWeight: 'bold', color: colors.textPrimary }}>
                Calificá tu último servicio con{' '}
                {resolveSellerDisplayName(
                  unreviewedBooking,
                  proPublicNamesByUid,
                  'Profesional'
                )}
              </Text>
              <Text style={{ fontSize: 12, color: colors.primary, fontWeight: '600', marginTop: 2 }}>
                Toca aquí para dejar tu opinión ⭐⭐⭐⭐⭐
              </Text>
            </View>
            <MaterialIcons name="chevron-right" size={24} color={colors.primary} />
          </TouchableOpacity>
        )}

        {Boolean(agendaQueryError) && (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              backgroundColor: '#FEF2F2',
              borderColor: '#FCA5A5',
              borderWidth: 1.5,
              padding: 14,
              borderRadius: 14,
              marginBottom: 14,
              gap: 10,
            }}
          >
            <MaterialIcons name="error-outline" size={24} color="#DC2626" />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#991B1B' }}>
                Error al cargar la agenda
              </Text>
              <Text style={{ fontSize: 12, color: '#7F1D1D', marginTop: 2, lineHeight: 17 }}>
                {agendaQueryError}
              </Text>
              <TouchableOpacity
                style={{
                  alignSelf: 'flex-start',
                  marginTop: 8,
                  backgroundColor: '#DC2626',
                  paddingHorizontal: 12,
                  paddingVertical: 6,
                  borderRadius: 8,
                }}
                onPress={() => setAgendaRetryKey((k) => k + 1)}
              >
                <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: 'bold' }}>
                  Reintentar
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {loadingBookings && currentList.length === 0 ? (
          <View style={{ paddingVertical: 44, alignItems: 'center', gap: 10 }}>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text style={{ fontSize: 13, color: colors.textSecondary }}>
              Cargando turnos en tiempo real...
            </Text>
          </View>
        ) : currentList.length === 0 ? (
          <EmptyBookingsState role={role} isPro={isSeller} isVendor={false} filterTab={filterTab} />
        ) : (
          currentList.map((booking) => {
            const isCompleted = booking.status === 'COMPLETED';
            const isRefunded = booking.status === 'REFUNDED';
            const isCancelledLate = booking.status === 'CANCELLED_LATE';
            const isCancelledOnTime = booking.status === 'CANCELLED_ON_TIME';
            const isCancelledByProProposal = booking.status === 'CANCELLED_BY_PRO_PROPOSAL';
            const isRescheduled = booking.status === 'RESCHEDULED';
            const isPendingStatus = booking.status === 'PENDING';
            const isCancelled =
              booking.status === 'CANCELLED' ||
              booking.status === 'CANCELLED_BY_CLIENT' ||
              booking.status === 'CANCELLED_BY_PRO' ||
              isCancelledLate ||
              isCancelledOnTime ||
              isCancelledByProProposal ||
              isRefunded;
            const isConfirmed = isUpcomingBookingStatus(booking.status);
            const hasReview = !!booking.review;

            const rescheduleCount = booking.rescheduleCount || 0;
            const computedHours = computeHoursUntilBookingRecord(booking);
            const hoursRemaining = !Number.isNaN(computedHours)
              ? computedHours
              : getHoursUntilBooking
                ? getHoursUntilBooking(booking)
                : 48;
            const canAutoRefundClient = hoursRemaining >= 24;
            const isThirtyMinsPast = hoursRemaining <= -0.5;

            const handleCancelPress = () => {
              const isLateForActor = !isSeller && !canAutoRefundClient;
              setCancelErrorMsg('');
              setBookingCancelReason(
                isSeller
                  ? 'Imprevisto en la agenda del profesional'
                  : isLateForActor
                    ? 'Imprevisto de último momento (<24hs)'
                    : 'Cancelación con más de 24 hs de anticipación'
              );
              setSelectedBookingForCancel({
                booking,
                hoursRemaining,
                isLate: isLateForActor,
              });
            };

            const handleReschedulePress = () => {
              setSelectedBookingToReschedule(booking);
            };

            const handleNoShowPress = async () => {
              Alert.alert(
                '⚠️ Cliente no asistió (No-Show)',
                `¿Confirmar que el cliente no se presentó tras 30 minutos del horario pactado?`,
                [
                  { text: 'Cancelar', style: 'cancel' },
                  {
                    text: 'Sí, asentarla como Inasistencia',
                    style: 'destructive',
                    onPress: async () => {
                      const res = await settleNoShowBookingInFirestore(booking.id);
                      Alert.alert(res.success ? '✨ Inasistencia Registrada' : 'Reserva Actualizada', res.message);
                    },
                  },
                ]
              );
            };

            if (booking.isVendorSale) {
              return (
                <View
                  key={booking.id}
                  style={[styles.card, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}
                >
                  <View style={styles.cardTopRow}>
                    <View style={[styles.iconBadge, { backgroundColor: colors.primarySoft }]}>
                      <MaterialIcons name="shopping-bag" size={24} color={colors.primary} />
                    </View>
                    <View style={{ flex: 1, marginLeft: 12 }}>
                      <Text style={[styles.serviceTitle, { color: colors.textPrimary }]}>{booking.serviceName}</Text>
                      <Text style={[styles.proSub, { color: colors.textSecondary }]}>
                        Comprador: {booking.clientName}
                      </Text>
                      <Text style={[styles.dateTimeText, { color: colors.textSecondary }]}>
                        Pedido #{booking.id} • {booking.date} {booking.time}
                      </Text>
                    </View>
                    <View style={[styles.statusPill, { backgroundColor: colors.successSoft }]}>
                      <Text style={[styles.statusPillText, { color: colors.success }]}>
                        {booking.status === 'COMPLETED' ? 'ENTREGADO' : 'ENVIADO'}
                      </Text>
                    </View>
                  </View>
                  <View style={[styles.priceBox, { borderTopColor: colors.divider, borderBottomColor: colors.divider }]}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <Text style={{ fontSize: 13, color: colors.textSecondary, flex: 1, flexShrink: 1 }}>Monto Total Venta:</Text>
                      <Text style={{ fontSize: 16, fontWeight: 'bold', color: colors.success, flexShrink: 0, textAlign: 'right' }}>
                        +${(booking.totalAmount || 0).toLocaleString('es-AR')}
                      </Text>
                    </View>
                    {booking.trackingNumber && (
                      <Text style={{ fontSize: 11, color: colors.textSecondary, marginTop: 4 }}>
                        📦 Seguimiento Correo: <Text style={{ color: colors.primary, fontWeight: 'bold' }}>{booking.trackingNumber}</Text>
                      </Text>
                    )}
                  </View>
                </View>
              );
            }

            const statusStyle = getBookingStatusStyle(booking.status, colors);
            const previousScheduleLabel = statusStyle.isRescheduled
              ? formatPreviousBookingScheduleLabel(booking.previousDate, booking.previousTime)
              : null;
            const proposedScheduleLabel =
              statusStyle.isTimeSuggested && (booking.proposedDate || booking.proposedTime)
                ? formatBookingDateTime(
                    booking.proposedDate,
                    booking.proposedTime,
                    booking.proposedAppointmentDate
                  )
                : null;
            const originalScheduleLabel = formatBookingDateTime(
              booking.date,
              booking.time,
              booking.appointmentDate,
              booking.createdAt
            );

            return (
              <View
                key={booking.id}
                style={[
                  styles.card,
                  {
                    backgroundColor: colors.cardBackground,
                    borderColor: statusStyle.cardBorderColor || colors.border,
                    ...(statusStyle.cardLeftAccentColor
                      ? {
                          borderLeftWidth: 4,
                          borderLeftColor: statusStyle.cardLeftAccentColor,
                        }
                      : {}),
                  },
                ]}
              >
                <View style={styles.cardTopRow}>
                  <View
                    style={[
                      styles.iconBadge,
                      { backgroundColor: statusStyle.iconBg },
                    ]}
                  >
                    <MaterialIcons
                      name={statusStyle.iconName}
                      size={24}
                      color={statusStyle.iconColor}
                    />
                  </View>

                  <View style={{ flex: 1, marginLeft: 12 }}>
                    {(() => {
                      const displayTitle =
                        booking.services && booking.services.length > 1
                          ? booking.services.map((s: any) => s.title || s.name).join(' + ')
                          : booking.serviceTitle || booking.serviceName || 'Servicio Noon';

                      const accumulatedDuration =
                        booking.duration ||
                        booking.totalDuration ||
                        (booking.services && booking.services.length > 0
                          ? booking.services.reduce((acc: number, s: any) => acc + (Number(s.duration) || 60), 0)
                          : 60);

                      const formattedDateTime = formatBookingDateTime(
                        booking.date,
                        booking.time,
                        booking.appointmentDate,
                        booking.createdAt
                      );

                      return (
                        <>
                          <Text style={[styles.serviceTitle, { color: colors.textPrimary }]}>
                            {displayTitle}
                          </Text>
                          <Text style={[styles.proSub, { color: colors.textSecondary }]}>
                            {isSeller
                              ? `Cliente: ${booking.clientName} • Ref: #${String(booking.id || '').slice(-4).toUpperCase()}`
                              : `por ${resolveSellerDisplayName(booking, proPublicNamesByUid, 'Profesional')} • Ref: #${String(booking.id || '').slice(-4).toUpperCase()}`}
                          </Text>
                          <Text
                            style={[
                              styles.dateTimeText,
                              { color: statusStyle.dateTextColor, fontWeight: '700' },
                            ]}
                          >
                            🗓️ {formattedDateTime} ({accumulatedDuration} min)
                          </Text>

                          {statusStyle.isRescheduled && (
                            <View
                              style={{
                                flexDirection: 'row',
                                flexWrap: 'wrap',
                                alignItems: 'center',
                                gap: 6,
                                marginTop: 3,
                              }}
                            >
                              <Text
                                style={{
                                  fontSize: 11,
                                  fontWeight: '700',
                                  color: '#4338CA',
                                }}
                              >
                                Horario actualizado
                              </Text>
                              {previousScheduleLabel ? (
                                <Text
                                  style={{
                                    fontSize: 11,
                                    color: colors.textSecondary,
                                  }}
                                >
                                  • {previousScheduleLabel}
                                </Text>
                              ) : null}
                            </View>
                          )}

                          {booking.services && booking.services.length > 1 && (
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                              {booking.services.map((item: any, idx: number) => (
                                <View key={idx} style={{ backgroundColor: colors.primarySoft, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 }}>
                                  <Text style={{ fontSize: 10, color: colors.primary, fontWeight: '600' }}>
                                    • {item.title || item.name} (${Number(item.price || 0).toLocaleString('es-AR')})
                                  </Text>
                                </View>
                              ))}
                            </View>
                          )}
                        </>
                      );
                    })()}
                  </View>

                  <View
                    style={[
                      styles.statusPill,
                      {
                        backgroundColor: statusStyle.badgeBg,
                        borderColor: statusStyle.badgeBorder,
                        borderWidth: statusStyle.badgeBorder !== 'transparent' ? 1 : 0,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.statusPillText,
                        { color: statusStyle.badgeText },
                      ]}
                    >
                      {statusStyle.label}
                    </Text>
                  </View>
                </View>

                {/* Montos y Detalles */}
                <View style={[styles.priceBox, { borderTopColor: colors.divider, borderBottomColor: colors.divider }]}>
                  <Text style={[styles.priceText, { color: colors.textSecondary }]}>
                    Total: <Text style={{ color: colors.textPrimary, fontWeight: 'bold' }}>${Number(booking.totalAmount || 0).toLocaleString('es-AR')}</Text>
                    {'  '}|{'  '}
                    Seña abonada ({booking.depositPercentage || 25}%): <Text style={{ color: colors.success, fontWeight: 'bold' }}>${Number(booking.depositAmount || 0).toLocaleString('es-AR')}</Text>
                    {booking.isHomeService && booking.homeDeliveryFee > 0 ? (
                      <Text style={{ color: colors.primary, fontWeight: 'bold' }}>
                        {`  |  Traslado: +$${Number(booking.homeDeliveryFee).toLocaleString('es-AR')}`}
                      </Text>
                    ) : null}
                  </Text>
                </View>

                {/* BLOQUE BIDIRECCIONAL DE HORARIO RECOMENDADO (status === "TIME_SUGGESTED") */}
                {statusStyle.isTimeSuggested && proposedScheduleLabel && (
                  isSeller ? (
                    <View
                      style={{
                        backgroundColor: '#EEF2FF',
                        borderColor: '#A5B4FC',
                        borderWidth: 1.5,
                        borderRadius: 12,
                        padding: 12,
                        marginBottom: 12,
                        gap: 4,
                      }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <MaterialIcons name="hourglass-top" size={16} color="#4338CA" />
                        <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#4338CA', flex: 1 }}>
                          Esperando confirmación del cliente
                        </Text>
                      </View>
                      <Text style={{ fontSize: 12, color: '#312E81' }}>
                        Horario recomendado:{' '}
                        <Text style={{ fontWeight: 'bold' }}>{proposedScheduleLabel}</Text>
                      </Text>
                      {Boolean(booking.proposalMessage) && (
                        <Text style={{ fontSize: 11, color: '#4338CA', fontStyle: 'italic' }}>
                          "{booking.proposalMessage}"
                        </Text>
                      )}
                    </View>
                  ) : (
                    <View
                      style={{
                        backgroundColor: '#EEF2FF',
                        borderColor: '#818CF8',
                        borderWidth: 1.5,
                        borderRadius: 14,
                        padding: 13,
                        marginBottom: 12,
                        gap: 8,
                      }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <MaterialIcons name="schedule-send" size={18} color="#4338CA" />
                        <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#312E81', flex: 1 }}>
                          El profesional recomendó un nuevo horario
                        </Text>
                      </View>

                      <View style={{ gap: 2 }}>
                        <Text style={{ fontSize: 11.5, color: '#6B7280' }}>
                          Horario original: {originalScheduleLabel}
                        </Text>
                        <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#4338CA' }}>
                          🗓️ Nuevo horario sugerido: {proposedScheduleLabel}
                        </Text>
                      </View>

                      {Boolean(booking.proposalMessage) && (
                        <Text
                          style={{
                            fontSize: 12,
                            color: '#3730A3',
                            fontStyle: 'italic',
                            backgroundColor: '#E0E7FF',
                            paddingHorizontal: 10,
                            paddingVertical: 6,
                            borderRadius: 8,
                          }}
                        >
                          💬 "{booking.proposalMessage}"
                        </Text>
                      )}

                      <View style={styles.secondaryActionsRow}>
                        <TouchableOpacity
                          style={[
                            styles.secondaryActionBtn,
                            {
                              backgroundColor: '#4338CA',
                              borderColor: '#4338CA',
                            },
                            processingProposalId === booking.id && { opacity: 0.6 },
                          ]}
                          onPress={() => handleAcceptProposedTime(booking)}
                          disabled={processingProposalId === booking.id}
                          activeOpacity={0.85}
                        >
                          {processingProposalId === booking.id ? (
                            <ActivityIndicator size="small" color="#FFFFFF" />
                          ) : (
                            <>
                              <MaterialIcons name="check" size={16} color="#FFFFFF" style={{ marginRight: 5 }} />
                              <Text
                                style={[styles.secondaryActionText, { color: '#FFFFFF' }]}
                                numberOfLines={1}
                                adjustsFontSizeToFit
                                minimumFontScale={0.8}
                              >
                                Aceptar horario
                              </Text>
                            </>
                          )}
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[
                            styles.secondaryActionBtn,
                            {
                              backgroundColor: '#FFFFFF',
                              borderColor: '#DC2626',
                            },
                            processingProposalId === booking.id && { opacity: 0.6 },
                          ]}
                          onPress={() => setBookingToRejectProposal(booking)}
                          disabled={processingProposalId === booking.id}
                          activeOpacity={0.85}
                        >
                          <MaterialIcons name="close" size={16} color="#DC2626" style={{ marginRight: 4 }} />
                          <Text
                            style={[styles.secondaryActionText, { color: '#DC2626' }]}
                            numberOfLines={1}
                            adjustsFontSizeToFit
                            minimumFontScale={0.78}
                          >
                            No puedo / Rechazar
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )
                )}

                {(isCancelledLate || isCancelledOnTime || isCancelledByProProposal || isRefunded) && (
                  <View
                    style={{
                      backgroundColor: isCancelledLate ? '#FEF2F2' : '#EFF6FF',
                      borderColor: isCancelledLate ? '#FECACA' : '#BFDBFE',
                      borderWidth: 1,
                      borderRadius: 10,
                      paddingVertical: 8,
                      paddingHorizontal: 12,
                      marginBottom: 12,
                      gap: 2,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: 'bold',
                        color: isCancelledLate ? '#DC2626' : '#1D4ED8',
                      }}
                    >
                      {isCancelledLate
                        ? isSeller
                          ? `💰 Seña retenida y acreditada en tu billetera (+$${Number(booking.retainedDepositAmount || booking.depositAmount || 0).toLocaleString('es-AR')} ARS)`
                          : `⚠️ Cancelación fuera de término (<24hs) • Seña no reembolsable ($${Number(booking.depositAmount || 0).toLocaleString('es-AR')} ARS acreditada al profesional)`
                        : isCancelledByProProposal
                          ? `💸 Cancelado por cambio solicitado por el profesional • Reembolso íntegro (100%) de la seña ($${Number(booking.refundAmountToClient || booking.refundedAmount || booking.depositAmount || 0).toLocaleString('es-AR')} ARS) sin penalidad`
                          : `💸 Cancelación en término (>=24hs) • Seña de $${Number(booking.refundAmountToClient || booking.refundedAmount || booking.depositAmount || 0).toLocaleString('es-AR')} ARS marcada para reembolso / saldo a favor`}
                    </Text>
                    {(booking.cancellationReason || booking.refundReason) ? (
                      <Text
                        style={{
                          fontSize: 11,
                          color: isCancelledLate ? '#991B1B' : '#1E40AF',
                        }}
                      >
                        Motivo: {booking.cancellationReason || booking.refundReason}
                      </Text>
                    ) : null}
                  </View>
                )}

                {/* BLOQUE DESTACADO: SERVICIO A DOMICILIO Y DIRECCIÓN + BOTÓN ABRIR EN MAPS */}
                {booking.isHomeService && (
                  <View
                    style={{
                      backgroundColor: colors.primarySoft,
                      borderColor: colors.primary,
                      borderWidth: 1.5,
                      borderRadius: 12,
                      padding: 12,
                      marginBottom: 12,
                      gap: 6,
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                      <View
                        style={{
                          backgroundColor: colors.primary,
                          paddingHorizontal: 8,
                          paddingVertical: 3,
                          borderRadius: 6,
                        }}
                      >
                        <Text style={{ color: '#FFFFFF', fontSize: 10, fontWeight: 'bold' }}>
                          🏠 SERVICIO A DOMICILIO
                        </Text>
                      </View>

                      {Boolean(booking.clientAddress) && (
                        <TouchableOpacity
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            backgroundColor: colors.cardBackground,
                            borderColor: colors.primary,
                            borderWidth: 1,
                            paddingHorizontal: 10,
                            paddingVertical: 5,
                            borderRadius: 8,
                          }}
                          onPress={() => {
                            const fullAddr = [
                              booking.clientAddress,
                              booking.clientNeighborhood,
                            ]
                              .filter(Boolean)
                              .join(', ');
                            Linking.openURL(
                              `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddr)}`
                            ).catch(() => { });
                          }}
                        >
                          <MaterialIcons name="place" size={14} color={colors.primary} style={{ marginRight: 4 }} />
                          <Text style={{ fontSize: 11, fontWeight: 'bold', color: colors.primary }}>
                            📍 Abrir en Maps
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>

                    <Text style={{ fontSize: 13, fontWeight: 'bold', color: colors.textPrimary }}>
                      📍 Dirección: {booking.clientAddress || 'Domicilio del cliente'}
                      {booking.clientNeighborhood ? ` (${booking.clientNeighborhood})` : ''}
                    </Text>
                    {Boolean(booking.clientAddressNotes) && (
                      <Text style={{ fontSize: 12, color: colors.textSecondary }}>
                        🏢 Piso / Depto / Ref: {booking.clientAddressNotes}
                      </Text>
                    )}
                  </View>
                )}

                {/* BOTÓN DESTACADO QR DIFERENCIADO POR ROL ("LEER QR" PROFESIONAL vs "VER QR" CLIENTE) & MENÚ SECUNDARIO */}
                {isConfirmed && (
                  <View style={{ gap: 10, marginBottom: 6 }}>
                    {/* BOTÓN DESTACADO QR: visible ÚNICAMENTE si el turno está confirmado con pago aprobado y QR generado por el webhook */}
                    {isBookingQrEligible(booking) && (
                      <TouchableOpacity
                        style={[styles.qrCheckinBtn, { backgroundColor: colors.primary }]}
                        onPress={() => {
                          if (isPro) {
                            setSelectedBookingForScanner(booking);
                          } else {
                            setSelectedBookingForQR(booking);
                          }
                        }}
                        activeOpacity={0.85}
                      >
                        <MaterialIcons
                          name={isPro ? 'qr-code-scanner' : 'qr-code-2'}
                          size={20}
                          color="#FFFFFF"
                          style={{ marginRight: 8 }}
                        />
                        <Text
                          style={styles.qrCheckinBtnText}
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.88}
                        >
                          {isPro ? 'Leer QR de Check-in' : 'Ver QR de Check-in'}
                        </Text>
                      </TouchableOpacity>
                    )}

                    {/* MENÚ DE OPCIONES SECUNDARIO (misma altura, 1 línea, ícono sin solaparse) */}
                    <View style={styles.secondaryActionsRow}>
                      <TouchableOpacity
                        style={[
                          styles.secondaryActionBtn,
                          isPro
                            ? {
                                backgroundColor: '#EEF2FF',
                                borderColor: '#4338CA',
                              }
                            : {
                                backgroundColor: colors.primarySoft,
                                borderColor: colors.primary,
                              },
                        ]}
                        onPress={() => {
                          if (isPro) {
                            setSelectedBookingToRecommend(booking);
                          } else {
                            handleReschedulePress();
                          }
                        }}
                        activeOpacity={0.8}
                      >
                        <MaterialIcons
                          name={isPro ? 'schedule-send' : 'edit-calendar'}
                          size={16}
                          color={isPro ? '#4338CA' : colors.primary}
                          style={{ marginRight: 5 }}
                        />
                        <Text
                          style={[
                            styles.secondaryActionText,
                            { color: isPro ? '#4338CA' : colors.primary },
                          ]}
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.78}
                        >
                          {isPro ? 'Recomendar horario' : 'Reprogramar'}
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[
                          styles.secondaryActionBtn,
                          {
                            backgroundColor: colors.cardBackground,
                            borderColor: '#EF4444',
                          },
                        ]}
                        onPress={handleCancelPress}
                        activeOpacity={0.8}
                      >
                        <MaterialIcons
                          name={isPro || canAutoRefundClient ? 'currency-exchange' : 'cancel'}
                          size={16}
                          color="#EF4444"
                          style={{ marginRight: 5 }}
                        />
                        <Text
                          style={[styles.secondaryActionText, { color: '#EF4444' }]}
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.82}
                        >
                          Cancelar Turno
                        </Text>
                      </TouchableOpacity>
                    </View>

                    <TouchableOpacity
                      style={[styles.whatsappBtn, { backgroundColor: '#25D366' }]}
                      onPress={() => handleWhatsAppPress(booking.professional, booking.serviceName)}
                    >
                      <MaterialIcons name="chat" size={16} color="#FFFFFF" style={{ marginRight: 6 }} />
                      <Text style={styles.whatsappBtnText}>Contactar por WhatsApp</Text>
                    </TouchableOpacity>
                  </View>
                )}

                {/* Sección de Acción: Calificar o Ver Calificación Existente (solo cliente puede calificar) */}
                {isClient && isCompleted && !booking.reviewed && !hasReview && (
                  <TouchableOpacity
                    style={[styles.rateActionBtn, { backgroundColor: '#FEF3C7', borderColor: '#F59E0B', marginTop: 6 }]}
                    onPress={() => handleOpenRatingModal(booking)}
                    activeOpacity={0.85}
                  >
                    <MaterialIcons name="star" size={18} color="#D97706" style={{ marginRight: 6 }} />
                    <Text style={[styles.rateActionBtnText, { color: '#B45309' }]}>
                      ★ Calificar Atención
                    </Text>
                  </TouchableOpacity>
                )}

                {isCompleted && (booking.reviewed || hasReview) && (
                  <View style={[styles.reviewDoneBox, { backgroundColor: colors.background, borderColor: colors.border, marginTop: 6 }]}>
                    <View style={styles.reviewDoneHeader}>
                      <Text style={[styles.reviewDoneLabel, { color: colors.textSecondary }]}>
                        Tu calificación:
                      </Text>
                      <View style={{ flexDirection: 'row', gap: 2 }}>
                        {[1, 2, 3, 4, 5].map((star) => (
                          <MaterialIcons
                            key={star}
                            name={star <= (booking.reviewRating || booking.review?.rating || 5) ? 'star' : 'star-border'}
                            size={16}
                            color={star <= (booking.reviewRating || booking.review?.rating || 5) ? '#FFB800' : colors.textSecondary}
                          />
                        ))}
                      </View>
                    </View>

                    {(booking.reviewComment || booking.review?.comment) ? (
                      <Text style={[styles.reviewDoneComment, { color: colors.textPrimary }]}>
                        "{booking.reviewComment || booking.review?.comment}"
                      </Text>
                    ) : null}
                  </View>
                )}
              </View>
            );
          })
        )}

        <View style={{ height: 40 }} />
      </ScrollView>

      {/* MODAL DE QR AISLADO POR DOCUMENTO DE RESERVA (Solo renderiza QR si está confirmado y aprobado por webhook) */}
      <Modal
        visible={selectedBookingForQR !== null && isBookingQrEligible(selectedBookingForQR)}
        transparent={true}
        animationType="fade"
      >
        <View style={[styles.modalBg, { backgroundColor: colors.overlay }]}>
          <View style={[styles.qrModalContent, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
            <View style={styles.qrModalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <MaterialIcons name="qr-code-2" size={24} color={colors.primary} />
                <Text style={[styles.qrModalTitle, { color: colors.textPrimary }]}>Código QR de Check-in</Text>
              </View>
              <TouchableOpacity onPress={() => setSelectedBookingForQR(null)}>
                <MaterialIcons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <Text style={[styles.qrModalSub, { color: colors.textSecondary }]}>
              Reserva: <Text style={{ color: colors.textPrimary, fontWeight: 'bold' }}>{selectedBookingForQR?.serviceName}</Text> • {selectedBookingForQR?.professional}
            </Text>

            {isBookingQrEligible(selectedBookingForQR) ? (
              <View style={styles.qrCodeBoxLarge}>
                <QRCode
                  value={String(selectedBookingForQR?.qrCodeId || selectedBookingForQR?.qrToken)}
                  size={190}
                  color="#18181B"
                  backgroundColor="#FFFFFF"
                />
              </View>
            ) : null}

            {selectedBookingForQR?.id ? (
              <Text style={[styles.qrCodeIdText, { color: colors.primary }]}>
                Ref: #{String(selectedBookingForQR.id).slice(-4).toUpperCase()}
              </Text>
            ) : null}

            <View style={[styles.qrModalNotice, { backgroundColor: colors.successSoft, borderColor: colors.success }]}>
              <MaterialIcons name="verified-user" size={20} color={colors.success} style={{ marginRight: 8 }} />
              <Text style={[styles.qrModalNoticeText, { color: colors.success }]}>
                Mostrá este código QR a la profesional al finalizar tu servicio. Al escanearlo, se validará tu asistencia y el cumplimiento del turno.
              </Text>
            </View>

            <TouchableOpacity
              style={[styles.modalPrimaryBtn, { backgroundColor: colors.primary, marginTop: 14 }]}
              onPress={() => setSelectedBookingForQR(null)}
            >
              <Text style={styles.modalPrimaryBtnText}>Cerrar QR</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* MODAL DE REPROGRAMACIÓN CON DISPONIBILIDAD REAL DEL PROFESIONAL */}
      <RescheduleBookingModal
        visible={Boolean(selectedBookingToReschedule)}
        booking={selectedBookingToReschedule}
        actorRole={isSeller ? 'seller' : 'client'}
        onClose={() => setSelectedBookingToReschedule(null)}
        onRescheduled={(res) => {
          rescheduleBooking(res.bookingId, res.newDateIso, res.newTime);
          setActionFeedbackBanner(
            `¡Turno reprogramado para ${res.formattedDateTime}! El horario anterior quedó liberado y notificamos al profesional.`
          );
        }}
      />

      {/* MODAL DE CONFIRMACIÓN DE CANCELACIÓN CON POLÍTICA DE 24 HORAS */}
      <Modal
        visible={Boolean(selectedBookingForCancel)}
        transparent={true}
        animationType="fade"
        onRequestClose={() => {
          if (!isProcessingBookingCancel) {
            setSelectedBookingForCancel(null);
          }
        }}
      >
        <View style={[styles.modalBg, { backgroundColor: colors.overlay }]}>
          <View style={[styles.qrModalContent, { backgroundColor: colors.cardBackground, borderColor: colors.border, alignItems: 'stretch' }]}>
            <View style={styles.qrModalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                <MaterialIcons
                  name={selectedBookingForCancel?.isLate ? 'warning-amber' : 'currency-exchange'}
                  size={24}
                  color="#DC2626"
                />
                <Text style={[styles.qrModalTitle, { color: colors.textPrimary, flex: 1 }]}>
                  {isSeller
                    ? 'Cancelar Turno y Reembolsar Seña'
                    : selectedBookingForCancel?.isLate
                      ? 'Cancelar Turno (< 24 hs)'
                      : 'Cancelar Turno en Término'}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setSelectedBookingForCancel(null)}
                disabled={isProcessingBookingCancel}
              >
                <MaterialIcons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            {selectedBookingForCancel ? (
              <View
                style={{
                  backgroundColor: selectedBookingForCancel.isLate ? '#FEF2F2' : '#ECFDF5',
                  borderColor: selectedBookingForCancel.isLate ? '#FCA5A5' : '#6EE7B7',
                  borderWidth: 1,
                  borderRadius: 12,
                  padding: 12,
                  marginBottom: 12,
                  gap: 4,
                }}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: 'bold',
                    color: selectedBookingForCancel.isLate ? '#B91C1C' : '#047857',
                  }}
                >
                  ⏱️ {formatHoursRemainingLabel(selectedBookingForCancel.hoursRemaining)}
                </Text>
                <Text
                  style={{
                    fontSize: 12,
                    color: selectedBookingForCancel.isLate ? '#7F1D1D' : '#065F46',
                    lineHeight: 18,
                  }}
                >
                  {isSeller
                    ? `Al cancelar este turno de ${selectedBookingForCancel.booking?.serviceTitle || selectedBookingForCancel.booking?.serviceName || 'Servicio'}, la seña de $${Number(selectedBookingForCancel.booking?.depositAmount || 0).toLocaleString('es-AR')} ARS será marcada para reembolso al cliente.`
                    : selectedBookingForCancel.isLate
                      ? `Faltan menos de 24 horas para tu turno. Según la política de Noon, la seña abonada ($${Number(selectedBookingForCancel.booking?.depositAmount || 0).toLocaleString('es-AR')} ARS) NO se reintegra y se acreditará automáticamente al profesional.`
                      : `Faltan 24 horas o más para tu turno. Tu seña de $${Number(selectedBookingForCancel.booking?.depositAmount || 0).toLocaleString('es-AR')} ARS quedará marcada para reembolso / saldo a favor y no se acreditará como penalidad al profesional.`}
                </Text>
              </View>
            ) : null}

            <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.textPrimary, marginBottom: 6 }}>
              Motivo de la cancelación (opcional)
            </Text>
            <TextInput
              style={{
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.background,
                color: colors.textPrimary,
                borderRadius: 12,
                paddingHorizontal: 12,
                paddingVertical: 10,
                fontSize: 13,
                marginBottom: 12,
              }}
              value={bookingCancelReason}
              onChangeText={setBookingCancelReason}
              placeholder="Ingresa el motivo de la cancelación..."
              placeholderTextColor={colors.textSecondary}
            />

            {Boolean(cancelErrorMsg) && (
              <Text style={{ fontSize: 12, color: '#DC2626', fontWeight: '600', marginBottom: 10 }}>
                ⚠️ {cancelErrorMsg}
              </Text>
            )}

            <TouchableOpacity
              style={[
                styles.modalPrimaryBtn,
                { backgroundColor: '#DC2626', flexDirection: 'row', justifyContent: 'center', gap: 6 },
                isProcessingBookingCancel && { opacity: 0.6 },
              ]}
              onPress={handleConfirmBookingCancel}
              disabled={isProcessingBookingCancel}
            >
              {isProcessingBookingCancel ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  <MaterialIcons
                    name={selectedBookingForCancel?.isLate ? 'cancel' : 'currency-exchange'}
                    size={18}
                    color="#FFFFFF"
                  />
                  <Text style={styles.modalPrimaryBtnText}>
                    {selectedBookingForCancel?.isLate
                      ? 'Confirmar Cancelación sin Reembolso'
                      : `Confirmar Cancelación ($${Number(selectedBookingForCancel?.booking?.depositAmount || 0).toLocaleString('es-AR')})`}
                  </Text>
                </>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={{ paddingVertical: 12, alignItems: 'center', marginTop: 4 }}
              onPress={() => setSelectedBookingForCancel(null)}
              disabled={isProcessingBookingCancel}
            >
              <Text style={{ fontSize: 13, fontWeight: '600', color: colors.textSecondary }}>
                Volver sin cancelar
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* MODAL RECOMENDAR NUEVO HORARIO (ROL PROFESIONAL -> CLIENTE) */}
      <RecommendTimeModal
        visible={Boolean(selectedBookingToRecommend)}
        booking={selectedBookingToRecommend}
        professionalUid={auth.currentUser?.uid || user?.uid || ''}
        onClose={() => setSelectedBookingToRecommend(null)}
        onRecommended={(res) => {
          setActionFeedbackBanner(res.message);
        }}
      />

      {/* MODAL CONFIRMAR RECHAZO DE PROPUESTA DEL PROFESIONAL (REEMBOLSO 100% SIN PENALIDAD) */}
      <Modal
        visible={Boolean(bookingToRejectProposal)}
        transparent={true}
        animationType="fade"
        onRequestClose={() => {
          if (!processingProposalId) setBookingToRejectProposal(null);
        }}
      >
        <View style={[styles.modalBg, { backgroundColor: colors.overlay }]}>
          <View
            style={[
              styles.qrModalContent,
              {
                backgroundColor: colors.cardBackground,
                borderColor: colors.border,
                alignItems: 'stretch',
              },
            ]}
          >
            <View style={styles.qrModalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                <MaterialIcons name="currency-exchange" size={24} color="#2563EB" />
                <Text style={[styles.qrModalTitle, { color: colors.textPrimary, flex: 1 }]}>
                  Rechazar cambio y cancelar
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setBookingToRejectProposal(null)}
                disabled={Boolean(processingProposalId)}
              >
                <MaterialIcons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <View
              style={{
                backgroundColor: '#EFF6FF',
                borderColor: '#BFDBFE',
                borderWidth: 1,
                borderRadius: 12,
                padding: 12,
                marginBottom: 14,
                gap: 4,
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#1D4ED8' }}>
                💸 Reembolso íntegro (100%) sin penalidad
              </Text>
              <Text style={{ fontSize: 12, color: '#1E3A8A', lineHeight: 18 }}>
                Como el cambio de horario fue solicitado por el profesional y no podés asistir, el turno se cancelará sin aplicar la regla de 24 hs y tu seña completa de $
                {Number(bookingToRejectProposal?.depositAmount || 0).toLocaleString('es-AR')} ARS volverá a tu favor.
              </Text>
            </View>

            <TouchableOpacity
              style={[
                styles.modalPrimaryBtn,
                { backgroundColor: '#DC2626', flexDirection: 'row', justifyContent: 'center', gap: 6 },
                Boolean(processingProposalId) && { opacity: 0.6 },
              ]}
              onPress={handleConfirmRejectProposedTime}
              disabled={Boolean(processingProposalId)}
            >
              {processingProposalId ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.modalPrimaryBtnText}>
                  Confirmar rechazo y reembolso 100%
                </Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={{ paddingVertical: 12, alignItems: 'center', marginTop: 4 }}
              onPress={() => setBookingToRejectProposal(null)}
              disabled={Boolean(processingProposalId)}
            >
              <Text style={{ fontSize: 13, fontWeight: '600', color: colors.textSecondary }}>
                Volver
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* MODAL ESCÁNER QR CON CÁMARA (ROL PROFESIONAL: LEER QR DE CHECK-IN) */}
      <QRCheckInScannerModal
        visible={Boolean(selectedBookingForScanner)}
        professionalUid={auth.currentUser?.uid || user?.uid || ''}
        expectedBooking={selectedBookingForScanner}
        onClose={() => setSelectedBookingForScanner(null)}
        onCheckedIn={(res) => {
          setActionFeedbackBanner(res.message);
        }}
      />

      {/* Modal Rating Estilo Uber */}
      <RatingModal
        visible={!!selectedBookingToRate}
        booking={selectedBookingToRate}
        isSubmitting={isSubmittingReview}
        onClose={handleRatingClose}
        onSubmit={handleRatingSubmit}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  tabsWrapper: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 10,
    gap: 8,
    zIndex: 10,
  },
  tabPill: {
    flex: 1,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 20,
    borderWidth: 1,
  },
  tabPillText: { fontSize: 12.5 },
  scrollContent: { paddingHorizontal: 16, paddingBottom: 100 },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    marginTop: 40,
  },
  emptyTitle: { fontSize: 18, fontWeight: 'bold', marginBottom: 6 },
  emptySub: { fontSize: 13, textAlign: 'center', marginBottom: 20 },
  exploreBtn: { paddingHorizontal: 20, paddingVertical: 12, borderRadius: 25 },
  exploreBtnText: { color: '#FFFFFF', fontWeight: 'bold', fontSize: 14 },

  card: { borderRadius: 16, padding: 16, marginBottom: 14, borderWidth: 1, overflow: 'hidden' },
  cardTopRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  iconBadge: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
  serviceTitle: { fontSize: 16, fontWeight: 'bold', marginBottom: 2 },
  proSub: { fontSize: 12, marginBottom: 4 },
  dateTimeText: { fontSize: 12 },
  statusPill: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, flexShrink: 0, alignSelf: 'flex-start' },
  statusPillText: { fontSize: 10, fontWeight: 'bold' },

  priceBox: {
    marginTop: 12,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    marginBottom: 12,
  },
  priceText: { fontSize: 12 },

  qrCheckinBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 13,
    borderRadius: 12,
    elevation: 2,
  },
  qrCheckinBtnText: { color: '#FFFFFF', fontWeight: 'bold', fontSize: 14 },

  rateActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1.5,
  },
  rateActionBtnText: { fontSize: 13, fontWeight: 'bold' },
  secondaryActionsRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 8,
  },
  secondaryActionBtn: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1.5,
    overflow: 'hidden',
  },
  secondaryActionText: {
    fontSize: 12.5,
    fontWeight: 'bold',
    flexShrink: 1,
  },

  reviewDoneBox: { borderRadius: 12, padding: 12, borderWidth: 1 },
  reviewDoneHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  reviewDoneLabel: { fontSize: 12, fontWeight: '600' },
  reviewDoneComment: { fontSize: 13, fontStyle: 'italic', marginTop: 4 },

  whatsappBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: 10,
  },
  whatsappBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: 'bold' },

  /* Modal QR Aislado */
  modalBg: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
  qrModalContent: {
    width: '90%',
    padding: 24,
    borderRadius: 24,
    borderWidth: 1,
    alignItems: 'center',
  },
  qrModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    width: '100%',
    marginBottom: 10,
  },
  qrModalTitle: { fontSize: 18, fontWeight: 'bold' },
  qrModalSub: { fontSize: 13, marginBottom: 16, textAlign: 'center' },
  qrCodeBoxLarge: {
    padding: 16,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    marginBottom: 10,
  },
  qrCodeIdText: { fontSize: 13, fontWeight: 'bold', marginBottom: 14 },
  qrModalNotice: {
    flexDirection: 'row',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    marginTop: 4,
  },
  qrModalNoticeText: { fontSize: 11, lineHeight: 16, flex: 1, fontWeight: '500' },
  modalPrimaryBtn: {
    paddingVertical: 13,
    paddingHorizontal: 24,
    borderRadius: 20,
    width: '100%',
    alignItems: 'center',
  },
  modalPrimaryBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: 'bold' },
});
