import { MaterialIcons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  AppState,
} from 'react-native';
import {
  processDepositPayment,
  processProductOrderPayment,
  MP_UNLINKED_ERROR_MESSAGE,
} from '../services/paymentService';
import {
  initiateUnifiedPayment,
  showFriendlyMerchantMpAlert,
  verifyPaymentStatusByExternalReference,
} from '../services/checkoutService';
import { safeOnSnapshot } from '../utils/safeFirestore';
import { GlobalHeader } from '../components/GlobalHeader';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { openWhatsAppContact } from '../utils/whatsapp';
import { handleSafeClose } from '../utils/navigation';
import { getPublicDisplayName } from '../utils/privacy';
import {
  notifyBookingPaidInApp,
  notifyOrderPaidInApp,
} from '../services/notificationService';
import { auth, db } from '../config/firebase';
import { doc, updateDoc, serverTimestamp, onSnapshot, getDoc } from 'firebase/firestore';

export default function CheckoutScreen() {
  const router = useRouter();
  const { user, userData } = useAuth();
  const { items: cartItems, totalAmount: cartTotalAmount, clearCart, removeFromCart } = useCart();

  const params = useLocalSearchParams<{
    type?: string;
    total?: string;
    deposit?: string;
    itemTitle?: string;
    bookingId?: string;
    orderId?: string;
    external_reference?: string;
    payment_id?: string;
    collection_id?: string;
    sellerId?: string;
    sellerName?: string;
    professionalId?: string;
    serviceId?: string;
    date?: string;
    time?: string;
    duration?: string;
    country?: string;
    countryCode?: string;
    payment_status?: string;
    status?: string;
    collection_status?: string;
    error?: string;
  }>();

  const { colors } = useTheme();

  // Determinar si es compra de producto/insumo de Noon Market o reserva de servicio
  const isProductPurchase =
    params.type === 'product' ||
    (!params.bookingId &&
      (Boolean(params.orderId) ||
        (Number(params.total) > 0 && Number(params.total) === Number(params.deposit)) ||
        cartItems.length > 0));

  // Snapshot local de los ítems y el total para que al vaciar el carrito tras iniciar la orden la vista no quede en $0 mientras redirige
  const [orderSnapshotItems, setOrderSnapshotItems] = useState(cartItems);
  const [orderSnapshotTotal, setOrderSnapshotTotal] = useState(cartTotalAmount);

  useEffect(() => {
    if (cartItems.length > 0) {
      setOrderSnapshotItems(cartItems);
      setOrderSnapshotTotal(cartTotalAmount);
    }
  }, [cartItems, cartTotalAmount]);

  const activeCartItems = cartItems.length > 0 ? cartItems : orderSnapshotItems;

  // Agrupar ítems del carrito por sellerId para que cada preferencia de pago vaya directo a la cuenta de Mercado Pago de cada vendedor
  const sellerGroups = React.useMemo(() => {
    const groupsMap: Record<
      string,
      {
        sellerId: string;
        sellerName: string;
        items: typeof activeCartItems;
        subtotal: number;
      }
    > = {};

    activeCartItems.forEach((ci) => {
      const sId =
        ci.product.sellerId || ci.product.vendorId || params.sellerId || 'v1';
      const sName =
        ci.product.sellerName || params.sellerName || 'Tienda Oficial Noon';
      if (!groupsMap[sId]) {
        groupsMap[sId] = {
          sellerId: sId,
          sellerName: sName,
          items: [],
          subtotal: 0,
        };
      }
      groupsMap[sId].items.push(ci);
      groupsMap[sId].subtotal += (Number(ci.product.price) || 0) * ci.quantity;
    });

    return Object.values(groupsMap);
  }, [activeCartItems, params.sellerId, params.sellerName]);

  const [selectedSellerGroupIndex, setSelectedSellerGroupIndex] = useState(0);
  const currentSellerGroup =
    sellerGroups[selectedSellerGroupIndex] || sellerGroups[0] || null;

  const totalAmount = isProductPurchase
    ? currentSellerGroup
      ? currentSellerGroup.subtotal
      : cartTotalAmount > 0
        ? cartTotalAmount
        : orderSnapshotTotal > 0
          ? orderSnapshotTotal
          : Number(params.total) || 0
    : Number(params.total) || 12000;

  const depositAmount = isProductPurchase
    ? totalAmount
    : Number(params.deposit) || Math.round(totalAmount * 0.25);
  const remainingAmount = isProductPurchase ? 0 : Math.max(0, totalAmount - depositAmount);

  const activeGroupItems = currentSellerGroup ? currentSellerGroup.items : activeCartItems;

  const itemTitle = isProductPurchase
    ? activeGroupItems.map((i) => `${i.quantity}x ${i.product.title || i.product.name}`).join(' + ') ||
      params.itemTitle ||
      'Compra Noon Market'
    : params.itemTitle || 'Reserva de Servicio Noon';

  const bookingId = params.bookingId || `booking_${Date.now()}`;
  const [activeOrderId, setActiveOrderId] = useState<string>(
    params.orderId || params.external_reference || ''
  );

  const [isProcessing, setIsProcessing] = useState(false);
  const [isVerifyingReturn, setIsVerifyingReturn] = useState(false);
  const [isPaid, setIsPaid] = useState(false);
  const [awaitingExternalTabOrderId, setAwaitingExternalTabOrderId] = useState<string>('');
  const [lastCheckoutUrl, setLastCheckoutUrl] = useState<string>('');
  const hasRedirectedRef = React.useRef(false);

  const navigateToOrderSuccess = (targetOrderId: string, paymentIdValue?: string) => {
    if (!targetOrderId || hasRedirectedRef.current) return;
    hasRedirectedRef.current = true;
    setIsPaid(true);
    setIsProcessing(false);
    setIsVerifyingReturn(false);
    setAwaitingExternalTabOrderId('');
    clearCart();
    if (Platform.OS !== 'web') {
      Alert.alert(
        '¡Compra confirmada!',
        '¡Compra confirmada! Tu pedido ya figura en Mis Compras'
      );
    }
    router.replace({
      pathname: '/my-purchases',
      params: {
        justPaid: '1',
        orderId: targetOrderId,
        status: 'approved',
        ...(paymentIdValue ? { payment_id: paymentIdValue } : {}),
      },
    } as any);
  };

  const navigateToBookingSuccess = (targetBookingId: string) => {
    if (!targetBookingId || hasRedirectedRef.current) return;
    hasRedirectedRef.current = true;
    setIsPaid(true);
    setIsProcessing(false);
    setIsVerifyingReturn(false);
    if (Platform.OS !== 'web') {
      Alert.alert(
        '¡Reserva confirmada!',
        '¡Reserva confirmada! Tu turno ya figura en Mis Turnos'
      );
    }
    router.replace({
      pathname: '/(tabs)/bookings',
      params: {
        justConfirmed: '1',
        bookingId: targetBookingId,
      },
    } as any);
  };

  const markOrderPaidAndNavigate = async (targetOrderId: string, paymentIdValue?: string) => {
    if (!targetOrderId) return;
    setIsProcessing(false);
    setIsVerifyingReturn(false);
    setIsPaid(true);
    try {
      await updateDoc(doc(db, 'orders', targetOrderId), {
        status: 'PAID',
        paymentStatus: 'APPROVED',
        ...(paymentIdValue
          ? { paymentId: paymentIdValue, mpPaymentId: paymentIdValue }
          : {}),
        paidAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await notifyOrderPaidInApp(targetOrderId);
    } catch (e) {
      console.warn('Advertencia al marcar orden PAID en checkout:', e);
    }
    clearCart();
    navigateToOrderSuccess(targetOrderId, paymentIdValue);
  };

  const checkPaymentStatus = async (overrideOrderId?: string) => {
    if (hasRedirectedRef.current) return;
    try {
      setIsVerifyingReturn(true);
      if (isProductPurchase) {
        const targetId =
          overrideOrderId ||
          awaitingExternalTabOrderId ||
          activeOrderId ||
          params.orderId ||
          params.external_reference ||
          '';
        if (!targetId) return;
        const verifyRes = await verifyPaymentStatusByExternalReference({
          type: 'order',
          recordId: targetId,
        });
        if (verifyRes.isPaid) {
          setIsProcessing(false);
          navigateToOrderSuccess(targetId, verifyRes.paymentId || undefined);
        }
        return;
      }

      if (!bookingId) return;
      const verifyBookingRes = await verifyPaymentStatusByExternalReference({
        type: 'booking',
        recordId: bookingId,
      });
      if (verifyBookingRes.isPaid) {
        navigateToBookingSuccess(bookingId);
      }
    } catch (error) {
      console.warn('Error al revalidar estado en checkout:', error);
    } finally {
      setIsVerifyingReturn(false);
    }
  };

  // Revalidación al volver a primer plano (AppState active) y sincronización entre pestañas web
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextAppState) => {
      if (nextAppState === 'active') {
        checkPaymentStatus();
      }
    });

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const handleWindowFocus = () => {
        checkPaymentStatus();
      };
      const handleCrossTabMessage = (event: MessageEvent) => {
        if (event.data?.type === 'NOON_ORDER_PAID' && event.data?.orderId) {
          setIsProcessing(false);
          navigateToOrderSuccess(event.data.orderId, event.data.paymentId);
        }
      };
      const handleStorageChange = (event: StorageEvent) => {
        if (event.key === 'noon_last_paid_order' && event.newValue) {
          try {
            const parsed = JSON.parse(event.newValue);
            const targetId = awaitingExternalTabOrderId || activeOrderId;
            if (parsed?.orderId && (!targetId || parsed.orderId === targetId)) {
              setIsProcessing(false);
              navigateToOrderSuccess(parsed.orderId, parsed.paymentId);
            }
          } catch {}
        }
      };

      window.addEventListener('focus', handleWindowFocus);
      window.addEventListener('message', handleCrossTabMessage);
      window.addEventListener('storage', handleStorageChange);

      return () => {
        subscription.remove();
        window.removeEventListener('focus', handleWindowFocus);
        window.removeEventListener('message', handleCrossTabMessage);
        window.removeEventListener('storage', handleStorageChange);
      };
    }

    return () => subscription.remove();
  }, [bookingId, activeOrderId, awaitingExternalTabOrderId, isProductPurchase]);

  // Sincronización reactiva en tiempo real con Firestore (`safeOnSnapshot` sobre `orders/{orderId}` y `bookings/{bookingId}`)
  useEffect(() => {
    const currentUid = user?.uid || auth.currentUser?.uid;
    if (!currentUid) return;

    if (isProductPurchase) {
      const targetId =
        awaitingExternalTabOrderId ||
        activeOrderId ||
        params.orderId ||
        params.external_reference ||
        '';
      if (!targetId) return;
      const orderRef = doc(db, 'orders', targetId);
      const unsubscribe = safeOnSnapshot(
        orderRef,
        (docSnap: any) => {
          if (docSnap.exists()) {
            const data = docSnap.data();
            const st = String(data?.status || '').toUpperCase();
            if (
              st === 'PAID' ||
              st === 'SHIPPED' ||
              st === 'DELIVERED' ||
              st === 'APPROVED' ||
              st === 'CONFIRMED'
            ) {
              setIsProcessing(false);
              navigateToOrderSuccess(targetId, data?.paymentId);
            }
          }
        },
        'Checkout:order'
      );
      return () => unsubscribe();
    }

    if (!bookingId) return;
    const bookingRef = doc(db, 'bookings', bookingId);
    const unsubscribe = safeOnSnapshot(
      bookingRef,
      (docSnap: any) => {
        if (docSnap.exists()) {
          const data = docSnap.data();
          if (
            data?.status === 'PAID' ||
            data?.status === 'CONFIRMED' ||
            data?.status === 'RESERVED'
          ) {
            navigateToBookingSuccess(bookingId);
          }
        }
      },
      'Checkout:booking'
    );

    return () => unsubscribe();
  }, [
    bookingId,
    activeOrderId,
    awaitingExternalTabOrderId,
    isProductPurchase,
    user?.uid,
    params.orderId,
    params.external_reference,
  ]);

  const confirmBookingPayment = async () => {
    try {
      const resolvedPaymentId = String(params.payment_id || params.collection_id || '');
      const targetOrderId =
        params.orderId ||
        params.external_reference ||
        awaitingExternalTabOrderId ||
        activeOrderId;

      if (isProductPurchase || targetOrderId) {
        if (targetOrderId) {
          await updateDoc(doc(db, 'orders', targetOrderId), {
            status: 'PAID',
            ...(resolvedPaymentId ? { paymentId: resolvedPaymentId } : {}),
            paidAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }).catch(() => {});
          await notifyOrderPaidInApp(targetOrderId);
        }
        clearCart();
        return;
      }

      // Para reservas (`bookings`), la confirmación y generación del QR ocurren EXCLUSIVAMENTE en `mercadoPagoWebhook`.
      // No escribir status: 'CONFIRMED' ni qrCodeId desde el cliente.
    } catch (err) {
      console.warn('Advertencia al actualizar pago en Firestore:', err);
    }
  };

  const showConfirmationAlert = () => {
    setIsPaid(true);
    setIsProcessing(false);

    const targetOrderId =
      params.orderId ||
      params.external_reference ||
      awaitingExternalTabOrderId ||
      activeOrderId;

    if (isProductPurchase) {
      if (targetOrderId) {
        navigateToOrderSuccess(
          targetOrderId,
          String(params.payment_id || params.collection_id || '')
        );
        return;
      }
      Alert.alert(
        '🎉 ¡Compra Confirmada!',
        `Tu pago de $${totalAmount.toLocaleString('es-AR')} fue procesado mediante Mercado Pago.`,
        [
          {
            text: 'Volver a Noon Market',
            onPress: () => router.replace('/(tabs)/market' as any),
          },
        ]
      );
      return;
    }

    navigateToBookingSuccess(bookingId);
  };

  useEffect(() => {
    const isApproved =
      params.payment_status === 'success' ||
      params.status === 'approved' ||
      params.collection_status === 'approved';

    if (isApproved) {
      setIsProcessing(false);
      const targetOrderId =
        params.orderId ||
        params.external_reference ||
        awaitingExternalTabOrderId ||
        activeOrderId;
      const paymentIdVal = String(params.payment_id || params.collection_id || '');

      if (isProductPurchase && targetOrderId) {
        markOrderPaidAndNavigate(targetOrderId, paymentIdVal);
      } else {
        confirmBookingPayment();
        showConfirmationAlert();
      }
    } else if (
      params.error === 'payment_failed' ||
      params.payment_status === 'failure' ||
      params.status === 'rejected'
    ) {
      setIsProcessing(false);
      Alert.alert(
        'Pago no completado',
        isProductPurchase
          ? 'No se pudo completar el pago en Mercado Pago. Por favor reintentá nuevamente.'
          : 'No se pudo completar el pago. Tu turno no fue reservado.'
      );
    } else if (params.payment_status === 'pending' || params.status === 'pending') {
      setIsProcessing(false);
      Alert.alert(
        'Pago Pendiente',
        'Tu pago se encuentra en proceso de aprobación por parte de Mercado Pago.'
      );
    }
  }, [
    params.payment_status,
    params.status,
    params.collection_status,
    params.error,
    params.orderId,
    params.external_reference,
    params.payment_id,
    params.collection_id,
  ]);

  const handleConfirmManualOrderPaid = async () => {
    const targetId = awaitingExternalTabOrderId || activeOrderId;
    if (!targetId) return;
    await markOrderPaidAndNavigate(targetId);
  };

  const handlePay = async () => {
    try {
      setIsProcessing(true);

      const targetCountryCode =
        params.countryCode ||
        params.country ||
        userData?.country ||
        'AR';

      // FLUJO 1: COMPRA DE PRODUCTOS / INSUMOS EN NOON MARKET (type === 'product')
      if (isProductPurchase) {
        if (activeCartItems.length === 0 && totalAmount <= 0) {
          throw new Error('Tu carrito está vacío. Agrega productos antes de continuar al pago.');
        }

        const resolvedBuyerId = auth.currentUser?.uid || user?.uid || '';
        if (!resolvedBuyerId) {
          throw new Error('Debes iniciar sesión para realizar una compra en Noon Market.');
        }

        const resolvedSellerId = String(
          currentSellerGroup?.sellerId ||
            params.sellerId ||
            activeGroupItems[0]?.product?.sellerId ||
            activeGroupItems[0]?.product?.vendorId ||
            'v1'
        ).trim();
        const resolvedSellerName =
          currentSellerGroup?.sellerName ||
          params.sellerName ||
          activeGroupItems[0]?.product?.sellerName ||
          'Vendedor Noon';

        const orderItems = activeGroupItems.map((ci) => {
          const unitPrice = Number(ci.product.price) || 0;
          const itemSellerId = String(
            ci.product.sellerId || ci.product.vendorId || resolvedSellerId
          ).trim();
          return {
            id: ci.product.id,
            productId: ci.product.id,
            title: ci.product.title || ci.product.name,
            name: ci.product.title || ci.product.name,
            price: unitPrice,
            quantity: ci.quantity,
            subtotal: unitPrice * ci.quantity,
            sellerId: itemSellerId,
            sellerName: ci.product.sellerName || resolvedSellerName,
            image: ci.product.image,
            product: ci.product,
          };
        });

        const orderResult = await initiateUnifiedPayment({
          type: 'order',
          recordId: activeOrderId || undefined,
          userId: resolvedBuyerId,
          merchantId: resolvedSellerId,
          merchantName: resolvedSellerName,
          buyerOrClientName: getPublicDisplayName(
            userData || { displayName: auth.currentUser?.displayName },
            'Cliente Noon'
          ),
          buyerOrClientEmail:
            auth.currentUser?.email || user?.email || userData?.email || '',
          buyerOrClientPhone:
            userData?.phone ||
            userData?.whatsapp ||
            auth.currentUser?.phoneNumber ||
            '',
          title: itemTitle,
          amountToCharge: totalAmount,
          orderSubtotal: totalAmount,
          items: orderItems,
          countryCode: targetCountryCode,
        });

        if (!orderResult.success) {
          setIsProcessing(false);
          return;
        }

        const resolvedOrderId = orderResult.orderId || orderResult.recordId;
        if (resolvedOrderId) {
          setActiveOrderId(resolvedOrderId);
        }

        const targetUrl = orderResult.initPoint || orderResult.checkoutUrl;
        if (!targetUrl) {
          throw new Error('No se obtuvo el link de pago de Mercado Pago.');
        }

        setLastCheckoutUrl(targetUrl);

        // Si había varios vendedores en el carrito, remover solo los productos de este sellerId; si era un único vendedor, vaciar el carrito
        if (sellerGroups.length > 1) {
          activeGroupItems.forEach((ci) => removeFromCart(ci.product.id));
        } else {
          clearCart();
        }

        // En Web: redirigir directamente a Mercado Pago (`window.location.href`) para retornar a `/pago-resultado`
        if (Platform.OS === 'web' && typeof window !== 'undefined') {
          setAwaitingExternalTabOrderId(resolvedOrderId);
          setIsProcessing(false);
          window.location.href = targetUrl;
          return;
        } else {
          // En Móvil (iOS/Android): abrir en navegador integrado y al cerrar verificar estado en Firestore
          setAwaitingExternalTabOrderId(resolvedOrderId);
          try {
            const browserResult: any = await WebBrowser.openBrowserAsync(targetUrl);
            setIsProcessing(false);
            if (browserResult?.url) {
              const returnedUrl = String(browserResult.url);
              if (
                returnedUrl.includes('error=payment_failed') ||
                returnedUrl.includes('status=failure') ||
                returnedUrl.includes('status=rejected')
              ) {
                Alert.alert(
                  'Pago Rechazado',
                  'No se pudo completar el pago en Mercado Pago. Por favor reintentá nuevamente.'
                );
                return;
              }
              const paymentIdMatch = returnedUrl.match(/[?&](?:payment_id|collection_id)=([^&]+)/);
              const extractedPaymentId = paymentIdMatch ? decodeURIComponent(paymentIdMatch[1]) : '';
              if (
                returnedUrl.includes('status=approved') ||
                returnedUrl.includes('pago-resultado') ||
                returnedUrl.includes('payment-success') ||
                extractedPaymentId
              ) {
                await checkPaymentStatus(resolvedOrderId);
                return;
              }
            }
            await checkPaymentStatus(resolvedOrderId);
          } catch {
            await Linking.openURL(targetUrl);
          }
          setIsProcessing(false);
          return;
        }
      }

      // FLUJO 2: RESERVA DE SERVICIO CON SEÑA (type === 'service')
      const result = await processDepositPayment({
        bookingId,
        serviceId: params.serviceId || 'service_default',
        serviceTitle: itemTitle,
        basePrice: totalAmount,
        depositAmount,
        sellerId: params.sellerId || params.professionalId || undefined,
        professionalId: params.sellerId || params.professionalId || undefined,
        sellerName: params.sellerName || undefined,
        proName: params.sellerName || undefined,
        date: params.date || undefined,
        time: params.time || undefined,
        duration: params.duration ? Number(params.duration) : undefined,
        countryCode: targetCountryCode,
      });

      const serviceTargetUrl = result?.initPoint || result?.checkoutUrl || result?.url;
      if (!serviceTargetUrl) {
        throw new Error('No se obtuvo la URL de pago de Mercado Pago.');
      }

      // En Web: redirigir directamente al Checkout Pro (`window.location.href`)
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        setIsProcessing(false);
        window.location.href = serviceTargetUrl;
        return;
      }

      // En Móvil (iOS/Android): abrir en navegador integrado y verificar estado actualizado en Firestore al cerrar
      try {
        await WebBrowser.openBrowserAsync(serviceTargetUrl);
      } catch {
        await Linking.openURL(serviceTargetUrl);
      }

      const bookingRef = doc(db, 'bookings', bookingId);
      const latestSnap = await getDoc(bookingRef).catch(() => null);
      const latestStatus = String(latestSnap?.data()?.status || '').toUpperCase();
      if (
        latestSnap?.exists() &&
        (latestStatus === 'CONFIRMED' ||
          latestStatus === 'RESERVED' ||
          latestStatus === 'PAID')
      ) {
        setIsPaid(true);
        showConfirmationAlert();
      } else {
        Alert.alert(
          'Verificando pago',
          'Si ya completaste el pago en Mercado Pago, tu turno aparecerá confirmado en Mis Turnos en unos segundos.',
          [
            { text: 'Ir a Mis Turnos', onPress: () => router.replace('/(tabs)/bookings' as any) },
            { text: 'Quedarme aquí', style: 'cancel' },
          ]
        );
      }
    } catch (error: any) {
      console.error('Error al procesar pago:', error);
      setIsProcessing(false);
      const errorMessage = error?.message || 'No se pudo iniciar el pago. Por favor intentá nuevamente.';
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.alert(errorMessage);
      } else {
        Alert.alert('No se pudo procesar la orden', errorMessage);
      }
    } finally {
      if (Platform.OS !== 'web') {
        setIsProcessing(false);
      }
    }
  };

  const handleGoBack = () => {
    setIsProcessing(false);
    const fallbackRoute = isProductPurchase ? '/(tabs)/market' : '/(tabs)';
    handleSafeClose(router, fallbackRoute);
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <GlobalHeader title="Checkout Mercado Pago" showBack onBackPress={handleGoBack} />

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {/* Tarjeta de Resumen (Diferenciada entre Producto de Noon Market y Servicio con Seña) */}
        <View style={[styles.card, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
          <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
            {isProductPurchase ? 'Resumen de Compra' : 'Resumen del Servicio'}
          </Text>

          {isProductPurchase ? (
            <>
              {sellerGroups.length > 1 && (
                <View style={{ marginTop: 8, marginBottom: 10 }}>
                  <Text style={{ fontSize: 12, color: colors.textSecondary, marginBottom: 6 }}>
                    Tu carrito incluye productos de {sellerGroups.length} tiendas distintas (cada pago ingresa directo a la cuenta de Mercado Pago del vendedor):
                  </Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {sellerGroups.map((grp, idx) => {
                      const isSelected = idx === selectedSellerGroupIndex;
                      return (
                        <TouchableOpacity
                          key={grp.sellerId}
                          style={{
                            paddingHorizontal: 12,
                            paddingVertical: 7,
                            borderRadius: 10,
                            borderWidth: 1,
                            borderColor: isSelected ? colors.primary : colors.border,
                            backgroundColor: isSelected ? colors.primarySoft : colors.background,
                          }}
                          onPress={() => setSelectedSellerGroupIndex(idx)}
                        >
                          <Text
                            style={{
                              fontSize: 12,
                              fontWeight: 'bold',
                              color: isSelected ? colors.primary : colors.textPrimary,
                            }}
                          >
                            {grp.sellerName} (${grp.subtotal.toLocaleString('es-AR')})
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              )}

              {currentSellerGroup && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
                  <MaterialIcons name="storefront" size={16} color={colors.primary} />
                  <Text style={{ fontSize: 13, fontWeight: 'bold', color: colors.primary }}>
                    Cobro directo a: {currentSellerGroup.sellerName} ✓
                  </Text>
                </View>
              )}

              <View style={{ marginTop: 10, marginBottom: 8, gap: 10 }}>
                {activeGroupItems.length > 0 ? (
                  activeGroupItems.map((ci) => {
                    const unitPrice = Number(ci.product.price) || 0;
                    const subtotal = unitPrice * ci.quantity;
                    return (
                      <View
                        key={ci.product.id}
                        style={{
                          flexDirection: 'row',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          paddingVertical: 6,
                          borderBottomWidth: 1,
                          borderBottomColor: colors.divider,
                        }}
                      >
                        <View style={{ flex: 1, paddingRight: 10 }}>
                          <Text style={{ color: colors.textPrimary, fontSize: 14, fontWeight: '600' }} numberOfLines={2}>
                            {ci.product.title || ci.product.name}
                          </Text>
                          <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 2 }}>
                            Cantidad: {ci.quantity} u. × ${unitPrice.toLocaleString('es-AR')}
                          </Text>
                        </View>
                        <Text style={{ color: colors.textPrimary, fontSize: 14, fontWeight: 'bold' }}>
                          ${subtotal.toLocaleString('es-AR')}
                        </Text>
                      </View>
                    );
                  })
                ) : (
                  <Text style={[styles.itemTitle, { color: colors.textSecondary, marginBottom: 4 }]}>
                    {itemTitle}
                  </Text>
                )}
              </View>

              <View style={[styles.summaryRow, { marginTop: 6, alignItems: 'center' }]}>
                <Text style={{ color: colors.primary, fontSize: 16, fontWeight: 'bold', flex: 1, flexShrink: 1 }}>Total a Pagar</Text>
                <Text style={{ color: colors.primary, fontSize: 22, fontWeight: '900', flexShrink: 0, textAlign: 'right' }}>
                  ${totalAmount.toLocaleString('es-AR')}
                </Text>
              </View>
            </>
          ) : (
            <>
              <Text style={[styles.itemTitle, { color: colors.textSecondary }]}>{itemTitle}</Text>
              <View style={[styles.summaryRow, { alignItems: 'center' }]}>
                <Text style={{ color: colors.textSecondary, fontSize: 14, flex: 1, flexShrink: 1 }}>Precio Total</Text>
                <Text style={{ color: colors.textPrimary, fontSize: 15, fontWeight: 'bold', flexShrink: 0, textAlign: 'right' }}>
                  ${totalAmount.toLocaleString('es-AR')}
                </Text>
              </View>

              <View style={[styles.divider, { backgroundColor: colors.divider }]} />

              <View style={[styles.summaryRow, { alignItems: 'center' }]}>
                <Text style={{ color: colors.primary, fontSize: 15, fontWeight: 'bold', flex: 1, flexShrink: 1 }}>Seña a Pagar Hoy</Text>
                <Text style={{ color: colors.primary, fontSize: 20, fontWeight: '900', flexShrink: 0, textAlign: 'right' }}>
                  ${depositAmount.toLocaleString('es-AR')}
                </Text>
              </View>

              <View style={[styles.summaryRow, { alignItems: 'center' }]}>
                <Text style={{ color: colors.textSecondary, fontSize: 13, flex: 1, flexShrink: 1 }}>Saldo Restante en Salón</Text>
                <Text style={{ color: colors.textPrimary, fontSize: 14, flexShrink: 0, textAlign: 'right' }}>
                  ${remainingAmount.toLocaleString('es-AR')}
                </Text>
              </View>
            </>
          )}
        </View>

        {/* CONTENEDOR DE MERCADO PAGO */}
        <View style={[styles.mpCard, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}>
          <View style={styles.mpHeader}>
            <View style={styles.mpBadge}>
              <MaterialIcons name="account-balance-wallet" size={22} color="#009EE3" />
              <Text style={styles.mpBrandText}>Mercado Pago</Text>
            </View>
            <View style={styles.escrowBadge}>
              <MaterialIcons
                name={isProductPurchase ? 'verified' : 'security'}
                size={12}
                color={colors.success}
                style={{ marginRight: 4 }}
              />
              <Text style={[styles.escrowText, { color: colors.success }]}>
                {isProductPurchase ? 'Pago Directo' : 'Reserva Segura'}
              </Text>
            </View>
          </View>

          <Text style={[styles.mpBajadaText, { color: colors.textPrimary }]}>
            {isProductPurchase
              ? 'Aboná tu compra de forma segura usando tu saldo en cuenta, tarjetas de débito/crédito o Mercado Crédito.'
              : 'Aboná tu seña de forma segura usando tu saldo en cuenta, tarjetas de débito/crédito o Mercado Crédito.'}
          </Text>
        </View>

        {isPaid && !isProductPurchase && (
          <View style={[styles.card, { backgroundColor: colors.cardBackground, borderColor: '#25D366', borderWidth: 1.5, marginBottom: 20 }]}>
            <Text style={[styles.cardTitle, { color: colors.textPrimary, fontSize: 15 }]}>
              💬 Coordinar con tu profesional
            </Text>
            <Text style={{ fontSize: 13, color: colors.textSecondary, marginBottom: 12 }}>
              Escribile directamente por WhatsApp para confirmar horario y detalles del turno.
            </Text>
            <TouchableOpacity
              style={[styles.payButton, { backgroundColor: '#25D366', marginBottom: 12 }]}
              onPress={() =>
                openWhatsAppContact({
                  professionalName: 'tu profesional',
                  serviceTitle: itemTitle,
                })
              }
            >
              <MaterialIcons name="chat" size={20} color="#FFFFFF" style={{ marginRight: 8 }} />
              <Text style={styles.payButtonText}>Contactar por WhatsApp</Text>
            </TouchableOpacity>

            <View style={{ backgroundColor: '#FF950015', padding: 12, borderRadius: 10, borderWidth: 1, borderColor: '#FF9500' }}>
              <Text style={{ fontSize: 12, color: colors.textPrimary, lineHeight: 18 }}>
                ⚠️ Las cancelaciones o reprogramaciones deben realizarse con al menos 24 hs de anticipación. Si cancelas fuera de término, la seña no será reembolsada según las políticas de Noon.
              </Text>
            </View>
          </View>
        )}

        {isProductPurchase && Boolean(awaitingExternalTabOrderId) && (
          <View
            style={[
              styles.card,
              {
                backgroundColor: colors.cardBackground,
                borderColor: colors.success,
                borderWidth: 1.5,
                marginBottom: 18,
              },
            ]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <ActivityIndicator size="small" color={colors.success} />
              <Text style={[styles.cardTitle, { color: colors.textPrimary, marginBottom: 0 }]}>
                {isVerifyingReturn
                  ? 'Verificando pago...'
                  : 'Verificando pago en Mercado Pago...'}
              </Text>
            </View>
            <Text style={{ fontSize: 13, color: colors.textSecondary, lineHeight: 18, marginBottom: 14 }}>
              Se abrió Mercado Pago en una pestaña nueva. Esta pantalla escucha en tiempo real la Orden #
              {awaitingExternalTabOrderId.slice(0, 6).toUpperCase()} y te redirigirá automáticamente apenas se acredite, o podés confirmar debajo si ya finalizaste el pago.
            </Text>

            <TouchableOpacity
              style={[styles.payButton, { backgroundColor: colors.success, marginBottom: 8 }]}
              onPress={handleConfirmManualOrderPaid}
              activeOpacity={0.85}
            >
              <MaterialIcons name="check-circle" size={20} color="#FFFFFF" style={{ marginRight: 8 }} />
              <Text style={styles.payButtonText}>
                Ya pagué — Ver Mis Compras
              </Text>
            </TouchableOpacity>

            {Boolean(lastCheckoutUrl) && Platform.OS === 'web' && (
              <TouchableOpacity
                style={{ alignItems: 'center', paddingVertical: 6 }}
                onPress={() => window.open(lastCheckoutUrl, '_blank')}
              >
                <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.primary }}>
                  Volver a abrir pestaña de Mercado Pago ↗
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        <TouchableOpacity
          style={[
            styles.payButton,
            { backgroundColor: colors.primary },
            (isProcessing || isPaid) && { opacity: 0.7 },
          ]}
          onPress={handlePay}
          disabled={isProcessing || isPaid}
          activeOpacity={0.8}
        >
          {isProcessing ? (
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <ActivityIndicator color="#FFFFFF" size="small" style={{ marginRight: 10 }} />
              <Text style={styles.payButtonText}>Procesando pago...</Text>
            </View>
          ) : isPaid ? (
            <Text style={styles.payButtonText}>
              {isProductPurchase ? '✓ Compra Pagada' : '✓ Reservado'}
            </Text>
          ) : (
            <>
              <MaterialIcons name="lock" size={20} color="#FFFFFF" style={{ marginRight: 8 }} />
              <Text style={styles.payButtonText}>
                {isProductPurchase ? 'Pagar con Mercado Pago' : 'Reservar'}
              </Text>
            </>
          )}
        </TouchableOpacity>

        <Text style={[styles.footerText, { color: colors.textSecondary }]}>
          🔒 Transacción protegida por el protocolo de seguridad de Noon Market & Mercado Pago.
        </Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 20 },
  card: {
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    marginBottom: 20,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    marginBottom: 4,
  },
  itemTitle: {
    fontSize: 13,
    marginBottom: 16,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
    marginVertical: 4,
  },
  divider: {
    height: 1,
    marginVertical: 8,
  },
  mpCard: {
    padding: 18,
    borderRadius: 16,
    borderWidth: 1.5,
    marginBottom: 24,
    overflow: 'hidden',
  },
  mpHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },
  mpBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  mpBrandText: {
    fontSize: 17,
    fontWeight: '900',
    color: '#009EE3',
  },
  escrowBadge: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  escrowText: {
    fontSize: 12,
    fontWeight: 'bold',
  },
  mpBajadaText: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '500',
  },
  payButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
    borderRadius: 14,
    marginBottom: 14,
  },
  payButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: 'bold',
  },
  footerText: {
    fontSize: 12,
    textAlign: 'center',
  },
});