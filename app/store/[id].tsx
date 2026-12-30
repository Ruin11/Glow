import { MaterialCommunityIcons, MaterialIcons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Linking,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { GlobalHeader } from '../../components/GlobalHeader';
import { ProductCard } from '../../components/ProductCard';
import { auth, db } from '../../config/firebase';
import { useAuth } from '../../context/AuthContext';
import { useCart } from '../../context/CartContext';
import { useRole } from '../../context/RoleContext';
import { useTheme } from '../../context/ThemeContext';
import {
  pickReviewImageAsync,
  recalculateAndSaveUserRating,
  uploadReviewPhotoToStorage,
} from '../../services/reviewService';
import { notifyNewReviewInApp } from '../../services/notificationService';
import { handleSafeClose } from '../../utils/navigation';
import {
  formatPublicUserName,
  normalizeInstagramHandle,
} from '../../utils/privacy';
import { resolveItemImageUrl } from '../../services/mediaUploadService';

const DEFAULT_STORE_LOGO =
  'https://images.unsplash.com/photo-1582245999557-41400bcfa434?q=80&w=400&auto=format&fit=crop';

interface StoreReviewItem {
  id: string;
  orderId?: string;
  buyerName: string;
  productTitle: string;
  rating: number;
  comment: string;
  date: string;
  photoUrl?: string | null;
  sellerReply?: string;
  createdAtMs?: number;
}

export default function StorefrontScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { addToCart, totalItems, totalAmount } = useCart();
  const { colors } = useTheme();
  const { activeMode } = useRole();
  const { user, userData } = useAuth();

  const sellerId = (id as string) || 'v1';

  const [storeInfo, setStoreInfo] = useState({
    storeName: 'Tienda Oficial Noon Market',
    logo: DEFAULT_STORE_LOGO,
    pickupAddress: 'Av. Cabildo 2400, CABA (Retiro y envíos a todo el país)',
    storeHours: 'Lunes a Viernes de 09:00 a 18:00 hs • Sábados 09:00 a 13:00 hs',
    storeDescription:
      'Distribuidora oficial de insumos profesionales para estética, manicuría, peluquería y equipamiento de gabinete.',
    cuit: '',
    taxCondition: 'Responsable Inscripto',
    verified: true,
    instagramHandle: '',
  });

  const [storeProducts, setStoreProducts] = useState<any[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [reviews, setReviews] = useState<StoreReviewItem[]>([]);

  // Modal para dejar reseña de comprador sobre productos/atención de venta
  const [isReviewModalVisible, setReviewModalVisible] = useState(false);
  const [newRating, setNewRating] = useState(5);
  const [newComment, setNewComment] = useState('');
  const [newProductTitle, setNewProductTitle] = useState('');
  const [newReviewPhotoUri, setNewReviewPhotoUri] = useState<string | null>(null);
  const [isSubmittingReview, setIsSubmittingReview] = useState(false);
  const [expandedReviewPhotoUrl, setExpandedReviewPhotoUrl] = useState<string | null>(null);

  // Modal de respuesta del vendedor (si el usuario logueado es el dueño de la tienda en modo seller)
  const [replyingReviewId, setReplyingReviewId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');

  const currentUid = auth.currentUser?.uid || user?.uid;
  const isStoreOwner =
    activeMode === 'seller' &&
    Boolean(currentUid) &&
    currentUid === sellerId &&
    (userData?.isSeller === true || userData?.role === 'seller' || userData?.role === 'MARKET');

  const handleGoBack = () => {
    handleSafeClose(router, '/(tabs)/market');
  };

  const handleCloseStoreReviewModal = () => {
    handleSafeClose(router, '/(tabs)/market', () => {
      setIsSubmittingReview(false);
      setNewComment('');
      setNewProductTitle('');
      setReviewModalVisible(false);
    });
  };

  // 1. Cargar datos comerciales de la tienda desde users/{sellerId}
  useEffect(() => {
    if (!sellerId) return;
    let isMounted = true;

    const loadSellerProfile = async () => {
      try {
        const userSnap = await getDoc(doc(db, 'users', sellerId));
        if (userSnap.exists() && isMounted) {
          const data = userSnap.data();
          setStoreInfo({
            storeName: formatPublicUserName(
              data.storeName ||
              data.fiscalSettings?.businessName ||
              data.businessName ||
              data.name ||
              data.fullName,
              'Tienda Oficial Noon Market'
            ),
            logo: data.photoURL || data.profileImage || DEFAULT_STORE_LOGO,
            pickupAddress:
              data.pickupAddress ||
              data.fiscalSettings?.address ||
              data.address ||
              'Punto de retiro y despacho a coordinar con el vendedor',
            storeHours:
              data.storeHours ||
              'Lunes a Viernes de 09:00 a 18:00 hs • Sábados de 09:00 a 13:00 hs',
            storeDescription:
              data.storeDescription ||
              'Tienda verificada de insumos y equipamiento profesional en Noon Market.',
            cuit: data.fiscalSettings?.cuit || data.cuit || '',
            taxCondition:
              data.fiscalSettings?.taxCondition || data.taxCondition || 'Monotributo',
            verified: true,
            instagramHandle: normalizeInstagramHandle(
              data.instagramHandle || data.instagram || ''
            ),
          });
        }
      } catch (err) {
        console.warn('Error al cargar perfil de la tienda:', err);
      }
    };

    loadSellerProfile();
    return () => {
      isMounted = false;
    };
  }, [sellerId]);

  // 2. Escuchar productos activos (isActive === true) publicados por este sellerId
  useEffect(() => {
    setLoadingProducts(true);
    const q = query(collection(db, 'products'), where('sellerId', '==', sellerId));

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const list: any[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data();
          const isActive = data.isActive !== false && !data.paused;
          if (!isActive) return;

          const resolvedImg = resolveItemImageUrl(data) || '';
          const cleanPrice =
            typeof data.price === 'number'
              ? data.price
              : Number(String(data.price ?? '0').replace(/\./g, '').replace(',', '.')) || 0;

          list.push({
            id: docSnap.id,
            title: data.title || data.name || 'Producto Noon Market',
            name: data.title || data.name || 'Producto Noon Market',
            description: data.description || '',
            price: cleanPrice,
            stock: Number(data.stock) || 1,
            category: data.category || 'General',
            type: data.type === 'Mayorista' ? 'Mayorista' : 'Minorista',
            vendorId: data.sellerId || sellerId,
            sellerId: data.sellerId || sellerId,
            sellerName: data.sellerName || storeInfo.storeName,
            sellerPhone: data.sellerPhone || '',
            imageUrl: resolvedImg,
            image: resolvedImg,
            images:
              Array.isArray(data.images) && data.images.filter(Boolean).length > 0
                ? data.images.filter(Boolean)
                : resolvedImg
                  ? [resolvedImg]
                  : [],
            isActive: true,
          });
        });

        // Actualizar nombre de tienda si algún producto tiene sellerName y el doc de usuario no tenía storeName personalizado
        if (list.length > 0 && list[0].sellerName) {
          setStoreInfo((prev) => ({
            ...prev,
            storeName:
              prev.storeName === 'Tienda Oficial Noon Market'
                ? list[0].sellerName
                : prev.storeName,
          }));
        }

        setStoreProducts(list);
        setLoadingProducts(false);
      },
      (err) => {
        console.warn('Error al escuchar catálogo de la tienda:', err);
        setLoadingProducts(false);
      }
    );

    return () => unsubscribe();
  }, [sellerId]);

  // 3. Escuchar reseñas reales de compradores sobre la tienda en Firestore (`reviews`)
  useEffect(() => {
    if (!sellerId) return;
    let mapByTarget: Record<string, StoreReviewItem> = {};
    let mapBySeller: Record<string, StoreReviewItem> = {};
    let mapByPro: Record<string, StoreReviewItem> = {};

    const parseDoc = (docSnap: any): StoreReviewItem => {
      const data = docSnap.data();
      const createdAtMs =
        data.createdAt?.toMillis?.() ||
        (data.createdAt?.seconds ? data.createdAt.seconds * 1000 : 0);
      const refOrder = data.orderOrBookingId || data.orderId || undefined;
      return {
        id: docSnap.id,
        orderId: refOrder,
        buyerName: formatPublicUserName(
          data.authorName || data.buyerName || data.clientName,
          'Comprador Noon'
        ),
        productTitle:
          data.productName ||
          data.serviceTitle ||
          (refOrder
            ? `Orden #${String(refOrder).slice(0, 6).toUpperCase()}`
            : storeProducts[0]?.title || 'Compra en Tienda Oficial'),
        rating: Number(data.rating) || 5,
        comment: data.comment || '',
        date: data.createdAt?.toDate
          ? data.createdAt.toDate().toLocaleDateString('es-AR')
          : 'Reciente',
        photoUrl: data.photoUrl || data.imageUrl || null,
        sellerReply: data.sellerReply || data.proReply?.text || undefined,
        createdAtMs,
      };
    };

    const isMarketReview = (data: any) =>
      !data.type || data.type === 'market' || data.type === 'store';

    const syncMerged = () => {
      const mergedMap: Record<string, StoreReviewItem> = {
        ...mapByPro,
        ...mapBySeller,
        ...mapByTarget,
      };
      const list = Object.values(mergedMap).sort(
        (a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)
      );
      setReviews(list);
    };

    const qTarget = query(
      collection(db, 'reviews'),
      where('targetId', '==', sellerId)
    );
    const qSeller = query(
      collection(db, 'reviews'),
      where('sellerId', '==', sellerId)
    );
    const qPro = query(
      collection(db, 'reviews'),
      where('professionalId', '==', sellerId)
    );

    const unsubTarget = onSnapshot(
      qTarget,
      (snap) => {
        const next: Record<string, StoreReviewItem> = {};
        snap.forEach((d) => {
          if (!isMarketReview(d.data())) return;
          next[d.id] = parseDoc(d);
        });
        mapByTarget = next;
        syncMerged();
      },
      () => { }
    );

    const unsubSeller = onSnapshot(
      qSeller,
      (snap) => {
        const next: Record<string, StoreReviewItem> = {};
        snap.forEach((d) => {
          if (!isMarketReview(d.data())) return;
          next[d.id] = parseDoc(d);
        });
        mapBySeller = next;
        syncMerged();
      },
      () => { }
    );

    const unsubPro = onSnapshot(
      qPro,
      (snap) => {
        const next: Record<string, StoreReviewItem> = {};
        snap.forEach((d) => {
          if (!isMarketReview(d.data())) return;
          next[d.id] = parseDoc(d);
        });
        mapByPro = next;
        syncMerged();
      },
      () => { }
    );

    return () => {
      unsubTarget();
      unsubSeller();
      unsubPro();
    };
  }, [sellerId, storeProducts.length]);

  // Escuchar órdenes entregadas sin calificar del comprador actual en esta tienda (`status === 'DELIVERED'` y `!reviewed && !isReviewed`)
  const [eligibleOrderToReview, setEligibleOrderToReview] = useState<any | null>(null);

  useEffect(() => {
    if (!auth.currentUser?.uid || !sellerId) {
      setEligibleOrderToReview(null);
      return;
    }

    const qOrders = query(
      collection(db, 'orders'),
      where('buyerId', '==', auth.currentUser.uid)
    );
    const unsub = onSnapshot(
      qOrders,
      (snap) => {
        let candidate: any | null = null;
        snap.forEach((docSnap) => {
          const d = docSnap.data();
          if (
            d.sellerId === sellerId &&
            String(d.status || '').toUpperCase() === 'DELIVERED' &&
            !d.reviewed &&
            !d.isReviewed
          ) {
            candidate = { id: docSnap.id, ...d };
          }
        });
        setEligibleOrderToReview(candidate);
      },
      (error) => {
        console.warn('Listener orders:', error?.code || error);
      }
    );

    return () => unsub();
  }, [currentUid, sellerId]);

  const averageRating =
    reviews.length > 0
      ? (reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length).toFixed(1)
      : '5.0';

  const handleSubmitBuyerReview = async () => {
    if (!newComment.trim()) {
      Alert.alert('Comentario Requerido', 'Escribe tu opinión sobre el producto o la atención de la tienda.');
      return;
    }

    try {
      setIsSubmittingReview(true);
      const buyerName =
        userData?.name ||
        userData?.fullName ||
        auth.currentUser?.displayName ||
        'Cliente Noon';
      const targetProdTitle =
        newProductTitle.trim() ||
        eligibleOrderToReview?.itemTitle ||
        storeProducts[0]?.title ||
        'Compra en Tienda Oficial';

      const refId = eligibleOrderToReview?.id || `rev_${Date.now()}`;
      const uploadedPhotoUrl = newReviewPhotoUri
        ? await uploadReviewPhotoToStorage(newReviewPhotoUri, sellerId, refId)
        : null;

      const reviewRef = await addDoc(collection(db, 'reviews'), {
        targetId: sellerId,
        authorId: currentUid || 'buyer_guest',
        authorName: buyerName,
        rating: Number(newRating),
        comment: newComment.trim(),
        type: 'market',
        orderOrBookingId: eligibleOrderToReview?.id || '',
        orderId: eligibleOrderToReview?.id || null,
        photoUrl: uploadedPhotoUrl || null,
        sellerId,
        professionalId: sellerId,
        clientId: currentUid || 'buyer_guest',
        buyerId: currentUid || 'buyer_guest',
        buyerName,
        clientName: buyerName,
        productName: targetProdTitle,
        serviceTitle: targetProdTitle,
        sellerReply: null,
        createdAt: serverTimestamp(),
      });

      if (eligibleOrderToReview?.id) {
        await updateDoc(doc(db, 'orders', eligibleOrderToReview.id), {
          reviewed: true,
          isReviewed: true,
          reviewRating: Number(newRating),
          reviewComment: newComment.trim(),
          ...(uploadedPhotoUrl ? { reviewPhotoUrl: uploadedPhotoUrl } : {}),
          reviewedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch(() => { });
      }

      recalculateAndSaveUserRating(sellerId, Number(newRating)).catch(() => {});
      const firstProdId = String(
        eligibleOrderToReview?.items?.[0]?.productId ||
          eligibleOrderToReview?.items?.[0]?.id ||
          storeProducts[0]?.id ||
          ''
      ).trim();
      await notifyNewReviewInApp({
        recipientId: sellerId,
        senderId: currentUid || undefined,
        clientName: buyerName,
        rating: Number(newRating),
        comment: newComment.trim(),
        source: 'market',
        reviewId: reviewRef.id,
        orderId: eligibleOrderToReview?.id || undefined,
        productId: firstProdId || undefined,
        itemTitle: targetProdTitle,
      }).catch(() => {});

      setNewComment('');
      setNewProductTitle('');
      setNewReviewPhotoUri(null);
      setReviewModalVisible(false);
      Alert.alert('✨ ¡Gracias por tu reseña!', 'Tu calificación fue publicada en la vidriera de la tienda.');
    } catch (error: any) {
      Alert.alert('Error', error?.message || 'No se pudo publicar la reseña.');
    } finally {
      setIsSubmittingReview(false);
    }
  };

  const handleSaveSellerReply = async (reviewId: string) => {
    if (!replyText.trim()) return;
    try {
      await updateDoc(doc(db, 'reviews', reviewId), {
        sellerReply: replyText.trim(),
        sellerReplyAt: serverTimestamp(),
      });
      setReplyingReviewId(null);
      setReplyText('');
    } catch (error: any) {
      Alert.alert('Error', 'No se pudo guardar la respuesta.');
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <GlobalHeader title="Tienda Oficial" showBack onBackPress={handleGoBack} />

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* 1. HEADER COMERCIAL EXCLUSIVO DE TIENDA (SIN SERVICIOS NI STAFF DE SALÓN) */}
        <View style={[styles.storeHeaderCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
          <View style={styles.headerTopRow}>
            <Image source={{ uri: storeInfo.logo }} style={[styles.logo, { borderColor: colors.primary }]} />

            <View style={styles.headerInfo}>
              <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                <Text style={[styles.storeName, { color: colors.textPrimary }]}>
                  {storeInfo.storeName}
                </Text>
              </View>

              <View style={[styles.verifiedBadge, { backgroundColor: colors.successSoft, borderColor: colors.success }]}>
                <MaterialIcons name="verified" size={14} color={colors.success} style={{ marginRight: 4 }} />
                <Text style={[styles.verifiedBadgeText, { color: colors.success }]}>
                  Tienda Oficial Verificada ✓
                </Text>
              </View>

              {/* Puntuación promedio de ventas */}
              <View style={styles.ratingRow}>
                <MaterialIcons name="star" size={18} color="#FFB800" />
                <Text style={[styles.ratingValue, { color: colors.textPrimary }]}>
                  ★ {averageRating}
                </Text>
                <Text style={[styles.ratingCount, { color: colors.textSecondary }]}>
                  ({reviews.length} {reviews.length === 1 ? 'calificación de venta' : 'calificaciones de ventas'})
                </Text>
              </View>
            </View>
          </View>

          {storeInfo.storeDescription ? (
            <Text style={[styles.storeDescription, { color: colors.textSecondary }]}>
              {storeInfo.storeDescription}
            </Text>
          ) : null}

          {/* Botón / Chip Elegante de Instagram Comercial */}
          {Boolean(storeInfo.instagramHandle) && (
            <TouchableOpacity
              style={{
                marginTop: 12,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: colors.primarySoft,
                borderColor: colors.primary,
                borderWidth: 1,
                borderRadius: 12,
                paddingVertical: 10,
                paddingHorizontal: 14,
                gap: 8,
              }}
              activeOpacity={0.85}
              onPress={() => {
                const handle = normalizeInstagramHandle(storeInfo.instagramHandle);
                if (handle) {
                  Linking.openURL(`https://instagram.com/${handle}`).catch(() => {
                    Alert.alert('Error', 'No se pudo abrir Instagram.');
                  });
                }
              }}
            >
              <MaterialCommunityIcons
                name="instagram"
                size={18}
                color="#E1306C"
              />
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: 'bold',
                  color: colors.primary,
                }}
              >
                Ver trabajos en Instagram (@{storeInfo.instagramHandle})
              </Text>
              <MaterialIcons
                name="open-in-new"
                size={14}
                color={colors.primary}
              />
            </TouchableOpacity>
          )}

          <View style={[styles.divider, { backgroundColor: colors.divider }]} />

          {/* Dirección de Retiro / Despacho y Horarios Comerciales */}
          <View style={styles.detailsGrid}>
            <View style={styles.detailRow}>
              <View style={[styles.iconBox, { backgroundColor: colors.primarySoft }]}>
                <MaterialIcons name="local-shipping" size={18} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.detailLabel, { color: colors.textSecondary }]}>
                  Dirección de Retiro / Punto de Despacho
                </Text>
                <Text style={[styles.detailValue, { color: colors.textPrimary }]}>
                  {storeInfo.pickupAddress}
                </Text>
              </View>
            </View>

            <View style={styles.detailRow}>
              <View style={[styles.iconBox, { backgroundColor: colors.successSoft }]}>
                <MaterialIcons name="schedule" size={18} color={colors.success} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.detailLabel, { color: colors.textSecondary }]}>
                  Días y Horarios de Atención Comercial
                </Text>
                <Text style={[styles.detailValue, { color: colors.textPrimary }]}>
                  {storeInfo.storeHours}
                </Text>
              </View>
            </View>
          </View>

          {isStoreOwner && (
            <TouchableOpacity
              style={[styles.editStoreBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}
              onPress={() => router.push('/(tabs)/profile' as any)}
            >
              <MaterialIcons name="storefront" size={16} color={colors.primary} style={{ marginRight: 6 }} />
              <Text style={[styles.editStoreBtnText, { color: colors.primary }]}>
                Configurar Datos de Mi Tienda en Perfil Vendedor
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {/* 2. CATÁLOGO COMPLETO DE LA TIENDA (PRODUCTOS ACTIVOS) */}
        <View style={styles.sectionHeader}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <MaterialIcons name="inventory-2" size={20} color={colors.primary} />
            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
              Catálogo de Productos ({storeProducts.length})
            </Text>
          </View>
        </View>

        {loadingProducts ? (
          <View style={styles.loaderBox}>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text style={{ color: colors.textSecondary, marginTop: 8, fontSize: 13 }}>
              Cargando catálogo de la tienda...
            </Text>
          </View>
        ) : storeProducts.length === 0 ? (
          <View style={[styles.emptyCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
            <MaterialIcons name="storefront" size={44} color={colors.textSecondary} />
            <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
              Sin productos activos en este momento
            </Text>
            <Text style={[styles.emptySub, { color: colors.textSecondary }]}>
              Esta tienda aún no tiene insumos activos publicados en su catálogo.
            </Text>
          </View>
        ) : (
          <View style={styles.productsGrid}>
            {storeProducts.map((item) => (
              <View key={item.id} style={styles.gridItemWrapper}>
                <ProductCard
                  product={item}
                  onAddToCart={(prod) => addToCart(prod, 1)}
                  onPressProduct={(prodId) => router.push(`/product/${prodId}` as any)}
                  onPressVendor={() => { }}
                />
              </View>
            ))}
          </View>
        )}

        {/* 3. RESEÑAS DE COMPRADORES SOBRE PRODUCTOS Y ATENCIÓN DE VENTA */}
        <View style={[styles.sectionHeader, { marginTop: 22 }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <MaterialIcons name="reviews" size={20} color={colors.primary} />
            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
              Reseñas de Compradores ({reviews.length})
            </Text>
          </View>

          {!isStoreOwner && (
            <TouchableOpacity
              style={[styles.addReviewBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}
              onPress={() => setReviewModalVisible(true)}
            >
              <MaterialIcons name="rate-review" size={15} color={colors.primary} style={{ marginRight: 4 }} />
              <Text style={[styles.addReviewBtnText, { color: colors.primary }]}>+ Calificar Compra</Text>
            </TouchableOpacity>
          )}
        </View>

        <View style={{ paddingHorizontal: 16, gap: 12 }}>
          {reviews.length === 0 ? (
            <View style={[styles.emptyCard, { backgroundColor: colors.cardBackground, borderColor: colors.border, marginHorizontal: 0 }]}>
              <MaterialIcons name="chat-bubble-outline" size={36} color={colors.textSecondary} />
              <Text style={[styles.emptyTitle, { color: colors.textPrimary, fontSize: 15 }]}>
                Aún no hay reseñas de compradores
              </Text>
              <Text style={[styles.emptySub, { color: colors.textSecondary }]}>
                Sé el primero en calificar la calidad de los productos y la atención de {storeInfo.storeName}.
              </Text>
            </View>
          ) : (
            reviews.map((rev) => (
              <View
                key={rev.id}
                style={[styles.reviewCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}
              >
                <View style={styles.reviewHeaderRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.buyerName, { color: colors.textPrimary }]}>{rev.buyerName}</Text>
                    <Text style={[styles.productMeta, { color: colors.textSecondary }]}>
                      Producto: <Text style={{ color: colors.primary, fontWeight: '600' }}>{rev.productTitle}</Text> • {rev.date}
                    </Text>
                  </View>
                  <View style={{ flexDirection: 'row', gap: 2 }}>
                    {[1, 2, 3, 4, 5].map((star) => (
                      <MaterialIcons
                        key={star}
                        name={star <= rev.rating ? 'star' : 'star-border'}
                        size={16}
                        color={star <= rev.rating ? '#FFB800' : colors.textSecondary}
                      />
                    ))}
                  </View>
                </View>

                <Text style={[styles.reviewComment, { color: colors.textPrimary }]}>{rev.comment}</Text>

                {/* Miniatura de la Foto Opcional de la Reseña (Tocar para ver ampliada) */}
                {rev.photoUrl ? (
                  <TouchableOpacity
                    activeOpacity={0.85}
                    onPress={() => setExpandedReviewPhotoUrl(rev.photoUrl || null)}
                    style={{
                      alignSelf: 'flex-start',
                      marginTop: 6,
                      marginBottom: 8,
                      borderRadius: 10,
                      overflow: 'hidden',
                      borderWidth: 1,
                      borderColor: colors.border,
                    }}
                  >
                    <Image
                      source={{ uri: rev.photoUrl }}
                      style={{ width: 92, height: 92 }}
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

                {/* Réplica Oficial del Vendedor */}
                {rev.sellerReply ? (
                  <View style={[styles.sellerReplyBox, { backgroundColor: colors.background, borderLeftColor: colors.primary }]}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}>
                      <MaterialIcons name="storefront" size={14} color={colors.primary} style={{ marginRight: 4 }} />
                      <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.primary }}>
                        Respuesta de {storeInfo.storeName}
                      </Text>
                    </View>
                    <Text style={{ fontSize: 13, color: colors.textSecondary, lineHeight: 18 }}>
                      {rev.sellerReply}
                    </Text>
                  </View>
                ) : isStoreOwner ? (
                  replyingReviewId === rev.id ? (
                    <View style={{ marginTop: 10 }}>
                      <TextInput
                        style={[
                          styles.replyInput,
                          { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary },
                        ]}
                        placeholder="Escribe la respuesta oficial de tu tienda..."
                        placeholderTextColor={colors.textSecondary}
                        value={replyText}
                        onChangeText={setReplyText}
                      />
                      <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                        <TouchableOpacity onPress={() => setReplyingReviewId(null)}>
                          <Text style={{ color: colors.textSecondary, fontSize: 12, padding: 6 }}>Cancelar</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={{ backgroundColor: colors.primary, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 }}
                          onPress={() => handleSaveSellerReply(rev.id)}
                        >
                          <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: 'bold' }}>Responder</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ) : (
                    <TouchableOpacity
                      style={{ marginTop: 8, alignSelf: 'flex-start' }}
                      onPress={() => {
                        setReplyingReviewId(rev.id);
                        setReplyText('');
                      }}
                    >
                      <Text style={{ color: colors.primary, fontSize: 12, fontWeight: 'bold' }}>
                        ↩ Responder como Vendedor
                      </Text>
                    </TouchableOpacity>
                  )
                ) : null}
              </View>
            ))
          )}
        </View>

        <View style={{ height: 90 }} />
      </ScrollView>

      {/* Barra Flotante de Acceso Directo al Carrito */}
      {totalItems > 0 && (
        <TouchableOpacity
          style={[styles.floatingCartBar, { backgroundColor: colors.primary }]}
          onPress={() => router.push('/cart' as any)}
          activeOpacity={0.9}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <MaterialIcons name="shopping-cart" size={20} color="#FFFFFF" style={{ marginRight: 8 }} />
            <Text style={styles.floatingCartBarText}>
              {`🛒 Ver Carrito (${totalItems}) • $${Number(totalAmount).toLocaleString('es-AR')}`}
            </Text>
          </View>
          <MaterialIcons name="arrow-forward" size={20} color="#FFFFFF" />
        </TouchableOpacity>
      )}

      {/* Modal para Calificar Compra en la Tienda */}
      <Modal visible={isReviewModalVisible} transparent animationType="slide">
        <View style={[styles.modalOverlay, { backgroundColor: colors.overlay }]}>
          <View style={[styles.modalCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
                Calificar a {storeInfo.storeName}
              </Text>
              <TouchableOpacity onPress={handleCloseStoreReviewModal}>
                <MaterialIcons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
            <Text style={{ fontSize: 13, color: colors.textSecondary, marginBottom: 14 }}>
              Comparte tu opinión sobre la calidad de los insumos, el despacho y la atención de venta.
            </Text>

            <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 8, marginBottom: 16 }}>
              {[1, 2, 3, 4, 5].map((star) => (
                <TouchableOpacity key={star} onPress={() => setNewRating(star)}>
                  <MaterialIcons
                    name="star"
                    size={36}
                    color={star <= newRating ? '#FFB800' : colors.border}
                  />
                </TouchableOpacity>
              ))}
            </View>

            <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>Producto adquirido (opcional)</Text>
            <TextInput
              style={[styles.modalInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
              placeholder={storeProducts[0]?.title || 'Ej: Kit Esmaltes Semipermanentes'}
              placeholderTextColor={colors.textSecondary}
              value={newProductTitle}
              onChangeText={setNewProductTitle}
            />

            <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>Tu comentario *</Text>
            <TextInput
              style={[
                styles.modalInput,
                {
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                  color: colors.textPrimary,
                  minHeight: 80,
                  textAlignVertical: 'top',
                },
              ]}
              placeholder="Excelente calidad de insumos y despacho rápido..."
              placeholderTextColor={colors.textSecondary}
              multiline
              value={newComment}
              onChangeText={setNewComment}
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
                  if (uri) setNewReviewPhotoUri(uri);
                }}
              >
                <Text style={{ color: colors.primary, fontWeight: 'bold', fontSize: 13 }}>
                  {newReviewPhotoUri
                    ? '📷 Cambiar foto del trabajo / producto'
                    : '📷 Agregar foto del trabajo / producto'}
                </Text>
              </TouchableOpacity>

              {newReviewPhotoUri && (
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
                    source={{ uri: newReviewPhotoUri }}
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
                    onPress={() => setNewReviewPhotoUri(null)}
                    style={{ padding: 4 }}
                  >
                    <MaterialIcons name="delete-outline" size={20} color="#EF4444" />
                  </TouchableOpacity>
                </View>
              )}
            </View>

            <TouchableOpacity
              style={[styles.submitReviewBtn, { backgroundColor: colors.primary }, isSubmittingReview && { opacity: 0.6 }]}
              onPress={handleSubmitBuyerReview}
              disabled={isSubmittingReview}
            >
              {isSubmittingReview ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={styles.submitReviewBtnText}>Publicar Calificación</Text>
              )}
            </TouchableOpacity>
            <TouchableOpacity
              style={{ paddingVertical: 10, alignItems: 'center', marginTop: 4 }}
              onPress={handleCloseStoreReviewModal}
            >
              <Text style={{ color: colors.textSecondary, fontSize: 14 }}>Cancelar</Text>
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
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { paddingBottom: 40 },
  storeHeaderCard: {
    margin: 16,
    padding: 18,
    borderRadius: 18,
    borderWidth: 1,
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  logo: {
    width: 76,
    height: 76,
    borderRadius: 38,
    borderWidth: 2,
  },
  headerInfo: {
    flex: 1,
    marginLeft: 14,
  },
  storeName: {
    fontSize: 20,
    fontWeight: 'bold',
    marginBottom: 4,
  },
  verifiedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1,
    marginBottom: 6,
  },
  verifiedBadgeText: {
    fontSize: 11,
    fontWeight: 'bold',
  },
  ratingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  ratingValue: {
    fontSize: 14,
    fontWeight: 'bold',
  },
  ratingCount: {
    fontSize: 12,
  },
  storeDescription: {
    fontSize: 13,
    lineHeight: 19,
    marginTop: 12,
  },
  divider: {
    height: 1,
    marginVertical: 14,
  },
  detailsGrid: {
    gap: 12,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  iconBox: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailLabel: {
    fontSize: 11,
  },
  detailValue: {
    fontSize: 13,
    fontWeight: '600',
    marginTop: 1,
  },
  editStoreBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    marginTop: 14,
  },
  editStoreBtnText: {
    fontSize: 12,
    fontWeight: 'bold',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    marginBottom: 10,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: 'bold',
  },
  loaderBox: {
    padding: 32,
    alignItems: 'center',
  },
  emptyCard: {
    marginHorizontal: 16,
    padding: 24,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    marginTop: 8,
    marginBottom: 4,
  },
  emptySub: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
  },
  productsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 10,
  },
  gridItemWrapper: {
    width: '50%',
  },
  addReviewBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
  },
  addReviewBtnText: {
    fontSize: 12,
    fontWeight: 'bold',
  },
  reviewCard: {
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
  },
  reviewHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 8,
  },
  buyerName: {
    fontSize: 14,
    fontWeight: 'bold',
  },
  productMeta: {
    fontSize: 11,
    marginTop: 2,
  },
  reviewComment: {
    fontSize: 13,
    lineHeight: 19,
  },
  sellerReplyBox: {
    marginTop: 10,
    padding: 10,
    borderRadius: 8,
    borderLeftWidth: 3,
  },
  replyInput: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
  },
  floatingCartBar: {
    position: 'absolute',
    bottom: 18,
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderRadius: 16,
    elevation: 8,
    zIndex: 50,
  },
  floatingCartBarText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: 'bold',
  },
  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalCard: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 22,
    borderTopWidth: 1,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: 'bold',
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: 'bold',
    marginBottom: 6,
  },
  modalInput: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    marginBottom: 14,
  },
  submitReviewBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 12,
    marginTop: 4,
  },
  submitReviewBtnText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 15,
  },
});
