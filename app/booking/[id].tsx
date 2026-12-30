import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Image,
  TouchableOpacity,
  ScrollView,
  Alert,
  Modal,
  ActivityIndicator,
  Platform,
  AppState,
  TextInput,
  Linking,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import QRCode from 'react-native-qrcode-svg';
import { CLIENT_DATA_MOCK } from '../(tabs)/index';
import { useBooking } from '../../context/BookingContext';
import { useTheme } from '../../context/ThemeContext';
import { processDepositPayment } from '../../services/paymentService';
import {
  initiateUnifiedPayment,
  sanitizeFirestoreData,
  verifyPaymentStatusByExternalReference,
} from '../../services/checkoutService';
import { safeOnSnapshot } from '../../utils/safeFirestore';

import { openWhatsAppContact } from '../../utils/whatsapp';
import { handleSafeClose } from '../../utils/navigation';
import { auth, db } from '../../config/firebase';
import { doc, onSnapshot, getDoc, setDoc, updateDoc, serverTimestamp, increment, collection, query, where, Timestamp } from 'firebase/firestore';
import { RatingModal } from '../../components/RatingModal';
import { RescheduleBookingModal } from '../../components/RescheduleBookingModal';
import {
  cancelBookingWith24hPolicy,
  filterPastSlotsForDate,
  isBlockingBookingStatus,
  SellerAvailabilityData,
  subscribeSellerAvailabilityAndBusySlots,
} from '../../services/bookingLifecycleService';
import { RatingReviewData } from '../../context/BookingContext';
import { submitReviewToFirestore } from '../../services/reviewService';
import {
  notifyBookingPaidInApp,
  notifyBookingStatusChangeInApp,
} from '../../services/notificationService';
import { scheduleReviewReminderNotifications } from '../../services/notificationService';
import { useAuth } from '../../context/AuthContext';
import {
  getPublicDisplayName,
  formatPublicUserName,
  cleanServiceTitle,
  isEmailOrHandleLike,
} from '../../utils/privacy';
import { reverseGeocodeCurrentLocation } from '../../utils/location';
import {
  buildLocalAppointmentDate,
  calculateBookingPricing,
  formatBookingDateTime,
  generateLocalCalendarDays,
  isConfirmedBookingStatus,
  isBookingQrEligible,
  parseBookingDateToLocalDate,
  resolveSellerDisplayName,
  resolveSellerIdFromRecord,
  resolveServiceDurationMinutes,
  toLocalISODateString,
} from '../../utils/bookingUtils';

export default function BookingScreen() {
  const router = useRouter();
  const {
    id: rawParamId,
    serviceId: rawParamServiceId,
    specialist,
    specialistSpecialty,
    specialistPhoto,
  } = useLocalSearchParams<{
    id: string;
    serviceId?: string;
    specialist?: string;
    specialistSpecialty?: string;
    specialistPhoto?: string;
  }>();
  const id = String(
    (Array.isArray(rawParamServiceId) ? rawParamServiceId[0] : rawParamServiceId) ||
      (Array.isArray(rawParamId) ? rawParamId[0] : rawParamId) ||
      ''
  ).trim();
  const fallbackRouteId = String(
    (Array.isArray(rawParamId) ? rawParamId[0] : rawParamId) || ''
  ).trim();
  const { services, createBooking } = useBooking();
  const { colors } = useTheme();
  const { userData } = useAuth();

  const getInitials = (fullName: string): string => {
    const parts = (fullName || '').trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return 'ES';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  };

  const [firestoreService, setFirestoreService] = useState<any>(null);
  const [proProfileData, setProProfileData] = useState<any>(null);
  const [bookingData, setBookingData] = useState<any>(null);
  const [resolvedProPublicName, setResolvedProPublicName] = useState<string>('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!id && !fallbackRouteId) {
      setLoading(false);
      return;
    }

    let isMounted = true;

    const loadProProfile = async (proUid?: string) => {
      const cleanProUid = String(proUid || '').trim();
      if (!cleanProUid || cleanProUid === 'pro_default' || cleanProUid === '1') return;
      try {
        const proSnap = await getDoc(doc(db, 'users', cleanProUid));
        if (proSnap.exists() && isMounted) {
          const d = proSnap.data();
          setProProfileData({ id: proSnap.id, ...d });
          const publicName = getPublicDisplayName(d, '');
          if (publicName) {
            setResolvedProPublicName(publicName);
          }
        }
      } catch {}
    };

    const fetchServiceOrBooking = async () => {
      try {
        setLoading(true);
        const primaryId = id || fallbackRouteId;

        // 1. Consultar directamente Firestore en la colección `services` (lectura pública)
        let loadedService: any = null;
        if (primaryId) {
          const serviceSnap = await getDoc(doc(db, 'services', primaryId));
          if (serviceSnap.exists()) {
            loadedService = { id: serviceSnap.id, ...serviceSnap.data() };
          }
        }

        // Si se pasó tanto id del salón como serviceId y difieren, probar con fallbackRouteId
        if (!loadedService && fallbackRouteId && fallbackRouteId !== primaryId) {
          const altServiceSnap = await getDoc(doc(db, 'services', fallbackRouteId));
          if (altServiceSnap.exists()) {
            loadedService = { id: altServiceSnap.id, ...altServiceSnap.data() };
          }
        }

        if (loadedService) {
          if (isMounted) {
            setFirestoreService(loadedService);
          }
          await loadProProfile(resolveSellerIdFromRecord(loadedService));
          return;
        }

        // 2. Si no es un ID de `services`, verificar de forma segura si corresponde a una reserva existente en `bookings/{id}`
        try {
          const bookingSnap = await getDoc(doc(db, 'bookings', primaryId));
          if (bookingSnap.exists()) {
            const bData: any = { id: bookingSnap.id, ...bookingSnap.data() };
            if (isMounted) {
              setBookingData(bData);
              setConfirmedBookingId(bookingSnap.id);
              setActiveBookingId(bookingSnap.id);
            }

            const linkedServiceId = String(bData.serviceId || '').trim();
            if (linkedServiceId) {
              const linkedServiceSnap = await getDoc(doc(db, 'services', linkedServiceId));
              if (linkedServiceSnap.exists() && isMounted) {
                loadedService = { id: linkedServiceSnap.id, ...linkedServiceSnap.data() };
                setFirestoreService(loadedService);
              }
            }
            await loadProProfile(
              resolveSellerIdFromRecord(bData) || resolveSellerIdFromRecord(loadedService)
            );
          }
        } catch {
          // Ignorar si primaryId no es un booking del usuario actual
        }
      } catch (err) {
        console.error('Error al cargar servicio desde Firestore:', err);
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    };

    fetchServiceOrBooking();
    return () => {
      isMounted = false;
    };
  }, [id, fallbackRouteId]);

  const ctxService = services.find((s) => s.id === id);
  const mockService = CLIENT_DATA_MOCK.find((s) => s.id === id);

  const firestoreImg =
    firestoreService?.imageUrl ||
    (Array.isArray(firestoreService?.images) ? firestoreService.images[0] : '') ||
    firestoreService?.image ||
    (firestoreService?.imageUrls && firestoreService?.imageUrls[0]) ||
    '';

  const rawServiceName =
    firestoreService?.title ||
    firestoreService?.name ||
    (ctxService ? ctxService.name : mockService ? mockService.name : 'Servicio Noon');
  const serviceName = cleanServiceTitle(rawServiceName, 'Servicio Noon');

  const resolvedSellerId =
    resolveSellerIdFromRecord(firestoreService) ||
    resolveSellerIdFromRecord(bookingData) ||
    '';

  const professionalName =
    resolvedProPublicName ||
    resolveSellerDisplayName(
      firestoreService || bookingData || ctxService || mockService,
      undefined,
      'Profesional'
    );
  const serviceDurationMinutes = resolveServiceDurationMinutes(
    firestoreService || ctxService,
    60
  );
  const categoryName = firestoreService?.category || (ctxService ? ctxService.category : (mockService ? mockService.category : 'Uñas'));
  const imageUrl = firestoreImg || (mockService ? mockService.image : '');

  const baseServiceAmount =
    Number(firestoreService?.price) ||
    (ctxService
      ? ctxService.price
      : mockService
        ? parseInt(mockService.price.replace('$', '').replace('.', ''), 10) || 12000
        : 12000);
  const serviceModality: 'salon' | 'home' | 'both' =
    firestoreService?.modality === 'home' || firestoreService?.modality === 'both'
      ? firestoreService.modality
      : 'salon';
  const serviceHomeDeliveryFee = Number(firestoreService?.homeDeliveryFee) || 0;
  const serviceCoverageZones = firestoreService?.coverageZones || '';

  const [selectedAttendanceMode, setSelectedAttendanceMode] = useState<'salon' | 'home'>('salon');
  const [clientAddress, setClientAddress] = useState('');
  const [clientAddressNotes, setClientAddressNotes] = useState('');
  const [clientNeighborhood, setClientNeighborhood] = useState('');
  const [isLocatingAddress, setIsLocatingAddress] = useState(false);

  useEffect(() => {
    if (serviceModality === 'home') {
      setSelectedAttendanceMode('home');
    } else if (serviceModality === 'salon') {
      setSelectedAttendanceMode('salon');
    }
  }, [serviceModality]);

  const isHomeServiceSelected =
    serviceModality === 'home' ||
    (serviceModality === 'both' && selectedAttendanceMode === 'home');
  const appliedHomeDeliveryFee = isHomeServiceSelected ? serviceHomeDeliveryFee : 0;
  const totalAmount = baseServiceAmount + appliedHomeDeliveryFee;

  const depositType = firestoreService?.depositType || (ctxService ? ctxService.depositType : 'percentage');
  const depositValue = Number(firestoreService?.depositValue) || (ctxService ? ctxService.depositValue : 25);

  const pricing = calculateBookingPricing({
    totalAmount,
    depositType,
    depositValue,
  });
  const reservationFee = pricing.depositAmount;
  const remainingAmount = pricing.remainingAmount;
  const effectiveDepositPercentage = pricing.effectivePercentage;

  const handleUseCurrentLocation = async () => {
    try {
      setIsLocatingAddress(true);
      const result = await reverseGeocodeCurrentLocation();
      if (result) {
        if (result.streetAndNumber) setClientAddress(result.streetAndNumber);
        if (result.neighborhood) setClientNeighborhood(result.neighborhood);
      }
    } finally {
      setIsLocatingAddress(false);
    }
  };

  const [mockDays] = useState(() => generateLocalCalendarDays(14));
  const [selectedTime, setSelectedTime] = useState<string | null>(null);
  const [selectedDateIso, setSelectedDateIso] = useState<string>(
    () => generateLocalCalendarDays(1)[0].dateIso
  );
  const todayDateIso = mockDays[0]?.dateIso || toLocalISODateString(new Date());

  // Estados del Checkout y Pasarela de Pago Unificada con Noon Market
  const [isCheckoutModalVisible, setCheckoutModalVisible] = useState(false);
  const [isProcessingPayment, setProcessingPayment] = useState(false);
  const [isVerifyingPaymentReturn, setIsVerifyingPaymentReturn] = useState(false);
  const [showSuccessBanner, setShowSuccessBanner] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<'mercadopago' | 'card'>('mercadopago');
  const [confirmedBookingId, setConfirmedBookingId] = useState<string | null>(null);
  const [activeBookingId, setActiveBookingId] = useState<string | null>(null);
  const [awaitingExternalTabBookingId, setAwaitingExternalTabBookingId] = useState<string>('');
  const [lastBookingCheckoutUrl, setLastBookingCheckoutUrl] = useState<string>('');
  const [existingBookings, setExistingBookings] = useState<any[]>([]);
  const [sellerAvailability, setSellerAvailability] = useState<SellerAvailabilityData | null>(null);
  const [isReviewModalVisible, setReviewModalVisible] = useState(false);
  const [isSubmittingReview, setIsSubmittingReview] = useState(false);
  const [isRescheduleModalOpen, setIsRescheduleModalOpen] = useState(false);
  const hasRedirectedToBookingsRef = React.useRef(false);

  useEffect(() => {
    const uid = auth.currentUser?.uid;
    if (!uid) {
      setExistingBookings([]);
      return;
    }

    try {
      const q = query(
        collection(db, 'bookings'),
        where('clientId', '==', uid)
      );
      const unsubscribe = safeOnSnapshot(
        q,
        (snapshot) => {
          const list: any[] = [];
          snapshot.forEach((docSnap: any) => {
            const d = docSnap.data();
            if (isBlockingBookingStatus(d?.status)) {
              list.push({ id: docSnap.id, ...d });
            }
          });
          setExistingBookings(list);
        },
        'BookingDetail:clientBookings'
      );
      return () => unsubscribe();
    } catch (err) {
      console.warn('Error al escuchar bookings en Firestore:', err);
    }
  }, []);

  // Escuchar en tiempo real la disponibilidad laboral y turnos ocupados del vendedor
  useEffect(() => {
    if (!resolvedSellerId) {
      setSellerAvailability(null);
      return;
    }
    const unsub = subscribeSellerAvailabilityAndBusySlots(
      resolvedSellerId,
      undefined,
      serviceDurationMinutes,
      (data) => {
        setSellerAvailability(data);
      }
    );
    return () => unsub();
  }, [resolvedSellerId, serviceDurationMinutes]);

  const targetBookingId =
    confirmedBookingId ||
    activeBookingId ||
    awaitingExternalTabBookingId ||
    (bookingData ? bookingData.id : null);

  const completeBookingAndRedirectToMisTurnos = (confirmedId: string) => {
    if (!confirmedId || hasRedirectedToBookingsRef.current) return;
    hasRedirectedToBookingsRef.current = true;

    // Cerrar cualquier modal o loader abierto inmediatamente
    setProcessingPayment(false);
    setIsVerifyingPaymentReturn(false);
    setAwaitingExternalTabBookingId('');
    setCheckoutModalVisible(false);
    setConfirmedBookingId(null);
    setShowSuccessBanner(true);

    if (Platform.OS !== 'web') {
      Alert.alert(
        '¡Reserva confirmada!',
        '¡Reserva confirmada! Tu turno y código QR ya figuran en Mis Turnos.'
      );
    }

    router.replace({
      pathname: '/(tabs)/bookings',
      params: { justConfirmed: '1', bookingId: confirmedId },
    } as any);
  };

  const handlePaymentNotCompleted = async (abandonedBookingId?: string) => {
    setProcessingPayment(false);
    setIsVerifyingPaymentReturn(false);
    setAwaitingExternalTabBookingId('');
    setCheckoutModalVisible(false);

    if (abandonedBookingId) {
      try {
        const bRef = doc(db, 'bookings', abandonedBookingId);
        const snap = await getDoc(bRef).catch(() => null);
        if (snap?.exists()) {
          const st = String(snap.data()?.status || '').toUpperCase();
          if (st === 'PENDING_PAYMENT' || st === 'PENDING') {
            await updateDoc(bRef, {
              status: 'PAYMENT_FAILED',
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          }
        }
      } catch {}
    }

    // Limpiar el ID fallido para que al reintentar genere una nueva reserva limpia en pending_payment
    setActiveBookingId('');
    setBookingData(null);

    const failMsg = 'No se pudo completar el pago. Tu turno no fue reservado.';
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      if (window.confirm(`${failMsg}\n\n¿Querés reintentar el pago ahora?`)) {
        setCheckoutModalVisible(true);
      }
    } else {
      Alert.alert('Pago no completado', failMsg, [
        { text: 'Cerrar', style: 'cancel' },
        {
          text: 'Reintentar',
          onPress: () => setCheckoutModalVisible(true),
        },
      ]);
    }
  };

  const checkBookingStatus = async (
    overrideId?: string,
    options?: { markFailedIfUnpaid?: boolean }
  ) => {
    const checkId =
      overrideId || awaitingExternalTabBookingId || activeBookingId || targetBookingId;
    if (!checkId || hasRedirectedToBookingsRef.current) return;

    try {
      setIsVerifyingPaymentReturn(true);
      const verification = await verifyPaymentStatusByExternalReference({
        type: 'booking',
        recordId: checkId,
      });

      if (verification.isPaid && isBookingQrEligible(verification.data)) {
        completeBookingAndRedirectToMisTurnos(checkId);
        return;
      }

      if (verification.failed) {
        await handlePaymentNotCompleted(checkId);
        return;
      }

      // Si el pago figura aprobado en MP pero el webhook aún está procesando, aguardar brevemente a que Firestore refleje CONFIRMED + QR
      if (verification.awaitingWebhook) {
        await new Promise((resolve) => setTimeout(resolve, 2500));
        const recheck = await verifyPaymentStatusByExternalReference({
          type: 'booking',
          recordId: checkId,
        });
        if (recheck.isPaid && isBookingQrEligible(recheck.data)) {
          completeBookingAndRedirectToMisTurnos(checkId);
          return;
        }
      }

      if (options?.markFailedIfUnpaid) {
        await handlePaymentNotCompleted(checkId);
      }
    } catch (error) {
      console.warn('Advertencia al revalidar estado del turno:', error);
    } finally {
      setIsVerifyingPaymentReturn(false);
    }
  };

  // Revalidar el estado de la reserva al volver a primer plano (AppState active) y sincronización entre pestañas web
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextAppState) => {
      if (nextAppState === 'active') {
        checkBookingStatus();
      }
    });

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const handleWindowFocus = () => {
        checkBookingStatus();
      };
      const handleCrossTabMessage = (event: MessageEvent) => {
        if (
          event.data?.type === 'NOON_BOOKING_WEBHOOK_CHECK' &&
          event.data?.bookingId
        ) {
          checkBookingStatus(event.data.bookingId);
        }
      };

      window.addEventListener('focus', handleWindowFocus);
      window.addEventListener('message', handleCrossTabMessage);

      return () => {
        subscription.remove();
        window.removeEventListener('focus', handleWindowFocus);
        window.removeEventListener('message', handleCrossTabMessage);
      };
    }

    return () => subscription.remove();
  }, [
    targetBookingId,
    activeBookingId,
    awaitingExternalTabBookingId,
    confirmedBookingId,
    id,
    serviceName,
    professionalName,
    selectedDateIso,
    selectedTime,
    totalAmount,
    reservationFee,
    remainingAmount,
  ]);

  // Escuchador reactivo en tiempo real con Firestore (`safeOnSnapshot` sobre `bookings/{bookingId}`)
  useEffect(() => {
    const currentUid = auth.currentUser?.uid;
    if (!targetBookingId || !currentUid) return;

    const bookingRef = doc(db, 'bookings', targetBookingId);
    const unsubscribe = safeOnSnapshot(
      bookingRef,
      (docSnap: any) => {
        if (docSnap.exists()) {
          const data = docSnap.data();
          setBookingData({ id: docSnap.id, ...data });

          const st = String(data?.status || '').toUpperCase();
          if (isBookingQrEligible({ id: docSnap.id, ...data })) {
            completeBookingAndRedirectToMisTurnos(docSnap.id);
            return;
          }

          if (st === 'PAYMENT_FAILED') {
            handlePaymentNotCompleted(docSnap.id);
            return;
          }

          // Si pasa a COMPLETED y aún no fue calificado por el cliente:
          if (st === 'COMPLETED' && !data?.reviewed) {
            setReviewModalVisible(true);
          }
        }
      },
      'BookingDetail:activeBooking'
    );

    return () => unsubscribe();
  }, [targetBookingId, confirmedBookingId]);

  // Handlers para Reprogramación y Cancelación (conectados al ciclo de vida real con disponibilidad del vendedor y política 24hs)
  const handleReschedulePress = () => {
    setIsRescheduleModalOpen(true);
  };

  const handleCancelPress = () => {
    const currentBookingId = targetBookingId;
    if (!currentBookingId) return;

    const executeCancel = async () => {
      try {
        const res = await cancelBookingWith24hPolicy({
          bookingId: currentBookingId,
          actorRole: 'client',
        });
        setBookingData((prev: any) => ({
          ...prev,
          status: res.status,
          depositRefunded: res.refundMarkedForClient,
          depositRetainedBySeller: res.creditedToSeller,
        }));
        if (Platform.OS === 'web' && typeof window !== 'undefined') {
          window.alert(res.message);
        } else {
          Alert.alert(
            res.isLate ? 'Turno Cancelado (<24hs)' : 'Turno Cancelado en Término',
            res.message
          );
        }
      } catch (error: any) {
        const msg = error?.message || 'No se pudo procesar la cancelación. Por favor reintentá.';
        if (Platform.OS === 'web' && typeof window !== 'undefined') {
          window.alert(msg);
        } else {
          Alert.alert('Error', msg);
        }
      }
    };

    const confirmText =
      'Se aplicará la política de 24 horas: si faltan menos de 24 hs, la seña no es reembolsable y se acredita al profesional; si faltan 24 hs o más, tu seña queda marcada para reembolso / saldo a favor.';
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      if (window.confirm(`¿Deseás cancelar tu turno?\n\n${confirmText}`)) {
        executeCancel();
      }
    } else {
      Alert.alert('¿Estás seguro de cancelar tu turno?', confirmText, [
        { text: 'Volver / No cancelar', style: 'cancel' },
        {
          text: 'Confirmar cancelación',
          style: 'destructive',
          onPress: executeCancel,
        },
      ]);
    }
  };



  if (loading) {
    return (
      <View style={[styles.centerContainer, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={{ marginTop: 12, color: colors.textSecondary, fontSize: 14 }}>
          Cargando información del servicio...
        </Text>
      </View>
    );
  }

  if (!firestoreService && !ctxService && !mockService) {
    return (
      <View style={[styles.centerContainer, { backgroundColor: colors.background, padding: 24 }]}>
        <MaterialIcons name="error-outline" size={48} color={colors.error} style={{ marginBottom: 12 }} />
        <Text style={[styles.errorText, { color: colors.error, fontSize: 18, fontWeight: 'bold' }]}>
          Servicio no encontrado
        </Text>
        <Text style={{ color: colors.textSecondary, marginTop: 6, marginBottom: 20, textAlign: 'center', fontSize: 13 }}>
          No pudimos encontrar la información para el servicio con ID: "{id}".
        </Text>
        <TouchableOpacity
          style={{ backgroundColor: colors.primary, paddingHorizontal: 24, paddingVertical: 12, borderRadius: 20 }}
          onPress={() => handleSafeClose(router, '/(tabs)')}
        >
          <Text style={{ color: '#FFFFFF', fontWeight: 'bold', fontSize: 14 }}>Volver atrás</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const handleOpenCheckout = () => {
    if (!selectedTime) {
      Alert.alert('Falta Horario', 'Toca un horario disponible para reservar.');
      return;
    }
    if (isHomeServiceSelected) {
      if (!clientAddress.trim() || !clientNeighborhood.trim()) {
        const msg =
          'Para servicios a domicilio, por favor completa tu Dirección completa (Calle y número) y tu Barrio / Localidad antes de continuar al pago.';
        if (Platform.OS === 'web' && typeof window !== 'undefined') {
          window.alert(msg);
        } else {
          Alert.alert('Dirección de Domicilio Requerida', msg);
        }
        return;
      }
    }
    setCheckoutModalVisible(true);
  };
  const handleConfirmPayment = async () => {
    const currentUid = auth.currentUser?.uid;
    if (!currentUid) {
      Alert.alert('Sesión Requerida', 'Debes iniciar sesión para confirmar y abonar tu turno.');
      return;
    }

    try {
      setProcessingPayment(true);
      const newBookingId = activeBookingId || `booking_${Date.now()}`;

      const targetCountryCode =
        firestoreService?.countryCode ||
        firestoreService?.country ||
        firestoreService?.address?.country ||
        userData?.country ||
        'AR';

      const clientPublicName = getPublicDisplayName(
        userData || { displayName: auth.currentUser?.displayName },
        'Cliente Noon'
      );

      const chosenTime = selectedTime || '15:00';
      const localAppointmentDate = buildLocalAppointmentDate(selectedDateIso, chosenTime);

      // 1. Invocar el servicio centralizado `initiateUnifiedPayment` (services/checkoutService.ts)
      const paymentResponse = await initiateUnifiedPayment({
        type: 'booking',
        recordId: newBookingId,
        userId: currentUid,
        merchantId: resolvedSellerId || 'pro_default',
        sellerId: resolvedSellerId || 'pro_default',
        merchantName: professionalName,
        sellerName: professionalName,
        buyerOrClientName: clientPublicName,
        buyerOrClientEmail: auth.currentUser?.email || userData?.email || '',
        title: serviceName,
        serviceTitle: serviceName,
        duration: serviceDurationMinutes,
        amountToCharge: reservationFee,
        depositAmount: reservationFee,
        serviceTotalPrice: totalAmount,
        serviceId: firestoreService?.id || id || 'service_default',
        appointmentDate: localAppointmentDate,
        date: selectedDateIso,
        time: chosenTime,
        specialistName: specialist || professionalName,
        specialistSpecialty: specialistSpecialty || `Especialista en ${categoryName}`,
        specialistPhoto: specialistPhoto || '',
        countryCode: targetCountryCode,
        isHomeService: isHomeServiceSelected,
        clientAddress: isHomeServiceSelected ? clientAddress.trim() : '',
        clientAddressNotes: isHomeServiceSelected ? clientAddressNotes.trim() : '',
        clientNeighborhood: isHomeServiceSelected ? clientNeighborhood.trim() : '',
        homeDeliveryFee: appliedHomeDeliveryFee,
      });

      if (!paymentResponse.success) {
        setProcessingPayment(false);
        return;
      }

      // 2. Activar el listener onSnapshot sobre bookings/{newBookingId} AHORA que el documento ya existe en Firestore con clientId == request.auth.uid
      setActiveBookingId(newBookingId);

      const targetUrl = paymentResponse?.initPoint || paymentResponse?.checkoutUrl;

      if (!targetUrl) {
        throw new Error('No se obtuvo el link de pago de Mercado Pago.');
      }

      setLastBookingCheckoutUrl(targetUrl);

      // 3. En Web: redirigir directamente a Mercado Pago (`window.location.href`) para retornar automáticamente a `/pago-resultado`
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        setAwaitingExternalTabBookingId(newBookingId);
        setProcessingPayment(false);
        window.location.href = targetUrl;
        return;
      }

      // 4. En Móvil (iOS/Android): abrir con WebBrowser.openBrowserAsync para mantener al usuario en la app
      // y al cerrarse verificar/escuchar el estado actualizado de la reserva en Firestore
      setAwaitingExternalTabBookingId(newBookingId);
      try {
        const browserResult: any = await WebBrowser.openBrowserAsync(targetUrl);
        setProcessingPayment(false);
        if (browserResult?.url) {
          const returnedUrl = String(browserResult.url);
          if (
            returnedUrl.includes('status=rejected') ||
            returnedUrl.includes('status=failure') ||
            returnedUrl.includes('status=cancelled') ||
            returnedUrl.includes('payment_status=failure')
          ) {
            await handlePaymentNotCompleted(newBookingId);
            return;
          }
        }
        // Al cerrarse el navegador integrado, revalidar el estado real de la reserva en Firestore (actualizado por el webhook)
        await checkBookingStatus(newBookingId, { markFailedIfUnpaid: true });
      } catch {
        await Linking.openURL(targetUrl);
      }
      setProcessingPayment(false);
    } catch (error: any) {
      setProcessingPayment(false);
      console.error('Error al procesar pago de reserva:', error);
      Alert.alert(
        'Pago no completado',
        error?.message ||
          'No se pudo generar la preferencia de pago en Mercado Pago. Por favor intentá nuevamente.'
      );
    }
  };



  const timeToMinutes = (timeStr: string): number => {
    if (!timeStr || typeof timeStr !== 'string') return 0;
    const clean = timeStr.replace(' hs', '').replace('hs', '').trim();
    const parts = clean.split(':');
    const h = parseInt(parts[0], 10) || 0;
    const m = parseInt(parts[1], 10) || 0;
    return h * 60 + m;
  };

  const isSlotOccupied = (timeSlot: string): { occupied: boolean; reason?: string } => {
    const sellerOccupiedSet = sellerAvailability?.occupiedSlotsByDate?.[selectedDateIso];
    if (sellerOccupiedSet?.has(timeSlot)) {
      return {
        occupied: true,
        reason: 'El profesional ya tiene un turno agendado en este rango horario.',
      };
    }

    const serviceDuration = serviceDurationMinutes || 45;
    const currentProId = resolvedSellerId;
    const currentClientId = auth.currentUser?.uid || '';

    const slotStart = timeToMinutes(timeSlot);
    const slotEnd = slotStart + serviceDuration;

    for (const b of existingBookings) {
      if (!isBlockingBookingStatus(b.status)) continue;

      const parsedBDate = parseBookingDateToLocalDate(
        b.date,
        b.appointmentDate,
        b.time,
        b.createdAt
      );
      const bDateIso = parsedBDate ? toLocalISODateString(parsedBDate) : null;

      if (bDateIso && bDateIso !== selectedDateIso) continue;

      const bStart = timeToMinutes(b.time || '10:00');
      const bDuration = resolveServiceDurationMinutes(b, 45);
      const bEnd = bStart + bDuration;

      const isOverlap = slotStart < bEnd && slotEnd > bStart;

      if (isOverlap) {
        const bPro = resolveSellerIdFromRecord(b);
        const bClient = b.clientId || b.clientName;

        if (bPro && currentProId && bPro === currentProId) {
          return { occupied: true, reason: 'El profesional ya tiene un turno agendado en este rango horario.' };
        }

        if (bClient && currentClientId && bClient === currentClientId) {
          return { occupied: true, reason: 'Ya tienes otro turno confirmado a esta misma hora.' };
        }
      }
    }

    return { occupied: false };
  };

  const baseSellerTimeSlots: string[] =
    sellerAvailability?.timeSlots && sellerAvailability.timeSlots.length > 0
      ? sellerAvailability.timeSlots
      : Array.isArray(proProfileData?.availability?.activeSlots) &&
          proProfileData.availability.activeSlots.length > 0
        ? proProfileData.availability.activeSlots
        : Array.isArray(proProfileData?.availability?.availableTimeSlots) &&
            proProfileData.availability.availableTimeSlots.length > 0
          ? proProfileData.availability.availableTimeSlots
          : ['10:00', '11:45', '14:00', '15:30', '17:45'];

  const sellerWorkingDays: string[] =
    sellerAvailability?.workingDays && sellerAvailability.workingDays.length > 0
      ? sellerAvailability.workingDays
      : Array.isArray(proProfileData?.availability?.workingDays) &&
          proProfileData.availability.workingDays.length > 0
        ? proProfileData.availability.workingDays
        : ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

  const sellerBlockedDates: string[] =
    sellerAvailability?.blockedDates ||
    (Array.isArray(proProfileData?.availability?.blockedDates)
      ? proProfileData.availability.blockedDates
      : []);

  const isSelectedDayBlocked = sellerBlockedDates.includes(selectedDateIso);
  const selectedDayMeta = mockDays.find((d) => d.dateIso === selectedDateIso);
  const isSelectedDayNonWorking = Boolean(
    selectedDayMeta && !sellerWorkingDays.includes(selectedDayMeta.name)
  );
  const timeSlots: string[] =
    isSelectedDayBlocked || isSelectedDayNonWorking
      ? []
      : filterPastSlotsForDate(selectedDateIso, baseSellerTimeSlots);

  const proLocationSummary = (() => {
    const city =
      proProfileData?.city ||
      proProfileData?.salonAddress?.city ||
      firestoreService?.city ||
      firestoreService?.address?.city ||
      '';
    const province =
      proProfileData?.province ||
      proProfileData?.salonAddress?.province ||
      firestoreService?.province ||
      firestoreService?.address?.province ||
      '';
    const neighborhood =
      proProfileData?.neighborhood ||
      proProfileData?.salonAddress?.neighborhood ||
      firestoreService?.neighborhood ||
      firestoreService?.address?.neighborhood ||
      '';
    const street =
      proProfileData?.salonAddress?.street ||
      (typeof proProfileData?.address === 'string' ? proProfileData.address : '') ||
      firestoreService?.address?.street ||
      '';
    return [street, neighborhood, city, province && province !== city ? province : '']
      .filter(Boolean)
      .join(', ');
  })();

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
        <TouchableOpacity style={styles.backButton} onPress={() => handleSafeClose(router, '/(tabs)')}>
          <MaterialIcons name="arrow-back" size={24} color={colors.textPrimary} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>Reserva Protegida</Text>
        <View style={{ width: 24 }} />
      </View>

      <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
        <View style={[styles.serviceCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
          {imageUrl ? (
            <Image source={{ uri: imageUrl }} style={styles.serviceImage} />
          ) : (
            <View
              style={[
                styles.serviceImage,
                {
                  backgroundColor: '#FBF7F2',
                  alignItems: 'center',
                  justifyContent: 'center',
                },
              ]}
            >
              <MaterialIcons name="spa" size={30} color={colors.primary} />
            </View>
          )}
          <View style={styles.serviceInfo}>
            <Text style={[styles.serviceTitle, { color: colors.textPrimary }]}>{serviceName}</Text>
            <Text style={[styles.serviceProfessional, { color: colors.textSecondary }]}>
              por {specialist || professionalName} • {categoryName}
            </Text>
            {Boolean(proLocationSummary) && (
              <Text style={{ fontSize: 12, color: colors.textSecondary, marginTop: 2 }} numberOfLines={2}>
                📍 {proLocationSummary}
              </Text>
            )}
            {(serviceModality === 'home' || serviceModality === 'both') && (
              <View
                style={[
                  styles.badgeContainer,
                  {
                    backgroundColor: colors.primarySoft,
                    borderColor: colors.primary,
                    marginTop: 6,
                  },
                ]}
              >
                <Text style={[styles.badgeText, { color: colors.primary }]}>
                  {serviceModality === 'both' ? '🏠 Salón y a Domicilio' : '🏠 Solo a Domicilio'}
                  {serviceHomeDeliveryFee > 0
                    ? ` (+$${serviceHomeDeliveryFee.toLocaleString('es-AR')})`
                    : ' (Traslado sin cargo)'}
                </Text>
              </View>
            )}
            {mockService?.safeSpace && (
              <View style={[styles.badgeContainer, { backgroundColor: colors.successSoft, borderColor: colors.success }]}>
                <MaterialIcons name="verified-user" size={12} color={colors.success} style={{ marginRight: 4 }} />
                <Text style={[styles.badgeText, { color: colors.success }]}>Espacio Seguro</Text>
              </View>
            )}
          </View>
        </View>

        {/* Especialista Seleccionado al Reservar (con foto circular o avatar de iniciales) */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: colors.cardBackground,
            borderColor: colors.primary,
            borderWidth: 1,
            borderRadius: 14,
            padding: 12,
            marginBottom: 18,
            gap: 12,
          }}
        >
          {specialistPhoto && specialistPhoto.trim().length > 0 ? (
            <Image
              source={{ uri: specialistPhoto }}
              style={{ width: 44, height: 44, borderRadius: 22, borderWidth: 1.5, borderColor: colors.primary }}
            />
          ) : (
            <View
              style={{
                width: 44,
                height: 44,
                borderRadius: 22,
                backgroundColor: colors.primarySoft,
                borderColor: colors.primary,
                borderWidth: 1.5,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ fontSize: 15, fontWeight: 'bold', color: colors.primary }}>
                {getInitials(specialist || professionalName)}
              </Text>
            </View>
          )}
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 11, color: colors.textSecondary }}>Especialista a cargo del turno</Text>
            <Text style={{ fontSize: 14, fontWeight: 'bold', color: colors.textPrimary }}>
              {specialist || professionalName}
            </Text>
            <Text style={{ fontSize: 12, color: colors.primary, fontWeight: '600' }}>
              {specialistSpecialty || `Especialista en ${categoryName}`}
            </Text>
          </View>
          <MaterialIcons name="verified" size={20} color={colors.primary} />
        </View>

        {/* SELECTOR DE MODALIDAD (SI EL SERVICIO ES 'both') Y FORMULARIO DE DIRECCIÓN A DOMICILIO */}
        {serviceModality === 'both' && (
          <View
            style={{
              backgroundColor: colors.cardBackground,
              borderColor: colors.border,
              borderWidth: 1,
              borderRadius: 14,
              padding: 14,
              marginBottom: 18,
            }}
          >
            <Text style={{ fontSize: 15, fontWeight: 'bold', color: colors.textPrimary, marginBottom: 4 }}>
              ¿Dónde querés recibir el servicio?
            </Text>
            <Text style={{ fontSize: 12, color: colors.textSecondary, marginBottom: 10 }}>
              Este servicio está disponible tanto en el salón como a domicilio:
            </Text>

            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                style={{
                  flex: 1,
                  paddingVertical: 12,
                  paddingHorizontal: 10,
                  borderRadius: 12,
                  borderWidth: 1.5,
                  borderColor: selectedAttendanceMode === 'salon' ? colors.primary : colors.border,
                  backgroundColor:
                    selectedAttendanceMode === 'salon' ? colors.primarySoft : colors.background,
                  alignItems: 'center',
                }}
                onPress={() => setSelectedAttendanceMode('salon')}
              >
                <MaterialIcons
                  name="storefront"
                  size={20}
                  color={selectedAttendanceMode === 'salon' ? colors.primary : colors.textSecondary}
                />
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: 'bold',
                    color: selectedAttendanceMode === 'salon' ? colors.primary : colors.textPrimary,
                    marginTop: 4,
                  }}
                >
                  En el Salón
                </Text>
                <Text style={{ fontSize: 11, color: colors.textSecondary, marginTop: 2 }}>
                  Sin costo extra
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={{
                  flex: 1,
                  paddingVertical: 12,
                  paddingHorizontal: 10,
                  borderRadius: 12,
                  borderWidth: 1.5,
                  borderColor: selectedAttendanceMode === 'home' ? colors.primary : colors.border,
                  backgroundColor:
                    selectedAttendanceMode === 'home' ? colors.primarySoft : colors.background,
                  alignItems: 'center',
                }}
                onPress={() => setSelectedAttendanceMode('home')}
              >
                <MaterialIcons
                  name="home"
                  size={20}
                  color={selectedAttendanceMode === 'home' ? colors.primary : colors.textSecondary}
                />
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: 'bold',
                    color: selectedAttendanceMode === 'home' ? colors.primary : colors.textPrimary,
                    marginTop: 4,
                  }}
                >
                  🏠 A Domicilio
                </Text>
                <Text style={{ fontSize: 11, color: colors.primary, fontWeight: '600', marginTop: 2 }}>
                  {serviceHomeDeliveryFee > 0
                    ? `+$${serviceHomeDeliveryFee.toLocaleString('es-AR')} traslado`
                    : 'Traslado sin cargo'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {isHomeServiceSelected && (
          <View
            style={{
              backgroundColor: colors.cardBackground,
              borderColor: colors.primary,
              borderWidth: 1.5,
              borderRadius: 14,
              padding: 14,
              marginBottom: 18,
              gap: 10,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={{ fontSize: 14, fontWeight: 'bold', color: colors.primary }}>
                  🏠 Dirección para el Servicio a Domicilio
                </Text>
              </View>
              <TouchableOpacity
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  backgroundColor: colors.primarySoft,
                  borderColor: colors.primary,
                  borderWidth: 1,
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 10,
                }}
                onPress={handleUseCurrentLocation}
                disabled={isLocatingAddress}
              >
                {isLocatingAddress ? (
                  <ActivityIndicator size="small" color={colors.primary} style={{ marginRight: 4 }} />
                ) : (
                  <MaterialIcons name="my-location" size={14} color={colors.primary} style={{ marginRight: 4 }} />
                )}
                <Text style={{ fontSize: 11, fontWeight: 'bold', color: colors.primary }}>
                  Usar mi ubicación actual
                </Text>
              </TouchableOpacity>
            </View>

            {Boolean(serviceCoverageZones) && (
              <Text style={{ fontSize: 11, color: colors.textSecondary }}>
                📍 Zonas de cobertura del profesional: <Text style={{ fontWeight: 'bold', color: colors.textPrimary }}>{serviceCoverageZones}</Text>
              </Text>
            )}

            <View>
              <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.textPrimary, marginBottom: 4 }}>
                Dirección completa (Calle y número) *
              </Text>
              <TextInput
                style={{
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                  borderWidth: 1,
                  borderRadius: 10,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  fontSize: 14,
                  color: colors.textPrimary,
                }}
                value={clientAddress}
                onChangeText={setClientAddress}
                placeholder="Ej: Av. Santa Fe 3240"
                placeholderTextColor={colors.textSecondary}
              />
            </View>

            <View>
              <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.textPrimary, marginBottom: 4 }}>
                Piso / Depto / Referencias (Opcional)
              </Text>
              <TextInput
                style={{
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                  borderWidth: 1,
                  borderRadius: 10,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  fontSize: 14,
                  color: colors.textPrimary,
                }}
                value={clientAddressNotes}
                onChangeText={setClientAddressNotes}
                placeholder="Ej: Piso 4 Depto B, timbre funciona"
                placeholderTextColor={colors.textSecondary}
              />
            </View>

            <View>
              <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.textPrimary, marginBottom: 4 }}>
                Barrio / Localidad *
              </Text>
              <TextInput
                style={{
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                  borderWidth: 1,
                  borderRadius: 10,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  fontSize: 14,
                  color: colors.textPrimary,
                }}
                value={clientNeighborhood}
                onChangeText={setClientNeighborhood}
                placeholder="Ej: Palermo, CABA"
                placeholderTextColor={colors.textSecondary}
              />
            </View>
          </View>
        )}

        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Calendario de Reserva</Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.calendarContainer}
          contentContainerStyle={{ paddingRight: 20 }}
        >
          {mockDays.map((day) => {
            const isWorking = sellerWorkingDays.includes(day.name);
            const isBlocked = sellerBlockedDates.includes(day.dateIso);
            const isDisabledDay = !isWorking || isBlocked;
            const isSelected = selectedDateIso === day.dateIso;
            return (
              <TouchableOpacity
                key={day.dateIso}
                disabled={isDisabledDay}
                style={[
                  styles.dayCard,
                  { backgroundColor: colors.cardBackground, borderColor: colors.border },
                  isSelected && { borderColor: colors.primary, backgroundColor: colors.primarySoft },
                  isDisabledDay && { opacity: 0.35 },
                ]}
                onPress={() => {
                  setSelectedDateIso(day.dateIso);
                  setSelectedTime(null);
                }}
              >
                <Text style={[styles.dayName, { color: colors.textSecondary }, isSelected && { color: colors.primary }]}>{day.name}</Text>
                <Text style={[styles.dayNumber, { color: colors.textPrimary }, isSelected && { color: colors.primary }]}>{day.number}</Text>
                {isBlocked && (
                  <Text style={{ fontSize: 9, color: '#DC2626', fontWeight: '700' }}>Franco</Text>
                )}
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
          Horarios Disponibles {selectedDateIso === todayDateIso ? '(Hoy)' : ''}
        </Text>
        {timeSlots.length === 0 ? (
          <View
            style={{
              backgroundColor: colors.cardBackground,
              borderColor: colors.border,
              borderWidth: 1,
              borderRadius: 12,
              padding: 14,
              marginBottom: 18,
            }}
          >
            <Text style={{ fontSize: 13, color: colors.textSecondary, textAlign: 'center' }}>
              {isSelectedDayBlocked
                ? 'El profesional tiene este día marcado como franco. Elegí otra fecha.'
                : isSelectedDayNonWorking
                  ? 'El profesional no atiende este día de la semana. Elegí otro día.'
                  : selectedDateIso === todayDateIso
                    ? 'Ya no quedan horarios disponibles para hoy. Elegí otro día en el calendario.'
                    : 'No hay horarios disponibles para esta fecha.'}
            </Text>
          </View>
        ) : (
        <View style={styles.timesRow}>
          {timeSlots.map((time) => {
            const isSelected = selectedTime === time;
            const { occupied, reason } = isSlotOccupied(time);

            return (
              <TouchableOpacity
                key={time}
                disabled={occupied}
                style={[
                  styles.timeSlot,
                  { backgroundColor: colors.cardBackground, borderColor: colors.border },
                  isSelected && { borderColor: colors.primary, backgroundColor: colors.primarySoft },
                  occupied && { backgroundColor: '#F3F4F6', borderColor: '#E5E7EB', opacity: 0.5 },
                ]}
                onPress={() => {
                  if (occupied) {
                    Alert.alert('Horario Ocupado', reason || 'Este horario no se encuentra disponible.');
                    return;
                  }
                  setSelectedTime(time);
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  {occupied && <MaterialIcons name="lock" size={14} color="#9CA3AF" />}
                  <Text
                    style={[
                      styles.timeText,
                      { color: colors.textSecondary },
                      isSelected && { color: colors.primary, fontWeight: 'bold' },
                      occupied && { color: '#9CA3AF', textDecorationLine: 'line-through' },
                    ]}
                  >
                    {time} {occupied ? '(Ocupado)' : ''}
                  </Text>
                </View>
              </TouchableOpacity>
            );
          })}
        </View>
        )}

        <View style={[styles.escrowBanner, { backgroundColor: colors.successSoft, borderColor: colors.success }]}>
          <MaterialIcons name="security" size={26} color={colors.success} style={{ marginRight: 14 }} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.escrowTitle, { color: colors.success }]}>Reserva Segura</Text>
            <Text style={[styles.escrowSub, { color: colors.textSecondary }]}>
              Aboná la seña hoy para asegurar tu turno. El saldo restante se paga directamente en el estudio. Al finalizar, escaneá el código QR para validar tu asistencia.
            </Text>
          </View>
        </View>

        <View style={[styles.receiptBox, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
          <Text style={[styles.receiptTitle, { color: colors.textPrimary }]}>Resumen de Pago</Text>

          {isHomeServiceSelected && (
            <>
              <View style={styles.receiptRow}>
                <Text style={[styles.receiptLabel, { color: colors.textSecondary }]}>Valor Base del Servicio</Text>
                <Text style={[styles.receiptValue, { color: colors.textPrimary }]}>${baseServiceAmount.toLocaleString('es-AR')}</Text>
              </View>
              <View style={styles.receiptRow}>
                <Text style={[styles.receiptLabel, { color: colors.primary }]}>🏠 Adicional por traslado a domicilio</Text>
                <Text style={[styles.receiptValue, { color: colors.primary }]}>
                  {appliedHomeDeliveryFee > 0 ? `+$${appliedHomeDeliveryFee.toLocaleString('es-AR')}` : 'Sin cargo'}
                </Text>
              </View>
            </>
          )}

          <View style={styles.receiptRow}>
            <Text style={[styles.receiptLabel, { color: colors.textSecondary }]}>Total del Servicio</Text>
            <Text style={[styles.receiptValue, { color: colors.textPrimary }]}>${totalAmount.toLocaleString('es-AR')}</Text>
          </View>

          <View style={[styles.receiptRowDivider, { backgroundColor: colors.divider }]} />

          <View style={styles.receiptRow}>
            <Text style={[styles.receiptLabel, { color: colors.primary, fontWeight: 'bold' }]}>
              Seña a abonar hoy ({depositType === 'percentage' ? `${effectiveDepositPercentage}%` : 'Monto Fijo'})
            </Text>
            <Text style={[styles.receiptValue, { color: colors.primary, fontWeight: 'bold' }]}>
              ${reservationFee.toLocaleString('es-AR')}
            </Text>
          </View>

          <View style={styles.receiptRow}>
            <Text style={[styles.receiptLabelRemaining, { color: colors.textSecondary }]}>Restante post-servicio en salón</Text>
            <Text style={[styles.receiptValueRemaining, { color: colors.textPrimary }]}>${remainingAmount.toLocaleString('es-AR')}</Text>
          </View>
        </View>

        <View style={{ height: 120 }} />
      </ScrollView>

      {showSuccessBanner && (
        <View
          style={{
            marginHorizontal: 16,
            marginBottom: 95,
            padding: 14,
            borderRadius: 14,
            backgroundColor: colors.successSoft,
            borderColor: colors.success,
            borderWidth: 1.5,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <MaterialIcons name="check-circle" size={24} color={colors.success} />
          <Text style={{ flex: 1, fontSize: 13, fontWeight: 'bold', color: colors.success }}>
            ¡Reserva confirmada! Tu turno ya figura en Mis Turnos
          </Text>
        </View>
      )}

      {Boolean(awaitingExternalTabBookingId || activeBookingId) && !isCheckoutModalVisible && (
        <View
          style={{
            marginHorizontal: 16,
            marginBottom: 95,
            padding: 14,
            borderRadius: 14,
            backgroundColor: colors.cardBackground,
            borderColor: colors.success,
            borderWidth: 1.5,
            gap: 10,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <ActivityIndicator size="small" color={colors.success} />
            <Text style={{ fontSize: 13, fontWeight: 'bold', color: colors.textPrimary, flex: 1 }}>
              {isVerifyingPaymentReturn
                ? 'Verificando pago...'
                : 'Verificando pago en Mercado Pago...'}
            </Text>
          </View>
          <TouchableOpacity
            style={{
              backgroundColor: colors.success,
              paddingVertical: 12,
              paddingHorizontal: 14,
              borderRadius: 10,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
            }}
            onPress={() =>
              checkBookingStatus(
                awaitingExternalTabBookingId || activeBookingId || '',
                { markFailedIfUnpaid: true }
              )
            }
          >
            <MaterialIcons name="refresh" size={18} color="#FFFFFF" style={{ marginRight: 6 }} />
            <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: 'bold' }}>
              Verificar estado del pago
            </Text>
          </TouchableOpacity>
        </View>
      )}

      <View style={[styles.footer, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
        <TouchableOpacity
          style={[styles.checkoutButton, { backgroundColor: colors.primary }, !selectedTime && { opacity: 0.5 }]}
          onPress={handleOpenCheckout}
          disabled={!selectedTime}
        >
          <Text style={styles.checkoutText}>Reservar</Text>
        </TouchableOpacity>
      </View>

      {/* MODAL 1: CHECKOUT & PASARELA MERCADO PAGO */}
      <Modal visible={isCheckoutModalVisible} transparent={true} animationType="slide">
        <View style={[styles.modalBgBottom, { backgroundColor: colors.overlay }]}>
          <View style={[styles.modalContentBottom, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <MaterialIcons name="payment" size={24} color={colors.primary} />
                <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>Checkout de Seña</Text>
              </View>
              <TouchableOpacity onPress={() => setCheckoutModalVisible(false)} disabled={isProcessingPayment}>
                <MaterialIcons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <View style={[styles.checkoutSummaryCard, { backgroundColor: colors.background, borderColor: colors.border }]}>
              <View style={styles.summaryRow}>
                <Text style={{ color: colors.textSecondary, fontSize: 13, flex: 1, flexShrink: 1 }}>Costo del Servicio</Text>
                <Text style={{ color: colors.textPrimary, fontSize: 14, fontWeight: 'bold', flexShrink: 0, textAlign: 'right' }}>${totalAmount.toLocaleString('es-AR')}</Text>
              </View>
              <View style={styles.summaryRow}>
                <Text style={{ color: colors.primary, fontSize: 14, fontWeight: 'bold', flex: 1, flexShrink: 1 }}>Seña a Pagar Hoy</Text>
                <Text style={{ color: colors.primary, fontSize: 16, fontWeight: '900', flexShrink: 0, textAlign: 'right' }}>${reservationFee.toLocaleString('es-AR')}</Text>
              </View>
              <View style={styles.summaryRow}>
                <Text style={{ color: colors.textSecondary, fontSize: 13, flex: 1, flexShrink: 1 }}>Restante a abonar en el salón</Text>
                <Text style={{ color: colors.textPrimary, fontSize: 14, flexShrink: 0, textAlign: 'right' }}>${remainingAmount.toLocaleString('es-AR')}</Text>
              </View>
            </View>

            {/* MÉTODO UNIFICADO MERCADO PAGO */}
            <View style={[styles.mpContainer, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}>
              <View style={styles.mpHeaderRow}>
                <View style={styles.mpBadge}>
                  <MaterialIcons name="account-balance-wallet" size={20} color="#009EE3" />
                  <Text style={styles.mpBrandText}>Mercado Pago</Text>
                </View>
                <View style={styles.escrowTag}>
                  <MaterialIcons name="verified-user" size={12} color={colors.success} style={{ marginRight: 3 }} />
                  <Text style={[styles.escrowTagText, { color: colors.success }]}>Reserva Segura</Text>
                </View>
              </View>

              {/* BAJADA INFORMATIVA OFICIAL EXIGIDA */}
              <Text style={[styles.mpInfoText, { color: colors.textPrimary }]}>
                Abona tu seña de forma segura usando tu saldo en cuenta, tarjetas de débito/crédito o Mercado Crédito.
              </Text>
            </View>

            <TouchableOpacity
              style={[styles.payConfirmBtn, { backgroundColor: colors.primary }]}
              onPress={handleConfirmPayment}
              disabled={isProcessingPayment}
            >
              {isProcessingPayment ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <>
                  <MaterialIcons name="lock" size={18} color="#FFFFFF" style={{ marginRight: 6 }} />
                  <Text style={styles.payConfirmBtnText}>
                    {awaitingExternalTabBookingId
                      ? 'Reabrir Checkout de Mercado Pago'
                      : 'Pagar Seña con Mercado Pago'}
                  </Text>
                </>
              )}
            </TouchableOpacity>

            {/* Banner de verificación al cerrar la ventana de Mercado Pago con botón manual "Ya pagué — Ver Mis Turnos" */}
            {Boolean(awaitingExternalTabBookingId || activeBookingId) && (
              <View
                style={{
                  marginTop: 12,
                  padding: 12,
                  borderRadius: 12,
                  backgroundColor: colors.successSoft,
                  borderWidth: 1,
                  borderColor: colors.success,
                  gap: 8,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <ActivityIndicator size="small" color={colors.success} />
                  <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.textPrimary, flex: 1 }}>
                    {isVerifyingPaymentReturn
                      ? 'Verificando pago...'
                      : 'Verificando pago en tiempo real...'}
                  </Text>
                </View>
                <Text style={{ fontSize: 12, color: colors.textSecondary, lineHeight: 17 }}>
                  Cuando Mercado Pago acredite el pago, tu turno se confirmará automáticamente con tu código QR. Si ya finalizaste, tocá debajo para verificar el estado:
                </Text>
                <TouchableOpacity
                  style={{
                    backgroundColor: colors.success,
                    paddingVertical: 11,
                    paddingHorizontal: 14,
                    borderRadius: 10,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                  onPress={() =>
                    checkBookingStatus(
                      awaitingExternalTabBookingId || activeBookingId || '',
                      { markFailedIfUnpaid: true }
                    )
                  }
                >
                  <MaterialIcons name="refresh" size={17} color="#FFFFFF" style={{ marginRight: 6 }} />
                  <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: 'bold' }}>
                    Verificar estado del pago
                  </Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        </View>
      </Modal>

      {/* MODAL 2: CONFIRMACIÓN Y QR INTERACTIVO (Solo visible si el turno está confirmado por webhook con pago aprobado, completado o cancelado) */}
      <Modal
        visible={
          bookingData !== null &&
          (isBookingQrEligible(bookingData) ||
            bookingData.status === 'COMPLETED' ||
            bookingData.status === 'CANCELLED' ||
            bookingData.status === 'CANCELLED_BY_CLIENT')
        }
        transparent={true}
        animationType="fade"
      >
        <View style={[styles.modalBg, { backgroundColor: colors.overlay }]}>
          <View style={[styles.modalContent, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
            {bookingData?.status === 'CANCELLED_BY_CLIENT' || bookingData?.status === 'CANCELLED' || bookingData?.escrowStatus === 'CANCELLED_SETTLED' ? (
              <>
                <View style={[styles.successIconCircle, { backgroundColor: '#FEE2E2' }]}>
                  <MaterialIcons name="cancel" size={48} color="#EF4444" />
                </View>
                <Text style={[styles.modalSuccessTitle, { color: '#DC2626' }]}>Turno Cancelado</Text>
                <Text style={[styles.modalSuccessSub, { color: colors.textSecondary }]}>
                  La reserva fue cancelada y el código QR quedó inhabilitado.
                </Text>
              </>
            ) : bookingData?.status === 'COMPLETED' || bookingData?.escrowStatus === 'RELEASED' ? (
              <>
                <View style={[styles.successIconCircle, { backgroundColor: colors.successSoft }]}>
                  <MaterialIcons name="check-circle" size={48} color={colors.success} />
                </View>
                <Text style={[styles.modalSuccessTitle, { color: colors.textPrimary }]}>Servicio Completado</Text>
                <Text style={[styles.modalSuccessSub, { color: colors.textSecondary }]}>
                  El servicio fue completado y tu asistencia quedó validada.
                </Text>
              </>
            ) : isBookingQrEligible(bookingData) ? (
              <>
                <View style={[styles.successIconCircle, { backgroundColor: colors.successSoft }]}>
                  <MaterialIcons name="check-circle" size={48} color={colors.success} />
                </View>
                <Text style={[styles.modalSuccessTitle, { color: colors.textPrimary }]}>¡Seña Abonada & Turno Reservado!</Text>
                <Text style={[styles.modalSuccessSub, { color: colors.textSecondary }]}>
                  Tu seña de ${reservationFee.toLocaleString('es-AR')} fue abonada vía Mercado Pago. Presentá este código QR al finalizar para validar tu asistencia.
                </Text>

                <View style={styles.qrCodeBox}>
                  <QRCode
                    value={String(bookingData?.qrCodeId || bookingData?.qrToken)}
                    size={160}
                    color="#18181B"
                    backgroundColor="#FFFFFF"
                  />
                </View>
                {targetBookingId ? (
                  <Text style={[styles.qrCodeTextId, { color: colors.primary }]}>
                    Ref: #{String(targetBookingId).slice(-4).toUpperCase()}
                  </Text>
                ) : null}
              </>
            ) : null}

            {/* SECCIÓN DE REPROGRAMACIÓN & CANCELACIÓN */}
            <View style={{ width: '100%', marginVertical: 12, padding: 14, borderRadius: 14, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border }}>
              <Text style={{ fontSize: 13, fontWeight: 'bold', color: colors.textPrimary, marginBottom: 4 }}>
                🔄 Reprogramación & Gestión de Cita
              </Text>
              
              <Text style={{ fontSize: 11, color: colors.textSecondary, marginBottom: 10 }}>
                {bookingData?.date || bookingData?.appointmentDate
                  ? `Fecha pactada: ${formatBookingDateTime(
                      bookingData.date,
                      bookingData.time,
                      bookingData.appointmentDate,
                      bookingData.createdAt
                    )}`
                  : `Servicio: ${serviceName} con ${professionalName}`}
              </Text>

              {bookingData?.status !== 'CANCELLED_BY_CLIENT' &&
                bookingData?.status !== 'CANCELLED' &&
                bookingData?.escrowStatus !== 'CANCELLED_SETTLED' &&
                bookingData?.status !== 'COMPLETED' && (
                  <View style={{ gap: 8, marginBottom: 8 }}>
                    {/* Botón Reprogramar Turno */}
                    <TouchableOpacity
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: colors.primarySoft,
                        borderColor: colors.primary,
                        borderWidth: 1,
                        paddingVertical: 12,
                        borderRadius: 10,
                      }}
                      onPress={handleReschedulePress}
                    >
                      <MaterialIcons name="edit-calendar" size={18} color={colors.primary} style={{ marginRight: 6 }} />
                      <Text style={{ color: colors.primary, fontWeight: 'bold', fontSize: 14 }}>
                        Reprogramar turno {(bookingData?.rescheduleCount || 0) >= 1 ? '(1/1 Utilizado)' : ''}
                      </Text>
                    </TouchableOpacity>

                    {/* Botón Cancelar Turno (Destructivo / Outline) */}
                    <TouchableOpacity
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: colors.cardBackground,
                        borderColor: '#EF4444',
                        borderWidth: 1.5,
                        paddingVertical: 12,
                        borderRadius: 10,
                      }}
                      onPress={handleCancelPress}
                    >
                      <MaterialIcons name="cancel" size={18} color="#EF4444" style={{ marginRight: 6 }} />
                      <Text style={{ color: '#EF4444', fontWeight: 'bold', fontSize: 14 }}>
                        Cancelar Turno
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}

              <TouchableOpacity
                style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', backgroundColor: '#25D366', paddingVertical: 12, borderRadius: 10 }}
                onPress={() =>
                  openWhatsAppContact({
                    professionalName,
                    serviceTitle: serviceName,
                  })
                }
              >
                <MaterialIcons name="chat" size={18} color="#FFFFFF" style={{ marginRight: 6 }} />
                <Text style={{ color: '#FFFFFF', fontWeight: 'bold', fontSize: 14 }}>Contactar por WhatsApp</Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={[styles.modalPrimaryBtn, { backgroundColor: colors.primary }]}
              onPress={() => {
                setConfirmedBookingId(null);
                setBookingData(null);
                router.replace('/(tabs)/bookings');
              }}
            >
              <Text style={styles.modalPrimaryBtnText}>Ver Mis Turnos</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* MODAL DE REPROGRAMACIÓN CON DISPONIBILIDAD REAL DEL VENDEDOR */}
      <RescheduleBookingModal
        visible={isRescheduleModalOpen}
        booking={
          bookingData || {
            id: targetBookingId,
            sellerId: resolvedSellerId,
            serviceTitle: serviceName,
            date: selectedDateIso,
            time: selectedTime || '15:00',
            duration: serviceDurationMinutes,
          }
        }
        actorRole="client"
        onClose={() => setIsRescheduleModalOpen(false)}
        onRescheduled={(res) => {
          setBookingData((prev: any) => ({
            ...prev,
            date: res.newDateIso,
            time: res.newTime,
            status: 'RESCHEDULED',
            rescheduleCount: (prev?.rescheduleCount || 0) + 1,
          }));
        }}
      />

      {/* MODAL 3: CALIFICACIÓN & RESEÑA EN TIEMPO REAL */}
      <RatingModal
        visible={isReviewModalVisible}
        isSubmitting={isSubmittingReview}
        booking={{
          id: targetBookingId || 'QR_NOON',
          serviceId: bookingData?.serviceId || id || 's2',
          serviceName,
          professional: professionalName,
          salonName: bookingData?.salonName || professionalName,
          clientName: formatPublicUserName(
            bookingData?.clientName || auth?.currentUser?.displayName,
            'Cliente Noon'
          ),
          date: bookingData?.date || selectedDateIso,
          time: bookingData?.time || selectedTime || '15:00',
          totalAmount,
          depositAmount: reservationFee,
          remainingAmount,
          status: bookingData?.status || 'COMPLETED',
          createdAt: bookingData?.createdAt || new Date().toISOString(),
        }}
        onClose={() => {
          if (isSubmittingReview) return;
          setReviewModalVisible(false);
          if (targetBookingId) {
            scheduleReviewReminderNotifications(professionalName, targetBookingId);
          }
        }}
        onSubmit={async (reviewData: RatingReviewData) => {
          if (!targetBookingId || isSubmittingReview) return;
          const targetProId =
            resolveSellerIdFromRecord(bookingData) || resolvedSellerId || '';
          try {
            setIsSubmittingReview(true);
            await submitReviewToFirestore({
              bookingId: targetBookingId || '',
              serviceId: bookingData?.serviceId || id || null,
              professionalId: targetProId || 'pro_default',
              targetId: targetProId || 'pro_default',
              clientId: auth?.currentUser?.uid || bookingData?.clientId || 'client_default',
              clientName: formatPublicUserName(
                bookingData?.clientName || auth?.currentUser?.displayName,
                'Cliente Noon'
              ),
              serviceTitle:
                bookingData?.serviceName || firestoreService?.title || serviceName || 'Servicio',
              rating: Number(reviewData.rating),
              comment: reviewData.comment,
              praiseChips: reviewData.praiseChips,
              photoUrl: reviewData.photoUrl || null,
            });

            setBookingData((prev: any) =>
              prev ? { ...prev, reviewed: true, isReviewed: true } : prev
            );
            setReviewModalVisible(false);

            const goToReviews = () => {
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
              goToReviews();
            } else {
              Alert.alert(
                '¡Reseña publicada!',
                'Tu comentario ya es visible en el perfil del profesional.',
                [{ text: 'Ver comentarios', onPress: goToReviews }],
                { cancelable: true, onDismiss: goToReviews }
              );
            }
          } catch (err: any) {
            console.error('Error al guardar la reseña:', err);
            const msg =
              err?.message || 'No pudimos publicar tu comentario. Intentalo de nuevo.';
            if (Platform.OS === 'web' && typeof window !== 'undefined') {
              window.alert(msg);
            } else {
              Alert.alert('Error', msg);
            }
          } finally {
            setIsSubmittingReview(false);
          }
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  centerContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  errorText: { fontSize: 16 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 52,
    paddingBottom: 16,
    borderBottomWidth: 1,
  },
  backButton: { padding: 4 },
  headerTitle: { fontSize: 18, fontWeight: 'bold' },
  content: { padding: 20 },

  serviceCard: {
    flexDirection: 'row',
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    marginBottom: 20,
  },
  serviceImage: { width: 76, height: 76, borderRadius: 10, marginRight: 14 },
  serviceInfo: { flex: 1, justifyContent: 'center' },
  serviceTitle: { fontSize: 17, fontWeight: 'bold', marginBottom: 4 },
  serviceProfessional: { fontSize: 13 },
  badgeContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    alignSelf: 'flex-start',
    marginTop: 6,
    borderWidth: 1,
  },
  badgeText: { fontSize: 11, fontWeight: '700' },

  sectionTitle: { fontSize: 17, fontWeight: 'bold', marginBottom: 14 },

  calendarContainer: { marginBottom: 20, flexDirection: 'row' },
  dayCard: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 14,
    marginRight: 10,
    width: 60,
  },
  dayName: { fontSize: 13, marginBottom: 2 },
  dayNumber: { fontSize: 18, fontWeight: 'bold' },

  timesRow: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: 20 },
  timeSlot: {
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 16,
    marginRight: 10,
    marginBottom: 10,
  },
  timeText: { fontSize: 15, fontWeight: '600' },

  escrowBanner: {
    flexDirection: 'row',
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    marginBottom: 20,
  },
  escrowTitle: { fontSize: 15, fontWeight: 'bold', marginBottom: 2 },
  escrowSub: { fontSize: 12, lineHeight: 17 },

  receiptBox: {
    borderRadius: 14,
    padding: 18,
    borderWidth: 1,
  },
  receiptTitle: { fontSize: 15, fontWeight: 'bold', marginBottom: 14 },
  receiptRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  receiptLabel: { fontSize: 13, flex: 1, flexShrink: 1 },
  receiptValue: { fontSize: 14, fontWeight: 'bold', flexShrink: 0, textAlign: 'right' },
  receiptRowDivider: { height: 1, marginVertical: 10 },
  receiptLabelRemaining: { fontSize: 13, flex: 1, flexShrink: 1 },
  receiptValueRemaining: { fontSize: 14, fontWeight: 'bold', flexShrink: 0, textAlign: 'right' },

  footer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    padding: 20,
    paddingBottom: 36,
    borderTopWidth: 1,
  },
  checkoutButton: {
    paddingVertical: 16,
    borderRadius: 30,
    alignItems: 'center',
  },
  checkoutText: { color: '#FFFFFF', fontSize: 16, fontWeight: 'bold' },

  /* Modal Bottom Checkout */
  modalBgBottom: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalContentBottom: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 24,
    borderTopWidth: 1,
  },
  modalTitle: { fontSize: 18, fontWeight: 'bold' },
  checkoutSummaryCard: {
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 16,
    gap: 8,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  inputLabelModal: {
    fontSize: 13,
    fontWeight: 'bold',
    marginBottom: 10,
  },
  methodBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 10,
  },
  methodTitle: { fontSize: 14, fontWeight: 'bold', marginBottom: 2 },
  methodSub: { fontSize: 11 },
  payConfirmBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
    borderRadius: 14,
    marginTop: 10,
  },
  payConfirmBtnText: { color: '#FFFFFF', fontWeight: 'bold', fontSize: 16 },

  /* Modal QR Confirmación */
  modalBg: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalContent: {
    width: '90%',
    padding: 24,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
  },
  successIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  modalSuccessTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    marginBottom: 6,
  },
  modalSuccessSub: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 16,
  },
  qrCodeBox: {
    padding: 14,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    marginBottom: 10,
  },
  qrCodeTextId: {
    fontSize: 12,
    fontWeight: 'bold',
    marginBottom: 20,
  },
  modalPrimaryBtn: {
    paddingVertical: 14,
    paddingHorizontal: 24,
    borderRadius: 24,
    width: '100%',
    alignItems: 'center',
  },
  modalPrimaryBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: 'bold',
  },
  mpContainer: {
    padding: 16,
    borderRadius: 14,
    borderWidth: 1.5,
    marginBottom: 20,
  },
  mpHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  mpBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  mpBrandText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#009EE3',
  },
  escrowTag: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  escrowTagText: {
    fontSize: 11,
    fontWeight: '700',
  },
  mpInfoText: {
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '500',
  },
});
