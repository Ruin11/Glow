import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialIcons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { doc, getDoc, onSnapshot, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db } from '../config/firebase';
import { useCart } from '../context/CartContext';
import { useTheme } from '../context/ThemeContext';
import { verifyPaymentStatusByExternalReference } from '../services/checkoutService';
import { isBookingQrEligible, normalizeBookingStatus } from '../utils/bookingUtils';

type PaymentOutcomeState = 'verifying' | 'approved' | 'pending' | 'failure';

export default function PagoResultadoScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { clearCart } = useCart();

  const params = useLocalSearchParams<{
    type?: string;
    id?: string;
    bookingId?: string;
    orderId?: string;
    serviceId?: string;
    external_reference?: string;
    status?: string;
    collection_status?: string;
    payment_status?: string;
    payment_id?: string;
    collection_id?: string;
  }>();

  const rawRefId = String(
    params.id ||
      params.bookingId ||
      params.orderId ||
      params.external_reference ||
      ''
  ).trim();

  const isOrder =
    params.type === 'order' ||
    params.type === 'product' ||
    Boolean(params.orderId && !params.bookingId && params.type !== 'booking') ||
    rawRefId.startsWith('order_');

  const rawMpStatus = String(
    params.collection_status || params.payment_status || params.status || ''
  )
    .toLowerCase()
    .trim();

  const paymentId = String(params.payment_id || params.collection_id || '').trim();

  const isExplicitFailure =
    rawMpStatus === 'rejected' ||
    rawMpStatus === 'failure' ||
    rawMpStatus === 'cancelled' ||
    rawMpStatus === 'null';

  const isExplicitPending =
    rawMpStatus === 'pending' ||
    rawMpStatus === 'in_process' ||
    rawMpStatus === 'in_mediation';

  const [outcome, setOutcome] = useState<PaymentOutcomeState>(
    isExplicitFailure ? 'failure' : isExplicitPending ? 'pending' : 'verifying'
  );
  const [summaryTitle, setSummaryTitle] = useState<string>('');
  const [summarySubtitle, setSummarySubtitle] = useState<string>('');
  const [retryServiceId, setRetryServiceId] = useState<string>(
    String(params.serviceId || '').trim()
  );

  useEffect(() => {
    let isMounted = true;
    let unsubscribe: (() => void) | null = null;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

    if (!rawRefId) {
      if (isExplicitFailure) {
        setOutcome('failure');
      } else if (isExplicitPending) {
        setOutcome('pending');
      } else if (rawMpStatus === 'approved') {
        setOutcome('approved');
      } else {
        setOutcome('pending');
      }
      return;
    }

    const targetCollection = isOrder ? 'orders' : 'bookings';
    const recordRef = doc(db, targetCollection, rawRefId);

    const markBookingUnpaidIfFailed = async () => {
      if (isOrder) return;
      try {
        const snap = await getDoc(recordRef).catch(() => null);
        if (!snap?.exists()) return;
        const data = snap.data() || {};
        if (data.serviceId && isMounted) {
          setRetryServiceId(String(data.serviceId));
        }
        const currentSt = normalizeBookingStatus(data.status);
        if (currentSt === 'PENDING_PAYMENT' || currentSt === 'PENDING') {
          await updateDoc(recordRef, {
            status: 'PAYMENT_FAILED',
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
      } catch {}
    };

    if (isExplicitFailure) {
      markBookingUnpaidIfFailed();
      setOutcome('failure');
      return;
    }

    // Escuchar en tiempo real el documento en Firestore actualizado por mercadoPagoWebhook
    unsubscribe = onSnapshot(
      recordRef,
      (snap) => {
        if (!isMounted || !snap.exists()) return;
        const data = { id: snap.id, ...snap.data() } as any;

        if (!isOrder && data.serviceId) {
          setRetryServiceId(String(data.serviceId));
        }

        const titleLabel = String(
          data.serviceTitle || data.itemTitle || (isOrder ? 'Compra Noon Market' : 'Turno Noon')
        ).trim();
        const detailLabel = !isOrder
          ? [data.date, data.time ? `${data.time} hs` : ''].filter(Boolean).join(' • ')
          : '';
        setSummaryTitle(titleLabel);
        setSummarySubtitle(detailLabel);

        const st = normalizeBookingStatus(data.status);
        if (isOrder) {
          if (
            st === 'PAID' ||
            st === 'CONFIRMED' ||
            st === 'SHIPPED' ||
            st === 'DELIVERED' ||
            st === 'COMPLETED'
          ) {
            clearCart();
            setOutcome('approved');
          } else if (st === 'PAYMENT_FAILED' || st === 'CANCELLED' || st === 'REJECTED') {
            setOutcome('failure');
          }
        } else {
          if (isBookingQrEligible(data)) {
            setOutcome('approved');
          } else if (st === 'PAYMENT_FAILED' || st === 'CANCELLED' || st === 'REJECTED') {
            setOutcome('failure');
          }
        }
      },
      () => {}
    );

    // Revalidar también vía backend por si el webhook acaba de acreditarse
    (async () => {
      try {
        const verification = await verifyPaymentStatusByExternalReference({
          type: isOrder ? 'order' : 'booking',
          recordId: rawRefId,
        });
        if (!isMounted) return;

        if (verification.isPaid) {
          if (isOrder) {
            clearCart();
            setOutcome('approved');
            return;
          }
          if (isBookingQrEligible(verification.data)) {
            setOutcome('approved');
            return;
          }
        }

        if (verification.failed) {
          await markBookingUnpaidIfFailed();
          if (isMounted) setOutcome('failure');
          return;
        }

        if (isExplicitPending) {
          setOutcome('pending');
          return;
        }

        // Si MP reportó aprobado y el webhook está en tránsito, aguardar hasta 12 s antes de mostrar estado pendiente
        fallbackTimer = setTimeout(() => {
          if (!isMounted) return;
          setOutcome((prev) =>
            prev === 'verifying'
              ? rawMpStatus === 'approved'
                ? 'pending'
                : 'failure'
              : prev
          );
        }, verification.awaitingWebhook || rawMpStatus === 'approved' ? 12000 : 5000);
      } catch {
        if (!isMounted) return;
        setOutcome(isExplicitPending ? 'pending' : rawMpStatus === 'approved' ? 'pending' : 'failure');
      }
    })();

    return () => {
      isMounted = false;
      if (unsubscribe) unsubscribe();
      if (fallbackTimer) clearTimeout(fallbackTimer);
    };
  }, [rawRefId, isOrder, isExplicitFailure, isExplicitPending, rawMpStatus]);

  const handleGoToBookings = () => {
    if (isOrder) {
      router.replace('/my-purchases' as any);
    } else {
      router.replace('/(tabs)/bookings' as any);
    }
  };

  const handleRetry = () => {
    if (isOrder) {
      router.replace('/(tabs)/market' as any);
    } else if (retryServiceId) {
      router.replace(`/booking/${retryServiceId}` as any);
    } else {
      router.replace('/(tabs)' as any);
    }
  };

  const isApproved = outcome === 'approved';
  const isPending = outcome === 'pending';
  const isFailure = outcome === 'failure';

  const borderColor = isFailure
    ? colors.error
    : isApproved
      ? colors.success
      : isPending
        ? '#D97706'
        : colors.primary;

  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      style={[styles.safeContainer, { backgroundColor: colors.background }]}
    >
      <View
        style={[
          styles.card,
          { backgroundColor: colors.cardBackground, borderColor },
        ]}
      >
        {outcome === 'verifying' ? (
          <>
            <ActivityIndicator
              size="large"
              color={colors.primary}
              style={styles.iconSpacing}
            />
            <Text style={[styles.title, { color: colors.textPrimary }]}>
              Verificando tu pago...
            </Text>
            <Text style={[styles.description, { color: colors.textSecondary }]}>
              Estamos confirmando la acreditación con Mercado Pago para activar tu{' '}
              {isOrder ? 'compra' : 'turno y código QR'}.
            </Text>
          </>
        ) : isApproved ? (
          <>
            <MaterialIcons
              name="check-circle"
              size={64}
              color={colors.success}
              style={styles.iconSpacing}
            />
            <Text style={[styles.title, { color: colors.textPrimary }]}>
              {isOrder ? '¡Compra confirmada!' : '¡Pago aprobado!'}
            </Text>
            <Text style={[styles.description, { color: colors.textSecondary }]}>
              {isOrder
                ? 'Tu pago fue acreditado y tu pedido ya está disponible en Mis Compras.'
                : 'Tu seña fue acreditada y tu turno ya figura confirmado con su código QR en Mis Turnos.'}
            </Text>
          </>
        ) : isPending ? (
          <>
            <MaterialIcons
              name="schedule"
              size={64}
              color="#D97706"
              style={styles.iconSpacing}
            />
            <Text style={[styles.title, { color: colors.textPrimary }]}>
              Pago en proceso
            </Text>
            <Text style={[styles.description, { color: colors.textSecondary }]}>
              Mercado Pago está procesando tu pago. Apenas se acredite, tu{' '}
              {isOrder ? 'compra' : 'turno'} se confirmará automáticamente y recibirás una notificación.
            </Text>
          </>
        ) : (
          <>
            <MaterialIcons
              name="error-outline"
              size={64}
              color={colors.error}
              style={styles.iconSpacing}
            />
            <Text style={[styles.title, { color: colors.textPrimary }]}>
              Pago no completado
            </Text>
            <Text style={[styles.description, { color: colors.textSecondary }]}>
              {isOrder
                ? 'No se pudo completar el pago de tu compra en Mercado Pago.'
                : 'No se pudo completar el pago. Tu turno no fue reservado.'}
            </Text>
          </>
        )}

        {(summaryTitle || paymentId) && (
          <View
            style={[
              styles.summaryBox,
              { backgroundColor: colors.background, borderColor: colors.border },
            ]}
          >
            {Boolean(summaryTitle) && (
              <Text style={[styles.summaryTitle, { color: colors.textPrimary }]}>
                {summaryTitle}
              </Text>
            )}
            {Boolean(summarySubtitle) && (
              <Text style={[styles.summaryDetail, { color: colors.textSecondary }]}>
                {summarySubtitle}
              </Text>
            )}
            {Boolean(paymentId) && (
              <Text style={[styles.summaryRef, { color: colors.textSecondary }]}>
                Comprobante MP: #...{paymentId.slice(-6)}
              </Text>
            )}
          </View>
        )}

        {isFailure ? (
          <>
            <TouchableOpacity
              style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
              onPress={handleRetry}
              activeOpacity={0.85}
            >
              <Text style={styles.primaryBtnText}>Reintentar pago</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.secondaryBtn,
                { borderColor: colors.border, backgroundColor: colors.background },
              ]}
              onPress={handleGoToBookings}
              activeOpacity={0.8}
            >
              <Text style={[styles.secondaryBtnText, { color: colors.textPrimary }]}>
                {isOrder ? 'Ir a Mis Compras' : 'Ir a Mis Turnos'}
              </Text>
            </TouchableOpacity>
          </>
        ) : (
          <TouchableOpacity
            style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
            onPress={handleGoToBookings}
            activeOpacity={0.85}
          >
            <Text style={styles.primaryBtnText}>
              {isOrder ? 'Ir a Mis Compras' : 'Ir a Mis Turnos'}
            </Text>
          </TouchableOpacity>
        )}

        {Platform.OS === 'web' && (
          <Text style={[styles.hintText, { color: colors.textSecondary }]}>
            Si pagaste desde la app móvil de Noon, ya podés cerrar esta ventana para volver a tu pantalla.
          </Text>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 440,
    borderRadius: 20,
    borderWidth: 1.5,
    padding: 24,
    alignItems: 'center',
  },
  iconSpacing: {
    marginBottom: 14,
  },
  title: {
    fontSize: 21,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 8,
  },
  description: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    marginBottom: 16,
  },
  summaryBox: {
    width: '100%',
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    marginBottom: 18,
    alignItems: 'center',
    gap: 4,
  },
  summaryTitle: {
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
  },
  summaryDetail: {
    fontSize: 13,
    textAlign: 'center',
  },
  summaryRef: {
    fontSize: 12,
    textAlign: 'center',
  },
  primaryBtn: {
    width: '100%',
    minHeight: 48,
    borderRadius: 14,
    paddingVertical: 13,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  secondaryBtn: {
    width: '100%',
    minHeight: 46,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 10,
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
  hintText: {
    marginTop: 14,
    fontSize: 12,
    lineHeight: 17,
    textAlign: 'center',
  },
});
