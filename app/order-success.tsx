import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Linking,
  Alert,
  Platform,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  doc,
  getDoc,
  updateDoc,
  onSnapshot,
  increment,
  serverTimestamp,
} from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { GlobalHeader } from '../components/GlobalHeader';
import { handleSafeClose } from '../utils/navigation';
import { notifyOrderPaidInApp } from '../services/notificationService';

export default function OrderSuccessScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { user } = useAuth();
  const { clearCart } = useCart();

  const params = useLocalSearchParams<{
    orderId?: string;
    external_reference?: string;
    payment_id?: string;
    collection_id?: string;
    status?: string;
    collection_status?: string;
    payment_status?: string;
  }>();

  const resolvedOrderId = params.orderId || params.external_reference || '';
  const resolvedPaymentId = String(params.payment_id || params.collection_id || '');
  const rawStatus =
    params.status || params.collection_status || params.payment_status || 'approved';
  const isFailure = rawStatus === 'failure' || rawStatus === 'rejected';
  const isPending = rawStatus === 'pending' || rawStatus === 'in_process';

  const [loading, setLoading] = useState(true);
  const [orderData, setOrderData] = useState<any>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [sellerInfo, setSellerInfo] = useState<{
    storeName: string;
    pickupAddress: string;
    phone: string;
  }>({
    storeName: 'Tienda Oficial Noon Market',
    pickupAddress: 'Punto de retiro a coordinar con el vendedor',
    phone: '',
  });

  useEffect(() => {
    let isMounted = true;
    const currentUid = user?.uid || auth.currentUser?.uid;

    // Notificar a la pestaña original de checkout en Web si el pago fue aprobado
    if (
      Platform.OS === 'web' &&
      typeof window !== 'undefined' &&
      resolvedOrderId &&
      !isFailure &&
      !isPending
    ) {
      try {
        window.opener?.postMessage(
          {
            type: 'NOON_ORDER_PAID',
            orderId: resolvedOrderId,
            paymentId: resolvedPaymentId,
          },
          '*'
        );
        window.localStorage?.setItem(
          'noon_last_paid_order',
          JSON.stringify({
            orderId: resolvedOrderId,
            paymentId: resolvedPaymentId,
            ts: Date.now(),
          })
        );
      } catch {}
    }

    const confirmOrderAndDeductStock = async () => {
      if (!resolvedOrderId) {
        if (isMounted) setLoading(false);
        return;
      }

      // Si el pago fue aprobado, actualizar inmediatamente status a 'PAID' en Firestore y apagar el estado de carga
      if (!isFailure && !isPending) {
        clearCart();
        if (currentUid) {
          try {
            await updateDoc(doc(db, 'orders', resolvedOrderId), {
              status: 'PAID',
              ...(resolvedPaymentId
                ? { paymentId: resolvedPaymentId, mpPaymentId: resolvedPaymentId }
                : {}),
              paidAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            await notifyOrderPaidInApp(resolvedOrderId);
          } catch {}
        }
      }

      if (!currentUid) {
        if (isMounted) setLoading(false);
        return;
      }

      try {
        const orderRef = doc(db, 'orders', resolvedOrderId);
        const orderSnap = await getDoc(orderRef);

        if (!orderSnap.exists()) {
          if (isMounted) setLoading(false);
          return;
        }

        const data = orderSnap.data();
        let currentStatus = data.status || 'PENDING';
        let stockAlreadyDeducted = Boolean(data.stockDeducted);

        // Cargar datos comerciales de la tienda vendedora
        const targetSellerId =
          data.sellerId || data.items?.[0]?.sellerId || 'v1';
        let storeName =
          data.storeName ||
          data.sellerName ||
          data.items?.[0]?.sellerName ||
          'Tienda Oficial Noon Market';
        let pickupAddress =
          data.pickupAddress || 'Punto de retiro a coordinar con el vendedor';
        let sellerPhone =
          data.sellerPhone || data.items?.[0]?.product?.sellerPhone || '';

        if (targetSellerId) {
          try {
            const sellerSnap = await getDoc(doc(db, 'users', targetSellerId));
            if (sellerSnap.exists()) {
              const sData = sellerSnap.data();
              storeName =
                sData?.storeName ||
                sData?.fiscalSettings?.businessName ||
                sData?.businessName ||
                sData?.name ||
                sData?.fullName ||
                storeName;
              pickupAddress =
                sData?.pickupAddress ||
                sData?.fiscalSettings?.address ||
                sData?.address ||
                pickupAddress;
              sellerPhone =
                sData?.phone ||
                sData?.whatsapp ||
                sData?.sellerPhone ||
                sellerPhone;
            }
          } catch {}
        }

        if (isMounted) {
          setSellerInfo({
            storeName,
            pickupAddress,
            phone: sellerPhone,
          });
        }

        // Si el pago fue aprobado, asegurar status 'PAID' (si estaba PENDING) y descontar stock una única vez
        if (!isFailure && !isPending) {
          if (!stockAlreadyDeducted && Array.isArray(data.items)) {
            for (const item of data.items) {
              const pid = item.productId || item.id;
              const qty = Math.max(1, Number(item.quantity) || 1);
              if (pid && pid !== 'prod_cart') {
                try {
                  await updateDoc(doc(db, 'products', pid), {
                    stock: increment(-qty),
                    updatedAt: serverTimestamp(),
                  });
                } catch (stockErr) {
                  console.warn(
                    `No se pudo descontar stock del producto ${pid}:`,
                    stockErr
                  );
                }
              }
            }
            stockAlreadyDeducted = true;
          }

          if (currentStatus === 'PENDING' || !data.stockDeducted) {
            currentStatus =
              currentStatus === 'PENDING' ? 'PAID' : currentStatus;
            await updateDoc(orderRef, {
              status: currentStatus,
              ...(resolvedPaymentId ? { paymentId: resolvedPaymentId } : {}),
              stockDeducted: true,
              storeName,
              pickupAddress,
              sellerPhone,
              paidAt: data.paidAt || serverTimestamp(),
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          }
        }

        if (isMounted) {
          setOrderData({
            id: orderSnap.id,
            ...data,
            status: currentStatus,
            stockDeducted: stockAlreadyDeducted,
            storeName,
            pickupAddress,
            sellerPhone,
          });
          setLoading(false);
        }
      } catch (err) {
        console.warn('Error al confirmar orden en order-success:', err);
        if (isMounted) setLoading(false);
      }
    };

    confirmOrderAndDeductStock();

    // Escuchar cambios de la orden en tiempo real de forma segura
    if (!resolvedOrderId || !currentUid) {
      return () => {
        isMounted = false;
      };
    }

    const unsubscribe = onSnapshot(
      doc(db, 'orders', resolvedOrderId),
      (snap) => {
        if (snap.exists() && isMounted) {
          setOrderData((prev: any) => ({
            ...(prev || {}),
            id: snap.id,
            ...snap.data(),
          }));
          setLoading(false);
        }
      },
      (error) => {
        console.warn('Listener orders:', error?.code || error);
        if (isMounted) setLoading(false);
      }
    );

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, [resolvedOrderId, resolvedPaymentId, isFailure, isPending, user?.uid]);

  const handleCoordinateWhatsApp = async () => {
    const shortOrderId = (resolvedOrderId || 'ORDEN').slice(0, 6).toUpperCase();
    const itemsSummary = Array.isArray(orderData?.items)
      ? orderData.items
          .map(
            (i: any) =>
              `${i.quantity || 1}x ${i.title || i.name || 'Producto'}`
          )
          .join(', ')
      : orderData?.itemTitle || 'Insumos Noon Market';

    const message = `Hola! Compré en Noon Market (Orden #${shortOrderId}): ${itemsSummary}. Quería coordinar el retiro / entrega de mi pedido.`;
    const digitsOnly = (sellerInfo.phone || '').replace(/\D/g, '');
    const cleanPhone =
      digitsOnly.length >= 8
        ? digitsOnly.startsWith('54')
          ? digitsOnly
          : `549${digitsOnly.replace(/^0+/, '')}`
        : '5491123456789';

    const url = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert(
        'WhatsApp no disponible',
        'No se pudo abrir WhatsApp en este dispositivo.'
      );
    }
  };

  const handleGoBack = () => {
    handleSafeClose(router, '/(tabs)/market');
  };

  const handleCopyTrackingCode = async (code: string) => {
    if (!code) return;
    try {
      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(code);
      }
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2500);
      if (Platform.OS !== 'web') {
        Alert.alert('Código Copiado', `Código de seguimiento: ${code}`);
      }
    } catch {
      Alert.alert('Código de Envío', code);
    }
  };

  const handleConfirmDeliveredHere = async () => {
    if (!resolvedOrderId) return;
    try {
      await updateDoc(doc(db, 'orders', resolvedOrderId), {
        status: 'DELIVERED',
        deliveredAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'No se pudo actualizar el estado de la orden.');
    }
  };

  const shortId = (resolvedOrderId || '000000').slice(0, 6).toUpperCase();
  const itemsList = Array.isArray(orderData?.items) ? orderData.items : [];
  const totalAmount = Number(orderData?.totalAmount) || 0;
  const liveOrderStatus = String(orderData?.status || 'PAID').toUpperCase();
  const isOrderDelivered = liveOrderStatus === 'DELIVERED' || liveOrderStatus === 'COMPLETED';
  const isOrderShipped = liveOrderStatus === 'SHIPPED';
  const resolvedCarrier = orderData?.shippingCarrier || orderData?.carrier || '';
  const resolvedShippingCode = orderData?.shippingCode || orderData?.trackingCode || '';

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <GlobalHeader
        title="Confirmación de Compra"
        showBack
        onBackPress={handleGoBack}
      />

      {loading ? (
        <View style={styles.loaderBox}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[styles.loaderText, { color: colors.textSecondary }]}>
            Confirmando tu compra y reservando stock...
          </Text>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
        >
          {/* Tarjeta Principal de Estado de la Orden */}
          <View
            style={[
              styles.heroCard,
              {
                backgroundColor: colors.cardBackground,
                borderColor: isFailure
                  ? colors.error
                  : isPending
                    ? '#F59E0B'
                    : colors.success,
              },
            ]}
          >
            <View
              style={[
                styles.iconCircle,
                {
                  backgroundColor: isFailure
                    ? '#FEE2E2'
                    : isPending
                      ? '#FEF3C7'
                      : colors.successSoft,
                },
              ]}
            >
              <MaterialIcons
                name={
                  isFailure
                    ? 'error-outline'
                    : isPending
                      ? 'schedule'
                      : 'check-circle'
                }
                size={52}
                color={
                  isFailure
                    ? colors.error
                    : isPending
                      ? '#D97706'
                      : colors.success
                }
              />
            </View>

            <Text style={[styles.heroTitle, { color: colors.textPrimary }]}>
              {isFailure
                ? 'El pago no pudo procesarse'
                : isPending
                  ? 'Pago en proceso de acreditación'
                  : '¡Pago Aprobado con Éxito!'}
            </Text>

            <Text style={[styles.heroSub, { color: colors.textSecondary }]}>
              {isFailure
                ? 'Mercado Pago informó que el pago fue rechazado o cancelado.'
                : `Orden #${shortId} • Stock descontado y reservado en ${sellerInfo.storeName}`}
            </Text>

            {!isFailure && (
              <View
                style={[
                  styles.statusBadge,
                  {
                    backgroundColor: isOrderDelivered
                      ? colors.successSoft
                      : isOrderShipped
                        ? '#FEF3C7'
                        : colors.primarySoft,
                    borderColor: isOrderDelivered
                      ? colors.success
                      : isOrderShipped
                        ? '#F59E0B'
                        : colors.primary,
                  },
                ]}
              >
                <MaterialIcons
                  name={
                    isOrderDelivered
                      ? 'verified'
                      : isOrderShipped
                        ? 'local-shipping'
                        : 'inventory-2'
                  }
                  size={15}
                  color={
                    isOrderDelivered
                      ? colors.success
                      : isOrderShipped
                        ? '#D97706'
                        : colors.primary
                  }
                  style={{ marginRight: 5 }}
                />
                <Text
                  style={[
                    styles.statusBadgeText,
                    {
                      color: isOrderDelivered
                        ? colors.success
                        : isOrderShipped
                          ? '#D97706'
                          : colors.primary,
                    },
                  ]}
                >
                  {isOrderDelivered
                    ? 'Entregado al cliente ✓'
                    : isOrderShipped
                      ? 'Enviado / Listo para Retiro'
                      : 'Pago confirmado — El vendedor está preparando tu pedido'}
                </Text>
              </View>
            )}
          </View>

          {/* Tarjeta en tiempo real de Envío / Retiro / Recepción */}
          {!isFailure && (isOrderShipped || isOrderDelivered) && (
            <View
              style={[
                styles.card,
                {
                  backgroundColor: colors.cardBackground,
                  borderColor: isOrderDelivered ? colors.success : '#F59E0B',
                  borderWidth: 1.5,
                },
              ]}
            >
              <View style={styles.cardHeaderRow}>
                <MaterialIcons
                  name={isOrderDelivered ? 'check-circle' : 'local-shipping'}
                  size={22}
                  color={isOrderDelivered ? colors.success : '#D97706'}
                />
                <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
                  {isOrderDelivered
                    ? 'Pedido Entregado'
                    : 'Datos de Envío / Retiro Cargados'}
                </Text>
              </View>

              {(Boolean(resolvedCarrier) || Boolean(resolvedShippingCode)) && (
                <View
                  style={{
                    marginTop: 10,
                    padding: 12,
                    borderRadius: 12,
                    backgroundColor: colors.background,
                    borderWidth: 1,
                    borderColor: colors.border,
                    gap: 6,
                  }}
                >
                  <Text style={{ fontSize: 12, color: colors.textSecondary }}>
                    Transporte / Modalidad:{' '}
                    <Text style={{ fontWeight: 'bold', color: colors.textPrimary }}>
                      {resolvedCarrier || 'Envío / Retiro en Tienda'}
                    </Text>
                  </Text>
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: 'bold',
                        color: colors.primary,
                        flex: 1,
                      }}
                    >
                      Código: {resolvedShippingCode || 'Listo para retirar en tienda'}
                    </Text>
                    {Boolean(resolvedShippingCode) && (
                      <TouchableOpacity
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          backgroundColor: colors.primarySoft,
                          borderColor: colors.primary,
                          borderWidth: 1,
                          paddingHorizontal: 10,
                          paddingVertical: 5,
                          borderRadius: 8,
                        }}
                        onPress={() => handleCopyTrackingCode(resolvedShippingCode)}
                      >
                        <MaterialIcons
                          name={copiedCode ? 'check' : 'content-copy'}
                          size={14}
                          color={colors.primary}
                          style={{ marginRight: 4 }}
                        />
                        <Text
                          style={{
                            fontSize: 11,
                            fontWeight: 'bold',
                            color: colors.primary,
                          }}
                        >
                          {copiedCode ? 'Copiado ✓' : 'Copiar'}
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              )}

              {isOrderShipped && (
                <TouchableOpacity
                  style={[
                    styles.primaryBtn,
                    { backgroundColor: colors.success, marginTop: 12, marginBottom: 0 },
                  ]}
                  onPress={handleConfirmDeliveredHere}
                  activeOpacity={0.85}
                >
                  <MaterialIcons
                    name="done-all"
                    size={20}
                    color="#FFFFFF"
                    style={{ marginRight: 8 }}
                  />
                  <Text style={styles.primaryBtnText}>Ya recibí mi compra</Text>
                </TouchableOpacity>
              )}

              {isOrderDelivered && (
                <TouchableOpacity
                  style={[
                    styles.primaryBtn,
                    {
                      backgroundColor: '#F59E0B',
                      marginTop: 12,
                      marginBottom: 0,
                    },
                  ]}
                  onPress={() =>
                    router.replace({
                      pathname: '/(tabs)/market',
                      params: { openPurchases: '1' },
                    } as any)
                  }
                  activeOpacity={0.85}
                >
                  <MaterialIcons
                    name="star"
                    size={20}
                    color="#FFFFFF"
                    style={{ marginRight: 8 }}
                  />
                  <Text style={styles.primaryBtnText}>★ Calificar Tienda y Dejar Opinión</Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          {/* Dirección de Retiro / Despacho de la Tienda */}
          {!isFailure && (
            <View
              style={[
                styles.card,
                {
                  backgroundColor: colors.cardBackground,
                  borderColor: colors.primary,
                },
              ]}
            >
              <View style={styles.cardHeaderRow}>
                <MaterialIcons
                  name="storefront"
                  size={22}
                  color={colors.primary}
                />
                <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
                  Datos de Retiro / Entrega
                </Text>
              </View>

              <View style={{ marginTop: 10, gap: 8 }}>
                <View style={styles.infoRow}>
                  <Text
                    style={[styles.infoLabel, { color: colors.textSecondary }]}
                  >
                    Tienda Oficial:
                  </Text>
                  <TouchableOpacity
                    style={{ flex: 1, alignItems: 'flex-end' }}
                    onPress={() => {
                      const sId = orderData?.sellerId;
                      if (sId) router.push(`/store/${sId}` as any);
                    }}
                  >
                    <Text
                      style={[
                        styles.infoValue,
                        { color: colors.primary, fontWeight: '800' },
                      ]}
                    >
                      {sellerInfo.storeName} ✓
                    </Text>
                  </TouchableOpacity>
                </View>

                <View
                  style={[
                    styles.pickupBox,
                    {
                      backgroundColor: colors.primarySoft,
                      borderColor: colors.primary,
                    },
                  ]}
                >
                  <MaterialIcons
                    name="place"
                    size={20}
                    color={colors.primary}
                    style={{ marginRight: 8 }}
                  />
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: 'bold',
                        color: colors.primary,
                        textTransform: 'uppercase',
                      }}
                    >
                      Dirección de Retiro de la Tienda
                    </Text>
                    <Text
                      style={{
                        fontSize: 14,
                        fontWeight: '700',
                        color: colors.textPrimary,
                        marginTop: 2,
                      }}
                    >
                      {sellerInfo.pickupAddress}
                    </Text>
                  </View>
                </View>
              </View>

              <TouchableOpacity
                style={styles.whatsappBtn}
                onPress={handleCoordinateWhatsApp}
                activeOpacity={0.85}
              >
                <MaterialIcons
                  name="chat"
                  size={20}
                  color="#FFFFFF"
                  style={{ marginRight: 8 }}
                />
                <Text style={styles.whatsappBtnText}>
                  Contactar Vendedor por WhatsApp
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Resumen de la Orden Aprobada */}
          <View
            style={[
              styles.card,
              {
                backgroundColor: colors.cardBackground,
                borderColor: colors.border,
              },
            ]}
          >
            <View style={styles.cardHeaderRow}>
              <MaterialIcons
                name="receipt-long"
                size={22}
                color={colors.primary}
              />
              <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
                Resumen de la Orden #{shortId}
              </Text>
            </View>

            <View style={{ marginTop: 12, gap: 10 }}>
              {itemsList.length > 0 ? (
                itemsList.map((item: any, index: number) => {
                  const qty = Number(item.quantity) || 1;
                  const unitPrice = Number(item.price) || 0;
                  const subtotal = Number(item.subtotal) || unitPrice * qty;
                  return (
                    <View
                      key={`${item.productId || item.id || index}`}
                      style={[
                        styles.itemRow,
                        { borderBottomColor: colors.divider },
                      ]}
                    >
                      <View style={{ flex: 1, paddingRight: 10 }}>
                        <Text
                          style={[
                            styles.itemTitle,
                            { color: colors.textPrimary },
                          ]}
                        >
                          {item.title || item.name || 'Producto Noon Market'}
                        </Text>
                        <Text
                          style={[
                            styles.itemSub,
                            { color: colors.textSecondary },
                          ]}
                        >
                          Cantidad: {qty} u. × $
                          {unitPrice.toLocaleString('es-AR')}
                        </Text>
                      </View>
                      <Text
                        style={[
                          styles.itemSubtotal,
                          { color: colors.textPrimary },
                        ]}
                      >
                        ${subtotal.toLocaleString('es-AR')}
                      </Text>
                    </View>
                  );
                })
              ) : (
                <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
                  {orderData?.itemTitle || 'Compra de insumos en Noon Market'}
                </Text>
              )}
            </View>

            <View style={styles.totalRow}>
              <Text style={[styles.totalLabel, { color: colors.textPrimary }]}>
                Total Abonado
              </Text>
              <Text style={[styles.totalValue, { color: colors.success }]}>
                ${totalAmount.toLocaleString('es-AR')}
              </Text>
            </View>
          </View>

          {/* Acciones de Navegación */}
          <TouchableOpacity
            style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
            onPress={() =>
              router.replace({
                pathname: '/(tabs)/market',
                params: { openPurchases: '1' },
              } as any)
            }
            activeOpacity={0.85}
          >
            <MaterialIcons
              name="shopping-bag"
              size={20}
              color="#FFFFFF"
              style={{ marginRight: 8 }}
            />
            <Text style={styles.primaryBtnText}>
              Ir a Mis Compras (Seguimiento y Reseña)
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.secondaryBtn,
              {
                backgroundColor: colors.cardBackground,
                borderColor: colors.border,
              },
            ]}
            onPress={() => router.replace('/(tabs)/market' as any)}
            activeOpacity={0.85}
          >
            <MaterialIcons
              name="storefront"
              size={18}
              color={colors.textPrimary}
              style={{ marginRight: 8 }}
            />
            <Text
              style={[styles.secondaryBtnText, { color: colors.textPrimary }]}
            >
              Volver a Noon Market
            </Text>
          </TouchableOpacity>
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  loaderBox: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  loaderText: {
    marginTop: 12,
    fontSize: 14,
    textAlign: 'center',
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  heroCard: {
    borderRadius: 20,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1.5,
    marginBottom: 16,
  },
  iconCircle: {
    width: 80,
    height: 80,
    borderRadius: 40,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  heroTitle: {
    fontSize: 21,
    fontWeight: 'bold',
    textAlign: 'center',
    marginBottom: 6,
  },
  heroSub: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
    marginTop: 14,
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: 'bold',
  },
  card: {
    borderRadius: 18,
    padding: 18,
    borderWidth: 1,
    marginBottom: 16,
    overflow: 'hidden',
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    flex: 1,
    flexShrink: 1,
    marginRight: 8,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
    marginVertical: 4,
  },
  infoLabel: {
    fontSize: 13,
    flexShrink: 0,
  },
  infoValue: {
    fontSize: 14,
    flex: 1,
    flexShrink: 1,
    textAlign: 'right',
    flexWrap: 'wrap',
  },
  pickupBox: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    marginTop: 4,
  },
  whatsappBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#25D366',
    paddingVertical: 14,
    borderRadius: 14,
    marginTop: 14,
  },
  whatsappBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: 'bold',
  },
  itemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    paddingBottom: 10,
    borderBottomWidth: 1,
  },
  itemTitle: {
    fontSize: 14,
    fontWeight: 'bold',
  },
  itemSub: {
    fontSize: 12,
    marginTop: 2,
  },
  itemSubtotal: {
    fontSize: 14,
    fontWeight: 'bold',
    flexShrink: 0,
    textAlign: 'right',
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginTop: 14,
    paddingTop: 6,
  },
  totalLabel: {
    fontSize: 16,
    fontWeight: 'bold',
    flex: 1,
    flexShrink: 1,
  },
  totalValue: {
    fontSize: 20,
    fontWeight: '900',
    flexShrink: 0,
    textAlign: 'right',
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 15,
    borderRadius: 14,
    marginBottom: 10,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: 'bold',
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 14,
    borderWidth: 1,
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: 'bold',
  },
});
