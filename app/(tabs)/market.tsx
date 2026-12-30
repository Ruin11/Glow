import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  Image,
  TouchableOpacity,
  TextInput,
  Modal,
  ScrollView,
  Alert,
  ActivityIndicator,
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
  onSnapshot,
  query,
  where,
  increment,
  serverTimestamp,
} from 'firebase/firestore';
import { auth, db } from '../../config/firebase';
import { useCart } from '../../context/CartContext';
import { useRole } from '../../context/RoleContext';
import { useAuth } from '../../context/AuthContext';
import { useCatalog } from '../../context/CatalogContext';
export type ProductType = 'Mayorista' | 'Minorista';
import { useTheme } from '../../context/ThemeContext';
import { GlobalHeader } from '../../components/GlobalHeader';
import {
  UnifiedSearchBar,
  CategoryChip,
  FilterChip,
  UnifiedEmptySearchState,
} from '../../components/FilterChip';
import { ProductCard } from '../../components/ProductCard';
import {
  recalculateAndSaveUserRating,
  pickReviewImageAsync,
  uploadReviewPhotoToStorage,
} from '../../services/reviewService';
import { notifyNewReviewInApp } from '../../services/notificationService';
import { getMarketPlanConfig, normalizeUnifiedPlanId } from '../../constants/plans';
import { formatPublicUserName, isEmailOrHandleLike, normalizeText } from '../../utils/privacy';
import { safeOnSnapshot } from '../../utils/safeFirestore';
import { formatShortReceiptCode } from '../../utils/security';

const CATEGORIES = [
  'Todos',
  'Insumos Uñas',
  'Peluquería',
  'Pestañas/Cejas',
  'Herramientas/Equipamiento',
  'Descartables',
];

const PROVINCES = [
  'Todas',
  'Buenos Aires (GBA / CABA)',
  'Córdoba',
  'Santa Fe',
  'Mendoza',
  'Tucumán',
  'Salta',
];

const PROVIDERS_MOCK = [
  { id: 'v1', name: 'Noon Market Oficial', rating: '4.9 ★', province: 'Buenos Aires (GBA / CABA)' },
  { id: 'v2', name: 'Nails & Co Supplies', rating: '4.8 ★', province: 'Córdoba' },
  { id: 'v3', name: 'Beauty Tech Pro', rating: '4.7 ★', province: 'Santa Fe' },
];

export default function MarketScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ openPurchases?: string }>();
  const { activeRole } = useRole();
  const { user, userData } = useAuth();
  const { colors } = useTheme();

  // Modal Mis Compras en Noon Market (Seguimiento de órdenes, WhatsApp, recepción y reseña de tienda)
  const [isPurchasesModalVisible, setPurchasesModalVisible] = useState(false);
  const [buyerOrders, setBuyerOrders] = useState<any[]>([]);
  const [loadingBuyerOrders, setLoadingBuyerOrders] = useState(false);
  const [orderToReview, setOrderToReview] = useState<any | null>(null);
  const [storeReviewRating, setStoreReviewRating] = useState<number>(5);
  const [storeReviewComment, setStoreReviewComment] = useState<string>('');
  const [storeReviewPhotoUri, setStoreReviewPhotoUri] = useState<string | null>(null);
  const [submittingStoreReview, setSubmittingStoreReview] = useState(false);
  const [copiedOrderCodeId, setCopiedOrderCodeId] = useState<string | null>(null);

  React.useEffect(() => {
    if (params.openPurchases === '1') {
      setPurchasesModalVisible(true);
    }
  }, [params.openPurchases]);

  React.useEffect(() => {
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
          const tA = a.createdAt?.toMillis?.() || (a.createdAt?.seconds ? a.createdAt.seconds * 1000 : 0);
          const tB = b.createdAt?.toMillis?.() || (b.createdAt?.seconds ? b.createdAt.seconds * 1000 : 0);
          return tB - tA;
        });
        setBuyerOrders(list);
        setLoadingBuyerOrders(false);
      },
      'NoonMarket:buyerOrders',
      () => {
        setLoadingBuyerOrders(false);
      }
    );

    return () => unsubscribe();
  }, [user?.uid, isPurchasesModalVisible]);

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
      ? order.items.map((i: any) => `${i.quantity || 1}x ${i.title || i.name || 'Producto'}`).join(', ')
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
        if (Platform.OS === 'web') {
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

    if (Platform.OS === 'web') {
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
      if (Platform.OS === 'web') {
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

      // Recalcular rating promedio y disparar notificación en tiempo real al vendedor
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

      if (Platform.OS === 'web') {
        window.alert('✨ ¡Gracias por tu calificación! Tu reseña ya es visible en la Tienda Oficial.');
      } else {
        Alert.alert(
          '✨ ¡Calificación Publicada!',
          'Tu reseña verificada ya se muestra en la vidriera pública de la tienda.'
        );
      }
    } catch (err: any) {
      if (Platform.OS === 'web') {
        window.alert(err?.message || 'No se pudo guardar la calificación.');
      } else {
        Alert.alert('Error', err?.message || 'No se pudo guardar la calificación.');
      }
    } finally {
      setSubmittingStoreReview(false);
    }
  };

  const isSeller = activeRole === 'seller';

  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState('Todos');
  const [typeFilter, setTypeFilter] = useState<ProductType | 'Todos'>('Todos');
  const [provinceFilter, setProvinceFilter] = useState<string>('Todas');
  const [isProvinceModalVisible, setProvinceModalVisible] = useState(false);

  // Modal de Logística & Envíos
  const [isShippingModalVisible, setShippingModalVisible] = useState(false);
  const [trackingId, setTrackingId] = useState('');
  const [shippingCarrier, setShippingCarrier] = useState<'Andreani' | 'Correo Argentino' | 'Envío Propio / Retiro en Local'>('Andreani');

  // Estado de Pedidos / Logística
  const [orders, setOrders] = useState([
    {
      id: 'ORD-9842',
      productName: 'Kit Esmaltados Semipermanentes x 6',
      carrier: 'Andreani',
      status: 'EN PREPARACIÓN',
      trackingCode: '',
      date: 'Hoy 10:30',
    },
  ]);

  const { addToCart, totalItems } = useCart();
  const { products, loading: loadingProducts } = useCatalog();

  // Escuchar planes (market_pro > market_free), nombre comercial público, ubicación y ratingAverage de vendedores en users/{uid}
  const [sellerMetricsByUid, setSellerMetricsByUid] = useState<
    Record<
      string,
      {
        marketPlan: string;
        ratingAverage: number;
        reviewCount: number;
        publicName: string;
        city: string;
        province: string;
        locationText: string;
      }
    >
  >({});

  React.useEffect(() => {
    const unsubUsers = onSnapshot(
      collection(db, 'users'),
      (snap) => {
        const nextMap: Record<
          string,
          {
            marketPlan: string;
            ratingAverage: number;
            reviewCount: number;
            publicName: string;
            city: string;
            province: string;
            locationText: string;
          }
        > = {};
        snap.forEach((uDoc) => {
          const d = uDoc.data();
          const count = Number(d?.reviewCount || d?.totalReviews || 0);
          const avg =
            typeof d?.ratingAverage === 'number'
              ? d.ratingAverage
              : typeof d?.rating === 'number'
                ? d.rating
                : count > 0 && typeof d?.ratingSum === 'number'
                  ? Number((d.ratingSum / count).toFixed(1))
                  : 0;
          const candidateName =
            d?.storeName ||
            d?.fiscalSettings?.businessName ||
            d?.businessName ||
            d?.name ||
            d?.fullName ||
            '';
          const publicName =
            candidateName && !isEmailOrHandleLike(candidateName)
              ? candidateName.trim()
              : formatPublicUserName(d?.name || d?.fullName, 'Tienda Oficial Noon');
          const resolvedCity = String(
            d?.city || d?.salonAddress?.city || ''
          ).trim();
          const resolvedProvince = String(
            d?.province || d?.salonAddress?.province || ''
          ).trim();
          const resolvedLocationText = [
            resolvedCity,
            resolvedProvince,
            d?.neighborhood,
            d?.pickupAddress,
            typeof d?.address === 'string' ? d.address : '',
          ]
            .filter(Boolean)
            .join(' ');
          nextMap[uDoc.id] = {
            marketPlan: normalizeUnifiedPlanId(d),
            ratingAverage: avg,
            reviewCount: count,
            publicName,
            city: resolvedCity,
            province: resolvedProvince,
            locationText: resolvedLocationText,
          };
        });
        setSellerMetricsByUid(nextMap);
      },
      () => {}
    );
    return () => unsubUsers();
  }, []);

  const filteredProducts = products
    .map((p) => {
      const sId = (p as any).sellerId || p.vendorId || 'v1';
      const resolvedPublicStoreName =
        sellerMetricsByUid[sId]?.publicName ||
        formatPublicUserName(p.sellerName, 'Tienda Oficial Noon');
      return {
        ...p,
        sellerName: resolvedPublicStoreName,
      };
    })
    .filter((p) => {
      const sId = (p as any).sellerId || p.vendorId || 'v1';
      const sellerMeta = sellerMetricsByUid[sId];
      const matchesCategory = activeCategory === 'Todos' || p.category === activeCategory;
      const matchesType = typeFilter === 'Todos' || p.type === typeFilter;

      let matchesProvince = true;
      if (provinceFilter !== 'Todas') {
        const providerInfo = PROVIDERS_MOCK.find((prov) => prov.id === p.vendorId);
        if (sellerMeta?.locationText) {
          const normLoc = normalizeText(sellerMeta.locationText);
          const normProv = normalizeText(provinceFilter.split('(')[0].trim());
          matchesProvince =
            normLoc.includes(normProv) ||
            (provinceFilter.includes('CABA') &&
              (normLoc.includes('caba') || normLoc.includes('buenos aires')));
        } else if (providerInfo) {
          matchesProvince = providerInfo.province === provinceFilter;
        }
      }

      const normQuery = normalizeText(searchQuery);
      if (!normQuery) {
        return matchesCategory && matchesType && matchesProvince;
      }

      const haystack = normalizeText(
        [
          p.title,
          p.name,
          p.category,
          p.sellerName,
          sellerMeta?.publicName,
          sellerMeta?.locationText,
        ]
          .filter(Boolean)
          .join(' ')
      );
      const matchesSearch = haystack.includes(normQuery);
      return matchesCategory && matchesType && matchesProvince && matchesSearch;
    })
    .sort((a, b) => {
      const sellerIdA = (a as any).sellerId || a.vendorId || 'v1';
      const sellerIdB = (b as any).sellerId || b.vendorId || 'v1';
      const metricsA = sellerMetricsByUid[sellerIdA];
      const metricsB = sellerMetricsByUid[sellerIdB];

      const planRankA = getMarketPlanConfig(metricsA?.marketPlan).explorePriority;
      const planRankB = getMarketPlanConfig(metricsB?.marketPlan).explorePriority;
      if (planRankA !== planRankB) {
        return planRankB - planRankA;
      }

      const ratingA = metricsA?.ratingAverage ?? Number((a as any).rating || 0);
      const ratingB = metricsB?.ratingAverage ?? Number((b as any).rating || 0);
      if (ratingB !== ratingA) {
        return ratingB - ratingA;
      }

      const countA = metricsA?.reviewCount ?? 0;
      const countB = metricsB?.reviewCount ?? 0;
      return countB - countA;
    });

  const handleConfirmShipping = () => {
    if (!trackingId.trim() && shippingCarrier !== 'Envío Propio / Retiro en Local') {
      Alert.alert('Tracking ID Requerido', 'Ingresa el código de seguimiento del envío.');
      return;
    }

    const trackingCode = trackingId.trim() || 'ENVIO-LOCAL-' + Math.floor(Math.random() * 10000);

    setOrders((prev) =>
      prev.map((ord) => ({
        ...ord,
        status: 'ENVIADO',
        carrier: shippingCarrier,
        trackingCode,
      }))
    );

    setShippingModalVisible(false);
    setTrackingId('');

    Alert.alert(
      '🚚 ¡Envío Confirmado & Paquete Despachado!',
      `Modalidad: ${shippingCarrier}\nCódigo Tracking: ${trackingCode}\n\nEl comprador fue notificado y la orden se actualizó a "Enviado".`,
      [{ text: 'Entendido' }]
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <GlobalHeader title="Noon Market" />

      {/* Barra Superior de Noon Market (sin desbordes ni botones comprador en modo Vendedor) */}
      <View
        style={[
          styles.topMarketBar,
          { backgroundColor: colors.cardBackground, borderBottomColor: colors.border },
        ]}
      >
        <View style={{ flex: 1, minWidth: 0, marginRight: 10 }}>
          <Text
            style={[styles.topMarketTitle, { color: colors.textPrimary }]}
            numberOfLines={1}
          >
            Tienda de Insumos
          </Text>
          <Text
            style={[styles.topMarketSub, { color: colors.textSecondary }]}
            numberOfLines={1}
          >
            {isSeller
              ? 'Catálogo público de Noon Market'
              : 'Insumos para clientes y profesionales'}
          </Text>
        </View>

        <View style={styles.topActionsGroup}>
          {isSeller ? (
            <TouchableOpacity
              style={[styles.topPublishBtn, { backgroundColor: colors.primary }]}
              onPress={() => router.push('/add-product' as any)}
              activeOpacity={0.85}
            >
              <MaterialIcons name="add" size={16} color="#FFFFFF" style={{ marginRight: 3 }} />
              <Text style={styles.topPublishBtnText} numberOfLines={1}>
                Publicar Producto
              </Text>
            </TouchableOpacity>
          ) : (
            <>
              <TouchableOpacity
                style={[
                  styles.topPublishBtn,
                  {
                    backgroundColor: colors.primarySoft,
                    borderColor: colors.primary,
                    borderWidth: 1,
                  },
                ]}
                onPress={() => setPurchasesModalVisible(true)}
                activeOpacity={0.85}
              >
                <MaterialIcons
                  name="shopping-bag"
                  size={15}
                  color={colors.primary}
                  style={{ marginRight: 4 }}
                />
                <Text
                  style={[styles.topPublishBtnText, { color: colors.primary }]}
                  numberOfLines={1}
                >
                  Mis Compras
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.topPublishBtn, { backgroundColor: colors.success }]}
                onPress={() => router.push('/cart' as any)}
                activeOpacity={0.85}
              >
                <MaterialIcons
                  name="shopping-cart"
                  size={16}
                  color="#FFFFFF"
                  style={{ marginRight: 5 }}
                />
                <Text style={styles.topPublishBtnText} numberOfLines={1}>
                  Carrito
                </Text>
                {totalItems > 0 && (
                  <View style={styles.cartCountBadge}>
                    <Text style={[styles.cartCountBadgeText, { color: colors.success }]}>
                      {totalItems > 99 ? '99+' : totalItems}
                    </Text>
                  </View>
                )}
              </TouchableOpacity>
            </>
          )}
        </View>
      </View>



      {/* Barra de Búsqueda Única (sin botones incrustados adentro, con lupita interactiva y botón ✕) */}
      <UnifiedSearchBar
        value={searchQuery}
        onChangeText={setSearchQuery}
        placeholder="Buscar Insumos (Ej: Base Coat, Cabina)..."
      />

      {/* Fila 1 — Píldoras de Categorías (fondo sólido rosa #FF6B8B activo, blanco con borde gris suave inactivo) */}
      <View style={styles.categoriesWrapper}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.categoriesContainer}>
          {CATEGORIES.map((cat) => (
            <CategoryChip
              key={cat}
              label={cat}
              active={activeCategory === cat}
              onPress={() => setActiveCategory(cat)}
            />
          ))}
        </ScrollView>
      </View>

      {/* Fila 2 — Píldoras de Filtros Rápidos (🚚 Mayorista, 🏪 Minorista y 🇦🇷 Todo el país / Ubicación ▾) */}
      <View style={styles.filterBar}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterBarContainer}>
          <FilterChip
            label="🚚 Mayorista"
            active={typeFilter === 'Mayorista'}
            onPress={() => setTypeFilter(typeFilter === 'Mayorista' ? 'Todos' : 'Mayorista')}
          />

          <FilterChip
            label="🏪 Minorista"
            active={typeFilter === 'Minorista'}
            onPress={() => setTypeFilter(typeFilter === 'Minorista' ? 'Todos' : 'Minorista')}
            activeColor={colors.success}
            activeBgColor={colors.successSoft}
          />

          <FilterChip
            label={
              provinceFilter === 'Todas'
                ? '🇦🇷 Todo el país'
                : `📍 ${provinceFilter.split(' ')[0]}`
            }
            active={provinceFilter !== 'Todas'}
            onPress={() => setProvinceModalVisible(true)}
            showDropdownArrow
          />
        </ScrollView>
      </View>

      {/* Grid de Productos (100% en tiempo real desde Firestore para todos los roles) */}
      <FlatList
        style={{ flex: 1 }}
        data={filteredProducts}
        keyExtractor={(item) => item.id}
        numColumns={2}
        ListEmptyComponent={
          loadingProducts ? (
            <View style={{ paddingVertical: 48, alignItems: 'center' }}>
              <ActivityIndicator size="large" color={colors.primary} />
              <Text style={{ fontSize: 13, color: colors.textSecondary, marginTop: 10 }}>
                Cargando catálogo de Noon Market...
              </Text>
            </View>
          ) : (
            <UnifiedEmptySearchState
              searchQuery={searchQuery}
              isNearMeActive={false}
              activeLocationLabel={provinceFilter}
              onResetAllCountry={() => {
                setSearchQuery('');
                setActiveCategory('Todos');
                setTypeFilter('Todos');
                setProvinceFilter('Todas');
              }}
            />
          )
        }
        renderItem={({ item }) => (
          <ProductCard
            product={item}
            onAddToCart={(prod) => addToCart(prod, 1)}
            onPressProduct={(prodId) => router.push(`/product/${prodId}` as any)}
            onPressVendor={(vId) => router.push(`/store/${vId || item.sellerId || 'v1'}` as any)}
          />
        )}
        contentContainerStyle={styles.listContainer}
        showsVerticalScrollIndicator={false}
      />

      {/* MODAL 1: GESTIÓN DE ENVÍOS & LOGÍSTICA */}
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

            {/* Selector de Empresa de Logística */}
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

            {/* Input de Tracking ID / Detalles de Envío */}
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

            <TouchableOpacity
              style={styles.modalCloseBtn}
              onPress={() => setShippingModalVisible(false)}
            >
              <Text style={[styles.modalCloseText, { color: colors.textSecondary }]}>Cancelar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* MODAL 2: FILTRO PROVINCIAS */}
      <Modal visible={isProvinceModalVisible} transparent={true} animationType="slide">
        <View style={[styles.modalBg, { backgroundColor: colors.overlay }]}>
          <View style={[styles.modalContent, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
            <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>Filtrar por Provincia</Text>
            <ScrollView style={{ maxHeight: 300 }}>
              {PROVINCES.map((prov) => (
                <TouchableOpacity
                  key={prov}
                  style={[styles.modalOption, { borderBottomColor: colors.divider }]}
                  onPress={() => {
                    setProvinceFilter(prov);
                    setProvinceModalVisible(false);
                  }}
                >
                  <MaterialIcons
                    name={provinceFilter === prov ? 'radio-button-checked' : 'radio-button-unchecked'}
                    size={20}
                    color={provinceFilter === prov ? colors.success : colors.textSecondary}
                    style={{ marginRight: 12 }}
                  />
                  <Text
                    style={[
                      styles.modalOptionText,
                      { color: colors.textPrimary },
                      provinceFilter === prov && { color: colors.success, fontWeight: 'bold' },
                    ]}
                  >
                    {prov}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            <TouchableOpacity style={styles.modalCloseBtn} onPress={() => setProvinceModalVisible(false)}>
              <Text style={[styles.modalCloseText, { color: colors.textSecondary }]}>Cerrar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* MODAL 3: MIS COMPRAS EN NOON MARKET */}
      <Modal
        visible={isPurchasesModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setPurchasesModalVisible(false)}
      >
        <View style={[styles.modalBg, { backgroundColor: colors.overlay }]}>
          <View
            style={[
              styles.modalContent,
              {
                backgroundColor: colors.cardBackground,
                borderColor: colors.border,
                maxHeight: '85%',
              },
            ]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <MaterialIcons name="shopping-bag" size={24} color={colors.primary} />
                <Text style={[styles.modalTitle, { color: colors.textPrimary, marginBottom: 0 }]}>
                  Mis Compras en Noon Market
                </Text>
              </View>
              <TouchableOpacity onPress={() => setPurchasesModalVisible(false)}>
                <MaterialIcons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                paddingVertical: 10,
                paddingHorizontal: 12,
                borderRadius: 12,
                backgroundColor: '#F0FDF4',
                borderWidth: 1,
                borderColor: '#86EFAC',
                marginBottom: 12,
              }}
              onPress={() => {
                setPurchasesModalVisible(false);
                router.push({
                  pathname: '/(tabs)/profile',
                  params: { section: 'refunds' },
                } as any);
              }}
              activeOpacity={0.85}
            >
              <MaterialIcons name="currency-exchange" size={18} color="#15803D" />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 12, fontWeight: '800', color: '#15803D' }}>
                  Ver Mis Reembolsos (Mercado Pago)
                </Text>
                <Text style={{ fontSize: 10, color: '#166534' }}>
                  Devoluciones al 100% acreditadas y comprobantes en tiempo real
                </Text>
              </View>
              <MaterialIcons name="chevron-right" size={20} color="#15803D" />
            </TouchableOpacity>

            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 12, paddingBottom: 12 }}>
              {loadingBuyerOrders ? (
                <View style={{ paddingVertical: 24, alignItems: 'center' }}>
                  <ActivityIndicator size="small" color={colors.primary} />
                  <Text style={{ fontSize: 12, color: colors.textSecondary, marginTop: 8 }}>
                    Cargando tus órdenes...
                  </Text>
                </View>
              ) : buyerOrders.length === 0 ? (
                <View style={{ paddingVertical: 28, alignItems: 'center' }}>
                  <MaterialIcons name="local-mall" size={36} color={colors.textSecondary} style={{ marginBottom: 8 }} />
                  <Text style={{ fontSize: 14, fontWeight: 'bold', color: colors.textPrimary }}>
                    Sin compras registradas
                  </Text>
                  <Text style={{ fontSize: 12, color: colors.textSecondary, textAlign: 'center', marginTop: 4 }}>
                    Aún no realizaste compras de productos o insumos en Noon Market.
                  </Text>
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
                  const storeTitle =
                    sellerMetricsByUid[order.sellerId]?.publicName ||
                    formatPublicUserName(
                      order.storeName || order.sellerName,
                      'Tienda Oficial Noon'
                    );
                  const resolvedCarrier = order.shippingCarrier || order.carrier || '';
                  const resolvedShippingCode = order.shippingCode || order.trackingCode || '';
                  const isCodeCopied = copiedOrderCodeId === order.id;

                  return (
                    <View
                      key={order.id}
                      style={{
                        borderRadius: 14,
                        padding: 14,
                        borderWidth: 1,
                        backgroundColor: colors.background,
                        borderColor: isRefunded
                          ? '#86EFAC'
                          : isDelivered
                            ? colors.success
                            : isReadyForPickup
                              ? '#5EEAD4'
                              : isShipped
                                ? '#F59E0B'
                                : colors.border,
                      }}
                    >
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <Text style={{ fontSize: 14, fontWeight: 'bold', color: colors.textPrimary, flex: 1 }}>
                          Orden #{shortOrderId} • {storeTitle}
                        </Text>
                        <View style={{ backgroundColor: statusBg, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 }}>
                          <Text style={{ fontSize: 10, fontWeight: 'bold', color: statusColor }}>
                            {statusLabel}
                          </Text>
                        </View>
                      </View>

                      {/* Badge de reembolso 100% acreditado en Mercado Pago */}
                      {isRefunded && (
                        <TouchableOpacity
                          style={{
                            marginTop: 8,
                            paddingVertical: 8,
                            paddingHorizontal: 10,
                            borderRadius: 8,
                            backgroundColor: '#DCFCE7',
                            borderWidth: 1,
                            borderColor: '#86EFAC',
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 6,
                          }}
                          onPress={() => {
                            setPurchasesModalVisible(false);
                            router.push({
                              pathname: '/(tabs)/profile',
                              params: { section: 'refunds' },
                            } as any);
                          }}
                          activeOpacity={0.85}
                        >
                          <MaterialIcons name="verified" size={16} color="#15803D" />
                          <View style={{ flex: 1 }}>
                            <Text style={{ fontSize: 11, fontWeight: '800', color: '#15803D' }}>
                              Reembolso 100% acreditado en Mercado Pago (+$
                              {Number(order.refundedAmount || totalOrderAmount).toLocaleString('es-AR')} ARS)
                            </Text>
                            <Text style={{ fontSize: 10, color: '#166534' }}>
                              Comprobante MP: {formatShortReceiptCode(order.refundId || order.mpPaymentId, shortOrderId)} • Ver en Mis Reembolsos →
                            </Text>
                          </View>
                        </TouchableOpacity>
                      )}

                      {isReadyForPickup && (
                        <View
                          style={{
                            marginTop: 8,
                            paddingVertical: 7,
                            paddingHorizontal: 10,
                            borderRadius: 8,
                            backgroundColor: '#CCFBF1',
                            borderWidth: 1,
                            borderColor: '#5EEAD4',
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 6,
                          }}
                        >
                          <MaterialIcons name="storefront" size={15} color="#0F766E" />
                          <Text style={{ fontSize: 11, fontWeight: 'bold', color: '#0F766E', flex: 1 }}>
                            ¡Tu pedido está listo para retirar en tienda!
                          </Text>
                        </View>
                      )}

                      {/* Badge de estado sincronizado en tiempo real para PAID */}
                      {isPaidOrPending && (
                        <View
                          style={{
                            marginTop: 8,
                            paddingVertical: 7,
                            paddingHorizontal: 10,
                            borderRadius: 8,
                            backgroundColor: colors.primarySoft,
                            borderWidth: 1,
                            borderColor: colors.primary,
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 6,
                          }}
                        >
                          <MaterialIcons name="inventory-2" size={15} color={colors.primary} />
                          <Text style={{ fontSize: 11, fontWeight: 'bold', color: colors.primary, flex: 1 }}>
                            Pago confirmado — El vendedor está preparando tu pedido
                          </Text>
                        </View>
                      )}

                      {/* Tarjeta de Transporte + Código de Seguimiento + Botón Copiar cuando status === 'SHIPPED' */}
                      {(isShipped || Boolean(resolvedShippingCode) || Boolean(resolvedCarrier)) && (
                        <View
                          style={{
                            marginTop: 8,
                            padding: 10,
                            borderRadius: 10,
                            backgroundColor: colors.cardBackground,
                            borderWidth: 1,
                            borderColor: isShipped ? '#F59E0B' : colors.border,
                            gap: 6,
                          }}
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

                      <View style={{ marginTop: 8, gap: 2 }}>
                        {orderItemsList.length > 0 ? (
                          orderItemsList.map((it: any, idx: number) => (
                            <Text key={idx} style={{ fontSize: 12, color: colors.textSecondary }}>
                              • {it.quantity || 1}x {it.title || it.name || 'Producto'} ($
                              {Number(it.subtotal || (it.price || 0) * (it.quantity || 1)).toLocaleString('es-AR')})
                            </Text>
                          ))
                        ) : (
                          <Text style={{ fontSize: 12, color: colors.textSecondary }}>
                            • {order.itemTitle || 'Compra Noon Market'}
                          </Text>
                        )}
                      </View>

                      {order.pickupAddress ? (
                        <Text style={{ fontSize: 11, color: colors.textSecondary, marginTop: 4 }}>
                          📍 Retiro / Despacho: {order.pickupAddress}
                        </Text>
                      ) : null}

                      <Text style={{ fontSize: 13, fontWeight: 'bold', color: colors.textPrimary, marginTop: 6 }}>
                        Total Pagado: ${totalOrderAmount.toLocaleString('es-AR')}
                      </Text>

                      <View style={{ gap: 8, marginTop: 10 }}>
                        {(isShipped || isReadyForPickup) && !isRefunded && (
                          <TouchableOpacity
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              justifyContent: 'center',
                              backgroundColor: colors.primary,
                              paddingVertical: 11,
                              borderRadius: 10,
                            }}
                            onPress={() => handleConfirmOrderReceived(order)}
                          >
                            <MaterialIcons name="done-all" size={16} color="#FFFFFF" style={{ marginRight: 6 }} />
                            <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: 'bold' }}>
                              Ya recibí mi compra
                            </Text>
                          </TouchableOpacity>
                        )}

                        <TouchableOpacity
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'center',
                            backgroundColor: '#25D366',
                            paddingVertical: 10,
                            borderRadius: 10,
                          }}
                          onPress={() => handleContactSellerWhatsApp(order)}
                        >
                          <MaterialIcons name="chat" size={16} color="#FFFFFF" style={{ marginRight: 6 }} />
                          <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: 'bold' }}>
                            Contactar Vendedor por WhatsApp
                          </Text>
                        </TouchableOpacity>

                        {isPaidOrPending && (
                          <TouchableOpacity
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              justifyContent: 'center',
                              backgroundColor: colors.primarySoft,
                              borderColor: colors.primary,
                              borderWidth: 1,
                              paddingVertical: 10,
                              borderRadius: 10,
                            }}
                            onPress={() => handleConfirmOrderReceived(order)}
                          >
                            <MaterialIcons name="done-all" size={16} color={colors.primary} style={{ marginRight: 6 }} />
                            <Text style={{ color: colors.primary, fontSize: 12, fontWeight: 'bold' }}>
                              Ya recibí mi compra
                            </Text>
                          </TouchableOpacity>
                        )}

                        {isDelivered && !order.reviewed && !order.isReviewed && (
                          <TouchableOpacity
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              justifyContent: 'center',
                              backgroundColor: '#FEF3C7',
                              borderColor: '#F59E0B',
                              borderWidth: 1.5,
                              paddingVertical: 11,
                              borderRadius: 10,
                            }}
                            onPress={() => {
                              setOrderToReview(order);
                              setStoreReviewRating(5);
                              setStoreReviewComment('');
                              setStoreReviewPhotoUri(null);
                            }}
                          >
                            <MaterialIcons name="star" size={18} color="#D97706" style={{ marginRight: 6 }} />
                            <Text style={{ color: '#B45309', fontSize: 13, fontWeight: 'bold' }}>
                              ★ Calificar Tienda y Dejar Opinión
                            </Text>
                          </TouchableOpacity>
                        )}

                        {isDelivered && (order.reviewed || order.isReviewed) && (
                          <View
                            style={{
                              padding: 8,
                              borderRadius: 8,
                              backgroundColor: colors.cardBackground,
                              borderWidth: 1,
                              borderColor: colors.border,
                              flexDirection: 'row',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                            }}
                          >
                            <Text style={{ fontSize: 11, fontWeight: 'bold', color: colors.success }}>
                              ✓ Compra Calificada
                            </Text>
                            <View style={{ flexDirection: 'row', gap: 2 }}>
                              {[1, 2, 3, 4, 5].map((s) => (
                                <MaterialIcons
                                  key={s}
                                  name={s <= (order.reviewRating || 5) ? 'star' : 'star-border'}
                                  size={14}
                                  color="#FFB800"
                                />
                              ))}
                            </View>
                          </View>
                        )}
                      </View>
                    </View>
                  );
                })
              )}
            </ScrollView>

            <TouchableOpacity style={styles.modalCloseBtn} onPress={() => setPurchasesModalVisible(false)}>
              <Text style={[styles.modalCloseText, { color: colors.textSecondary }]}>Cerrar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* MODAL 4: CALIFICAR TIENDA OFICIAL */}
      <Modal
        visible={Boolean(orderToReview)}
        transparent
        animationType="slide"
        onRequestClose={() => setOrderToReview(null)}
      >
        <View style={[styles.modalBg, { backgroundColor: colors.overlay }]}>
          <View style={[styles.modalContent, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <Text style={[styles.modalTitle, { color: colors.textPrimary, marginBottom: 0 }]}>
                Calificar Tienda Oficial
              </Text>
              <TouchableOpacity onPress={() => setOrderToReview(null)}>
                <MaterialIcons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <Text style={[styles.modalSubTitle, { color: colors.textSecondary }]}>
              Orden #{String(orderToReview?.id || '').slice(0, 6).toUpperCase()} •{' '}
              {orderToReview?.storeName || orderToReview?.sellerName || 'Tienda Oficial'}
            </Text>

            <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 10, marginVertical: 12 }}>
              {[1, 2, 3, 4, 5].map((star) => (
                <TouchableOpacity key={star} onPress={() => setStoreReviewRating(star)}>
                  <MaterialIcons
                    name={star <= storeReviewRating ? 'star' : 'star-border'}
                    size={36}
                    color={star <= storeReviewRating ? '#FFB800' : colors.textSecondary}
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

            {/* Botón opcional: 📷 Agregar foto del trabajo / producto */}
            <View style={{ marginBottom: 14 }}>
              <TouchableOpacity
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: colors.primarySoft,
                  borderColor: colors.primary,
                  borderWidth: 1,
                  borderRadius: 10,
                  paddingVertical: 10,
                  paddingHorizontal: 14,
                }}
                onPress={async () => {
                  const uri = await pickReviewImageAsync();
                  if (uri) setStoreReviewPhotoUri(uri);
                }}
              >
                <Text style={{ color: colors.primary, fontWeight: 'bold', fontSize: 13 }}>
                  {storeReviewPhotoUri
                    ? '📷 Cambiar foto del trabajo / producto'
                    : '📷 Agregar foto del trabajo / producto'}
                </Text>
              </TouchableOpacity>

              {storeReviewPhotoUri && (
                <View
                  style={{
                    marginTop: 10,
                    flexDirection: 'row',
                    alignItems: 'center',
                    backgroundColor: colors.background,
                    borderColor: colors.border,
                    borderWidth: 1,
                    borderRadius: 10,
                    padding: 8,
                    gap: 10,
                  }}
                >
                  <Image
                    source={{ uri: storeReviewPhotoUri }}
                    style={{ width: 54, height: 54, borderRadius: 8 }}
                  />
                  <Text
                    style={{
                      flex: 1,
                      fontSize: 12,
                      fontWeight: 'bold',
                      color: colors.textPrimary,
                    }}
                  >
                    Foto del producto lista para publicar ✓
                  </Text>
                  <TouchableOpacity
                    onPress={() => setStoreReviewPhotoUri(null)}
                    style={{ padding: 4 }}
                  >
                    <MaterialIcons name="delete-outline" size={20} color="#EF4444" />
                  </TouchableOpacity>
                </View>
              )}
            </View>

            <TouchableOpacity
              style={[
                styles.confirmShippingBtn,
                { backgroundColor: colors.primary },
                submittingStoreReview && { opacity: 0.6 },
              ]}
              onPress={handleSubmitStoreReview}
              disabled={submittingStoreReview}
            >
              {submittingStoreReview ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.confirmShippingText}>Publicar Calificación</Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity style={styles.modalCloseBtn} onPress={() => setOrderToReview(null)}>
              <Text style={[styles.modalCloseText, { color: colors.textSecondary }]}>Cancelar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  topMarketBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: 1,
  },
  topActionsGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  topMarketTitle: { fontSize: 17, fontWeight: 'bold' },
  topMarketSub: { fontSize: 11, marginTop: 1 },
  topPublishBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 10,
    flexShrink: 0,
  },
  topPublishBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: 'bold',
  },

  wholesaleHeader: {
    marginHorizontal: 16,
    marginTop: 12,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
  },
  wholesaleTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    marginBottom: 10,
  },
  wholesaleMetricsRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 12,
  },
  wholesaleMetricCard: {
    flex: 1,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  wholesaleMetricLabel: {
    fontSize: 11,
    marginBottom: 4,
  },
  wholesaleMetricValue: {
    fontSize: 18,
    fontWeight: '900',
    fontFamily: 'monospace',
  },
  shippingActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 12,
  },
  shippingActionBtnText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 13,
  },

  ordersCard: {
    marginHorizontal: 16,
    marginTop: 12,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
  },
  ordersCardTitle: {
    fontSize: 14,
    fontWeight: 'bold',
  },
  orderStatusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  orderStatusText: {
    fontSize: 10,
    fontWeight: '800',
  },
  ordersCardSub: {
    fontSize: 13,
    marginBottom: 4,
  },
  trackingText: {
    fontSize: 12,
    marginTop: 2,
  },

  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginTop: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  searchIcon: { marginRight: 10 },
  searchInput: { flex: 1, fontSize: 14 },
  categoriesWrapper: { marginTop: 12 },
  categoriesContainer: { paddingHorizontal: 16, gap: 8, paddingRight: 24 },
  categoryPill: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  categoryText: { fontSize: 13 },
  filterBar: { marginTop: 10 },
  filterBarContainer: { paddingHorizontal: 16, gap: 8, paddingRight: 24 },
  proFilterBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
  },
  listContainer: { paddingHorizontal: 10, paddingTop: 12, paddingBottom: 100 },
  productCard: {
    flex: 1,
    margin: 6,
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    overflow: 'hidden',
  },
  imageContainer: {
    position: 'relative',
    width: '100%',
    height: 120,
    borderRadius: 10,
    overflow: 'hidden',
    marginBottom: 8,
  },
  productImage: { width: '100%', height: '100%' },
  typeTag: {
    position: 'absolute',
    top: 6,
    right: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  typeTagText: { color: '#FFFFFF', fontSize: 10, fontWeight: 'bold' },
  productName: { fontSize: 13, fontWeight: 'bold', marginBottom: 2, height: 34 },
  vendorName: { fontSize: 11, marginBottom: 4 },
  escrowBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    marginBottom: 6,
    alignSelf: 'flex-start',
  },
  escrowBadgeText: { fontSize: 9, fontWeight: 'bold' },
  price: { fontSize: 16, fontWeight: 'bold', marginBottom: 8 },
  buyButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: 8,
  },
  buyButtonText: { color: '#FFFFFF', fontSize: 13, fontWeight: 'bold' },
  fab: {
    position: 'absolute',
    bottom: 24,
    right: 20,
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
  },
  fabBadge: {
    position: 'absolute',
    top: -2,
    right: -2,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  fabBadgeText: { color: '#FFFFFF', fontSize: 11, fontWeight: 'bold' },
  cartCountBadge: {
    marginLeft: 6,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 5,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cartCountBadgeText: {
    fontSize: 11,
    fontWeight: '900',
  },

  /* Modales */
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
  modalOption: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, borderBottomWidth: 1 },
  modalOptionText: { fontSize: 15 },
});
