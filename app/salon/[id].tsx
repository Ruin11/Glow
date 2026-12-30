import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Image,
  TouchableOpacity,
  Linking,
  Platform,
  Modal,
  TextInput,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { MaterialIcons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTheme } from '../../context/ThemeContext';
import { useFavorites } from '../../context/FavoritesContext';
import { GlobalHeader } from '../../components/GlobalHeader';
import {
  collection,
  doc,
  getDoc,
  query,
  where,
  onSnapshot,
} from 'firebase/firestore';
import { auth, db } from '../../config/firebase';
import {
  submitReviewToFirestore,
  pickReviewImageAsync,
} from '../../services/reviewService';
import { handleSafeClose } from '../../utils/navigation';
import { getProPlanConfig } from '../../constants/plans';
import {
  getPublicDisplayName,
  formatPublicUserName,
  cleanServiceTitle,
  normalizeInstagramHandle,
  isEmailOrHandleLike,
} from '../../utils/privacy';

interface StaffSpecialist {
  id: string;
  name: string;
  specialty?: string;
  role?: string;
  photoURL?: string;
  avatar?: string;
}

const DEFAULT_HERO_IMAGE =
  'https://images.unsplash.com/photo-1604654894610-df63bc536371?q=80&w=400&auto=format&fit=crop';

const getInitials = (fullName: string): string => {
  const parts = (fullName || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'NP';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
};

export default function SalonDetailScreen() {
  const router = useRouter();
  const { id, section, justReviewed } = useLocalSearchParams<{
    id: string;
    section?: string;
    justReviewed?: string;
  }>();
  const { colors } = useTheme();
  const { favorites, toggleFavorite } = useFavorites();

  const mainScrollViewRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const reviewsSectionYRef = useRef<number>(0);
  const hasAutoScrolledToReviewsRef = useRef<boolean>(false);
  const [showJustReviewedToast, setShowJustReviewedToast] = useState<boolean>(
    justReviewed === '1'
  );
  const [isSubmittingInlineReview, setIsSubmittingInlineReview] =
    useState<boolean>(false);

  const [resolvedProId, setResolvedProId] = useState<string>(
    String(id || '').trim()
  );
  const [loadingProfile, setLoadingProfile] = useState<boolean>(true);
  const [proUserData, setProUserData] = useState<any>(null);

  const [servicesList, setServicesList] = useState<
    {
      id: string;
      name: string;
      price: string;
      rawPrice: number;
      time: string;
      category: string;
      modality?: 'salon' | 'home' | 'both';
      homeDeliveryFee?: number;
      coverageZones?: string;
      image?: string;
    }[]
  >([]);

  const [staffList, setStaffList] = useState<StaffSpecialist[]>([]);
  const [selectedSpecialistId, setSelectedSpecialistId] = useState<string>('');

  // 1. Resolver si `id` es el ID de un servicio o directamente el UID del profesional en users/{id}
  useEffect(() => {
    let isMounted = true;
    const rawId = String(id || '').trim();
    if (!rawId) {
      setLoadingProfile(false);
      return;
    }

    const resolveTargetProfessionalId = async () => {
      try {
        // Verificar primero si existe en users/{rawId}
        const userSnap = await getDoc(doc(db, 'users', rawId));
        if (userSnap.exists()) {
          if (isMounted) {
            setResolvedProId(rawId);
          }
          return;
        }

        // Si no es un uid directo en users, verificar si es un documento en services/{rawId}
        const serviceSnap = await getDoc(doc(db, 'services', rawId));
        if (serviceSnap.exists()) {
          const sData = serviceSnap.data();
          const targetUid = String(
            sData?.professionalId || sData?.proId || rawId
          ).trim();
          if (isMounted) {
            setResolvedProId(targetUid);
          }
          return;
        }

        if (isMounted) {
          setResolvedProId(rawId);
        }
      } catch {
        if (isMounted) {
          setResolvedProId(rawId);
        }
      }
    };

    resolveTargetProfessionalId();
    return () => {
      isMounted = false;
    };
  }, [id]);

  // 2. Escuchar en tiempo real el documento users/{resolvedProId}
  useEffect(() => {
    if (!resolvedProId) {
      setLoadingProfile(false);
      return;
    }

    setLoadingProfile(true);
    const unsubUser = onSnapshot(
      doc(db, 'users', resolvedProId),
      (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data();
          setProUserData({ id: docSnap.id, ...data });

          // Renderizar únicamente el array real userData.staff guardado en Firestore
          if (Array.isArray(data?.staff) && data.staff.length > 0) {
            const realStaff: StaffSpecialist[] = data.staff
              .filter((m: any) => m && typeof m.name === 'string' && m.name.trim().length > 0)
              .map((m: any, idx: number) => ({
                id: String(m.id || `st_${idx}`),
                name: formatPublicUserName(m.name, 'Especialista'),
                specialty: String(
                  m.specialty || m.role || 'Especialista'
                ).trim(),
                role: String(m.specialty || m.role || 'Especialista').trim(),
                photoURL: String(m.photoURL ?? m.avatar ?? '').trim(),
                avatar: String(m.photoURL ?? m.avatar ?? '').trim(),
              }));
            setStaffList(realStaff);
            setSelectedSpecialistId((prev) =>
              realStaff.some((s) => s.id === prev)
                ? prev
                : realStaff[0]?.id || ''
            );
          } else {
            setStaffList([]);
            setSelectedSpecialistId('');
          }
        } else {
          setProUserData(null);
          setStaffList([]);
          setSelectedSpecialistId('');
        }
        setLoadingProfile(false);
      },
      () => {
        setLoadingProfile(false);
      }
    );

    return () => unsubUser();
  }, [resolvedProId]);

  // 3. Escuchar en tiempo real los servicios activos del profesional: services (where('professionalId', '==', resolvedProId))
  useEffect(() => {
    if (!resolvedProId) return;

    const qServices = query(
      collection(db, 'services'),
      where('professionalId', '==', resolvedProId)
    );

    const unsubServices = onSnapshot(
      qServices,
      (snap) => {
        const list: {
          id: string;
          name: string;
          price: string;
          rawPrice: number;
          time: string;
          category: string;
          modality?: 'salon' | 'home' | 'both';
          homeDeliveryFee?: number;
          coverageZones?: string;
          image?: string;
        }[] = [];

        snap.forEach((d) => {
          const data = d.data();
          if (data.isActive === false) return;
          const rawPrice =
            typeof data.price === 'number'
              ? data.price
              : Number(
                  String(data.price ?? '0')
                    .replace(/\./g, '')
                    .replace(',', '.')
                ) || 0;
          list.push({
            id: d.id,
            name: cleanServiceTitle(
              data.title || data.name,
              'Servicio Profesional'
            ),
            price: `$${rawPrice.toLocaleString('es-AR')}`,
            rawPrice,
            time: data.duration
              ? `${data.duration} min`
              : data.time || '60 min',
            category: String(data.category || 'Estética').trim(),
            modality: data.modality || 'salon',
            homeDeliveryFee: Number(data.homeDeliveryFee) || 0,
            coverageZones: String(data.coverageZones || '').trim(),
            image: data.imageUrl || data.image || '',
          });
        });

        setServicesList(list);
      },
      () => {}
    );

    return () => unsubServices();
  }, [resolvedProId]);

  // 4. Escuchar en tiempo real las reseñas del profesional: reviews (where('targetId', '==', resolvedProId) y where('professionalId', '==', resolvedProId))
  const [reviewsList, setReviewsList] = useState<any[]>([]);
  const [computedRating, setComputedRating] = useState<string>('5.0');
  const [isAddReviewModalVisible, setAddReviewModalVisible] = useState(false);
  const [newRating, setNewRating] = useState<number>(5);
  const [newComment, setNewComment] = useState<string>('');
  const [newUserName, setNewUserName] = useState<string>('');
  const [newReviewPhotoUri, setNewReviewPhotoUri] = useState<string | null>(
    null
  );
  const [expandedReviewPhotoUrl, setExpandedReviewPhotoUrl] = useState<
    string | null
  >(null);

  useEffect(() => {
    if (!resolvedProId) return;
    let byProMap: Record<string, any> = {};
    let byTargetMap: Record<string, any> = {};

    const parseReviewDoc = (docSnap: any) => {
      const data = docSnap.data();
      return {
        id: docSnap.id,
        userName: formatPublicUserName(
          data.authorName || data.clientName,
          'Cliente Noon'
        ),
        userAvatar: data.clientAvatar || undefined,
        rating: Number(data.rating) || 5,
        serviceTitle: cleanServiceTitle(
          data.serviceTitle || data.serviceName,
          'Servicio'
        ),
        date: data.createdAt?.toDate
          ? data.createdAt.toDate().toLocaleDateString('es-AR', {
              day: '2-digit',
              month: '2-digit',
              year: 'numeric',
            })
          : 'Reciente',
        comment: data.comment || '',
        photoUrl: data.photoUrl || data.imageUrl || null,
        proReply: data.proReply?.text || data.sellerReply || undefined,
        tags:
          Array.isArray(data.praiseChips) && data.praiseChips.length > 0
            ? data.praiseChips
            : [],
        createdAtTime: data.createdAt?.toDate
          ? data.createdAt.toDate().getTime()
          : Date.now(),
      };
    };

    const isServiceReview = (data: any) =>
      data.reviewType !== 'store_product' &&
      data.type !== 'market' &&
      data.type !== 'store';

    const syncReviews = () => {
      const merged = Object.values({ ...byProMap, ...byTargetMap }).sort(
        (a, b) => b.createdAtTime - a.createdAtTime
      );
      setReviewsList(merged);
      if (merged.length > 0) {
        const sum = merged.reduce((acc, curr) => acc + curr.rating, 0);
        setComputedRating((sum / merged.length).toFixed(1));
      } else if (typeof proUserData?.ratingAverage === 'number' && proUserData.ratingAverage > 0) {
        setComputedRating(proUserData.ratingAverage.toFixed(1));
      } else {
        setComputedRating('5.0');
      }
    };

    try {
      const qPro = query(
        collection(db, 'reviews'),
        where('professionalId', '==', resolvedProId)
      );
      const qTarget = query(
        collection(db, 'reviews'),
        where('targetId', '==', resolvedProId)
      );

      const unsubPro = onSnapshot(
        qPro,
        (snapshot) => {
          const next: Record<string, any> = {};
          snapshot.forEach((docSnap) => {
            if (!isServiceReview(docSnap.data())) return;
            next[docSnap.id] = parseReviewDoc(docSnap);
          });
          byProMap = next;
          syncReviews();
        },
        () => {}
      );

      const unsubTarget = onSnapshot(
        qTarget,
        (snapshot) => {
          const next: Record<string, any> = {};
          snapshot.forEach((docSnap) => {
            if (!isServiceReview(docSnap.data())) return;
            next[docSnap.id] = parseReviewDoc(docSnap);
          });
          byTargetMap = next;
          syncReviews();
        },
        () => {}
      );

      return () => {
        unsubPro();
        unsubTarget();
      };
    } catch {
      return;
    }
  }, [resolvedProId, proUserData?.ratingAverage]);

  // Resolver nombres reales del profesional desde proUserData (jamás mocks ficticios)
  const rawBusinessName = String(
    proUserData?.businessName ||
      proUserData?.salonName ||
      proUserData?.studioName ||
      proUserData?.fiscalSettings?.businessName ||
      ''
  ).trim();
  const hasStudioBusinessName =
    Boolean(rawBusinessName) && !isEmailOrHandleLike(rawBusinessName);

  const personalDisplayName = getPublicDisplayName(
    {
      nick: proUserData?.nick,
      nickname: proUserData?.nickname,
      fullName: proUserData?.fullName,
      name: proUserData?.name,
      displayName: proUserData?.displayName,
    },
    getPublicDisplayName(proUserData, 'Profesional')
  );

  // Título principal: userData.businessName si tiene nombre de estudio, o nick/nombre público del profesional
  const mainTitle = hasStudioBusinessName
    ? rawBusinessName
    : getPublicDisplayName(proUserData, 'Profesional');

  const hasMultipleSpecialists = staffList.length > 1;

  // Subtítulo: "Especialista independiente" (si tiene 1 solo profesional) o "Dirección: {getPublicDisplayName(userData)}" (si es un estudio con equipo)
  const subtitleLabel = hasMultipleSpecialists
    ? `Dirección: ${personalDisplayName}`
    : 'Especialista independiente';

  // Titular automático cuando staff está vacío o tiene 1 solo integrante
  const activeSpecialist: StaffSpecialist =
    hasMultipleSpecialists
      ? staffList.find((s) => s.id === selectedSpecialistId) || staffList[0]
      : staffList[0] || {
          id: resolvedProId || 'pro_lead',
          name: personalDisplayName,
          specialty: servicesList[0]?.category
            ? `Especialista en ${servicesList[0].category}`
            : 'Especialista Profesional',
          role: servicesList[0]?.category
            ? `Especialista en ${servicesList[0].category}`
            : 'Especialista Profesional',
          photoURL: proUserData?.photoURL || '',
          avatar: proUserData?.photoURL || '',
        };

  // Ubicación real del profesional desde users/{id}
  const rawAddrObj =
    typeof proUserData?.address === 'object' && proUserData?.address !== null
      ? proUserData.address
      : {};
  const rawSalonAddr =
    typeof proUserData?.salonAddress === 'object' &&
    proUserData?.salonAddress !== null
      ? proUserData.salonAddress
      : {};

  const realStreet = String(
    rawSalonAddr.street ||
      (typeof proUserData?.address === 'string'
        ? proUserData.address
        : rawAddrObj.street) ||
      ''
  ).trim();
  const realFloorDept = String(
    rawSalonAddr.floorDept || rawAddrObj.floorDept || ''
  ).trim();
  const realNeighborhood = String(
    proUserData?.neighborhood ||
      rawSalonAddr.neighborhood ||
      rawAddrObj.neighborhood ||
      ''
  ).trim();
  const realCity = String(
    proUserData?.city || rawSalonAddr.city || rawAddrObj.city || ''
  ).trim();
  const realProvince = String(
    proUserData?.province || rawSalonAddr.province || rawAddrObj.province || ''
  ).trim();

  const isOnlyHomeService =
    servicesList.length > 0 &&
    servicesList.every((s) => s.modality === 'home');

  const zoneSummary = [
    realNeighborhood,
    realCity,
    realProvince && realProvince !== realCity ? realProvince : '',
  ]
    .filter(Boolean)
    .join(', ');

  const fullAddressText = realStreet
    ? [
        `${realStreet}${realFloorDept ? ` (${realFloorDept})` : ''}`,
        realNeighborhood && !realStreet.includes(realNeighborhood)
          ? realNeighborhood
          : '',
        realCity && !realStreet.includes(realCity) ? realCity : '',
      ]
        .filter(Boolean)
        .join(', ')
    : isOnlyHomeService
      ? 'Atención a domicilio'
      : zoneSummary || 'Atención a domicilio / Zona a coordinar';

  const heroImageUrl =
    proUserData?.photoURL ||
    proUserData?.profileImage ||
    servicesList.find((s) => Boolean(s.image))?.image ||
    DEFAULT_HERO_IMAGE;

  const primaryCategory =
    servicesList[0]?.category || proUserData?.category || 'Estética';

  const proPlanConfig = getProPlanConfig(
    proUserData?.proPlan,
    proUserData?.marketPlan
  );

  const instagramHandle = normalizeInstagramHandle(
    proUserData?.instagramHandle || proUserData?.instagram || ''
  );

  const salonBio = String(
    proUserData?.bio || proUserData?.salonDescription || ''
  )
    .trim()
    .slice(0, 300);

  const isFav = favorites.includes(resolvedProId);

  const handleOpenMaps = () => {
    const queryTarget = [realStreet, realNeighborhood, realCity, realProvince]
      .filter(Boolean)
      .join(', ');
    if (!queryTarget) {
      Alert.alert(
        'Ubicación a coordinar',
        'Este profesional brinda atención a domicilio o coordina la dirección exacta al confirmar el turno.'
      );
      return;
    }
    const encodedQuery = encodeURIComponent(queryTarget);
    const mapsUrl =
      Platform.OS === 'ios'
        ? `https://maps.apple.com/?q=${encodedQuery}`
        : `https://www.google.com/maps/search/?api=1&query=${encodedQuery}`;

    Linking.openURL(mapsUrl).catch(() => {
      Alert.alert('Error', 'No se pudo abrir la aplicación de mapas.');
    });
  };

  const handleAddReview = async () => {
    if (isSubmittingInlineReview) return;
    if (!newComment.trim()) {
      Alert.alert(
        'Comentario Requerido',
        'Por favor escribe un breve comentario sobre tu experiencia.'
      );
      return;
    }
    try {
      setIsSubmittingInlineReview(true);
      await submitReviewToFirestore({
        bookingId: `bk_${Date.now()}`,
        professionalId: resolvedProId,
        targetId: resolvedProId,
        clientId: auth?.currentUser?.uid || 'client_default',
        clientName:
          newUserName.trim() ||
          auth?.currentUser?.displayName ||
          'Cliente Noon',
        serviceTitle: servicesList?.[0]?.name || mainTitle || 'Servicio',
        rating: Number(newRating),
        comment: newComment.trim(),
        photoUrl: newReviewPhotoUri,
      });

      setNewComment('');
      setNewReviewPhotoUri(null);
      setAddReviewModalVisible(false);
      setShowJustReviewedToast(true);
      if (Platform.OS !== 'web') {
        Alert.alert(
          '¡Reseña publicada!',
          'Tu comentario ya es visible en el perfil del profesional.'
        );
      }
      if (mainScrollViewRef.current && reviewsSectionYRef.current > 0) {
        mainScrollViewRef.current.scrollTo({
          y: Math.max(0, reviewsSectionYRef.current - 16),
          animated: true,
        });
      }
    } catch (err) {
      console.error('Error al guardar reseña:', err);
      Alert.alert(
        'Error',
        'No pudimos publicar tu comentario. Intentalo de nuevo.'
      );
    } finally {
      setIsSubmittingInlineReview(false);
    }
  };

  const handleGoBack = () => {
    handleSafeClose(router, '/(tabs)');
  };

  const handleCloseReviewModal = () => {
    handleSafeClose(router, '/(tabs)', () => {
      setNewComment('');
      setNewReviewPhotoUri(null);
      setAddReviewModalVisible(false);
    });
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <GlobalHeader
        title={mainTitle}
        showBack
        onBackPress={handleGoBack}
      />

      {loadingProfile ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={{ marginTop: 10, fontSize: 13, color: colors.textSecondary }}>
            Cargando perfil del profesional...
          </Text>
        </View>
      ) : (
        <ScrollView
          ref={mainScrollViewRef}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
        >
          {/* Imagen de Cabecera y Badges */}
          <View style={styles.imageContainer}>
            <Image source={{ uri: heroImageUrl }} style={styles.heroImage} />
            {proPlanConfig.badgeLabel && (
              <View
                style={[
                  styles.premiumBadge,
                  {
                    backgroundColor:
                      proPlanConfig.id === 'integral'
                        ? colors.primary
                        : '#009EE3',
                  },
                ]}
              >
                <MaterialIcons
                  name={
                    proPlanConfig.id === 'integral'
                      ? 'workspace-premium'
                      : 'verified'
                  }
                  size={14}
                  color="#FFFFFF"
                />
                <Text style={styles.premiumText}>
                  {proPlanConfig.badgeLabel.toUpperCase()}
                </Text>
              </View>
            )}
            <TouchableOpacity
              style={[
                styles.favButton,
                {
                  backgroundColor: colors.cardBackground,
                  borderColor: colors.border,
                },
              ]}
              onPress={() => toggleFavorite(resolvedProId)}
            >
              <MaterialIcons
                name={isFav ? 'favorite' : 'favorite-border'}
                size={22}
                color={isFav ? colors.primary : colors.textSecondary}
              />
            </TouchableOpacity>
          </View>

          {/* 1. HEADER DEL PROFESIONAL / ESTUDIO */}
          <View
            style={[
              styles.mainInfoCard,
              {
                backgroundColor: colors.cardBackground,
                borderColor: colors.border,
              },
            ]}
          >
            <View style={styles.titleRow}>
              <View style={{ flex: 1 }}>
                <Text
                  style={[styles.salonTitle, { color: colors.textPrimary }]}
                >
                  {mainTitle}
                </Text>
                <Text
                  style={[
                    styles.professionalSub,
                    { color: colors.textSecondary },
                  ]}
                >
                  {hasMultipleSpecialists ? (
                    <>
                      Dirección:{' '}
                      <Text
                        style={{ color: colors.primary, fontWeight: 'bold' }}
                      >
                        {personalDisplayName}
                      </Text>
                    </>
                  ) : (
                    <Text
                      style={{ color: colors.primary, fontWeight: '600' }}
                    >
                      {subtitleLabel}
                    </Text>
                  )}
                </Text>
              </View>
              <View
                style={[
                  styles.categoryBadge,
                  {
                    backgroundColor: colors.primarySoft,
                    borderColor: colors.primary,
                  },
                ]}
              >
                <Text
                  style={[styles.categoryBadgeText, { color: colors.primary }]}
                >
                  {primaryCategory}
                </Text>
              </View>
            </View>

            <View style={styles.metaRow}>
              <View style={styles.ratingBox}>
                <MaterialIcons name="star" size={18} color="#FFB800" />
                <Text
                  style={[styles.ratingText, { color: colors.textPrimary }]}
                >
                  {reviewsList.length > 0
                    ? `${computedRating} (${reviewsList.length} ${
                        reviewsList.length === 1 ? 'opinión' : 'opiniones'
                      })`
                    : `${computedRating} (Nuevo en Noon)`}
                </Text>
              </View>

              {hasMultipleSpecialists ? (
                <View
                  style={[
                    styles.safeBadge,
                    {
                      backgroundColor: colors.primarySoft,
                      borderColor: colors.primary,
                    },
                  ]}
                >
                  <MaterialIcons
                    name="groups"
                    size={14}
                    color={colors.primary}
                    style={{ marginRight: 4 }}
                  />
                  <Text
                    style={[styles.safeBadgeText, { color: colors.primary }]}
                  >
                    {staffList.length} Especialistas
                  </Text>
                </View>
              ) : (
                <View
                  style={[
                    styles.safeBadge,
                    {
                      backgroundColor: colors.successSoft,
                      borderColor: colors.success,
                    },
                  ]}
                >
                  <MaterialIcons
                    name="verified-user"
                    size={14}
                    color={colors.success}
                    style={{ marginRight: 4 }}
                  />
                  <Text
                    style={[styles.safeBadgeText, { color: colors.success }]}
                  >
                    Espacio Seguro
                  </Text>
                </View>
              )}
            </View>

            {/* Botón / Chip Elegante de Instagram Comercial */}
            {Boolean(instagramHandle) && (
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
                  Linking.openURL(
                    `https://instagram.com/${instagramHandle}`
                  ).catch(() => {
                    Alert.alert('Error', 'No se pudo abrir Instagram.');
                  });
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
                  Ver trabajos en Instagram (@{instagramHandle})
                </Text>
                <MaterialIcons
                  name="open-in-new"
                  size={14}
                  color={colors.primary}
                />
              </TouchableOpacity>
            )}
          </View>

          {/* Bloque de Ubicación Real del Profesional / Estudio */}
          <View
            style={[
              styles.locationCard,
              {
                backgroundColor: colors.cardBackground,
                borderColor: colors.primary,
              },
            ]}
          >
            <View style={styles.locationHeaderRow}>
              <View
                style={[
                  styles.locationIconBox,
                  { backgroundColor: colors.primarySoft },
                ]}
              >
                <MaterialIcons
                  name={isOnlyHomeService ? 'home' : 'place'}
                  size={24}
                  color={colors.primary}
                />
              </View>
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text
                  style={[styles.locationTitle, { color: colors.textPrimary }]}
                >
                  {isOnlyHomeService
                    ? 'Modalidad de Atención'
                    : 'Ubicación de Atención'}
                </Text>
                <Text
                  style={[
                    styles.locationZone,
                    { color: colors.primary, fontWeight: '600' },
                  ]}
                >
                  {zoneSummary
                    ? `Zona: ${zoneSummary}`
                    : isOnlyHomeService
                      ? 'Atención a domicilio'
                      : 'Ubicación registrada en Noon'}
                </Text>
              </View>
            </View>

            <View
              style={[
                styles.addressTextContainer,
                { borderTopColor: colors.divider },
              ]}
            >
              <View style={styles.addressRowContent}>
                <View
                  style={{
                    flex: 1,
                    flexShrink: 1,
                    flexDirection: 'row',
                    alignItems: 'center',
                  }}
                >
                  <MaterialIcons
                    name="location-on"
                    size={18}
                    color={colors.primary}
                    style={{ marginRight: 6, flexShrink: 0 }}
                  />
                  <Text
                    style={[
                      styles.fullAddressText,
                      { color: colors.textPrimary },
                    ]}
                    numberOfLines={2}
                  >
                    {fullAddressText}
                  </Text>
                </View>

                {(Boolean(realStreet) || Boolean(zoneSummary)) && (
                  <TouchableOpacity
                    style={[
                      styles.directionsButtonPill,
                      {
                        backgroundColor: colors.primarySoft,
                        borderColor: colors.primary,
                      },
                    ]}
                    onPress={handleOpenMaps}
                    activeOpacity={0.85}
                  >
                    <MaterialIcons
                      name="directions"
                      size={16}
                      color={colors.primary}
                      style={{ marginRight: 4, flexShrink: 0 }}
                    />
                    <Text
                      style={[
                        styles.directionsButtonPillText,
                        { color: colors.primary },
                      ]}
                    >
                      Cómo llegar
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          </View>

          {/* Tarjeta Limpia "Sobre mí / Nuestro Estudio" (Se oculta si aún no fue completada) */}
          {Boolean(salonBio) && (
            <View
              style={[
                styles.bioCard,
                {
                  backgroundColor: colors.cardBackground,
                  borderColor: colors.border,
                },
              ]}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  marginBottom: 8,
                }}
              >
                <View
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 16,
                    backgroundColor: colors.primarySoft,
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginRight: 10,
                  }}
                >
                  <MaterialIcons
                    name="auto-awesome"
                    size={18}
                    color={colors.primary}
                  />
                </View>
                <Text style={[styles.bioTitle, { color: colors.textPrimary }]}>
                  Sobre mí / Nuestro Estudio
                </Text>
              </View>
              <Text style={[styles.bioText, { color: colors.textSecondary }]}>
                {salonBio}
              </Text>
            </View>
          )}

          {/* 2. EQUIPO & ESPECIALISTAS: Solo se muestra si userData.staff tiene > 1 integrante */}
          {hasMultipleSpecialists && (
            <View style={styles.servicesSection}>
              <Text
                style={[
                  styles.sectionTitle,
                  { color: colors.textPrimary, marginBottom: 4 },
                ]}
              >
                Equipo & Especialistas ({staffList.length})
              </Text>
              <Text
                style={{
                  fontSize: 12,
                  color: colors.textSecondary,
                  marginBottom: 12,
                }}
              >
                Selecciona con qué especialista del estudio deseas reservar tu
                turno:
              </Text>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 12, paddingRight: 16 }}
              >
                {staffList.map((member) => {
                  const isSelected = member.id === activeSpecialist.id;
                  const memberPhoto = (
                    member.photoURL ??
                    member.avatar ??
                    ''
                  ).trim();
                  const memberSpecialty =
                    member.specialty || member.role || 'Especialista';

                  return (
                    <TouchableOpacity
                      key={member.id}
                      activeOpacity={0.85}
                      onPress={() => setSelectedSpecialistId(member.id)}
                      style={[
                        styles.staffCard,
                        {
                          backgroundColor: colors.cardBackground,
                          borderColor: isSelected
                            ? colors.primary
                            : colors.border,
                          borderWidth: isSelected ? 2 : 1,
                        },
                      ]}
                    >
                      {memberPhoto ? (
                        <Image
                          source={{ uri: memberPhoto }}
                          style={styles.staffAvatar}
                        />
                      ) : (
                        <View
                          style={[
                            styles.staffAvatar,
                            {
                              backgroundColor: colors.primarySoft,
                              borderColor: colors.primary,
                              borderWidth: 1.5,
                              alignItems: 'center',
                              justifyContent: 'center',
                            },
                          ]}
                        >
                          <Text
                            style={{
                              fontSize: 16,
                              fontWeight: 'bold',
                              color: colors.primary,
                            }}
                          >
                            {getInitials(member.name)}
                          </Text>
                        </View>
                      )}
                      <Text
                        style={[
                          styles.staffName,
                          { color: colors.textPrimary },
                        ]}
                        numberOfLines={1}
                      >
                        {member.name}
                      </Text>
                      <Text
                        style={[
                          styles.staffRole,
                          { color: colors.textSecondary },
                        ]}
                        numberOfLines={2}
                      >
                        {memberSpecialty}
                      </Text>
                      <View
                        style={[
                          styles.staffSelectBadge,
                          {
                            backgroundColor: isSelected
                              ? colors.primary
                              : colors.background,
                            borderColor: isSelected
                              ? colors.primary
                              : colors.border,
                          },
                        ]}
                      >
                        <MaterialIcons
                          name={
                            isSelected
                              ? 'check-circle'
                              : 'radio-button-unchecked'
                          }
                          size={13}
                          color={isSelected ? '#FFFFFF' : colors.textSecondary}
                          style={{ marginRight: 4 }}
                        />
                        <Text
                          style={{
                            fontSize: 11,
                            fontWeight: 'bold',
                            color: isSelected
                              ? '#FFFFFF'
                              : colors.textSecondary,
                          }}
                        >
                          {isSelected ? 'Seleccionada' : 'Elegir'}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>
          )}

          {/* 3. CATÁLOGO DE SERVICIOS DEL PROFESIONAL */}
          <View style={styles.servicesSection}>
            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
              Catálogo de Servicios ({servicesList.length})
            </Text>

            {servicesList.length === 0 ? (
              <View
                style={[
                  styles.serviceCard,
                  {
                    backgroundColor: colors.cardBackground,
                    borderColor: colors.border,
                    alignItems: 'center',
                    padding: 24,
                  },
                ]}
              >
                <MaterialIcons
                  name="content-cut"
                  size={36}
                  color={colors.textSecondary}
                  style={{ marginBottom: 8 }}
                />
                <Text
                  style={{
                    fontSize: 14,
                    fontWeight: 'bold',
                    color: colors.textPrimary,
                    marginBottom: 4,
                  }}
                >
                  Sin servicios activos publicados
                </Text>
                <Text
                  style={{
                    fontSize: 12,
                    color: colors.textSecondary,
                    textAlign: 'center',
                  }}
                >
                  Este profesional aún no tiene servicios activos en su
                  catálogo.
                </Text>
              </View>
            ) : (
              servicesList.map((service) => (
                <View
                  key={service.id}
                  style={[
                    styles.serviceCard,
                    {
                      backgroundColor: colors.cardBackground,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <View style={styles.serviceHeader}>
                    <View style={{ flex: 1 }}>
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: 6,
                        }}
                      >
                        <Text
                          style={[
                            styles.serviceName,
                            { color: colors.textPrimary },
                          ]}
                        >
                          {service.name}
                        </Text>
                        {(service.modality === 'home' ||
                          service.modality === 'both') && (
                          <View
                            style={{
                              backgroundColor: colors.primarySoft,
                              borderColor: colors.primary,
                              borderWidth: 1,
                              paddingHorizontal: 8,
                              paddingVertical: 2,
                              borderRadius: 8,
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 10,
                                fontWeight: 'bold',
                                color: colors.primary,
                              }}
                            >
                              {service.modality === 'both'
                                ? '🏠 Salón y Domicilio'
                                : '🏠 A domicilio'}
                            </Text>
                          </View>
                        )}
                      </View>
                      <View style={styles.durationRow}>
                        <MaterialIcons
                          name="schedule"
                          size={14}
                          color={colors.textSecondary}
                          style={{ marginRight: 4 }}
                        />
                        <Text
                          style={[
                            styles.durationText,
                            { color: colors.textSecondary },
                          ]}
                        >
                          Duración: {service.time}
                          {hasMultipleSpecialists
                            ? ` • Especialista: ${activeSpecialist.name}`
                            : ''}
                        </Text>
                      </View>
                      {(service.modality === 'home' ||
                        service.modality === 'both') && (
                        <Text
                          style={{
                            fontSize: 11,
                            color: colors.primary,
                            marginTop: 3,
                            fontWeight: '600',
                          }}
                        >
                          {service.homeDeliveryFee &&
                          service.homeDeliveryFee > 0
                            ? `Traslado a domicilio: +$${service.homeDeliveryFee.toLocaleString(
                                'es-AR'
                              )}`
                            : 'Traslado a domicilio: Sin cargo adicional'}
                          {service.coverageZones
                            ? ` • Zonas: ${service.coverageZones}`
                            : ''}
                        </Text>
                      )}
                    </View>
                    <Text
                      style={[
                        styles.servicePrice,
                        { color: colors.primaryDark },
                      ]}
                    >
                      {service.price}
                    </Text>
                  </View>

                  <TouchableOpacity
                    style={[
                      styles.bookServiceBtn,
                      { backgroundColor: colors.primary },
                    ]}
                    onPress={() =>
                      router.push(
                        `/booking/${service.id}?serviceId=${
                          service.id
                        }&specialist=${encodeURIComponent(
                          activeSpecialist.name
                        )}&specialistSpecialty=${encodeURIComponent(
                          activeSpecialist.specialty ||
                            activeSpecialist.role ||
                            'Especialista'
                        )}&specialistPhoto=${encodeURIComponent(
                          activeSpecialist.photoURL ||
                            activeSpecialist.avatar ||
                            ''
                        )}` as any
                      )
                    }
                  >
                    <MaterialIcons
                      name="event"
                      size={18}
                      color="#FFFFFF"
                      style={{ marginRight: 6 }}
                    />
                    <Text style={styles.bookServiceBtnText}>
                      Reservar Turno
                    </Text>
                  </TouchableOpacity>
                </View>
              ))
            )}
          </View>

          {/* 4. MÓDULO DE RESEÑAS Y CALIFICACIONES EN TIEMPO REAL */}
          <View
            style={styles.reviewsSection}
            onLayout={(e) => {
              const yPos = e.nativeEvent.layout.y;
              reviewsSectionYRef.current = yPos;
              if (
                (section === 'reviews' || justReviewed === '1') &&
                !hasAutoScrolledToReviewsRef.current &&
                yPos > 0
              ) {
                hasAutoScrolledToReviewsRef.current = true;
                setTimeout(() => {
                  mainScrollViewRef.current?.scrollTo({
                    y: Math.max(0, yPos - 16),
                    animated: true,
                  });
                }, 250);
              }
            }}
          >
            {showJustReviewedToast && (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  backgroundColor: colors.successSoft,
                  borderColor: colors.success,
                  borderWidth: 1.5,
                  borderRadius: 12,
                  padding: 12,
                  marginBottom: 12,
                  gap: 8,
                }}
              >
                <MaterialIcons name="check-circle" size={22} color={colors.success} />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 13, fontWeight: 'bold', color: colors.success }}>
                    ¡Reseña publicada!
                  </Text>
                  <Text style={{ fontSize: 12, color: colors.textSecondary, marginTop: 1 }}>
                    Tu comentario ya es visible en el perfil del profesional.
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setShowJustReviewedToast(false)}>
                  <MaterialIcons name="close" size={18} color={colors.textSecondary} />
                </TouchableOpacity>
              </View>
            )}
            <View style={styles.reviewsHeaderRow}>
              <Text
                style={[
                  styles.sectionTitle,
                  { color: colors.textPrimary, marginBottom: 0 },
                ]}
              >
                Opiniones y Calificaciones ({reviewsList.length})
              </Text>
              <TouchableOpacity
                style={[
                  styles.addReviewBtn,
                  {
                    backgroundColor: colors.primarySoft,
                    borderColor: colors.primary,
                  },
                ]}
                onPress={() => setAddReviewModalVisible(true)}
              >
                <MaterialIcons
                  name="rate-review"
                  size={16}
                  color={colors.primary}
                  style={{ marginRight: 4 }}
                />
                <Text
                  style={[styles.addReviewBtnText, { color: colors.primary }]}
                >
                  + Opinar
                </Text>
              </TouchableOpacity>
            </View>

            {/* Card Resumen de Puntuación */}
            {reviewsList.length > 0 && (
              <View
                style={[
                  styles.scoreSummaryCard,
                  {
                    backgroundColor: colors.cardBackground,
                    borderColor: colors.border,
                  },
                ]}
              >
                <View style={styles.scoreLeft}>
                  <Text
                    style={[styles.bigScoreText, { color: colors.textPrimary }]}
                  >
                    {computedRating}
                  </Text>
                  <View
                    style={{
                      flexDirection: 'row',
                      gap: 2,
                      marginVertical: 4,
                    }}
                  >
                    {[1, 2, 3, 4, 5].map((star) => (
                      <MaterialIcons
                        key={star}
                        name={
                          star <= Math.round(parseFloat(computedRating))
                            ? 'star'
                            : 'star-border'
                        }
                        size={18}
                        color={
                          star <= Math.round(parseFloat(computedRating))
                            ? '#FFB800'
                            : colors.textSecondary
                        }
                      />
                    ))}
                  </View>
                  <Text
                    style={[
                      styles.scoreSubText,
                      { color: colors.textSecondary },
                    ]}
                  >
                    ★ {computedRating} ({reviewsList.length}{' '}
                    {reviewsList.length === 1 ? 'reseña' : 'reseñas'})
                  </Text>
                </View>

                <View style={styles.scoreBarsRight}>
                  {[5, 4, 3, 2, 1].map((starNum) => {
                    const countForStar = reviewsList.filter(
                      (r) => Math.round(r.rating) === starNum
                    ).length;
                    const pct = `${Math.round(
                      (countForStar / reviewsList.length) * 100
                    )}%`;
                    return (
                      <View key={starNum} style={styles.barRow}>
                        <Text
                          style={[
                            styles.barLabel,
                            { color: colors.textSecondary },
                          ]}
                        >
                          {starNum}★
                        </Text>
                        <View
                          style={[
                            styles.barTrack,
                            { backgroundColor: colors.divider },
                          ]}
                        >
                          <View
                            style={[
                              styles.barFill,
                              {
                                width: pct as any,
                                backgroundColor: colors.primary,
                              },
                            ]}
                          />
                        </View>
                      </View>
                    );
                  })}
                </View>
              </View>
            )}

            {/* Lista de Reseñas Reales */}
            <View style={{ gap: 12, marginTop: 10 }}>
              {reviewsList.length === 0 ? (
                <View
                  style={[
                    styles.reviewCard,
                    {
                      backgroundColor: colors.cardBackground,
                      borderColor: colors.border,
                      alignItems: 'center',
                      padding: 24,
                    },
                  ]}
                >
                  <MaterialIcons
                    name="rate-review"
                    size={40}
                    color={colors.textSecondary}
                    style={{ marginBottom: 8 }}
                  />
                  <Text
                    style={{
                      fontSize: 13,
                      color: colors.textSecondary,
                      textAlign: 'center',
                      lineHeight: 18,
                    }}
                  >
                    Aún no hay reseñas publicadas para {mainTitle}.
                  </Text>
                </View>
              ) : (
                reviewsList.map((rev) => (
                  <View
                    key={rev.id}
                    style={[
                      styles.reviewCard,
                      {
                        backgroundColor: colors.cardBackground,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <View style={styles.reviewCardHeader}>
                      <View style={styles.reviewUserRow}>
                        {rev.userAvatar ? (
                          <Image
                            source={{ uri: rev.userAvatar }}
                            style={styles.reviewAvatar}
                          />
                        ) : (
                          <View
                            style={[
                              styles.avatarFallback,
                              { backgroundColor: colors.primarySoft },
                            ]}
                          >
                            <Text
                              style={[
                                styles.avatarInitial,
                                { color: colors.primary },
                              ]}
                            >
                              {rev.userName
                                ? rev.userName.charAt(0).toUpperCase()
                                : 'C'}
                            </Text>
                          </View>
                        )}
                        <View style={{ marginLeft: 10, flex: 1 }}>
                          <Text
                            style={[
                              styles.reviewUserName,
                              { color: colors.textPrimary },
                            ]}
                          >
                            {rev.userName}
                          </Text>
                          <Text
                            style={{
                              fontSize: 11,
                              color: colors.textSecondary,
                            }}
                          >
                            Servicio:{' '}
                            <Text
                              style={{
                                color: colors.primary,
                                fontWeight: '600',
                              }}
                            >
                              {rev.serviceTitle || 'Servicio'}
                            </Text>{' '}
                            • {rev.date}
                          </Text>
                        </View>
                      </View>

                      <View style={{ flexDirection: 'row', gap: 2 }}>
                        {[1, 2, 3, 4, 5].map((star) => (
                          <MaterialIcons
                            key={star}
                            name={star <= rev.rating ? 'star' : 'star-border'}
                            size={16}
                            color={
                              star <= rev.rating
                                ? '#FFB800'
                                : colors.textSecondary
                            }
                          />
                        ))}
                      </View>
                    </View>

                    <Text
                      style={[
                        styles.reviewCommentText,
                        { color: colors.textPrimary },
                      ]}
                    >
                      {rev.comment}
                    </Text>

                    {/* Miniatura de la Foto Opcional de la Reseña (Tocar para ver ampliada) */}
                    {rev.photoUrl ? (
                      <TouchableOpacity
                        activeOpacity={0.85}
                        onPress={() => setExpandedReviewPhotoUrl(rev.photoUrl)}
                        style={{
                          alignSelf: 'flex-start',
                          marginTop: 4,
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
                          <MaterialIcons
                            name="zoom-in"
                            size={12}
                            color="#FFFFFF"
                          />
                          <Text
                            style={{
                              color: '#FFFFFF',
                              fontSize: 9,
                              fontWeight: 'bold',
                            }}
                          >
                            Ver
                          </Text>
                        </View>
                      </TouchableOpacity>
                    ) : null}

                    {rev.proReply ? (
                      <View
                        style={{
                          marginTop: 8,
                          marginBottom: 6,
                          padding: 10,
                          borderRadius: 8,
                          backgroundColor: colors.background,
                          borderLeftWidth: 3,
                          borderLeftColor: colors.primary,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 11,
                            fontWeight: 'bold',
                            color: colors.primary,
                            marginBottom: 2,
                          }}
                        >
                          Respuesta de {mainTitle}:
                        </Text>
                        <Text
                          style={{ fontSize: 12, color: colors.textSecondary }}
                        >
                          {rev.proReply}
                        </Text>
                      </View>
                    ) : null}

                    {rev.tags && rev.tags.length > 0 && (
                      <View style={styles.reviewTagsRow}>
                        {rev.tags.map((tag: string, tIdx: number) => (
                          <View
                            key={tIdx}
                            style={[
                              styles.reviewTagBadge,
                              {
                                backgroundColor: colors.background,
                                borderColor: colors.border,
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.reviewTagText,
                                { color: colors.primary },
                              ]}
                            >
                              {tag}
                            </Text>
                          </View>
                        ))}
                      </View>
                    )}
                  </View>
                ))
              )}
            </View>
          </View>

          <View style={{ height: 40 }} />
        </ScrollView>
      )}

      {/* MODAL ESCRIBIR RESEÑA */}
      <Modal
        visible={isAddReviewModalVisible}
        transparent={true}
        animationType="slide"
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
            <View style={styles.modalTitleRow}>
              <MaterialIcons
                name="rate-review"
                size={24}
                color={colors.primary}
              />
              <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
                Calificar y Opinar
              </Text>
            </View>
            <Text
              style={[styles.modalSubTitle, { color: colors.textSecondary }]}
            >
              Comparte tu experiencia con {mainTitle}.
            </Text>

            <View style={styles.starPickerRow}>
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

            <View style={styles.inputGroupModal}>
              <Text
                style={[styles.modalInputLabel, { color: colors.textPrimary }]}
              >
                Tu Nombre
              </Text>
              <TextInput
                style={[
                  styles.modalInput,
                  {
                    backgroundColor: colors.background,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                  },
                ]}
                value={newUserName}
                onChangeText={setNewUserName}
                placeholder="Tu nombre"
                placeholderTextColor={colors.textSecondary}
              />
            </View>

            <View style={styles.inputGroupModal}>
              <Text
                style={[styles.modalInputLabel, { color: colors.textPrimary }]}
              >
                Tu Opinión / Comentario
              </Text>
              <TextInput
                style={[
                  styles.modalInput,
                  {
                    backgroundColor: colors.background,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                    height: 90,
                    textAlignVertical: 'top',
                  },
                ]}
                value={newComment}
                onChangeText={setNewComment}
                multiline
                placeholder="Cuéntanos sobre la atención, puntualidad y el trabajo realizado..."
                placeholderTextColor={colors.textSecondary}
              />
            </View>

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
                  borderRadius: 12,
                  paddingVertical: 10,
                  paddingHorizontal: 14,
                }}
                onPress={async () => {
                  const uri = await pickReviewImageAsync();
                  if (uri) setNewReviewPhotoUri(uri);
                }}
              >
                <Text
                  style={{
                    color: colors.primary,
                    fontWeight: 'bold',
                    fontSize: 13,
                  }}
                >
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
                    Foto del trabajo lista para publicar ✓
                  </Text>
                  <TouchableOpacity
                    onPress={() => setNewReviewPhotoUri(null)}
                    style={{ padding: 4 }}
                  >
                    <MaterialIcons
                      name="delete-outline"
                      size={20}
                      color="#EF4444"
                    />
                  </TouchableOpacity>
                </View>
              )}
            </View>

            <TouchableOpacity
              style={[
                styles.confirmBtn,
                { backgroundColor: colors.primary },
                isSubmittingInlineReview && { opacity: 0.6 },
              ]}
              onPress={handleAddReview}
              disabled={isSubmittingInlineReview}
            >
              {isSubmittingInlineReview ? (
                <>
                  <ActivityIndicator color="#FFFFFF" size="small" style={{ marginRight: 8 }} />
                  <Text style={styles.confirmBtnText}>Publicando...</Text>
                </>
              ) : (
                <>
                  <MaterialIcons
                    name="send"
                    size={18}
                    color="#FFFFFF"
                    style={{ marginRight: 6 }}
                  />
                  <Text style={styles.confirmBtnText}>Publicar Reseña</Text>
                </>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.modalCloseBtn}
              onPress={handleCloseReviewModal}
            >
              <Text
                style={[styles.modalCloseText, { color: colors.textSecondary }]}
              >
                Cancelar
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
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 20,
  },
  imageContainer: {
    position: 'relative',
    width: '100%',
    height: 220,
  },
  heroImage: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  premiumBadge: {
    position: 'absolute',
    top: 14,
    left: 14,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
    gap: 4,
  },
  premiumText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: 'bold',
    letterSpacing: 0.5,
  },
  favButton: {
    position: 'absolute',
    top: 14,
    right: 14,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  mainInfoCard: {
    marginHorizontal: 16,
    marginTop: -24,
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    elevation: 3,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
  titleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 10,
  },
  salonTitle: {
    fontSize: 22,
    fontWeight: 'bold',
  },
  professionalSub: {
    fontSize: 13,
    marginTop: 2,
  },
  categoryBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
  },
  categoryBadgeText: {
    fontSize: 11,
    fontWeight: 'bold',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  ratingBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  ratingText: {
    fontSize: 13,
    fontWeight: 'bold',
  },
  safeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1,
  },
  safeBadgeText: {
    fontSize: 10,
    fontWeight: 'bold',
  },
  locationCard: {
    marginHorizontal: 16,
    marginTop: 14,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1.5,
  },
  locationHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  locationIconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  locationTitle: {
    fontSize: 15,
    fontWeight: 'bold',
  },
  locationZone: {
    fontSize: 12,
    marginTop: 2,
  },
  addressTextContainer: {
    paddingTop: 12,
    borderTopWidth: 1,
  },
  addressRowContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  fullAddressText: {
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
    flexShrink: 1,
  },
  directionsButtonPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 20,
    borderWidth: 1,
    flexShrink: 0,
  },
  directionsButtonPillText: {
    fontWeight: 'bold',
    fontSize: 12,
  },
  bioCard: {
    marginHorizontal: 16,
    marginTop: 14,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
  },
  bioTitle: {
    fontSize: 15,
    fontWeight: 'bold',
  },
  bioText: {
    fontSize: 13,
    lineHeight: 19,
  },
  servicesSection: {
    marginTop: 20,
    paddingHorizontal: 16,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    marginBottom: 12,
  },
  staffCard: {
    width: 148,
    borderRadius: 16,
    padding: 12,
    alignItems: 'center',
  },
  staffAvatar: {
    width: 64,
    height: 64,
    borderRadius: 32,
    marginBottom: 8,
  },
  staffName: {
    fontSize: 13,
    fontWeight: 'bold',
    textAlign: 'center',
  },
  staffRole: {
    fontSize: 11,
    textAlign: 'center',
    marginTop: 2,
    marginBottom: 8,
    minHeight: 28,
  },
  staffSelectBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 12,
    borderWidth: 1,
    width: '100%',
  },
  serviceCard: {
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
  },
  serviceHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  serviceName: {
    fontSize: 16,
    fontWeight: 'bold',
  },
  durationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
  },
  durationText: {
    fontSize: 12,
  },
  servicePrice: {
    fontSize: 18,
    fontWeight: '900',
  },
  bookServiceBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 12,
  },
  bookServiceBtnText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 14,
  },
  reviewsSection: {
    marginTop: 12,
    paddingHorizontal: 16,
  },
  reviewsHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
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
  scoreSummaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 12,
  },
  scoreLeft: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingRight: 16,
    borderRightWidth: 1,
    borderRightColor: '#E4E4E7',
    width: '40%',
  },
  bigScoreText: {
    fontSize: 32,
    fontWeight: '900',
    lineHeight: 36,
  },
  scoreSubText: {
    fontSize: 10,
    textAlign: 'center',
  },
  scoreBarsRight: {
    flex: 1,
    paddingLeft: 16,
    gap: 4,
  },
  barRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  barLabel: {
    fontSize: 10,
    width: 20,
    fontWeight: '600',
  },
  barTrack: {
    flex: 1,
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: 3,
  },
  reviewCard: {
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
  },
  reviewCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  reviewUserRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 8,
  },
  reviewAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
  },
  avatarFallback: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitial: {
    fontSize: 15,
    fontWeight: 'bold',
  },
  reviewUserName: {
    fontSize: 14,
    fontWeight: 'bold',
  },
  reviewCommentText: {
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 10,
  },
  reviewTagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  reviewTagBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1,
  },
  reviewTagText: {
    fontSize: 10,
    fontWeight: 'bold',
  },
  modalBg: {
    flex: 1,
    justifyContent: 'center',
    padding: 20,
  },
  modalContent: {
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
  },
  modalTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: 'bold',
  },
  modalSubTitle: {
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 16,
  },
  starPickerRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 16,
  },
  inputGroupModal: {
    marginBottom: 12,
  },
  modalInputLabel: {
    fontSize: 12,
    fontWeight: 'bold',
    marginBottom: 6,
  },
  modalInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
  },
  confirmBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 12,
    marginTop: 6,
  },
  confirmBtnText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 14,
  },
  modalCloseBtn: {
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 4,
  },
  modalCloseText: {
    fontSize: 14,
    fontWeight: '600',
  },
});
