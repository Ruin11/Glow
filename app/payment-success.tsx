import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
  TouchableOpacity,
  Platform,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { MaterialIcons } from '@expo/vector-icons';
import {
  doc,
  getDoc,
  onSnapshot,
  updateDoc,
  increment,
  serverTimestamp,
} from 'firebase/firestore';
import { db } from '../config/firebase';
import { useTheme } from '../context/ThemeContext';
import { useCart } from '../context/CartContext';
import {
  notifyOrderPaidInApp,
} from '../services/notificationService';
import { verifyPaymentStatusByExternalReference } from '../services/checkoutService';
import { isBookingQrEligible, normalizeBookingStatus } from '../utils/bookingUtils';

const BOOKING_PAYMENT_FAILED_MSG =
  'No se pudo completar el pago. Tu turno no fue reservado.';

export default function PaymentSuccessScreen() {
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
    payment_status?: string;
    status?: string;
    collection_status?: string;
    payment_id?: string;
    collection_id?: string;
  }>();

  const isOrder =
    params.type === 'order' ||
    params.type === 'product' ||
    (Boolean(params.orderId) && !params.bookingId && params.type !== 'booking');

  const recordId = String(
    params.id ||
      (isOrder ? params.orderId : params.bookingId) ||
      params.bookingId ||
      params.orderId ||
      params.external_reference ||
      ''
  ).trim();

  const resolvedPaymentId = String(
    params.payment_id || params.collection_id || ''
  ).trim();

  const rawStatus = String(
    params.status || params.collection_status || params.payment_status || ''
  )
    .toLowerCase()
    .trim();

  const isExplicitFailure =
    rawStatus === 'rejected' ||
    rawStatus === 'failure' ||
    rawStatus === 'cancelled' ||
    rawStatus === 'null' ||
    rawStatus === '';

  const [viewState, setViewState] = useState<'verifying' | 'confirmed' | 'failed'>(
    isExplicitFailure ? 'failed' : 'verifying'
  );
  const [retryServiceId, setRetryServiceId] = useState<string>(
    String(params.serviceId || '').trim()
  );
  const [statusMessage, setStatusMessage] = useState<string>(
    isExplicitFailure
      ? isOrder
        ? 'No se pudo completar el pago de tu compra en Mercado Pago.'
        : BOOKING_PAYMENT_FAILED_MSG
      : isOrder
        ? 'Verificando confirmación de tu compra...'
        : 'Verificando acreditación del pago con Mercado Pago...'
  );

  const redirectUserToTarget = () => {
    if (isOrder) {
      router.replace('/my-purchases' as any);
    } else {
      router.replace('/(tabs)/bookings' as any);
    }
  };

  const handleRetryBooking = () => {
    if (isOrder) {
      router.replace('/(tabs)/market' as any);
      return;
    }
    if (retryServiceId) {
      router.replace(`/booking/${retryServiceId}` as any);
    } else {
      router.replace('/(tabs)' as any);
    }
  };

  useEffect(() => {
    let isMounted = true;
    let unsubBooking: (() => void) | null = null;
    let webhookTimeout: ReturnType<typeof setTimeout> | null = null;

    const markBookingFailedWithoutQr = async (bookingId: string) => {
      if (!bookingId) return;
      try {
        const bookingRef = doc(db, 'bookings', bookingId);
        const snap = await getDoc(bookingRef).catch(() => null);
        if (snap?.exists()) {
          const bData = snap.data() || {};
          if (bData.serviceId && isMounted) {
            setRetryServiceId(String(bData.serviceId));
          }
          const st = normalizeBookingStatus(bData.status);
          if (st === 'PENDING_PAYMENT' || st === 'PENDING') {
            await updateDoc(bookingRef, {
              status: 'PAYMENT_FAILED',
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          }
        }
      } catch {}
    };

    const processReturn = async () => {
      if (!recordId) {
        if (isMounted) {
          setViewState('failed');
          setStatusMessage(
            isOrder
              ? 'No se pudo identificar tu orden de compra.'
              : BOOKING_PAYMENT_FAILED_MSG
          );
        }
        return;
      }

      if (isExplicitFailure) {
        if (!isOrder) {
          await markBookingFailedWithoutQr(recordId);
        }
        if (isMounted) {
          setViewState('failed');
          setStatusMessage(
            isOrder
              ? 'No se pudo completar el pago de tu compra en Mercado Pago.'
              : BOOKING_PAYMENT_FAILED_MSG
          );
        }
        return;
      }

      if (isOrder) {
        try {
          const verification = await verifyPaymentStatusByExternalReference({
            type: 'order',
            recordId,
          });
          if (!verification.isPaid) {
            if (isMounted) {
              setViewState('failed');
              setStatusMessage(
                'No se pudo confirmar la acreditación de tu compra en Mercado Pago.'
              );
            }
            return;
          }

          const orderRef = doc(db, 'orders', recordId);
          const snap = await getDoc(orderRef).catch(() => null);
          const orderData = snap?.exists() ? snap.data() : null;

          if (orderData && !orderData.stockDeducted && Array.isArray(orderData.items)) {
            for (const item of orderData.items) {
              const pid = item.productId || item.id;
              const qty = Math.max(1, Number(item.quantity) || 1);
              if (pid && pid !== 'prod_cart') {
                await updateDoc(doc(db, 'products', String(pid)), {
                  stock: increment(-qty),
                  updatedAt: serverTimestamp(),
                }).catch(() => {});
              }
            }
            await updateDoc(orderRef, { stockDeducted: true }).catch(() => {});
          }

          clearCart();
          await notifyOrderPaidInApp(recordId).catch(() => {});

          if (Platform.OS === 'web' && typeof window !== 'undefined') {
            try {
              window.localStorage?.setItem(
                'noon_last_paid_order',
                JSON.stringify({
                  orderId: recordId,
                  paymentId: resolvedPaymentId,
                  ts: Date.now(),
                })
              );
              window.opener?.postMessage(
                {
                  type: 'NOON_ORDER_PAID',
                  status: 'approved',
                  orderId: recordId,
                  paymentId: resolvedPaymentId,
                },
                '*'
              );
            } catch {}
          }

          if (isMounted) {
            setViewState('confirmed');
            setStatusMessage('¡Compra confirmada! Tu pedido ya figura en Mis Compras.');
          }
          setTimeout(() => {
            if (isMounted) redirectUserToTarget();
          }, 800);
        } catch (err) {
          console.warn('[PaymentSuccess:order]', err);
          if (isMounted) {
            setViewState('failed');
            setStatusMessage('No se pudo verificar tu compra en Mercado Pago.');
          }
        }
        return;
      }

      // FLUJO RESERVAS (`booking`):
      // NUNCA confirmar ni generar QR desde el cliente; escuchar exclusivamente la confirmación del webhook en Firestore.
      const bookingRef = doc(db, 'bookings', recordId);

      const handleConfirmedByWebhook = () => {
        if (!isMounted) return;
        if (webhookTimeout) {
          clearTimeout(webhookTimeout);
          webhookTimeout = null;
        }
        setViewState('confirmed');
        setStatusMessage('¡Reserva confirmada! Tu turno y código QR ya figuran en Mis Turnos.');

        if (Platform.OS === 'web' && typeof window !== 'undefined' && window.opener) {
          try {
            window.opener.postMessage(
              { type: 'NOON_BOOKING_WEBHOOK_CHECK', bookingId: recordId },
              '*'
            );
          } catch {}
          setTimeout(() => {
            try {
              window.close();
            } catch {}
          }, 500);
        }

        setTimeout(() => {
          if (isMounted) redirectUserToTarget();
        }, 900);
      };

      const handleFailedByWebhook = () => {
        if (!isMounted) return;
        if (webhookTimeout) {
          clearTimeout(webhookTimeout);
          webhookTimeout = null;
        }
        setViewState('failed');
        setStatusMessage(BOOKING_PAYMENT_FAILED_MSG);
      };

      unsubBooking = onSnapshot(
        bookingRef,
        (snap) => {
          if (!isMounted || !snap.exists()) return;
          const bData = { id: snap.id, ...snap.data() } as any;
          if (bData.serviceId) {
            setRetryServiceId(String(bData.serviceId));
          }
          if (isBookingQrEligible(bData)) {
            handleConfirmedByWebhook();
            return;
          }
          const st = normalizeBookingStatus(bData.status);
          if (st === 'PAYMENT_FAILED' || st === 'CANCELLED' || st === 'REJECTED') {
            handleFailedByWebhook();
          }
        },
        () => {}
      );

      // Consultar al backend para detectar rechazo inmediato sin alterar el estado confirmado (solo el webhook confirma)
      const verification = await verifyPaymentStatusByExternalReference({
        type: 'booking',
        recordId,
      });
      if (!isMounted) return;

      if (verification.isPaid && isBookingQrEligible(verification.data)) {
        handleConfirmedByWebhook();
        return;
      }

      if (verification.failed) {
        handleFailedByWebhook();
        return;
      }

      // Esperar llegada del webhook (máx. 12s si MP reportó aprobado; 4s si volvió sin aprobar)
      const waitMs = verification.awaitingWebhook ? 12000 : 4000;
      webhookTimeout = setTimeout(async () => {
        if (!isMounted) return;
        const latestSnap = await getDoc(bookingRef).catch(() => null);
        const latestData = latestSnap?.exists()
          ? { id: latestSnap.id, ...latestSnap.data() }
          : null;
        if (latestData && isBookingQrEligible(latestData)) {
          handleConfirmedByWebhook();
          return;
        }
        if (!verification.awaitingWebhook) {
          await markBookingFailedWithoutQr(recordId);
        }
        handleFailedByWebhook();
      }, waitMs);
    };

    processReturn();
    return () => {
      isMounted = false;
      if (unsubBooking) unsubBooking();
      if (webhookTimeout) clearTimeout(webhookTimeout);
    };
  }, [recordId, isOrder, isExplicitFailure, resolvedPaymentId]);

  const isFailed = viewState === 'failed';
  const isConfirmed = viewState === 'confirmed';

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View
        style={[
          styles.card,
          {
            backgroundColor: colors.cardBackground,
            borderColor: isFailed
              ? colors.error
              : isConfirmed
                ? colors.success
                : colors.primary,
          },
        ]}
      >
        {isFailed ? (
          <>
            <MaterialIcons
              name="error-outline"
              size={64}
              color={colors.error}
              style={{ marginBottom: 14 }}
            />
            <Text style={[styles.title, { color: colors.textPrimary }]}>
              Pago no completado
            </Text>
            <Text style={[styles.subTitle, { color: colors.textSecondary }]}>
              {statusMessage}
            </Text>
            <TouchableOpacity
              style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
              onPress={handleRetryBooking}
            >
              <Text style={styles.primaryBtnText}>Reintentar</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.secondaryBtn,
                { borderColor: colors.border, backgroundColor: colors.background },
              ]}
              onPress={() => router.replace('/(tabs)' as any)}
            >
              <Text style={[styles.secondaryBtnText, { color: colors.textPrimary }]}>
                Volver al Inicio
              </Text>
            </TouchableOpacity>
          </>
        ) : isConfirmed ? (
          <>
            <MaterialIcons
              name="check-circle"
              size={64}
              color={colors.success}
              style={{ marginBottom: 14 }}
            />
            <Text style={[styles.title, { color: colors.textPrimary }]}>
              {isOrder ? '¡Compra Confirmada!' : '¡Reserva Confirmada!'}
            </Text>
            <Text style={[styles.subTitle, { color: colors.textSecondary }]}>
              {statusMessage}
            </Text>
            <TouchableOpacity
              style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
              onPress={redirectUserToTarget}
            >
              <Text style={styles.primaryBtnText}>
                {isOrder ? 'Ver Mis Compras' : 'Ver Mis Turnos'}
              </Text>
            </TouchableOpacity>
          </>
        ) : (
          <>
            <ActivityIndicator
              size="large"
              color={colors.primary}
              style={{ marginBottom: 16 }}
            />
            <Text style={[styles.title, { color: colors.textPrimary }]}>
              Verificando tu pago...
            </Text>
            <Text style={[styles.subTitle, { color: colors.textSecondary }]}>
              {statusMessage}
            </Text>
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  card: {
    borderRadius: 20,
    padding: 28,
    alignItems: 'center',
    borderWidth: 1.5,
    maxWidth: 440,
    width: '100%',
  },
  title: {
    fontSize: 20,
    fontWeight: 'bold',
    textAlign: 'center',
    marginBottom: 8,
  },
  subTitle: {
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 18,
  },
  primaryBtn: {
    marginTop: 8,
    paddingVertical: 13,
    paddingHorizontal: 24,
    borderRadius: 14,
    width: '100%',
    alignItems: 'center',
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: 'bold',
  },
  secondaryBtn: {
    marginTop: 10,
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 14,
    borderWidth: 1,
    width: '100%',
    alignItems: 'center',
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
});
