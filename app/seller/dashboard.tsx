import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  FlatList,
  TouchableOpacity,
  Modal,
  TextInput,
  Alert,
  Platform,
  ActivityIndicator,
  Linking,
  Image,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { collection, query, where, onSnapshot, doc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { GlobalHeader } from '../../components/GlobalHeader';
import { auth, db } from '../../config/firebase';
import { getMarketPlanConfig } from '../../constants/plans';
import { formatPublicUserName } from '../../utils/privacy';
import { safeOnSnapshot } from '../../utils/safeFirestore';
import { notifyOrderShippedInApp } from '../../services/notificationService';
import { processMercadoPagoRefund } from '../../services/paymentService';

interface ReviewItem {
  id: string;
  clientName: string;
  productName: string;
  rating: number;
  comment: string;
  date: string;
  photoUrl?: string | null;
  sellerReply?: string;
  sellerReplyAt?: any;
  reported?: boolean;
}

export default function SellerDashboardScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { user, userData } = useAuth();
  const currentMarketPlan = getMarketPlanConfig(
    userData?.marketPlan,
    userData?.proPlan
  );

  const [isShippingModalVisible, setShippingModalVisible] = useState(false);
  const [trackingId, setTrackingId] = useState('');
  const [shippingCarrier, setShippingCarrier] = useState<'Andreani' | 'Correo Argentino' | 'Envío Propio / Retiro en Local'>('Andreani');
  const [selectedOrderForShipping, setSelectedOrderForShipping] = useState<any | null>(null);

  // Modal de Confirmación de Cancelación y Reembolso Directo (Mercado Pago)
  const [selectedOrderForRefund, setSelectedOrderForRefund] = useState<any | null>(null);
  const [refundReasonInput, setRefundReasonInput] = useState('Sin stock disponible');
  const [isProcessingRefund, setIsProcessingRefund] = useState(false);

  // Órdenes reales recibidas por el vendedor en Firestore (`where('sellerId', '==', uid)`)
  const [sellerOrders, setSellerOrders] = useState<any[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [isAllOrdersModalVisible, setAllOrdersModalVisible] = useState(false);
  const [ordersFilterTab, setOrdersFilterTab] = useState<'ALL' | 'PAID' | 'SHIPPED' | 'DELIVERED'>('ALL');

  // Reseñas de Productos (Gestión Anti-Batalla Campal)
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [expandedReviewPhotoUrl, setExpandedReviewPhotoUrl] = useState<string | null>(null);

  const [replyingReviewId, setReplyingReviewId] = useState<string | null>(null);
  const [replyInputText, setReplyInputText] = useState('');

  // 1. Escuchar órdenes recibidas en tiempo real (`where('sellerId', '==', uid)`)
  useEffect(() => {
    const sellerId = user?.uid || auth.currentUser?.uid;
    if (!sellerId) {
      setSellerOrders([]);
      setLoadingOrders(false);
      return;
    }

    const q = query(collection(db, 'orders'), where('sellerId', '==', sellerId));
    const unsubscribe = safeOnSnapshot(
      q,
      (snapshot: any) => {
        const list: any[] = [];
        snapshot.forEach((docSnap: any) => {
          list.push({ id: docSnap.id, ...docSnap.data() });
        });
        // Ordenar priorizando primero las órdenes en estado 'PAID' (pendientes de despacho) y luego por createdAt descendente
        list.sort((a, b) => {
          const stA = String(a.status || 'PAID').toUpperCase().trim();
          const stB = String(b.status || 'PAID').toUpperCase().trim();
          const isPaidA = stA === 'PAID' || stA === 'PREPARING' || stA === 'PENDING';
          const isPaidB = stB === 'PAID' || stB === 'PREPARING' || stB === 'PENDING';
          if (isPaidA !== isPaidB) {
            return isPaidA ? -1 : 1;
          }
          const tA = a.createdAt?.toMillis?.() || (a.createdAt?.seconds ? a.createdAt.seconds * 1000 : 0);
          const tB = b.createdAt?.toMillis?.() || (b.createdAt?.seconds ? b.createdAt.seconds * 1000 : 0);
          return tB - tA;
        });
        setSellerOrders(list);
        setLoadingOrders(false);
      },
      'SellerDashboard:orders',
      () => {
        setLoadingOrders(false);
      }
    );

    return () => unsubscribe();
  }, [user?.uid]);

  // 2. Escuchar reseñas reales de la tienda en Firestore (`where('sellerId', '==', uid)` y `where('targetId', '==', uid)`)
  useEffect(() => {
    const sellerId = user?.uid || auth.currentUser?.uid;
    if (!sellerId) return;

    let bySellerMap: Record<string, ReviewItem> = {};
    let byTargetMap: Record<string, ReviewItem> = {};

    const parseReview = (docSnap: any): ReviewItem => {
      const data = docSnap.data();
      const refOrder = data.orderOrBookingId || data.orderId;
      return {
        id: docSnap.id,
        clientName: formatPublicUserName(
          data.authorName || data.buyerName || data.clientName,
          'Comprador Noon'
        ),
        productName:
          data.productName ||
          data.serviceTitle ||
          (refOrder
            ? `Orden #${String(refOrder).slice(0, 6).toUpperCase()}`
            : 'Compra Verificada'),
        rating: Number(data.rating) || 5,
        comment: data.comment || '',
        date: data.createdAt?.toDate
          ? data.createdAt.toDate().toLocaleDateString('es-AR')
          : 'Reciente',
        photoUrl: data.photoUrl || data.imageUrl || null,
        sellerReply: data.sellerReply || data.proReply?.text,
        sellerReplyAt: data.sellerReplyAt,
        reported: data.reported || false,
      };
    };

    const syncReviews = () => {
      setReviews(Object.values({ ...bySellerMap, ...byTargetMap }));
    };

    try {
      const qSeller = query(collection(db, 'reviews'), where('sellerId', '==', sellerId));
      const qTarget = query(collection(db, 'reviews'), where('targetId', '==', sellerId));

      const unsubSeller = onSnapshot(
        qSeller,
        (snapshot) => {
          const next: Record<string, ReviewItem> = {};
          snapshot.forEach((docSnap) => {
            next[docSnap.id] = parseReview(docSnap);
          });
          bySellerMap = next;
          syncReviews();
        },
        (error) => {
          console.warn('Listener reviews:', error?.code || error);
        }
      );

      const unsubTarget = onSnapshot(
        qTarget,
        (snapshot) => {
          const next: Record<string, ReviewItem> = {};
          snapshot.forEach((docSnap) => {
            next[docSnap.id] = parseReview(docSnap);
          });
          byTargetMap = next;
          syncReviews();
        },
        () => {}
      );

      return () => {
        unsubSeller();
        unsubTarget();
      };
    } catch (e) {
      console.warn('Error en listener de reseñas de vendedor:', e);
    }
  }, [user?.uid]);

  const handleUpdateOrderStatus = async (
    orderId: string,
    nextStatus: 'READY_FOR_PICKUP' | 'SHIPPED' | 'DELIVERED'
  ) => {
    try {
      const label =
        nextStatus === 'READY_FOR_PICKUP'
          ? 'Listo en tienda'
          : nextStatus === 'SHIPPED'
            ? 'Enviado / Despachado'
            : 'Entregado al cliente';
      await updateDoc(doc(db, 'orders', orderId), {
        status: nextStatus,
        ...(nextStatus === 'READY_FOR_PICKUP'
          ? {
              readyForPickup: true,
              readyForPickupAt: serverTimestamp(),
              shippingCarrier: 'Retiro en tienda',
              shippingCode: 'Listo para retirar en tienda',
              carrier: 'Retiro en tienda',
              trackingCode: 'Listo para retirar en tienda',
            }
          : {}),
        ...(nextStatus === 'SHIPPED'
          ? {
              shippingCarrier: 'Envío',
              shippedAt: serverTimestamp(),
            }
          : {}),
        ...(nextStatus === 'DELIVERED' ? { deliveredAt: serverTimestamp() } : {}),
        updatedAt: serverTimestamp(),
      });

      if (nextStatus === 'READY_FOR_PICKUP' || nextStatus === 'SHIPPED') {
        await notifyOrderShippedInApp(
          orderId,
          'Retiro en tienda',
          'Listo para retirar en tienda'
        );
      }

      if (Platform.OS === 'web') {
        window.alert(`✨ Orden #${orderId.slice(0, 6).toUpperCase()} actualizada a "${label}".`);
      } else {
        Alert.alert(
          '✨ Estado Actualizado',
          `La orden #${orderId.slice(0, 6).toUpperCase()} ahora figura como "${label}".`
        );
      }
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'No se pudo actualizar el estado de la orden.');
    }
  };

  const handleContactBuyerWhatsApp = async (order: any) => {
    const shortId = String(order.id || '').slice(0, 6).toUpperCase();
    const buyerName = formatPublicUserName(order.buyerName, 'Cliente');
    const message = `Hola ${buyerName}! Te escribimos desde ${order.storeName || order.sellerName || 'Noon Market'} por tu Orden #${shortId} para coordinar la entrega / retiro de tu pedido.`;
    const digits = String(order.buyerPhone || '').replace(/\D/g, '');
    const cleanPhone =
      digits.length >= 8
        ? digits.startsWith('54')
          ? digits
          : `549${digits.replace(/^0+/, '')}`
        : '';
    const url = cleanPhone
      ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`
      : `https://wa.me/?text=${encodeURIComponent(message)}`;
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert('WhatsApp no disponible', 'No se pudo abrir WhatsApp en este dispositivo.');
    }
  };

  const handleConfirmShipping = async () => {
    if (!trackingId.trim() && shippingCarrier !== 'Envío Propio / Retiro en Local') {
      Alert.alert('Código de Seguimiento Requerido', 'Ingresa el código de seguimiento del envío o selecciona Retiro en Local.');
      return;
    }

    const trackingCode =
      trackingId.trim() || 'Listo para retirar en tienda';

    if (selectedOrderForShipping?.id) {
      try {
        await updateDoc(doc(db, 'orders', selectedOrderForShipping.id), {
          status: 'SHIPPED',
          shippingCarrier,
          shippingCode: trackingCode,
          carrier: shippingCarrier,
          trackingCode,
          shippedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await notifyOrderShippedInApp(
          selectedOrderForShipping.id,
          shippingCarrier,
          trackingCode
        );
      } catch (e) {
        console.warn('Error al actualizar envío en Firestore:', e);
      }
    }

    setShippingModalVisible(false);
    setSelectedOrderForShipping(null);
    setTrackingId('');

    Alert.alert(
      '🚚 ¡Orden Despachada / Lista para Retiro!',
      `Transporte / Modalidad: ${shippingCarrier}\nCódigo de Seguimiento: ${trackingCode}\n\nEl comprador ya puede ver el código de envío en tiempo real en "Mis Compras".`,
      [{ text: 'Entendido' }]
    );
  };

  // 5. Enviar única respuesta pública (Derecho a réplica)
  const handleSendSellerReply = async (reviewId: string) => {
    if (!replyInputText.trim()) {
      Alert.alert('Campo Requerido', 'Por favor escribe tu respuesta antes de publicar.');
      return;
    }

    const replyText = replyInputText.trim();

    try {
      const reviewRef = doc(db, 'reviews', reviewId);
      await updateDoc(reviewRef, {
        sellerReply: replyText,
        sellerReplyAt: serverTimestamp(),
      });
    } catch (e) {
      console.warn('No se pudo guardar la réplica en Firestore (posible mock):', e);
    }

    // Actualizar estado local
    setReviews((prev) =>
      prev.map((r) =>
        r.id === reviewId ? { ...r, sellerReply: replyText } : r
      )
    );

    setReplyingReviewId(null);
    setReplyInputText('');

    Alert.alert(
      '✨ Derecho a Réplica Publicado',
      'Tu única respuesta pública ha sido adjuntada a la reseña. Según las políticas de la plataforma, el hilo de comentarios queda cerrado para evitar disputas.',
      [{ text: 'Entendido' }]
    );
  };

  // Reportar comentario ofensivo (compatible con Web y Móvil)
  const executeReportReview = async (reviewId: string) => {
    try {
      const reviewRef = doc(db, 'reviews', reviewId);
      await updateDoc(reviewRef, {
        reported: true,
        reportedAt: serverTimestamp(),
      });
    } catch (e) {
      console.warn('Advertencia al marcar reporte en Firestore:', e);
    }

    setReviews((prev) =>
      prev.map((r) => (r.id === reviewId ? { ...r, reported: true } : r))
    );

    Alert.alert(
      '✓ Comentario Reportado',
      'El equipo de moderación revisará el reporte en un plazo máximo de 24 horas hábiles.'
    );
  };

  const handleReportReview = (reviewId: string) => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      if (window.confirm('¿Deseas reportar este comentario por contener lenguaje ofensivo o inapropiado?')) {
        executeReportReview(reviewId);
      }
    } else {
      Alert.alert(
        '🚩 Reportar Comentario',
        '¿Deseas reportar este comentario por contener lenguaje ofensivo o inapropiado?\n\nSerá derivado al equipo de moderación de Noon Market para su evaluación.',
        [
          { text: 'Cancelar', style: 'cancel' },
          {
            text: 'Sí, Reportar',
            style: 'destructive',
            onPress: () => executeReportReview(reviewId),
          },
        ]
      );
    }
  };

  const isValidMarketOrderStatus = (rawStatus?: string) => {
    const normalized = String(rawStatus || '').toUpperCase().trim();
    return (
      normalized === 'PAID' ||
      normalized === 'PREPARING' ||
      normalized === 'READY_FOR_PICKUP' ||
      normalized === 'SHIPPED' ||
      normalized === 'DELIVERED' ||
      normalized === 'COMPLETED'
    );
  };

  const approvedMarketOrders = sellerOrders.filter((ord) =>
    isValidMarketOrderStatus(ord.status)
  );

  const totalGrossSalesArs = approvedMarketOrders.reduce(
    (sum, ord) => sum + (Number(ord.totalAmount) || 0),
    0
  );

  const resolveEffectiveMarketRate = (ord?: any) => {
    if (typeof ord?.commissionRate === 'number' && ord.commissionRate > 0 && ord.commissionRate <= 0.2) {
      return ord.commissionRate;
    }
    return currentMarketPlan.commissionRate;
  };

  const totalEstimatedNetMpArs = Math.round(
    approvedMarketOrders.reduce((sum, ord) => {
      const orderAmount = Number(ord.totalAmount) || 0;
      const rate = resolveEffectiveMarketRate(ord);
      return sum + orderAmount * (1 - rate);
    }, 0)
  );

  const completedSalesCount = approvedMarketOrders.length;

  const previewOrders = sellerOrders.slice(0, 3);

  const filteredModalOrders = sellerOrders.filter((ord) => {
    const rawStatus = String(ord.status || 'PAID').toUpperCase().trim();
    if (ordersFilterTab === 'ALL') return true;
    if (ordersFilterTab === 'PAID') {
      return rawStatus === 'PAID' || rawStatus === 'PREPARING' || rawStatus === 'PENDING';
    }
    if (ordersFilterTab === 'SHIPPED') {
      return rawStatus === 'SHIPPED' || rawStatus === 'READY_FOR_PICKUP' || ord.readyForPickup === true;
    }
    if (ordersFilterTab === 'DELIVERED') {
      return rawStatus === 'DELIVERED' || rawStatus === 'COMPLETED';
    }
    return true;
  });

  const renderOrderCard = (ord: any) => {
    const rawStatus = String(ord.status || 'PAID').toUpperCase();
    const isDelivered = rawStatus === 'DELIVERED' || rawStatus === 'COMPLETED';
    const isReadyForPickup =
      !isDelivered &&
      (rawStatus === 'READY_FOR_PICKUP' || ord.readyForPickup === true);
    const isShipped = rawStatus === 'SHIPPED';
    const isRefunded = rawStatus === 'REFUNDED';
    const shortId = String(ord.id || '').slice(0, 6).toUpperCase();
    const statusLabel = isRefunded
      ? '↺ REEMBOLSADO'
      : isDelivered
        ? '✓ ENTREGADO AL CLIENTE'
        : isReadyForPickup
          ? 'LISTO EN TIENDA'
          : isShipped
            ? 'ENVIADO / DESPACHADO'
            : 'PAGO APROBADO';
    const statusBg = isRefunded
      ? '#FEE2E2'
      : isDelivered
        ? colors.successSoft
        : isReadyForPickup
          ? '#CCFBF1'
          : isShipped
            ? '#FEF3C7'
            : colors.primarySoft;
    const statusColor = isRefunded
      ? '#DC2626'
      : isDelivered
        ? colors.success
        : isReadyForPickup
          ? '#0F766E'
          : isShipped
            ? '#D97706'
            : colors.primary;

    const itemsList = Array.isArray(ord.items) ? ord.items : [];
    const totalAmount = Number(ord.totalAmount) || 0;
    const orderRate = resolveEffectiveMarketRate(ord);
    const netAmount = Math.round(totalAmount * (1 - orderRate));
    const resolvedCarrier = ord.shippingCarrier || ord.carrier || '';
    const resolvedCode = ord.shippingCode || ord.trackingCode || '';

    return (
      <View
        key={ord.id}
        style={[
          styles.orderCard,
          {
            backgroundColor: colors.background,
            borderColor: isRefunded
              ? '#FECACA'
              : isDelivered
                ? colors.success
                : isReadyForPickup
                  ? '#5EEAD4'
                  : colors.border,
            marginBottom: 0,
          },
        ]}
      >
        <View style={styles.orderHeader}>
          <MaterialIcons name="receipt-long" size={20} color={isRefunded ? '#DC2626' : colors.primary} />
          <Text style={[styles.orderTitle, { color: colors.textPrimary }]}>
            Orden #{shortId}
          </Text>
          <View style={[styles.statusBadge, { backgroundColor: statusBg }]}>
            <Text style={[styles.statusText, { color: statusColor }]}>{statusLabel}</Text>
          </View>
        </View>

        <Text style={{ fontSize: 13, fontWeight: 'bold', color: colors.textPrimary, marginBottom: 2 }}>
          Comprador: {formatPublicUserName(ord.buyerName, 'Cliente Noon')}
        </Text>
        {ord.buyerPhone ? (
          <Text style={{ fontSize: 12, color: colors.textSecondary, marginBottom: 6 }}>
            📞 WhatsApp / Teléfono: {ord.buyerPhone}
          </Text>
        ) : null}

        <View style={{ gap: 2, marginBottom: 8 }}>
          {itemsList.length > 0 ? (
            itemsList.map((it: any, idx: number) => (
              <Text key={idx} style={{ fontSize: 12, color: colors.textSecondary }}>
                • {it.quantity || 1}x {it.title || it.name || 'Producto'} ($
                {Number(it.subtotal || (it.price || 0) * (it.quantity || 1)).toLocaleString('es-AR')})
              </Text>
            ))
          ) : (
            <Text style={{ fontSize: 12, color: colors.textSecondary }}>
              • {ord.itemTitle || 'Compra Noon Market'}
            </Text>
          )}
        </View>

        {(Boolean(resolvedCode) || Boolean(resolvedCarrier)) && (
          <Text style={[styles.trackingText, { color: colors.success }]}>
            🚚 {resolvedCarrier || 'Retiro / Envío'} | Código: {resolvedCode || 'Listo para retirar'}
          </Text>
        )}

        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 4 }}>
          <Text style={{ fontSize: 12, color: colors.textSecondary, flex: 1, flexShrink: 1 }}>Total Bruto:</Text>
          <Text style={{ fontSize: 14, fontWeight: '800', color: colors.textPrimary, flexShrink: 0, textAlign: 'right' }}>
            ${totalAmount.toLocaleString('es-AR')}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 2 }}>
          <Text style={{ fontSize: 12, color: colors.textSecondary, flex: 1, flexShrink: 1 }}>Neto Estimado en MP:</Text>
          <Text style={{ fontSize: 15, fontWeight: '900', color: isRefunded ? colors.textSecondary : colors.success, flexShrink: 0, textAlign: 'right' }}>
            ${netAmount.toLocaleString('es-AR')}
          </Text>
        </View>

        {isRefunded && (
          <View
            style={{
              marginTop: 10,
              paddingVertical: 8,
              paddingHorizontal: 12,
              borderRadius: 10,
              backgroundColor: '#FEE2E2',
              borderWidth: 1,
              borderColor: '#FECACA',
              gap: 3,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <MaterialIcons name="currency-exchange" size={15} color="#DC2626" />
              <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#DC2626' }}>
                Reembolsado en Mercado Pago (${Number(ord.refundedAmount || totalAmount).toLocaleString('es-AR')} ARS)
              </Text>
            </View>
            {ord.refundReason ? (
              <Text style={{ fontSize: 11, color: '#991B1B' }}>
                Motivo: {ord.refundReason}
              </Text>
            ) : null}
          </View>
        )}

        {isDelivered && (
          <View
            style={{
              marginTop: 10,
              paddingVertical: 8,
              paddingHorizontal: 12,
              borderRadius: 10,
              backgroundColor: colors.successSoft,
              borderWidth: 1,
              borderColor: colors.success,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
            }}
          >
            <MaterialIcons name="verified" size={16} color={colors.success} />
            <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.success }}>
              Entregado al cliente
            </Text>
          </View>
        )}

        {/* Botones de Acción de Estado, WhatsApp y Reembolso (filas simétricas, sin íconos recortados) */}
        <View style={{ gap: 8, marginTop: 12 }}>
          {!isDelivered && !isRefunded && (
            <View style={styles.orderActionsRow}>
              <TouchableOpacity
                style={[
                  styles.orderActionBtn,
                  {
                    backgroundColor: colors.primary,
                    borderColor: colors.primary,
                  },
                ]}
                onPress={() => {
                  setSelectedOrderForShipping(ord);
                  setTrackingId(resolvedCode);
                  setShippingModalVisible(true);
                }}
                activeOpacity={0.85}
              >
                <MaterialIcons name="local-shipping" size={16} color="#FFFFFF" />
                <Text
                  style={[styles.orderActionBtnText, { color: '#FFFFFF' }]}
                  numberOfLines={2}
                >
                  {isShipped ? 'Actualizar Envío' : 'Cargar Seguimiento'}
                </Text>
              </TouchableOpacity>

              {!isShipped && (
                <TouchableOpacity
                  style={[
                    styles.orderActionBtn,
                    isReadyForPickup
                      ? {
                          backgroundColor: '#F3F4F6',
                          borderColor: '#E5E7EB',
                        }
                      : {
                          backgroundColor: colors.cardBackground,
                          borderColor: colors.primary,
                        },
                  ]}
                  onPress={() => handleUpdateOrderStatus(ord.id, 'READY_FOR_PICKUP')}
                  disabled={isReadyForPickup}
                  activeOpacity={0.85}
                >
                  <MaterialIcons
                    name={isReadyForPickup ? 'check-circle' : 'storefront'}
                    size={16}
                    color={isReadyForPickup ? '#9CA3AF' : colors.primary}
                  />
                  <Text
                    style={[
                      styles.orderActionBtnText,
                      { color: isReadyForPickup ? '#9CA3AF' : colors.primary },
                    ]}
                    numberOfLines={2}
                  >
                    {isReadyForPickup ? '✓ Listo en tienda' : 'Listo en tienda'}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          <View style={styles.orderActionsRow}>
            <TouchableOpacity
              style={[
                styles.orderActionBtn,
                {
                  backgroundColor: '#25D366',
                  borderColor: '#25D366',
                },
              ]}
              onPress={() => handleContactBuyerWhatsApp(ord)}
              activeOpacity={0.85}
            >
              <MaterialIcons name="chat" size={16} color="#FFFFFF" />
              <Text
                style={[styles.orderActionBtnText, { color: '#FFFFFF' }]}
                numberOfLines={2}
              >
                Coordinar por WhatsApp
              </Text>
            </TouchableOpacity>

            {/* Opción "Cancelar y Reembolsar" para órdenes en estado PAID (antes de despachar) */}
            {!isDelivered && !isShipped && !isRefunded && (
              <TouchableOpacity
                style={[
                  styles.orderActionBtn,
                  {
                    backgroundColor: colors.cardBackground,
                    borderColor: '#DC2626',
                  },
                ]}
                onPress={() => {
                  setSelectedOrderForRefund(ord);
                  setRefundReasonInput('Sin stock disponible');
                }}
                activeOpacity={0.85}
              >
                <MaterialIcons name="currency-exchange" size={16} color="#DC2626" />
                <Text
                  style={[styles.orderActionBtnText, { color: '#DC2626' }]}
                  numberOfLines={2}
                >
                  Cancelar y Reembolsar
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </View>
    );
  };

  const handleConfirmOrderRefund = async () => {
    if (!selectedOrderForRefund) return;
    const cleanReason =
      refundReasonInput.trim() || 'Cancelación de orden por el vendedor';
    try {
      setIsProcessingRefund(true);
      const res = await processMercadoPagoRefund({
        type: 'order',
        recordId: selectedOrderForRefund.id,
        reason: cleanReason,
      });
      setSelectedOrderForRefund(null);
      setRefundReasonInput('Sin stock disponible');
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.alert(`💸 ${res.message}`);
      } else {
        Alert.alert('💸 Reembolso Procesado', res.message);
      }
    } catch (err: any) {
      const msg = err?.message || 'No se pudo procesar el reembolso de la orden.';
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.alert(msg);
      } else {
        Alert.alert('Error al reembolsar', msg);
      }
    } finally {
      setIsProcessingRefund(false);
    }
  };

  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={[styles.container, { backgroundColor: colors.background }]}>
      <GlobalHeader title="Panel Vendedor" />

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {/* 1. SECCIÓN FINANCIERA MARKET: VINCULACIÓN CON MERCADO PAGO */}
        <View style={[styles.dashboardCard, { backgroundColor: colors.cardBackground, borderColor: colors.success }]}>
          <View style={styles.cardHeaderRow}>
            <Text
              style={[styles.cardTitle, { color: colors.textPrimary, marginBottom: 0, flex: 1, marginRight: 8 }]}
              numberOfLines={2}
            >
              Cobro Directo Mercado Pago
            </Text>
            <View style={[styles.mpStatusBadge, { backgroundColor: colors.successSoft, borderColor: colors.success, flexShrink: 0 }]}>
              <MaterialIcons name="verified" size={14} color={colors.success} style={{ marginRight: 4 }} />
              <Text style={[styles.mpStatusText, { color: colors.success }]}>
                {userData?.mpConnected ? 'CONECTADO ✓' : 'CONFIGURAR'}
              </Text>
            </View>
          </View>

          <Text style={[styles.mpInfoText, { color: colors.textSecondary }]}>
            El dinero de tus ventas ingresa <Text style={{ color: colors.textPrimary, fontWeight: 'bold' }}>de forma directa</Text> a tu cuenta de Mercado Pago configurada.
          </Text>

          <View style={[styles.mpMetricsRow, { backgroundColor: colors.background, borderColor: colors.border }]}>
            <View style={styles.mpMetricBox}>
              <Text style={[styles.mpMetricLabel, { color: colors.textSecondary }]}>Plan de Tienda</Text>
              <Text style={[styles.mpMetricVal, { color: colors.success }]}>{currentMarketPlan.name}</Text>
            </View>
            <View style={styles.mpMetricDivider} />
            <View style={styles.mpMetricBox}>
              <Text style={[styles.mpMetricLabel, { color: colors.textSecondary }]}>Comisión Noon por venta</Text>
              <Text style={[styles.mpMetricVal, { color: colors.primary }]}>
                {currentMarketPlan.commissionLabel} ({currentMarketPlan.name})
              </Text>
            </View>
          </View>
        </View>

        {/* 2. TARJETA "RESUMEN DE VENTAS NOON MARKET" (TIEMPO REAL, EXCLUSIVO DE ORDERS) */}
        <View style={[styles.dashboardCard, { backgroundColor: colors.cardBackground, borderColor: colors.primary }]}>
          <View style={[styles.cardHeaderRow, { marginBottom: 12 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, marginRight: 8 }}>
              <MaterialIcons name="assessment" size={22} color={colors.primary} style={{ flexShrink: 0 }} />
              <Text
                style={[styles.cardTitle, { color: colors.textPrimary, marginBottom: 0, flex: 1 }]}
                numberOfLines={2}
              >
                Resumen de Ventas Noon Market
              </Text>
            </View>
            <View style={[styles.statusBadge, { backgroundColor: colors.successSoft, flexShrink: 0 }]}>
              <Text style={[styles.statusText, { color: colors.success }]}>Contabilidad Market</Text>
            </View>
          </View>

          <View
            style={[
              styles.mpMetricsRow,
              {
                backgroundColor: colors.background,
                borderColor: colors.border,
                paddingVertical: 14,
                paddingHorizontal: 8,
              },
            ]}
          >
            <View style={[styles.mpMetricBox, { alignItems: 'center' }]}>
              <Text style={[styles.mpMetricLabel, { color: colors.textSecondary, textAlign: 'center' }]}>
                Total Vendido (Bruto)
              </Text>
              <Text style={[styles.mpMetricVal, { color: colors.textPrimary, fontSize: 16 }]}>
                $ {totalGrossSalesArs.toLocaleString('es-AR')}
              </Text>
            </View>

            <View style={[styles.mpMetricDivider, { backgroundColor: colors.border }]} />

            <View style={[styles.mpMetricBox, { alignItems: 'center' }]}>
              <Text style={[styles.mpMetricLabel, { color: colors.textSecondary, textAlign: 'center' }]}>
                Neto Estimado en MP
              </Text>
              <Text style={[styles.mpMetricVal, { color: colors.success, fontSize: 16 }]}>
                $ {totalEstimatedNetMpArs.toLocaleString('es-AR')}
              </Text>
            </View>

            <View style={[styles.mpMetricDivider, { backgroundColor: colors.border }]} />

            <View style={[styles.mpMetricBox, { alignItems: 'center' }]}>
              <Text style={[styles.mpMetricLabel, { color: colors.textSecondary, textAlign: 'center' }]}>
                Ventas Concretadas
              </Text>
              <Text style={[styles.mpMetricVal, { color: colors.primary, fontSize: 16 }]}>
                {completedSalesCount.toLocaleString('es-AR')}
              </Text>
            </View>
          </View>

          <Text
            style={{
              fontSize: 12,
              color: colors.textSecondary,
              lineHeight: 17,
              marginTop: 10,
            }}
          >
            Registro exclusivo de ventas en Noon Market. Los fondos se acreditan directo en tu cuenta de Mercado Pago.
          </Text>
        </View>

        {/* 3. GESTIÓN DE ÓRDENES RECIBIDAS EN NOON MARKET (PANEL DE VENTAS) */}
        <View style={[styles.dashboardCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
          <View style={[styles.cardHeaderRow, { marginBottom: 12 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, marginRight: 8 }}>
              <MaterialIcons name="inventory-2" size={22} color={colors.primary} style={{ flexShrink: 0 }} />
              <Text
                style={[styles.cardTitle, { color: colors.textPrimary, marginBottom: 0, flex: 1 }]}
                numberOfLines={1}
              >
                Órdenes Recibidas ({sellerOrders.length})
              </Text>
            </View>
            <View style={[styles.statusBadge, { backgroundColor: colors.primarySoft, flexShrink: 0 }]}>
              <Text style={[styles.statusText, { color: colors.primary }]}>Tiempo Real</Text>
            </View>
          </View>

          {loadingOrders ? (
            <View style={{ paddingVertical: 20, alignItems: 'center' }}>
              <ActivityIndicator size="small" color={colors.primary} />
              <Text style={{ fontSize: 12, color: colors.textSecondary, marginTop: 8 }}>
                Cargando ventas recibidas...
              </Text>
            </View>
          ) : sellerOrders.length === 0 ? (
            <View style={{ paddingVertical: 20, alignItems: 'center' }}>
              <MaterialIcons name="shopping-bag" size={34} color={colors.textSecondary} />
              <Text style={{ fontSize: 14, fontWeight: 'bold', color: colors.textPrimary, marginTop: 8 }}>
                Aún no tenés órdenes recibidas
              </Text>
              <Text style={{ fontSize: 12, color: colors.textSecondary, textAlign: 'center', marginTop: 4 }}>
                Cuando un cliente o profesional compre tus productos en Noon Market, verás el pedido aquí para coordinar su retiro o despacho.
              </Text>
            </View>
          ) : (
            <View style={{ gap: 12 }}>
              {previewOrders.map((ord) => renderOrderCard(ord))}

              {sellerOrders.length > 3 && (
                <TouchableOpacity
                  style={{
                    marginTop: 4,
                    paddingVertical: 12,
                    paddingHorizontal: 16,
                    borderRadius: 12,
                    backgroundColor: colors.primarySoft,
                    borderWidth: 1,
                    borderColor: colors.primary,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                  }}
                  onPress={() => {
                    setOrdersFilterTab('ALL');
                    setAllOrdersModalVisible(true);
                  }}
                  activeOpacity={0.85}
                >
                  <MaterialIcons name="history" size={18} color={colors.primary} />
                  <Text style={{ fontSize: 13, fontWeight: 'bold', color: colors.primary }}>
                    Ver todas las ventas ({sellerOrders.length})
                  </Text>
                  <MaterialIcons name="open-in-new" size={16} color={colors.primary} />
                </TouchableOpacity>
              )}
            </View>
          )}
        </View>

        {/* 5. GESTIÓN DE RESEÑAS EN "PANEL VENDEDOR" (POLÍTICA ANTI-BATALLA CAMPAL) */}
        <View style={[styles.dashboardCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
          <View style={[styles.cardHeaderRow, { marginBottom: 12 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, marginRight: 8 }}>
              <MaterialIcons name="rate-review" size={22} color={colors.primary} style={{ flexShrink: 0 }} />
              <Text
                style={[styles.cardTitle, { color: colors.textPrimary, marginBottom: 0, flex: 1, flexShrink: 1 }]}
                numberOfLines={2}
              >
                Opiniones y Comentarios
              </Text>
            </View>
            <View style={[styles.statusBadge, { backgroundColor: colors.primarySoft, flexShrink: 0, alignSelf: 'flex-start' }]}>
              <Text style={[styles.statusText, { color: colors.primary }]}>Derecho a Réplica Único</Text>
            </View>
          </View>

          <Text style={{ fontSize: 12, color: colors.textSecondary, marginBottom: 14, lineHeight: 16 }}>
            Podés responder cada reseña con una <Text style={{ fontWeight: 'bold', color: colors.textPrimary }}>única respuesta pública</Text>. Para mantener la armonía, los hilos de discusión abierta quedan cerrados.
          </Text>

          {reviews.map((item) => (
            <View
              key={item.id}
              style={[
                styles.reviewBoxCard,
                { backgroundColor: colors.background, borderColor: colors.border },
                item.reported && { opacity: 0.6, borderColor: '#EF4444' },
              ]}
            >
              <View style={styles.reviewHeaderRow}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.reviewClientName, { color: colors.textPrimary }]}>{item.clientName}</Text>
                  <Text style={[styles.reviewProdTitle, { color: colors.primary }]}>{item.productName} • {item.date}</Text>
                </View>

                {/* Estrellas */}
                <View style={{ flexDirection: 'row', gap: 2 }}>
                  {[1, 2, 3, 4, 5].map((star) => (
                    <MaterialIcons
                      key={star}
                      name={star <= item.rating ? 'star' : 'star-border'}
                      size={14}
                      color={star <= item.rating ? '#FFB800' : colors.textSecondary}
                    />
                  ))}
                </View>
              </View>

              {/* Comentario del Cliente */}
              <Text style={[styles.reviewBodyText, { color: colors.textPrimary }]}>"{item.comment}"</Text>

              {/* Miniatura de la Foto Opcional de la Reseña (Tocar para ver ampliada) */}
              {item.photoUrl ? (
                <TouchableOpacity
                  activeOpacity={0.85}
                  onPress={() => setExpandedReviewPhotoUrl(item.photoUrl || null)}
                  style={{
                    alignSelf: 'flex-start',
                    marginBottom: 8,
                    borderRadius: 10,
                    overflow: 'hidden',
                    borderWidth: 1,
                    borderColor: colors.border,
                  }}
                >
                  <Image
                    source={{ uri: item.photoUrl }}
                    style={{ width: 88, height: 88 }}
                  />
                  <View
                    style={{
                      position: 'absolute',
                      bottom: 4,
                      right: 4,
                      backgroundColor: 'rgba(0,0,0,0.6)',
                      borderRadius: 6,
                      paddingHorizontal: 5,
                      paddingVertical: 2,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 2,
                    }}
                  >
                    <MaterialIcons name="zoom-in" size={12} color="#FFFFFF" />
                    <Text style={{ color: '#FFFFFF', fontSize: 9, fontWeight: 'bold' }}>
                      Ver
                    </Text>
                  </View>
                </TouchableOpacity>
              ) : null}

              {/* Respuesta Única Existente del Vendedor */}
              {item.sellerReply ? (
                <View style={[styles.sellerReplyBox, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}>
                    <MaterialIcons name="reply" size={14} color={colors.primary} style={{ marginRight: 4 }} />
                    <Text style={[styles.sellerReplyHeader, { color: colors.primary }]}>Tu Respuesta Pública (Derecho a Réplica)</Text>
                  </View>
                  <Text style={[styles.sellerReplyText, { color: colors.textPrimary }]}>{item.sellerReply}</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 6, gap: 4 }}>
                    <MaterialIcons name="lock" size={12} color={colors.textSecondary} />
                    <Text style={{ fontSize: 10, color: colors.textSecondary, fontWeight: '600' }}>
                      Hilo cerrado • Respuesta fijada
                    </Text>
                  </View>
                </View>
              ) : (
                /* Formulario o Botón para Responder (Sólo si aún no respondió) */
                <View style={{ marginTop: 8 }}>
                  {replyingReviewId === item.id ? (
                    <View style={[styles.replyForm, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
                      <Text style={[styles.replyFormLabel, { color: colors.textPrimary }]}>Escribir tu única respuesta pública para {item.clientName}:</Text>
                      <TextInput
                        style={[styles.replyInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                        placeholder="Escribe una respuesta profesional..."
                        placeholderTextColor={colors.textSecondary}
                        value={replyInputText}
                        onChangeText={setReplyInputText}
                        multiline
                      />
                      <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                        <TouchableOpacity
                          style={styles.cancelReplyBtn}
                          onPress={() => {
                            setReplyingReviewId(null);
                            setReplyInputText('');
                          }}
                        >
                          <Text style={{ fontSize: 12, color: colors.textSecondary }}>Cancelar</Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[styles.sendReplyBtn, { backgroundColor: colors.primary }]}
                          onPress={() => handleSendSellerReply(item.id)}
                        >
                          <MaterialIcons name="send" size={14} color="#FFFFFF" style={{ marginRight: 4 }} />
                          <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: 'bold' }}>Publicar Réplica</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ) : (
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <TouchableOpacity
                        style={[styles.openReplyBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}
                        onPress={() => {
                          setReplyingReviewId(item.id);
                          setReplyInputText('');
                        }}
                      >
                        <MaterialIcons name="reply" size={14} color={colors.primary} style={{ marginRight: 4 }} />
                        <Text style={[styles.openReplyBtnText, { color: colors.primary }]}>Responder (Derecho a Réplica)</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={styles.reportBtn}
                        onPress={() => handleReportReview(item.id)}
                      >
                        <MaterialIcons name="flag" size={14} color={item.reported ? '#EF4444' : colors.textSecondary} style={{ marginRight: 2 }} />
                        <Text style={[styles.reportBtnText, { color: item.reported ? '#EF4444' : colors.textSecondary }]}>
                          {item.reported ? 'Reportado' : 'Reportar'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              )}
            </View>
          ))}
        </View>

        {/* ACCESOS RÁPIDOS */}
        <View style={styles.quickAccessGroup}>
          <TouchableOpacity
            style={[styles.quickBtn, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}
            onPress={() => router.push('/plans' as any)}
          >
            <MaterialIcons name="verified" size={22} color="#009EE3" style={{ flexShrink: 0 }} />
            <View style={{ flex: 1, flexShrink: 1 }}>
              <Text style={[styles.quickBtnTitle, { color: colors.textPrimary }]}>Planes Unificados Noon</Text>
              <Text style={[styles.quickBtnSub, { color: colors.textSecondary }]}>
                Plan Pro ($19.900/mes • 8%) o Plan Integral ($34.900/mes • 5% en Servicios y Market)
              </Text>
            </View>
            <MaterialIcons name="chevron-right" size={24} color={colors.textSecondary} style={{ flexShrink: 0 }} />
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.quickBtn, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}
            onPress={() => router.push('/seller/fiscal-settings' as any)}
          >
            <MaterialIcons name="receipt-long" size={22} color={colors.primary} style={{ flexShrink: 0 }} />
            <View style={{ flex: 1, flexShrink: 1 }}>
              <Text style={[styles.quickBtnTitle, { color: colors.textPrimary }]}>
                Cuenta AFIP y MP
              </Text>
              <Text style={[styles.quickBtnSub, { color: colors.textSecondary }]}>
                Razón Social, CUIT e integración con Mercado Pago
              </Text>
            </View>
            <MaterialIcons name="chevron-right" size={24} color={colors.textSecondary} style={{ flexShrink: 0 }} />
          </TouchableOpacity>
        </View>
      </ScrollView>

      {/* MODAL HISTORIAL COMPLETO DE VENTAS */}
      <Modal
        visible={isAllOrdersModalVisible}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setAllOrdersModalVisible(false)}
      >
        <View style={[styles.modalBg, { backgroundColor: colors.overlay }]}>
          <View
            style={[
              styles.modalContent,
              {
                backgroundColor: colors.cardBackground,
                borderColor: colors.border,
                maxHeight: '88%',
                paddingBottom: 16,
              },
            ]}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 12,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                <MaterialIcons name="inventory-2" size={24} color={colors.primary} />
                <Text style={[styles.modalTitle, { color: colors.textPrimary, marginBottom: 0 }]}>
                  Historial Completo de Ventas ({sellerOrders.length})
                </Text>
              </View>
              <TouchableOpacity onPress={() => setAllOrdersModalVisible(false)}>
                <MaterialIcons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            {/* Chips de filtro rápido: Todas, Pendientes de envío (PAID), Enviadas (SHIPPED) y Entregadas (DELIVERED) */}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
              {(
                [
                  { id: 'ALL', label: `Todas (${sellerOrders.length})` },
                  {
                    id: 'PAID',
                    label: `Pendientes de envío (${
                      sellerOrders.filter((o) => {
                        const s = String(o.status || 'PAID').toUpperCase().trim();
                        return s === 'PAID' || s === 'PREPARING' || s === 'PENDING';
                      }).length
                    })`,
                  },
                  {
                    id: 'SHIPPED',
                    label: `Enviadas (${
                      sellerOrders.filter(
                        (o) => String(o.status || '').toUpperCase().trim() === 'SHIPPED'
                      ).length
                    })`,
                  },
                  {
                    id: 'DELIVERED',
                    label: `Entregadas (${
                      sellerOrders.filter((o) => {
                        const s = String(o.status || '').toUpperCase().trim();
                        return s === 'DELIVERED' || s === 'COMPLETED';
                      }).length
                    })`,
                  },
                ] as const
              ).map((tab) => {
                const isActive = ordersFilterTab === tab.id;
                return (
                  <TouchableOpacity
                    key={tab.id}
                    style={{
                      paddingHorizontal: 11,
                      paddingVertical: 7,
                      borderRadius: 10,
                      borderWidth: 1,
                      borderColor: isActive ? colors.primary : colors.border,
                      backgroundColor: isActive ? colors.primary : colors.background,
                    }}
                    onPress={() => setOrdersFilterTab(tab.id)}
                  >
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: 'bold',
                        color: isActive ? '#FFFFFF' : colors.textSecondary,
                      }}
                    >
                      {tab.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <FlatList
              data={filteredModalOrders}
              keyExtractor={(item) => String(item.id)}
              renderItem={({ item }) => renderOrderCard(item)}
              ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ paddingBottom: 12 }}
              ListEmptyComponent={
                <View style={{ paddingVertical: 28, alignItems: 'center' }}>
                  <MaterialIcons name="inbox" size={34} color={colors.textSecondary} />
                  <Text
                    style={{
                      fontSize: 13,
                      fontWeight: 'bold',
                      color: colors.textPrimary,
                      marginTop: 8,
                    }}
                  >
                    No hay órdenes en esta categoría
                  </Text>
                </View>
              }
            />

            <TouchableOpacity
              style={[styles.modalCloseBtn, { marginTop: 8 }]}
              onPress={() => setAllOrdersModalVisible(false)}
            >
              <Text style={[styles.modalCloseText, { color: colors.textSecondary }]}>
                Cerrar Historial
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* MODAL GESTIÓN DE ENVÍOS */}
      <Modal visible={isShippingModalVisible} transparent={true} animationType="slide">
        <View style={[styles.modalBg, { backgroundColor: colors.overlay }]}>
          <View style={[styles.modalContent, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
            <View style={styles.modalTitleRow}>
              <MaterialIcons name="local-shipping" size={24} color={colors.success} />
              <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>Gestión de Envíos & Logística</Text>
            </View>
            <Text style={[styles.modalSubTitle, { color: colors.textSecondary }]}>
              Despacha el paquete y carga el número de seguimiento o detalles del envío.
            </Text>

            <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>Seleccionar Empresa / Modalidad</Text>
            <View style={styles.carrierRow}>
              {(['Andreani', 'Correo Argentino', 'Envío Propio / Retiro en Local'] as const).map((carrier) => {
                const isActive = shippingCarrier === carrier;
                return (
                  <TouchableOpacity
                    key={carrier}
                    style={[
                      styles.carrierBtn,
                      { backgroundColor: colors.background, borderColor: colors.border },
                      isActive && { backgroundColor: colors.success, borderColor: colors.success },
                    ]}
                    onPress={() => setShippingCarrier(carrier)}
                  >
                    <Text
                      style={[
                        styles.carrierBtnText,
                        { color: colors.textSecondary },
                        isActive && { color: '#FFFFFF', fontWeight: 'bold' },
                      ]}
                    >
                      {carrier}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <View style={styles.inputBox}>
              <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>Detalles del envío o Nro. de Seguimiento</Text>
              <TextInput
                style={[styles.modalInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                placeholder="Ej: TN94827110AR o Retira por Sucursal Palermo"
                placeholderTextColor={colors.textSecondary}
                value={trackingId}
                onChangeText={setTrackingId}
              />
            </View>

            <TouchableOpacity style={[styles.confirmShippingBtn, { backgroundColor: colors.success }]} onPress={handleConfirmShipping}>
              <MaterialIcons name="send" size={20} color="#FFFFFF" style={{ marginRight: 6 }} />
              <Text style={styles.confirmShippingText}>Marcar Paquete como ENVIADO</Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.modalCloseBtn} onPress={() => setShippingModalVisible(false)}>
              <Text style={[styles.modalCloseText, { color: colors.textSecondary }]}>Cancelar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* MODAL DE CONFIRMACIÓN Y MOTIVO DE CANCELACIÓN Y REEMBOLSO (MERCADO PAGO) */}
      <Modal
        visible={Boolean(selectedOrderForRefund)}
        transparent={true}
        animationType="slide"
        onRequestClose={() => {
          if (!isProcessingRefund) {
            setSelectedOrderForRefund(null);
          }
        }}
      >
        <View style={[styles.modalBg, { backgroundColor: colors.overlay }]}>
          <View style={[styles.modalContent, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
            <View style={styles.modalTitleRow}>
              <MaterialIcons name="currency-exchange" size={24} color="#DC2626" />
              <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
                Cancelar Orden y Reembolsar
              </Text>
            </View>
            <Text style={[styles.modalSubTitle, { color: colors.textSecondary }]}>
              En Noon Market toda cancelación devuelve el{' '}
              <Text style={{ fontWeight: 'bold', color: '#15803D' }}>100% del monto pagado</Text>:{' '}
              <Text style={{ fontWeight: 'bold', color: colors.textPrimary }}>
                ${Number(selectedOrderForRefund?.totalAmount || 0).toLocaleString('es-AR')} ARS
              </Text>{' '}
              en la cuenta de Mercado Pago de{' '}
              <Text style={{ fontWeight: 'bold', color: colors.textPrimary }}>
                {formatPublicUserName(selectedOrderForRefund?.buyerName, 'el comprador')}
              </Text>
              , restituyendo automáticamente el stock y notificando al comprador en tiempo real.
            </Text>

            <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>
              Motivo del reembolso
            </Text>
            <View style={styles.carrierRow}>
              {(
                [
                  'Sin stock disponible',
                  'Cancelación solicitada por el comprador',
                  'Inconveniente con el despacho',
                ] as const
              ).map((presetReason) => {
                const isActive = refundReasonInput === presetReason;
                return (
                  <TouchableOpacity
                    key={presetReason}
                    style={[
                      styles.carrierBtn,
                      { backgroundColor: colors.background, borderColor: colors.border },
                      isActive && { backgroundColor: '#DC2626', borderColor: '#DC2626' },
                    ]}
                    onPress={() => setRefundReasonInput(presetReason)}
                  >
                    <Text
                      style={[
                        styles.carrierBtnText,
                        { color: colors.textSecondary },
                        isActive && { color: '#FFFFFF', fontWeight: 'bold' },
                      ]}
                    >
                      {presetReason}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <View style={styles.inputBox}>
              <TextInput
                style={[
                  styles.modalInput,
                  {
                    backgroundColor: colors.background,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                  },
                ]}
                placeholder="Especifica el motivo de la cancelación..."
                placeholderTextColor={colors.textSecondary}
                value={refundReasonInput}
                onChangeText={setRefundReasonInput}
              />
            </View>

            <TouchableOpacity
              style={[
                styles.confirmShippingBtn,
                { backgroundColor: '#DC2626' },
                isProcessingRefund && { opacity: 0.6 },
              ]}
              onPress={handleConfirmOrderRefund}
              disabled={isProcessingRefund}
            >
              {isProcessingRefund ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  <MaterialIcons name="currency-exchange" size={18} color="#FFFFFF" style={{ marginRight: 6 }} />
                  <Text style={styles.confirmShippingText}>
                    Reembolsar 100% (${Number(selectedOrderForRefund?.totalAmount || 0).toLocaleString('es-AR')})
                  </Text>
                </>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.modalCloseBtn}
              onPress={() => setSelectedOrderForRefund(null)}
              disabled={isProcessingRefund}
            >
              <Text style={[styles.modalCloseText, { color: colors.textSecondary }]}>
                Volver sin cancelar
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* MODAL PARA VER FOTO DE RESEÑA AMPLIADA */}
      <Modal
        visible={Boolean(expandedReviewPhotoUrl)}
        transparent
        animationType="fade"
        onRequestClose={() => setExpandedReviewPhotoUrl(null)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.88)',
            justifyContent: 'center',
            alignItems: 'center',
            padding: 20,
          }}
        >
          <TouchableOpacity
            style={{
              position: 'absolute',
              top: 48,
              right: 24,
              backgroundColor: 'rgba(255,255,255,0.2)',
              width: 40,
              height: 40,
              borderRadius: 20,
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 10,
            }}
            onPress={() => setExpandedReviewPhotoUrl(null)}
          >
            <MaterialIcons name="close" size={24} color="#FFFFFF" />
          </TouchableOpacity>
          {expandedReviewPhotoUrl ? (
            <Image
              source={{ uri: expandedReviewPhotoUrl }}
              style={{
                width: '100%',
                maxWidth: 460,
                height: 420,
                borderRadius: 16,
                resizeMode: 'contain',
              }}
            />
          ) : null}
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 16, paddingBottom: 100 },

  proBannerCard: {
    padding: 16,
    borderRadius: 16,
    borderWidth: 1.5,
    marginBottom: 16,
    overflow: 'hidden',
  },
  proBannerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 8,
  },
  proBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    marginRight: 8,
  },
  proBadgeText: {
    fontSize: 12,
    fontWeight: '900',
    color: '#009EE3',
    letterSpacing: 0.5,
    flexShrink: 1,
  },
  proPercentBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    flexShrink: 0,
    alignSelf: 'flex-start',
  },
  proPercentText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: 'bold',
  },
  proBannerTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    marginBottom: 4,
  },
  proBannerSub: {
    fontSize: 12,
    lineHeight: 17,
    marginBottom: 10,
  },
  proActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  proActionText: {
    fontSize: 13,
    fontWeight: 'bold',
  },

  dashboardCard: {
    padding: 18,
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 16,
    overflow: 'hidden',
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    marginBottom: 10,
    flexShrink: 1,
  },

  /* Mercado Pago Split Metrics */
  mpStatusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    flexShrink: 0,
    alignSelf: 'flex-start',
  },
  mpStatusText: {
    fontSize: 10,
    fontWeight: 'bold',
  },
  mpInfoText: {
    fontSize: 12,
    lineHeight: 17,
    marginBottom: 12,
  },
  mpMetricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  mpMetricBox: {
    flex: 1,
    alignItems: 'center',
  },
  mpMetricLabel: {
    fontSize: 11,
    marginBottom: 2,
  },
  mpMetricVal: {
    fontSize: 16,
    fontWeight: 'bold',
  },
  mpMetricDivider: {
    width: 1,
    height: 30,
    backgroundColor: '#E4E4E7',
  },

  orderCard: {
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 16,
    overflow: 'hidden',
  },
  orderHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 6,
  },
  orderTitle: {
    fontSize: 14,
    fontWeight: 'bold',
    flex: 1,
    flexShrink: 1,
    marginLeft: 6,
    marginRight: 8,
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    flexShrink: 0,
    alignSelf: 'flex-start',
  },
  statusText: {
    fontSize: 10,
    fontWeight: '800',
  },
  orderSub: {
    fontSize: 13,
  },
  trackingText: {
    fontSize: 12,
    fontWeight: 'bold',
    marginTop: 4,
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 12,
  },
  actionBtnText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 13,
  },
  orderActionsRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'stretch',
  },
  orderActionBtn: {
    flex: 1,
    minHeight: 48,
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
  },
  orderActionBtnText: {
    flexShrink: 1,
    textAlign: 'center',
    fontSize: 12,
    fontWeight: 'bold',
    lineHeight: 15,
  },

  /* Reseñas & Derecho a Réplica Único */
  reviewBoxCard: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 10,
  },
  reviewHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 6,
  },
  reviewClientName: {
    fontSize: 13,
    fontWeight: 'bold',
  },
  reviewProdTitle: {
    fontSize: 11,
    fontWeight: '600',
  },
  reviewBodyText: {
    fontSize: 13,
    lineHeight: 18,
    marginVertical: 4,
  },
  sellerReplyBox: {
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    marginTop: 8,
  },
  sellerReplyHeader: {
    fontSize: 11,
    fontWeight: 'bold',
  },
  sellerReplyText: {
    fontSize: 12,
    lineHeight: 16,
  },
  openReplyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
  },
  openReplyBtnText: {
    fontSize: 11,
    fontWeight: 'bold',
  },
  reportBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  reportBtnText: {
    fontSize: 11,
    fontWeight: '600',
  },
  replyForm: {
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    marginTop: 6,
  },
  replyFormLabel: {
    fontSize: 11,
    fontWeight: 'bold',
    marginBottom: 6,
  },
  replyInput: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 12,
    minHeight: 50,
    textAlignVertical: 'top',
  },
  cancelReplyBtn: {
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  sendReplyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
  },

  quickAccessGroup: {
    gap: 12,
  },
  quickBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
  },
  quickBtnTitle: {
    fontSize: 15,
    fontWeight: 'bold',
    flexShrink: 1,
  },
  quickBtnSub: {
    fontSize: 12,
    marginTop: 2,
    flexShrink: 1,
  },

  modalBg: { flex: 1, justifyContent: 'flex-end' },
  modalContent: { borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, borderTopWidth: 1 },
  modalTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 6 },
  modalTitle: { fontSize: 18, fontWeight: 'bold' },
  modalSubTitle: { fontSize: 13, lineHeight: 18, marginBottom: 18 },
  inputLabel: { fontSize: 13, fontWeight: 'bold', marginBottom: 8 },
  carrierRow: { flexDirection: 'row', gap: 8, marginBottom: 16, flexWrap: 'wrap' },
  carrierBtn: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1 },
  carrierBtnText: { fontSize: 12 },
  inputBox: { marginBottom: 16 },
  modalInput: { borderWidth: 1, borderRadius: 12, fontSize: 14, paddingHorizontal: 14, paddingVertical: 10 },
  confirmShippingBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 12,
    marginTop: 8,
  },
  confirmShippingText: { color: '#FFFFFF', fontWeight: 'bold', fontSize: 15 },
  modalCloseBtn: { paddingVertical: 12, alignItems: 'center', marginTop: 6 },
  modalCloseText: { fontSize: 14 },
});
