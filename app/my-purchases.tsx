import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Modal,
  TextInput,
  Image,
  Alert,
  Linking,
  Platform,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  collection,
  doc,
  getDoc,
  addDoc,
  updateDoc,
  query,
  where,
  serverTimestamp,
} from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { GlobalHeader } from '../components/GlobalHeader';
import { safeOnSnapshot } from '../utils/safeFirestore';
import { formatShortReceiptCode } from '../utils/security';
import { formatPublicUserName } from '../utils/privacy';
import {
  recalculateAndSaveUserRating,
  pickReviewImageAsync,
  uploadReviewPhotoToStorage,
} from '../services/reviewService';
import { notifyNewReviewInApp } from '../services/notificationService';

export default function MyPurchasesScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ justPaid?: string; orderId?: string }>();
  const { user, userData } = useAuth();
  const { colors } = useTheme();

  const [buyerOrders, setBuyerOrders] = useState<any[]>([]);
  const [loadingBuyerOrders, setLoadingBuyerOrders] = useState(true);
  const [copiedOrderCodeId, setCopiedOrderCodeId] = useState<string | null>(null);
  const [orderToReview, setOrderToReview] = useState<any | null>(null);
  const [storeReviewRating, setStoreReviewRating] = useState<number>(5);
  const [storeReviewComment, setStoreReviewComment] = useState<string>('');
  const [storeReviewPhotoUri, setStoreReviewPhotoUri] = useState<string | null>(null);
  const [submittingStoreReview, setSubmittingStoreReview] = useState(false);

  useEffect(() => {
    const uid = user?.uid || auth.currentUser?.uid;
    if (!uid) {
      setBuyerOrders([]);
      setLoadingBuyerOrders(false);
      return;
    }

    setLoadingBuyerOrders(true);
    const q = query(collection(db, 'orders'), where('buyerId', '==', uid));
    const unsubscribe = safeOnSnapshot(
      q,
      (snapshot: any) => {
        const list: any[] = [];
        snapshot.forEach((docSnap: any) => {
          list.push({ id: docSnap.id, ...docSnap.data() });
        });
        list.sort((a, b) => {
          const tA =
            a.createdAt?.toMillis?.() ||
            (a.createdAt?.seconds ? a.createdAt.seconds * 1000 : 0);
          const tB =
            b.createdAt?.toMillis?.() ||
            (b.createdAt?.seconds ? b.createdAt.seconds * 1000 : 0);
          return tB - tA;
        });
        setBuyerOrders(list);
        setLoadingBuyerOrders(false);
      },
      'MyPurchasesScreen:buyerOrders',
      () => {
        setLoadingBuyerOrders(false);
      }
    );

    return () => unsubscribe();
  }, [user?.uid]);

  const handleCopyShippingCode = async (orderId: string, code: string) => {
    if (!code) return;
    try {
      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(code);
      }
      setCopiedOrderCodeId(orderId);
      setTimeout(() => {
        setCopiedOrderCodeId((prev) => (prev === orderId ? null : prev));
      }, 2500);
      if (Platform.OS !== 'web') {
        Alert.alert('Código Copiado', `Código de seguimiento copiado: ${code}`);
      }
    } catch {
      Alert.alert('Código de Seguimiento', code);
    }
  };

  const handleContactSellerWhatsApp = async (order: any) => {
    const shortId = String(order.id || '').slice(0, 6).toUpperCase();
    const itemsText = Array.isArray(order.items)
      ? order.items
          .map((i: any) => `${i.quantity || 1}x ${i.title || i.name || 'Producto'}`)
          .join(', ')
      : order.itemTitle || 'Insumos Noon Market';
    const message = `Hola! Compré en Noon Market (Orden #${shortId}): ${itemsText}. Quería coordinar la entrega / retiro de mi pedido.`;

    let rawPhone = order.sellerPhone || order.items?.[0]?.product?.sellerPhone || '';
    if (!rawPhone && order.sellerId) {
      try {
        const sellerSnap = await getDoc(doc(db, 'users', order.sellerId));
        if (sellerSnap.exists()) {
          const sData = sellerSnap.data();
          rawPhone = sData?.phone || sData?.whatsapp || sData?.sellerPhone || '';
        }
      } catch {}
    }

    const digits = String(rawPhone).replace(/\D/g, '');
    const cleanPhone =
      digits.length >= 8
        ? digits.startsWith('54')
          ? digits
          : `549${digits.replace(/^0+/, '')}`
        : '5491123456789';

    const url = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert('WhatsApp no disponible', 'No se pudo abrir WhatsApp en este dispositivo.');
    }
  };

  const handleConfirmOrderReceived = async (order: any) => {
    const doConfirm = async () => {
      try {
        await updateDoc(doc(db, 'orders', order.id), {
          status: 'DELIVERED',
          deliveredAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        if (Platform.OS === 'web' && typeof window !== 'undefined') {
          window.alert('✨ ¡Entrega Confirmada! Ahora podés calificar tu compra en la tienda.');
        } else {
          Alert.alert(
            '✨ ¡Entrega Confirmada!',
            'Marcaste la orden como recibida. Ya podés calificar tu experiencia con la tienda.'
          );
        }
      } catch (err: any) {
        Alert.alert('Error', err?.message || 'No se pudo actualizar el estado de la orden.');
      }
    };

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      if (window.confirm('¿Confirmás que ya recibiste o retiraste los productos de esta orden?')) {
        await doConfirm();
      }
    } else {
      Alert.alert(
        'Confirmar Recepción',
        '¿Confirmás que ya recibiste o retiraste los productos de esta compra?',
        [
          { text: 'Cancelar', style: 'cancel' },
          { text: 'Sí, recibí el producto', onPress: doConfirm },
        ]
      );
    }
  };

  const handleSubmitStoreReview = async () => {
    if (!orderToReview) return;
    if (!storeReviewComment.trim()) {
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.alert('Por favor escribe un breve comentario sobre tu compra.');
      } else {
        Alert.alert('Comentario Requerido', 'Por favor escribe un breve comentario sobre tu compra.');
      }
      return;
    }

    try {
      setSubmittingStoreReview(true);
      const uid = auth.currentUser?.uid || user?.uid || 'guest_buyer';
      const targetSellerId =
        orderToReview.sellerId || orderToReview.items?.[0]?.sellerId || 'v1';
      const buyerDisplay = formatPublicUserName(
        userData?.name || userData?.fullName || auth.currentUser?.displayName,
        'Cliente Noon'
      );
      const productSummary =
        Array.isArray(orderToReview.items) && orderToReview.items.length > 0
          ? orderToReview.items.map((i: any) => i.title || i.name).join(' + ')
          : orderToReview.itemTitle || 'Compra Noon Market';

      const uploadedPhotoUrl = storeReviewPhotoUri
        ? await uploadReviewPhotoToStorage(
            storeReviewPhotoUri,
            targetSellerId,
            orderToReview.id
          )
        : null;

      const reviewRef = await addDoc(collection(db, 'reviews'), {
        targetId: targetSellerId,
        authorId: uid,
        authorName: buyerDisplay,
        rating: Number(storeReviewRating),
        comment: storeReviewComment.trim(),
        type: 'market',
        orderOrBookingId: orderToReview.id,
        orderId: orderToReview.id,
        photoUrl: uploadedPhotoUrl || null,
        sellerId: targetSellerId,
        professionalId: targetSellerId,
        clientId: uid,
        buyerId: uid,
        buyerName: buyerDisplay,
        clientName: buyerDisplay,
        productName: productSummary,
        serviceTitle: productSummary,
        sellerReply: null,
        createdAt: serverTimestamp(),
      });

      await updateDoc(doc(db, 'orders', orderToReview.id), {
        reviewed: true,
        isReviewed: true,
        reviewRating: Number(storeReviewRating),
        reviewComment: storeReviewComment.trim(),
        ...(uploadedPhotoUrl ? { reviewPhotoUrl: uploadedPhotoUrl } : {}),
        reviewedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (targetSellerId) {
        recalculateAndSaveUserRating(targetSellerId, Number(storeReviewRating)).catch(() => {});
        const firstProductId = String(
          orderToReview.items?.[0]?.productId || orderToReview.items?.[0]?.id || ''
        ).trim();
        await notifyNewReviewInApp({
          recipientId: targetSellerId,
          senderId: uid,
          clientName: buyerDisplay,
          rating: Number(storeReviewRating),
          comment: storeReviewComment.trim(),
          source: 'market',
          reviewId: reviewRef.id,
          orderId: orderToReview.id,
          productId: firstProductId || undefined,
          itemTitle: productSummary,
        }).catch(() => {});
      }

      setOrderToReview(null);
      setStoreReviewComment('');
      setStoreReviewPhotoUri(null);
      setStoreReviewRating(5);

      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.alert('✨ ¡Gracias por tu calificación! Tu reseña ya es visible en la Tienda Oficial.');
      } else {
        Alert.alert(
          '✨ ¡Calificación Publicada!',
          'Tu reseña verificada ya se muestra en la vidriera pública de la tienda.'
        );
      }
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'No se pudo guardar la calificación.');
    } finally {
      setSubmittingStoreReview(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <GlobalHeader
        title="Mis Compras (Noon Market)"
        showBack
        onBackPress={() => router.replace('/(tabs)/market' as any)}
      />

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {(params.justPaid === '1' || Boolean(params.orderId)) && (
          <View
            style={[
              styles.successBanner,
              {
                backgroundColor: colors.successSoft,
                borderColor: colors.success,
              },
            ]}
          >
            <MaterialIcons name="check-circle" size={24} color={colors.success} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 14, fontWeight: 'bold', color: colors.success }}>
                ¡Compra confirmada! Tu pedido ya figura en Mis Compras
              </Text>
              <Text style={{ fontSize: 12, color: colors.textSecondary, marginTop: 2 }}>
                El vendedor recibió tu pago y está preparando el despacho o retiro.
              </Text>
            </View>
          </View>
        )}

        {/* Acceso Rápido a Mis Reembolsos en Perfil Cliente */}
        <TouchableOpacity
          style={[
            styles.successBanner,
            {
              backgroundColor: '#F0FDF4',
              borderColor: '#86EFAC',
            },
          ]}
          onPress={() =>
            router.push({
              pathname: '/(tabs)/profile',
              params: { section: 'refunds' },
            } as any)
          }
          activeOpacity={0.85}
        >
          <MaterialIcons name="currency-exchange" size={22} color="#15803D" />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 13, fontWeight: '800', color: '#15803D' }}>
              Mis Reembolsos y Devoluciones (100% Mercado Pago)
            </Text>
            <Text style={{ fontSize: 11, color: '#166534', marginTop: 1 }}>
              {buyerOrders.filter((o) => String(o.status || '').toUpperCase() === 'REFUNDED').length > 0
                ? `Tenés ${buyerOrders.filter((o) => String(o.status || '').toUpperCase() === 'REFUNDED').length} reembolso(s) acreditado(s) — Tocá para ver comprobantes`
                : 'Consultá el estado y comprobante de tus devoluciones en tiempo real'}
            </Text>
          </View>
          <MaterialIcons name="chevron-right" size={22} color="#15803D" />
        </TouchableOpacity>

        {loadingBuyerOrders ? (
          <View style={styles.emptyBox}>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text style={{ fontSize: 13, color: colors.textSecondary, marginTop: 10 }}>
              Cargando tus compras en Noon Market...
            </Text>
          </View>
        ) : buyerOrders.length === 0 ? (
          <View style={styles.emptyBox}>
            <MaterialIcons
              name="local-mall"
              size={48}
              color={colors.textSecondary}
              style={{ marginBottom: 10 }}
            />
            <Text style={{ fontSize: 16, fontWeight: 'bold', color: colors.textPrimary }}>
              Sin compras registradas
            </Text>
            <Text
              style={{
                fontSize: 13,
                color: colors.textSecondary,
                textAlign: 'center',
                marginTop: 6,
                marginBottom: 18,
              }}
            >
              Aún no realizaste compras de productos o insumos en Noon Market.
            </Text>
            <TouchableOpacity
              style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
              onPress={() => router.replace('/(tabs)/market' as any)}
            >
              <Text style={styles.primaryBtnText}>Ir a Noon Market</Text>
            </TouchableOpacity>
          </View>
        ) : (
          buyerOrders.map((order) => {
            const rawStatus = String(order.status || 'PAID').toUpperCase();
            const isDelivered = rawStatus === 'DELIVERED' || rawStatus === 'COMPLETED';
            const isReadyForPickup =
              !isDelivered &&
              (rawStatus === 'READY_FOR_PICKUP' || order.readyForPickup === true);
            const isShipped = rawStatus === 'SHIPPED';
            const isRefunded = rawStatus === 'REFUNDED';
            const isPaidOrPending = !isDelivered && !isReadyForPickup && !isShipped && !isRefunded;
            const shortOrderId = String(order.id || '').slice(0, 6).toUpperCase();

            const statusLabel = isRefunded
              ? '↺ REEMBOLSADO'
              : isDelivered
                ? '✓ ENTREGADO'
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

            const orderItemsList = Array.isArray(order.items) ? order.items : [];
            const totalOrderAmount = Number(order.totalAmount) || 0;
            const storeTitle = formatPublicUserName(
              order.storeName || order.sellerName,
              'Tienda Oficial Noon'
            );
            const resolvedCarrier = order.shippingCarrier || order.carrier || '';
            const resolvedShippingCode = order.shippingCode || order.trackingCode || '';
            const isCodeCopied = copiedOrderCodeId === order.id;

            return (
              <View
                key={order.id}
                style={[
                  styles.orderCard,
                  {
                    backgroundColor: colors.cardBackground,
                    borderColor: isRefunded
                      ? '#86EFAC'
                      : isDelivered
                        ? colors.success
                        : isReadyForPickup
                          ? '#5EEAD4'
                          : isShipped
                            ? '#F59E0B'
                            : colors.border,
                  },
                ]}
              >
                <View style={styles.cardHeaderRow}>
                  <Text style={[styles.orderTitle, { color: colors.textPrimary }]}>
                    Orden #{shortOrderId} • {storeTitle}
                  </Text>
                  <View style={[styles.statusBadge, { backgroundColor: statusBg }]}>
                    <Text style={[styles.statusBadgeText, { color: statusColor }]}>
                      {statusLabel}
                    </Text>
                  </View>
                </View>

                {isPaidOrPending && (
                  <View
                    style={[
                      styles.infoHighlight,
                      {
                        backgroundColor: colors.primarySoft,
                        borderColor: colors.primary,
                      },
                    ]}
                  >
                    <MaterialIcons name="inventory-2" size={16} color={colors.primary} />
                    <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.primary, flex: 1 }}>
                      Pago confirmado — El vendedor está preparando tu pedido
                    </Text>
                  </View>
                )}

                {isRefunded && (
                  <TouchableOpacity
                    style={[
                      styles.infoHighlight,
                      {
                        backgroundColor: '#DCFCE7',
                        borderColor: '#86EFAC',
                      },
                    ]}
                    onPress={() =>
                      router.push({
                        pathname: '/(tabs)/profile',
                        params: { section: 'refunds' },
                      } as any)
                    }
                    activeOpacity={0.85}
                  >
                    <MaterialIcons name="verified" size={18} color="#15803D" />
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 12, fontWeight: '800', color: '#15803D' }}>
                        Reembolso 100% acreditado en Mercado Pago (+$
                        {Number(order.refundedAmount || totalOrderAmount).toLocaleString('es-AR')} ARS)
                      </Text>
                      <Text style={{ fontSize: 11, color: '#166534', marginTop: 1 }}>
                        Comprobante MP: {formatShortReceiptCode(order.refundId || order.mpPaymentId, shortOrderId)} • Ver en Mis Reembolsos →
                      </Text>
                    </View>
                  </TouchableOpacity>
                )}

                {isReadyForPickup && (
                  <View
                    style={[
                      styles.infoHighlight,
                      {
                        backgroundColor: '#CCFBF1',
                        borderColor: '#5EEAD4',
                      },
                    ]}
                  >
                    <MaterialIcons name="storefront" size={16} color="#0F766E" />
                    <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#0F766E', flex: 1 }}>
                      ¡Tu pedido está listo para retirar en tienda!
                    </Text>
                  </View>
                )}

                {(isShipped || Boolean(resolvedShippingCode) || Boolean(resolvedCarrier)) && (
                  <View
                    style={[
                      styles.trackingBox,
                      {
                        backgroundColor: colors.background,
                        borderColor: isShipped ? '#F59E0B' : colors.border,
                      },
                    ]}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <MaterialIcons name="local-shipping" size={16} color="#D97706" />
                      <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.textPrimary }}>
                        Transporte: {resolvedCarrier || 'Envío / Retiro en tienda'}
                      </Text>
                    </View>
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}
                    >
                      <Text style={{ fontSize: 12, color: colors.textSecondary, flex: 1 }}>
                        Código de Seguimiento:{' '}
                        <Text style={{ fontWeight: 'bold', color: colors.primary }}>
                          {resolvedShippingCode || 'Listo para retirar en tienda'}
                        </Text>
                      </Text>
                      {Boolean(resolvedShippingCode) && (
                        <TouchableOpacity
                          style={[
                            styles.copyBtn,
                            {
                              backgroundColor: colors.primarySoft,
                              borderColor: colors.primary,
                            },
                          ]}
                          onPress={() => handleCopyShippingCode(order.id, resolvedShippingCode)}
                        >
                          <MaterialIcons
                            name={isCodeCopied ? 'check' : 'content-copy'}
                            size={13}
                            color={colors.primary}
                            style={{ marginRight: 4 }}
                          />
                          <Text style={{ fontSize: 11, fontWeight: 'bold', color: colors.primary }}>
                            {isCodeCopied ? 'Copiado ✓' : 'Copiar'}
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                )}

                <View style={{ marginTop: 10, gap: 3 }}>
                  {orderItemsList.length > 0 ? (
                    orderItemsList.map((it: any, idx: number) => (
                      <Text key={idx} style={{ fontSize: 13, color: colors.textSecondary }}>
                        • {it.quantity || 1}x {it.title || it.name || 'Producto'} ($
                        {Number(
                          it.subtotal || (it.price || 0) * (it.quantity || 1)
                        ).toLocaleString('es-AR')}
                        )
                      </Text>
                    ))
                  ) : (
                    <Text style={{ fontSize: 13, color: colors.textSecondary }}>
                      • {order.itemTitle || 'Compra Noon Market'}
                    </Text>
                  )}
                </View>

                {order.pickupAddress ? (
                  <Text style={{ fontSize: 12, color: colors.textSecondary, marginTop: 6 }}>
                    📍 Retiro / Despacho: {order.pickupAddress}
                  </Text>
                ) : null}

                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: 'bold',
                    color: colors.textPrimary,
                    marginTop: 8,
                  }}
                >
                  Total Pagado: ${totalOrderAmount.toLocaleString('es-AR')}
                </Text>

                {!isRefunded && (
                  <View style={{ gap: 8, marginTop: 12 }}>
                    <TouchableOpacity
                      style={[styles.actionBtn, { backgroundColor: '#25D366' }]}
                      onPress={() => handleContactSellerWhatsApp(order)}
                    >
                      <MaterialIcons
                        name="chat"
                        size={16}
                        color="#FFFFFF"
                        style={{ marginRight: 6 }}
                      />
                      <Text style={styles.actionBtnText}>
                        Contactar Vendedor por WhatsApp
                      </Text>
                    </TouchableOpacity>

                    {(isShipped || isReadyForPickup || isPaidOrPending) && (
                      <TouchableOpacity
                        style={[
                          styles.actionBtn,
                          {
                            backgroundColor:
                              isShipped || isReadyForPickup
                                ? colors.primary
                                : colors.primarySoft,
                            borderColor: colors.primary,
                            borderWidth: 1,
                          },
                        ]}
                        onPress={() => handleConfirmOrderReceived(order)}
                      >
                        <MaterialIcons
                          name="done-all"
                          size={16}
                          color={isShipped || isReadyForPickup ? '#FFFFFF' : colors.primary}
                          style={{ marginRight: 6 }}
                        />
                        <Text
                          style={[
                            styles.actionBtnText,
                            { color: isShipped || isReadyForPickup ? '#FFFFFF' : colors.primary },
                          ]}
                        >
                          Ya recibí mi compra
                        </Text>
                      </TouchableOpacity>
                    )}

                    {isDelivered && !order.reviewed && !order.isReviewed && (
                      <TouchableOpacity
                        style={[
                          styles.actionBtn,
                          {
                            backgroundColor: '#FEF3C7',
                            borderColor: '#F59E0B',
                            borderWidth: 1.5,
                          },
                        ]}
                        onPress={() => {
                          setOrderToReview(order);
                          setStoreReviewRating(5);
                          setStoreReviewComment('');
                          setStoreReviewPhotoUri(null);
                        }}
                      >
                        <MaterialIcons
                          name="star"
                          size={18}
                          color="#D97706"
                          style={{ marginRight: 6 }}
                        />
                        <Text
                          style={[styles.actionBtnText, { color: '#B45309' }]}
                        >
                          ★ Calificar Tienda y Dejar Opinión
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                )}
              </View>
            );
          })
        )}
      </ScrollView>

      {/* MODAL CALIFICAR TIENDA */}
      <Modal
        visible={Boolean(orderToReview)}
        transparent
        animationType="slide"
        onRequestClose={() => setOrderToReview(null)}
      >
        <View style={[styles.modalBg, { backgroundColor: colors.overlay }]}>
          <View
            style={[
              styles.modalContent,
              {
                backgroundColor: colors.cardBackground,
                borderColor: colors.border,
              },
            ]}
          >
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 8,
              }}
            >
              <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
                Calificar Tienda Oficial
              </Text>
              <TouchableOpacity onPress={() => setOrderToReview(null)}>
                <MaterialIcons
                  name="close"
                  size={24}
                  color={colors.textSecondary}
                />
              </TouchableOpacity>
            </View>

            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'center',
                gap: 10,
                marginVertical: 12,
              }}
            >
              {[1, 2, 3, 4, 5].map((star) => (
                <TouchableOpacity
                  key={star}
                  onPress={() => setStoreReviewRating(star)}
                >
                  <MaterialIcons
                    name={star <= storeReviewRating ? 'star' : 'star-border'}
                    size={36}
                    color={
                      star <= storeReviewRating
                        ? '#FFB800'
                        : colors.textSecondary
                    }
                  />
                </TouchableOpacity>
              ))}
            </View>

            <TextInput
              style={[
                styles.modalInput,
                {
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                  color: colors.textPrimary,
                  minHeight: 80,
                  textAlignVertical: 'top',
                  marginBottom: 12,
                },
              ]}
              placeholder="Escribe tu opinión sobre los productos y la atención de la tienda..."
              placeholderTextColor={colors.textSecondary}
              multiline
              value={storeReviewComment}
              onChangeText={setStoreReviewComment}
            />

            <View style={{ marginBottom: 14 }}>
              <TouchableOpacity
                style={[
                  styles.photoBtn,
                  {
                    backgroundColor: colors.primarySoft,
                    borderColor: colors.primary,
                  },
                ]}
                onPress={async () => {
                  const uri = await pickReviewImageAsync();
                  if (uri) setStoreReviewPhotoUri(uri);
                }}
              >
                <Text
                  style={{
                    color: colors.primary,
                    fontWeight: 'bold',
                    fontSize: 13,
                  }}
                >
                  {storeReviewPhotoUri
                    ? '📷 Cambiar foto del producto'
                    : '📷 Agregar foto del producto'}
                </Text>
              </TouchableOpacity>

              {storeReviewPhotoUri && (
                <View style={{ marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Image
                    source={{ uri: storeReviewPhotoUri }}
                    style={{ width: 54, height: 54, borderRadius: 8 }}
                  />
                  <Text style={{ flex: 1, fontSize: 12, color: colors.textPrimary }}>
                    Foto lista para publicar ✓
                  </Text>
                </View>
              )}
            </View>

            <TouchableOpacity
              style={[
                styles.primaryBtn,
                { backgroundColor: colors.primary },
                submittingStoreReview && { opacity: 0.6 },
              ]}
              onPress={handleSubmitStoreReview}
              disabled={submittingStoreReview}
            >
              {submittingStoreReview ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.primaryBtnText}>Publicar Calificación</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { padding: 16, paddingBottom: 100, gap: 14 },
  successBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1.5,
  },
  emptyBox: {
    paddingVertical: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  orderCard: {
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  orderTitle: {
    fontSize: 15,
    fontWeight: 'bold',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    flexShrink: 0,
    alignSelf: 'flex-start',
  },
  statusBadgeText: {
    fontSize: 10,
    fontWeight: 'bold',
  },
  infoHighlight: {
    marginTop: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  trackingBox: {
    marginTop: 10,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    gap: 6,
  },
  copyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 11,
    borderRadius: 10,
  },
  actionBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: 'bold',
  },
  primaryBtn: {
    paddingVertical: 13,
    paddingHorizontal: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: 'bold',
  },
  modalBg: { flex: 1, justifyContent: 'flex-end' },
  modalContent: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 24,
    borderTopWidth: 1,
  },
  modalTitle: { fontSize: 18, fontWeight: 'bold' },
  modalInput: {
    borderWidth: 1,
    borderRadius: 12,
    fontSize: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  photoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
});
