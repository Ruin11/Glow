import React, { useState, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  Image,
  TouchableOpacity,
  TextInput,
  ScrollView,
  LayoutAnimation,
  UIManager,
  Platform,
  Modal,
  Linking,
  Alert,
  BackHandler,
  Switch,
  ActivityIndicator,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useRouter, useFocusEffect } from 'expo-router';
import { useFavorites } from '../../context/FavoritesContext';
import { useRole } from '../../context/RoleContext';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { GlobalHeader } from '../../components/GlobalHeader';
import { ItemImagePicker } from '../../components/ItemImagePicker';
import { resolveItemImageUrl, uploadItemImage } from '../../services/mediaUploadService';
import {
  UnifiedSearchBar,
  CategoryChip,
  FilterChip,
  UnifiedEmptySearchState,
} from '../../components/FilterChip';
import { auth, db } from '../../config/firebase';
import { handleSafeClose } from '../../utils/navigation';
import { getProPlanConfig, normalizeUnifiedPlanId } from '../../constants/plans';
import {
  EXPLORE_SERVICE_CATEGORIES,
  getCategoryIconName,
} from '../../constants/categories';
import {
  getPublicDisplayName,
  formatPublicUserName,
  cleanServiceTitle,
  normalizeText,
} from '../../utils/privacy';
import { safeOnSnapshot } from '../../utils/safeFirestore';
import {
  ExploreRadiusMeters,
  GeoCoordinates,
  calculateHaversineDistanceMeters,
  extractExactGpsCoordinates,
  formatHyperlocalDistance,
  formatPublicExploreAddress,
  resolveSalonCoordinates,
  requestCurrentClientLocation,
} from '../../utils/location';
import { collection, onSnapshot, query, where, updateDoc, deleteDoc, doc, getDocs, serverTimestamp } from 'firebase/firestore';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

export interface ExploreFeedItem {
  id: string;
  professionalId: string;
  proPlan?: string | null;
  name: string;
  title?: string;
  description?: string;
  professional: string;
  category: string;
  price: string;
  depositPrice?: number;
  modality?: 'salon' | 'home' | 'both';
  homeDeliveryFee?: number;
  coverageZones?: string;
  rating: number;
  reviewCount: number;
  latitude?: number | null;
  longitude?: number | null;
  imageUrl?: string;
  image: string;
  safeSpace: boolean;
  premium: boolean;
  city?: string;
  province?: string;
  neighborhood?: string;
  address: {
    street: string;
    floorDept?: string;
    neighborhood: string;
    city: string;
    province: string;
  };
  staff?: {
    id: string;
    name: string;
    role: string;
    avatar: string;
  }[];
  services: {
    id: string;
    name: string;
    price: string;
    time: string;
  }[];
  reviews: any[];
}

export const CLIENT_DATA_MOCK: ExploreFeedItem[] = [];

const RADIUS_FILTER_OPTIONS: { label: string; meters: ExploreRadiusMeters }[] = [
  { label: '📍 Cerca (100 m)', meters: 100 },
  { label: '500 m', meters: 500 },
  { label: '2 km', meters: 2000 },
  { label: '10 km', meters: 10000 },
  { label: 'Toda la ciudad', meters: null },
];

const ClientFeed = () => {
  const router = useRouter();
  const { colors } = useTheme();
  const { salonAddress } = useRole();
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('Todo');
  const [selectedLocation, setSelectedLocation] = useState('Todo el país');
  const [selectedRadiusMeters, setSelectedRadiusMeters] = useState<ExploreRadiusMeters>(null);
  const [isLocationModalVisible, setLocationModalVisible] = useState(false);
  const [locationSearchInput, setLocationSearchInput] = useState('');
  const [expandedCardId, setExpandedCardId] = useState<string | null>(null);
  const [firestoreServices, setFirestoreServices] = useState<any[]>([]);
  const [activeProProfiles, setActiveProProfiles] = useState<ExploreFeedItem[]>([]);
  const [proPlansByUid, setProPlansByUid] = useState<Record<string, string>>({});
  const [proNamesByUid, setProNamesByUid] = useState<Record<string, string>>({});
  const [proCoordsByUid, setProCoordsByUid] = useState<Record<string, GeoCoordinates>>({});
  const [proLocationsByUid, setProLocationsByUid] = useState<
    Record<
      string,
      {
        city: string;
        province: string;
        neighborhood: string;
        street: string;
        addressText: string;
        hideExactDept: boolean;
        businessName: string;
        fullName: string;
      }
    >
  >({});
  const [proMetricsByUid, setProMetricsByUid] = useState<
    Record<string, { ratingAverage: number; reviewCount: number }>
  >({});
  const [clientLocation, setClientLocation] = useState<GeoCoordinates | null>(null);
  const [gpsStatus, setGpsStatus] = useState<'loading' | 'granted' | 'denied'>('loading');
  const [isHomeFilterActive, setIsHomeFilterActive] = useState(false);
  const { favorites, toggleFavorite } = useFavorites();

  // Solicitar permiso de ubicación GPS en primer plano al abrir Explorar
  const refreshClientGps = useCallback(async () => {
    setGpsStatus('loading');
    const coords = await requestCurrentClientLocation({ highAccuracy: true });
    if (coords) {
      setClientLocation(coords);
      setGpsStatus('granted');
      return coords;
    }
    setGpsStatus('denied');
    return null;
  }, []);

  useEffect(() => {
    let isMounted = true;
    requestCurrentClientLocation({ highAccuracy: true }).then((coords) => {
      if (!isMounted) return;
      if (coords) {
        setClientLocation(coords);
        setGpsStatus('granted');
      } else {
        setGpsStatus('denied');
      }
    });
    return () => {
      isMounted = false;
    };
  }, []);

  const handleSelectRadius = async (meters: ExploreRadiusMeters) => {
    setSelectedRadiusMeters(meters);
    if (meters !== null) {
      setSelectedLocation('Todo el país');
      if (!clientLocation) {
        const live = await refreshClientGps();
        if (!live) {
          Alert.alert(
            'GPS no disponible',
            'Otorgá permiso de ubicación para filtrar por cercanía exacta en metros, o usá el buscador por barrio/ciudad.'
          );
        }
      }
    }
  };

  // Escuchar planes activos, nombres comerciales/reales, ciudad/provincia, coordenadas y calificación promedio de los profesionales en users/{uid}
  useEffect(() => {
    const unsubUsers = safeOnSnapshot(
      collection(db, 'users'),
      (snap: any) => {
        const planMap: Record<string, string> = {};
        const namesMap: Record<string, string> = {};
        const coordsMap: Record<string, GeoCoordinates> = {};
        const locationsMap: Record<
          string,
          {
            city: string;
            province: string;
            neighborhood: string;
            street: string;
            addressText: string;
            hideExactDept: boolean;
            businessName: string;
            fullName: string;
          }
        > = {};
        const metricsMap: Record<string, { ratingAverage: number; reviewCount: number }> = {};
        const liveProProfileCards: ExploreFeedItem[] = [];
        snap.forEach((uDoc: any) => {
          const d = uDoc.data();
          planMap[uDoc.id] = normalizeUnifiedPlanId(d);
          const resolvedName = getPublicDisplayName(d, 'Profesional');
          if (resolvedName) {
            namesMap[uDoc.id] = resolvedName;
          }
          const exactCoords = extractExactGpsCoordinates(d);
          const resolvedCoords = exactCoords || resolveSalonCoordinates(d, uDoc.id);
          if (resolvedCoords) {
            coordsMap[uDoc.id] = resolvedCoords;
          }

          const rawAddrObj =
            typeof d?.address === 'object' && d?.address !== null ? d.address : {};
          const rawSalonAddr =
            typeof d?.salonAddress === 'object' && d?.salonAddress !== null
              ? d.salonAddress
              : {};

          const uCity = String(
            d?.city || rawSalonAddr.city || rawAddrObj.city || ''
          ).trim();
          const uProvince = String(
            d?.province || rawSalonAddr.province || rawAddrObj.province || ''
          ).trim();
          const uNeighborhood = String(
            d?.neighborhood ||
              rawSalonAddr.neighborhood ||
              rawAddrObj.neighborhood ||
              ''
          ).trim();
          const uStreet = String(
            rawSalonAddr.street ||
              (typeof d?.address === 'string' ? d.address : rawAddrObj.street) ||
              ''
          ).trim();
          const uAddressText = String(d?.addressText || '').trim();
          const uHideExactDept = Boolean(d?.hideExactDept);
          const uBusinessName = String(
            d?.businessName ||
              d?.salonName ||
              d?.studioName ||
              d?.storeName ||
              d?.fiscalSettings?.businessName ||
              ''
          ).trim();
          const uFullName = String(
            d?.fullName || d?.name || d?.displayName || ''
          ).trim();

          locationsMap[uDoc.id] = {
            city: uCity,
            province: uProvince,
            neighborhood: uNeighborhood,
            street: uStreet,
            addressText: uAddressText,
            hideExactDept: uHideExactDept,
            businessName: uBusinessName.includes('@') ? '' : uBusinessName,
            fullName: uFullName.includes('@') ? '' : uFullName,
          };

          const count = Number(d?.reviewCount || d?.totalReviews || 0);
          const avg =
            typeof d?.ratingAverage === 'number'
              ? d.ratingAverage
              : typeof d?.rating === 'number'
                ? d.rating
                : count > 0 && typeof d?.ratingSum === 'number'
                  ? Number((d.ratingSum / count).toFixed(1))
                  : 0;
          if (avg > 0 || count > 0) {
            metricsMap[uDoc.id] = {
              ratingAverage: avg,
              reviewCount: count,
            };
          }

          // Perfil profesional activo visible en Explorar en tiempo real (incluso si acaba de activar GPS y aún no cargó servicios individuales)
          const upperRole = String(d?.role || '').toUpperCase().trim();
          const isActivePro =
            d?.isVisibleInExplore !== false &&
            (d?.isProfessional === true ||
              d?.isVisibleInExplore === true ||
              upperRole === 'PROFESIONAL' ||
              upperRole === 'PROFESSIONAL');
          if (isActivePro && (exactCoords || uAddressText || uCity)) {
            const profileTitle =
              (uBusinessName && !uBusinessName.includes('@') ? uBusinessName : '') ||
              resolvedName ||
              'Estudio de Belleza';
            liveProProfileCards.push({
              id: `pro_profile_${uDoc.id}`,
              professionalId: uDoc.id,
              proPlan: planMap[uDoc.id] || d?.proPlan || 'free',
              name: profileTitle,
              title: profileTitle,
              description: String(d?.bio || d?.salonDescription || 'Servicios de belleza y bienestar').trim(),
              professional: resolvedName || 'Profesional',
              category: String(d?.specialty || d?.primaryCategory || 'Estética').trim(),
              price: 'Consultar servicios',
              modality: d?.modality || 'salon',
              rating: avg || 5.0,
              reviewCount: count,
              latitude: exactCoords?.latitude ?? resolvedCoords?.latitude ?? null,
              longitude: exactCoords?.longitude ?? resolvedCoords?.longitude ?? null,
              imageUrl: d?.photoURL || d?.profileImage || '',
              image: d?.photoURL || d?.profileImage || '',
              safeSpace: true,
              premium: planMap[uDoc.id] === 'studio',
              city: uCity,
              province: uProvince,
              neighborhood: uNeighborhood,
              address: {
                street: uStreet,
                neighborhood: uNeighborhood,
                city: uCity,
                province: uProvince,
              },
              services: [],
              reviews: [],
            });
          }
        });
        setProPlansByUid(planMap);
        setProNamesByUid(namesMap);
        setProCoordsByUid(coordsMap);
        setProLocationsByUid(locationsMap);
        setProMetricsByUid(metricsMap);
        setActiveProProfiles(liveProProfileCards);
      },
      'ExploreFeed:users'
    );
    return () => unsubUsers();
  }, []);

  // Escuchar la colección de servicios activos en Firestore en tiempo real
  useEffect(() => {
    const q = query(
      collection(db, 'services'),
      where('isActive', '==', true)
    );

    const unsubscribe = safeOnSnapshot(
      q,
      (snapshot: any) => {
        const loadedServices: any[] = [];

        snapshot.forEach((docSnap: any) => {
          const data = docSnap.data();
          const rawPrice =
            typeof data.price === 'number'
              ? data.price
              : Number(String(data.price ?? '12000').replace(/\./g, '').replace(',', '.')) || 12000;
          const formattedPrice = `Desde $${Number(rawPrice).toLocaleString('es-AR')}`;

          const cleanedServiceTitle = cleanServiceTitle(
            data.title || data.name,
            'Servicio Noon'
          );

          const rawAddr =
            typeof data.address === 'object' && data.address !== null
              ? data.address
              : {};
          const sCity = String(data.city || rawAddr.city || '').trim();
          const sProvince = String(data.province || rawAddr.province || '').trim();
          const sNeighborhood = String(
            data.neighborhood || rawAddr.neighborhood || ''
          ).trim();
          const sStreet = String(
            typeof data.address === 'string'
              ? data.address
              : rawAddr.street || ''
          ).trim();

          loadedServices.push({
            id: docSnap.id,
            professionalId: data.professionalId || data.proId || docSnap.id,
            proPlan: data.proPlan || null,
            name: cleanedServiceTitle,
            title: cleanedServiceTitle,
            description: cleanServiceTitle(data.description || '', ''),
            professional: getPublicDisplayName(
              data.professionalName || data.professional,
              'Profesional Noon'
            ),
            category: data.category || 'Estética',
            price: formattedPrice,
            depositPrice: Number(data.depositPrice) || 3600,
            modality: data.modality || 'salon',
            homeDeliveryFee: Number(data.homeDeliveryFee) || 0,
            coverageZones: data.coverageZones || '',
            rating: data.rating || 5.0,
            reviewCount: data.reviewCount || 0,
            latitude: data.location?.lat ?? data.latitude ?? rawAddr.lat ?? rawAddr.latitude ?? null,
            longitude: data.location?.lng ?? data.longitude ?? rawAddr.lng ?? rawAddr.longitude ?? null,
            addressText: data.addressText || '',
            hideExactDept: Boolean(data.hideExactDept),
            imageUrl: resolveItemImageUrl(data) || '',
            image: resolveItemImageUrl(data) || '',
            safeSpace: data.safeSpace ?? true,
            premium: data.premium ?? true,
            city: sCity,
            province: sProvince,
            neighborhood: sNeighborhood,
            address: {
              street: sStreet,
              neighborhood: sNeighborhood,
              city: sCity,
              province: sProvince,
            },
            services: [
              {
                id: docSnap.id,
                name: cleanedServiceTitle,
                price: `$${rawPrice.toLocaleString('es-AR')}`,
                time: data.duration ? `${data.duration} min` : data.time || '1.5h',
              },
            ],
            reviews: data.reviews || [],
          });
        });

        setFirestoreServices(loadedServices);
      },
      'ExploreFeed:services'
    );

    return () => unsubscribe();
  }, []);

  // Combinar servicios activos + perfiles profesionales recién creados/actualizados con GPS en tiempo real (sin duplicar profesional)
  const professionalIdsWithServices = new Set(
    firestoreServices.map((s) => String(s.professionalId || '').trim()).filter(Boolean)
  );
  const combinedFeedData = [
    ...firestoreServices,
    ...activeProProfiles.filter(
      (p) => !professionalIdsWithServices.has(String(p.professionalId || '').trim())
    ),
    ...CLIENT_DATA_MOCK.filter((m) => !firestoreServices.some((f) => f.id === m.id)),
  ];

  // Resolver la ubicación y nombres del profesional priorizando users/{uid} y el documento del servicio
  const resolveItemLocation = useCallback(
    (item: any) => {
      const targetProId = item.professionalId || item.id;
      const proLoc = proLocationsByUid[targetProId];
      const rawAddr =
        typeof item.address === 'object' && item.address !== null ? item.address : {};

      const city = String(
        proLoc?.city || item.city || rawAddr.city || ''
      ).trim();
      const province = String(
        proLoc?.province || item.province || rawAddr.province || ''
      ).trim();
      const neighborhood = String(
        proLoc?.neighborhood || item.neighborhood || rawAddr.neighborhood || ''
      ).trim();
      const street = String(
        proLoc?.street ||
          (typeof item.address === 'string' ? item.address : rawAddr.street) ||
          ''
      ).trim();
      const addressText = String(proLoc?.addressText || item.addressText || '').trim();
      const hideExactDept = Boolean(proLoc?.hideExactDept || item.hideExactDept);

      return {
        city,
        province,
        neighborhood,
        street,
        addressText,
        hideExactDept,
        businessName: proLoc?.businessName || '',
        fullName: proLoc?.fullName || '',
      };
    },
    [proLocationsByUid]
  );

  // Lista dinámica de ciudades únicas presentes en los profesionales/tiendas/servicios activos en Firestore
  const dynamicCitiesList = React.useMemo(() => {
    const cityMap = new Map<string, string>();

    const registerCity = (rawCity?: string) => {
      const clean = String(rawCity || '').trim();
      if (!clean) return;
      const norm = normalizeText(clean);
      if (
        !norm ||
        norm === 'todas' ||
        norm === 'todo el pais' ||
        norm === 'cerca de mi'
      ) {
        return;
      }
      if (!cityMap.has(norm)) {
        cityMap.set(norm, clean);
      }
    };

    Object.values(proLocationsByUid).forEach((loc) => {
      registerCity(loc.city);
    });

    combinedFeedData.forEach((item) => {
      const loc = resolveItemLocation(item);
      registerCity(loc.city);
    });

    const sortedDynamicCities = Array.from(cityMap.values()).sort((a, b) =>
      a.localeCompare(b, 'es', { sensitivity: 'base' })
    );

    return ['Todo el país', 'Cerca de mí', ...sortedDynamicCities];
  }, [proLocationsByUid, combinedFeedData, resolveItemLocation]);

  const getItemDistanceMeters = useCallback(
    (item: any): number | null => {
      if (!clientLocation) return null;
      const proId = item.professionalId || item.id;
      const targetCoords =
        proCoordsByUid[proId] ||
        extractExactGpsCoordinates(item) ||
        resolveSalonCoordinates(item, proId);
      if (!targetCoords) return null;
      return calculateHaversineDistanceMeters(
        clientLocation.latitude,
        clientLocation.longitude,
        targetCoords.latitude,
        targetCoords.longitude
      );
    },
    [clientLocation, proCoordsByUid]
  );

  const filteredData = combinedFeedData
    .filter((item) => {
      const targetProId = (item as any).professionalId || item.id;
      const resolvedProName =
        proNamesByUid[targetProId] ||
        getPublicDisplayName(item.professional, 'Profesional');
      const loc = resolveItemLocation(item);
      const qNorm = normalizeText(searchQuery);

      // Búsqueda multi-campo insensible a tildes y mayúsculas (respaldo si no hay GPS)
      const matchesSearch =
        !qNorm ||
        normalizeText(item.name).includes(qNorm) ||
        normalizeText((item as any).title).includes(qNorm) ||
        normalizeText((item as any).description).includes(qNorm) ||
        normalizeText(item.category).includes(qNorm) ||
        normalizeText(resolvedProName).includes(qNorm) ||
        normalizeText(loc.businessName).includes(qNorm) ||
        normalizeText(loc.fullName).includes(qNorm) ||
        normalizeText(loc.addressText).includes(qNorm) ||
        normalizeText(loc.city).includes(qNorm) ||
        normalizeText(loc.province).includes(qNorm) ||
        normalizeText(loc.neighborhood).includes(qNorm) ||
        normalizeText(loc.street).includes(qNorm) ||
        normalizeText((item as any).coverageZones).includes(qNorm) ||
        (Array.isArray(item.services) &&
          item.services.some((s: any) => normalizeText(s.name).includes(qNorm)));

      let matchesCategory = selectedCategory === 'Todo' || item.category === selectedCategory;
      if (!matchesCategory && selectedCategory === 'Masajes') {
        const textBlob = normalizeText(
          `${item.name} ${(item as any).description || ''} ${item.category} ${(
            item.services || []
          )
            .map((s: any) => s.name)
            .join(' ')}`
        );
        matchesCategory =
          textBlob.includes('masaje') ||
          textBlob.includes('descontracturante') ||
          textBlob.includes('relajante') ||
          textBlob.includes('spa');
      }

      // Filtro hiperlocal por radio en metros (100 m / 500 m / 2 km / 10 km)
      let matchesRadius = true;
      if (selectedRadiusMeters !== null && clientLocation) {
        const distMeters = getItemDistanceMeters(item);
        matchesRadius = distMeters !== null && distMeters <= selectedRadiusMeters;
      }

      let matchesLocation = true;
      if (
        selectedLocation === 'Todo el país' ||
        selectedLocation === 'Todas' ||
        selectedLocation === 'Cerca de mí'
      ) {
        matchesLocation = true;
      } else {
        const selNorm = normalizeText(selectedLocation);
        matchesLocation =
          normalizeText(loc.city) === selNorm ||
          normalizeText(loc.city).includes(selNorm) ||
          normalizeText(loc.province) === selNorm ||
          normalizeText(loc.neighborhood).includes(selNorm) ||
          normalizeText(loc.addressText).includes(selNorm) ||
          normalizeText((item as any).coverageZones).includes(selNorm);
      }

      const itemModality = (item as any).modality || 'salon';
      const matchesHomeModality =
        !isHomeFilterActive || itemModality === 'home' || itemModality === 'both';

      return (
        matchesSearch &&
        matchesCategory &&
        matchesRadius &&
        matchesLocation &&
        matchesHomeModality
      );
    })
    .sort((a, b) => {
      // Ordenamiento por defecto de MÁS CERCANO a MÁS LEJANO usando distancia Haversine real en metros
      const distA = getItemDistanceMeters(a);
      const distB = getItemDistanceMeters(b);
      if (distA !== null && distB !== null && Math.abs(distA - distB) > 5) {
        return distA - distB;
      }
      if (distA !== null && distB === null) return -1;
      if (distA === null && distB !== null) return 1;

      const proIdA = (a as any).professionalId || a.id;
      const proIdB = (b as any).professionalId || b.id;
      const planA = proPlansByUid[proIdA] || (a as any).proPlan || (a.id === '1' ? 'integral' : 'base');
      const planB = proPlansByUid[proIdB] || (b as any).proPlan || (b.id === '1' ? 'integral' : 'base');
      const rankA = getProPlanConfig(planA).explorePriority;
      const rankB = getProPlanConfig(planB).explorePriority;
      if (rankA !== rankB) {
        return rankB - rankA;
      }

      const ratingA =
        proMetricsByUid[proIdA]?.ratingAverage ??
        Number((a as any).ratingAverage ?? a.rating ?? 0);
      const ratingB =
        proMetricsByUid[proIdB]?.ratingAverage ??
        Number((b as any).ratingAverage ?? b.rating ?? 0);
      if (ratingB !== ratingA) {
        return ratingB - ratingA;
      }

      const countA =
        proMetricsByUid[proIdA]?.reviewCount ?? Number(a.reviewCount ?? 0);
      const countB =
        proMetricsByUid[proIdB]?.reviewCount ?? Number(b.reviewCount ?? 0);
      return countB - countA;
    });

  const toggleExpand = (id: string) => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpandedCardId(expandedCardId === id ? null : id);
  };

  const handleOpenMaps = (address: {
    street?: string;
    neighborhood?: string;
    city?: string;
    province?: string;
  }) => {
    const parts = [
      address.street,
      address.neighborhood,
      address.city,
      address.province,
    ].filter(Boolean);
    const queryStr = encodeURIComponent(parts.join(', ') || 'Argentina');
    const mapsUrl =
      Platform.OS === 'ios'
        ? `https://maps.apple.com/?q=${queryStr}`
        : `https://www.google.com/maps/search/?api=1&query=${queryStr}`;

    Linking.openURL(mapsUrl).catch(() => {
      Alert.alert('Error', 'No se pudo abrir la aplicación de mapas.');
    });
  };

  const filteredCitiesList = dynamicCitiesList.filter((city) =>
    normalizeText(city).includes(normalizeText(locationSearchInput))
  );

  const handleSalonPress = (professionalIdOrItemId: string) => {
    router.push(`/salon/${professionalIdOrItemId}` as any);
  };

  const handleBookPress = (itemId: string, serviceId?: string) => {
    const targetServiceId = serviceId || itemId;
    router.push({
      pathname: '/booking/[id]' as any,
      params: { id: targetServiceId, serviceId: targetServiceId },
    });
  };

  const renderItem = ({ item }: { item: (typeof CLIENT_DATA_MOCK)[0] }) => {
    const isExpanded = expandedCardId === item.id;
    const isFav = favorites.includes(item.id);
    const targetProId = (item as any).professionalId || item.id;
    const resolvedItemPlan = normalizeUnifiedPlanId(
      proPlansByUid[targetProId] ||
        (item as any).proPlan ||
        (item.id === '1' ? 'integral' : 'base')
    );
    const itemPlanConfig = getProPlanConfig(resolvedItemPlan);

    return (
      <View
        style={[
          styles.card,
          {
            backgroundColor: colors.cardBackground,
            borderColor:
              resolvedItemPlan === 'integral'
                ? colors.primary
                : resolvedItemPlan === 'pro'
                  ? '#009EE3'
                  : colors.border,
            borderWidth: resolvedItemPlan === 'integral' ? 2 : 1,
          },
        ]}
      >
        <TouchableOpacity
          activeOpacity={0.9}
          onPress={() => handleSalonPress(targetProId)}
          style={styles.imageWrapper}
        >
          {resolveItemImageUrl(item) ? (
            <Image source={{ uri: resolveItemImageUrl(item)! }} style={styles.image} />
          ) : (
            <View
              style={[
                styles.image,
                {
                  backgroundColor: '#FBF7F2',
                  alignItems: 'center',
                  justifyContent: 'center',
                },
              ]}
            >
              <MaterialIcons name="spa" size={44} color={colors.primary} />
            </View>
          )}
          {itemPlanConfig.badgeLabel && (
            <View
              style={[
                styles.premiumBadge,
                {
                  backgroundColor:
                    resolvedItemPlan === 'integral' ? colors.primary : '#009EE3',
                },
              ]}
            >
              <MaterialIcons
                name={resolvedItemPlan === 'integral' ? 'workspace-premium' : 'verified'}
                size={14}
                color="#FFFFFF"
              />
              <Text style={styles.premiumText}>
                {itemPlanConfig.badgeLabel.toUpperCase()}
              </Text>
            </View>
          )}
          <TouchableOpacity
            style={[styles.favoriteButton, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}
            onPress={() => toggleFavorite(item.id)}
          >
            <MaterialIcons
              name={isFav ? 'favorite' : 'favorite-border'}
              size={22}
              color={isFav ? colors.primary : colors.textSecondary}
            />
          </TouchableOpacity>
        </TouchableOpacity>

        <View style={styles.infoContainer}>
          <TouchableOpacity activeOpacity={0.9} onPress={() => handleSalonPress(targetProId)} style={styles.cardHeader}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.name, { color: colors.textPrimary }]}>
                {cleanServiceTitle(item.name, 'Servicio Noon')}
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
                <Text style={[styles.professionalName, { color: colors.primary, fontWeight: '600' }]}>
                  por {proNamesByUid[targetProId] || getPublicDisplayName(item.professional, 'Profesional Noon')} ✓
                </Text>
                <Text style={{ color: colors.textSecondary, fontSize: 11 }}>•</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                  <MaterialIcons name="star" size={14} color="#FFB800" />
                  <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.textPrimary }}>
                    {(proMetricsByUid[targetProId]?.ratingAverage ?? item.rating ?? 5.0).toFixed(1)}{' '}
                    <Text style={{ color: colors.textSecondary, fontWeight: 'normal' }}>
                      ({proMetricsByUid[targetProId]?.reviewCount ?? item.reviewCount ?? 0})
                    </Text>
                  </Text>
                </View>
                {(() => {
                  const distanceMeters = getItemDistanceMeters(item);
                  const distanceLabel = formatHyperlocalDistance(distanceMeters);
                  if (!distanceLabel) return null;
                  const isUltraClose = typeof distanceMeters === 'number' && distanceMeters < 500;
                  return (
                    <>
                      <Text style={{ color: colors.textSecondary, fontSize: 11 }}>•</Text>
                      <View
                        style={{
                          backgroundColor: isUltraClose ? '#DCFCE7' : colors.primarySoft,
                          borderWidth: 1,
                          borderColor: isUltraClose ? '#86EFAC' : colors.primary,
                          paddingHorizontal: 7,
                          paddingVertical: 2,
                          borderRadius: 8,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 11,
                            fontWeight: '800',
                            color: isUltraClose ? '#15803D' : colors.primary,
                          }}
                        >
                          📍 {distanceLabel}
                        </Text>
                      </View>
                    </>
                  );
                })()}
              </View>
            </View>
            <View
              style={[
                styles.categoryPillSmall,
                {
                  backgroundColor: colors.primarySoft,
                  borderColor: colors.primary,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 4,
                },
              ]}
            >
              <MaterialIcons
                name={getCategoryIconName(item.category) as any}
                size={12}
                color={colors.primary}
              />
              <Text style={[styles.categoryPillTextSmall, { color: colors.primary }]}>
                {item.category}
              </Text>
            </View>
          </TouchableOpacity>

          {/* Bloque de Ubicación Privada/Pública Responsivo con Botón Cómo Llegar */}
          {(() => {
            const loc = resolveItemLocation(item);
            const distMeters = getItemDistanceMeters(item);
            const fullLocationLabel = formatPublicExploreAddress({
              street: loc.street,
              neighborhood: loc.neighborhood,
              city: loc.city,
              province: loc.province,
              addressText: loc.addressText,
              hideExactDept: loc.hideExactDept,
              distanceMeters: distMeters,
            });

            return (
              <View style={[styles.cardAddressRow, { borderTopColor: colors.divider, borderBottomColor: colors.divider }]}>
                <View style={{ flex: 1, flexShrink: 1, flexDirection: 'row', alignItems: 'center' }}>
                  <MaterialIcons name="location-on" size={16} color={colors.primary} style={{ marginRight: 4, flexShrink: 0 }} />
                  <Text style={[styles.cardAddressText, { color: colors.textSecondary, flexShrink: 1 }]} numberOfLines={1}>
                    {fullLocationLabel}
                  </Text>
                </View>

                {!loc.hideExactDept && (
                  <TouchableOpacity
                    style={[styles.howToGetBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}
                    onPress={() => handleOpenMaps(loc)}
                    activeOpacity={0.8}
                  >
                    <MaterialIcons name="directions" size={14} color={colors.primary} style={{ marginRight: 4, flexShrink: 0 }} />
                    <Text style={[styles.howToGetBtnText, { color: colors.primary }]}>Cómo llegar</Text>
                  </TouchableOpacity>
                )}
              </View>
            );
          })()}

          <View style={styles.footerRow}>
            <Text style={[styles.price, { color: colors.primaryDark }]}>{item.price}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              {((item as any).modality === 'home' || (item as any).modality === 'both') && (
                <View
                  style={[
                    styles.badgeContainer,
                    { backgroundColor: colors.primarySoft, borderColor: colors.primary },
                  ]}
                >
                  <Text style={[styles.badgeText, { color: colors.primary }]}>
                    {(item as any).modality === 'both' ? '🏠 Salón y Domicilio' : '🏠 A domicilio'}
                  </Text>
                </View>
              )}
              {item.safeSpace && (
                <View style={[styles.badgeContainer, { backgroundColor: colors.successSoft, borderColor: colors.success }]}>
                  <MaterialIcons name="verified-user" size={12} color={colors.success} style={{ marginRight: 4 }} />
                  <Text style={[styles.badgeText, { color: colors.success }]}>Espacio Seguro</Text>
                </View>
              )}
            </View>
          </View>

          {isExpanded ? (
            <View style={[styles.servicesContainer, { borderTopColor: colors.divider }]}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <Text style={[styles.servicesTitle, { color: colors.textPrimary }]}>Selecciona un servicio</Text>
                <TouchableOpacity onPress={() => handleSalonPress(targetProId)}>
                  <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.primary }}>Ver Estudio →</Text>
                </TouchableOpacity>
              </View>
              {item.services.map((service) => (
                <TouchableOpacity
                  key={service.id}
                  style={[styles.serviceItem, { backgroundColor: colors.background, borderColor: colors.border }]}
                  onPress={() => handleBookPress(item.id, service.id)}
                >
                  <View style={styles.serviceItemLeft}>
                    <Text style={[styles.serviceName, { color: colors.textPrimary }]}>{service.name}</Text>
                    <View style={styles.serviceTimeContainer}>
                      <MaterialIcons name="schedule" size={12} color={colors.textSecondary} />
                      <Text style={[styles.serviceTime, { color: colors.textSecondary }]}>{service.time}</Text>
                    </View>
                  </View>
                  <View style={styles.serviceItemRight}>
                    <Text style={[styles.servicePrice, { color: colors.primaryDark }]}>{service.price}</Text>
                    <View style={[styles.bookIconContainer, { backgroundColor: colors.primary }]}>
                      <MaterialIcons name="chevron-right" size={20} color="#FFFFFF" />
                    </View>
                  </View>
                </TouchableOpacity>
              ))}
            </View>
          ) : (
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
              <TouchableOpacity
                style={[styles.bookButton, { backgroundColor: colors.primary, flex: 1 }]}
                onPress={() => handleSalonPress(targetProId)}
              >
                <Text style={styles.bookButtonText}>Ver Estudio / Reservar</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.bookButtonOutline, { borderColor: colors.primary, backgroundColor: colors.primarySoft }]}
                onPress={() => toggleExpand(item.id)}
              >
                <MaterialIcons name="list-alt" size={18} color={colors.primary} />
              </TouchableOpacity>
            </View>
          )}
        </View>
      </View>
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <GlobalHeader />

      {/* Barra de Búsqueda por Texto (salón, servicio, barrio o ciudad — respaldo sin GPS) */}
      <UnifiedSearchBar
        value={searchQuery}
        onChangeText={setSearchQuery}
        placeholder="Buscar salón, servicio, barrio o ciudad..."
      />

      {/* Aviso compacto si el usuario no otorgó permiso GPS */}
      {gpsStatus === 'denied' && (
        <View
          style={{
            marginHorizontal: 16,
            marginTop: 8,
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderRadius: 10,
            backgroundColor: colors.primarySoft,
            borderWidth: 1,
            borderColor: colors.primary,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
            <MaterialIcons name="location-off" size={16} color={colors.primary} />
            <Text style={{ fontSize: 11, color: colors.textPrimary, flex: 1 }}>
              Activá tu GPS para ver profesionales a metros tuyo o buscá por ciudad.
            </Text>
          </View>
          <TouchableOpacity
            onPress={refreshClientGps}
            style={{
              backgroundColor: colors.primary,
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: 8,
            }}
          >
            <Text style={{ fontSize: 11, fontWeight: '800', color: '#FFFFFF' }}>Activar GPS</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Fila 1 — Selector Rápido de Radio Hiperlocal ("Cerca (100 m)", "500 m", "2 km", "10 km", "Toda la ciudad") + Respaldo Ciudad */}
      <View style={styles.filterBar}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterBarContainer}
        >
          {RADIUS_FILTER_OPTIONS.map((opt) => (
            <FilterChip
              key={opt.label}
              label={opt.label}
              active={selectedRadiusMeters === opt.meters && selectedLocation === 'Todo el país'}
              onPress={() => handleSelectRadius(opt.meters)}
            />
          ))}

          <FilterChip
            label="🏠 A domicilio"
            active={isHomeFilterActive}
            onPress={() => setIsHomeFilterActive((prev) => !prev)}
          />

          <FilterChip
            label={
              selectedLocation === 'Todo el país'
                ? '🏙️ Elegir ciudad'
                : `📍 ${selectedLocation}`
            }
            active={selectedLocation !== 'Todo el país'}
            onPress={() => setLocationModalVisible(true)}
            showDropdownArrow
          />
        </ScrollView>
      </View>

      {/* Fila 2 — Píldoras de Categorías */}
      <View style={styles.categoriesWrapper}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.categoriesContainer}
        >
          {EXPLORE_SERVICE_CATEGORIES.map((catItem) => {
            const isActive = selectedCategory === catItem.label;
            return (
              <CategoryChip
                key={catItem.id}
                label={catItem.label}
                iconName={catItem.icon}
                active={isActive}
                onPress={() => setSelectedCategory(catItem.label)}
              />
            );
          })}
        </ScrollView>
      </View>

      {/* Lista de Salones o Estado Vacío Unificado */}
      {filteredData.length === 0 ? (
        <UnifiedEmptySearchState
          searchQuery={searchQuery}
          isNearMeActive={selectedRadiusMeters !== null}
          activeLocationLabel={
            selectedRadiusMeters !== null
              ? selectedRadiusMeters < 1000
                ? `Radio ${selectedRadiusMeters} m`
                : `Radio ${selectedRadiusMeters / 1000} km`
              : selectedLocation
          }
          onResetAllCountry={() => {
            setSelectedLocation('Todo el país');
            setSelectedRadiusMeters(null);
            setIsHomeFilterActive(false);
            setSelectedCategory('Todo');
            setSearchQuery('');
          }}
        />
      ) : (
        <FlatList
          data={filteredData}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={styles.listContainer}
          showsVerticalScrollIndicator={false}
        />
      )}

      {/* MODAL SELECTOR DE UBICACIÓN */}
      <Modal visible={isLocationModalVisible} transparent={true} animationType="slide">
        <View style={[styles.modalBg, { backgroundColor: colors.overlay }]}>
          <View style={[styles.modalContent, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
            <View style={styles.modalTitleRow}>
              <MaterialIcons name="add-location-alt" size={24} color={colors.primary} />
              <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>Seleccionar Ciudad / Ubicación</Text>
            </View>
            <Text style={[styles.modalSubTitle, { color: colors.textSecondary }]}>
              Explora profesionales en todo el país, filtra por una ciudad activa o usa tu GPS con "📍 Cerca de mí".
            </Text>

            {/* Buscador de Ciudades */}
            <View style={[styles.searchContainer, { backgroundColor: colors.background, borderColor: colors.border, marginBottom: 16 }]}>
              <MaterialIcons name="search" size={20} color={colors.textSecondary} style={{ marginLeft: 8 }} />
              <TextInput
                style={[styles.searchInput, { color: colors.textPrimary }]}
                placeholder="Filtrar ciudad de la lista..."
                placeholderTextColor={colors.textSecondary}
                value={locationSearchInput}
                onChangeText={setLocationSearchInput}
              />
              {locationSearchInput.length > 0 && (
                <TouchableOpacity onPress={() => setLocationSearchInput('')} style={{ paddingHorizontal: 6 }}>
                  <MaterialIcons name="close" size={18} color={colors.textSecondary} />
                </TouchableOpacity>
              )}
            </View>

            <ScrollView style={{ maxHeight: 280 }} showsVerticalScrollIndicator={false}>
              {filteredCitiesList.map((city) => {
                const isSelected = selectedLocation === city;
                const displayCityLabel =
                  city === 'Todo el país'
                    ? '🇦🇷 Todo el país'
                    : city === 'Cerca de mí'
                      ? '📍 Cerca de mí'
                      : city;
                return (
                  <TouchableOpacity
                    key={city}
                    style={[
                      styles.cityOptionRow,
                      { borderBottomColor: colors.divider },
                      isSelected && { backgroundColor: colors.primarySoft, borderRadius: 10 },
                    ]}
                    onPress={async () => {
                      setLocationModalVisible(false);
                      if (city === 'Cerca de mí') {
                        await handleSelectRadius(500);
                      } else {
                        setSelectedRadiusMeters(null);
                        setSelectedLocation(city);
                      }
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                      <MaterialIcons
                        name={
                          city === 'Todo el país'
                            ? 'public'
                            : city === 'Cerca de mí'
                              ? 'my-location'
                              : 'location-city'
                        }
                        size={20}
                        color={isSelected ? colors.primary : colors.textSecondary}
                        style={{ marginRight: 10 }}
                      />
                      <Text style={[styles.cityOptionText, { color: isSelected ? colors.primary : colors.textPrimary }, isSelected && { fontWeight: 'bold' }]}>
                        {displayCityLabel}
                      </Text>
                    </View>
                    {isSelected && <MaterialIcons name="check" size={20} color={colors.primary} />}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            <TouchableOpacity style={styles.modalCloseBtn} onPress={() => setLocationModalVisible(false)}>
              <Text style={[styles.modalCloseText, { color: colors.textSecondary }]}>Cerrar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const ProfessionalFeed = () => {
  const { isPro } = useRole();
  const { colors } = useTheme();
  const router = useRouter();

  const [proServices, setProServices] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const currentProUid = auth.currentUser?.uid || '';
    if (!currentProUid) {
      setProServices([]);
      setLoading(false);
      return;
    }

    // Escuchar en tiempo real los servicios de este profesional
    const servicesRef = collection(db, 'services');
    const q = query(
      servicesRef,
      where('professionalId', '==', currentProUid)
    );

    const unsubscribe = safeOnSnapshot(
      q,
      (snapshot: any) => {
        const servicesList: any[] = [];
        snapshot.forEach((docSnap: any) => {
          const data = docSnap.data();
          const cleanProPrice =
            typeof data.price === 'number'
              ? data.price
              : Number(String(data.price ?? '0').replace(/\./g, '').replace(',', '.')) || 0;
          const cleanProDeposit =
            typeof data.depositPrice === 'number'
              ? data.depositPrice
              : Number(String(data.depositPrice || data.depositValue || '3600').replace(/\./g, '').replace(',', '.')) || 3600;
          servicesList.push({
            id: docSnap.id,
            title: cleanServiceTitle(data.title || data.name, 'Servicio Publicado'),
            description: cleanServiceTitle(data.description || '', ''),
            price: cleanProPrice,
            depositPrice: cleanProDeposit,
            duration: Number(data.duration) || 60,
            time: data.time || `${data.duration || 60} min`,
            category: data.category || 'Estética',
            imageUrl: resolveItemImageUrl(data) || '',
            isActive: data.isActive !== false,
          });
        });

        setProServices(servicesList);
        setLoading(false);
      },
      'ProFeed:services',
      () => {
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, []);

  const handleToggleActive = async (serviceId: string, currentStatus: boolean) => {
    try {
      await updateDoc(doc(db, 'services', serviceId), {
        isActive: !currentStatus,
        updatedAt: serverTimestamp(),
      });
    } catch (error: any) {
      console.error('Error al actualizar estado:', error);
    }
  };

  const executeDeleteService = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'services', id));
    } catch (error: any) {
      console.error('Error al eliminar:', error);
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.alert('No se pudo eliminar: ' + error.message);
      } else {
        Alert.alert('Error', 'No se pudo eliminar: ' + error.message);
      }
    }
  };

  const confirmDeleteService = (id: string) => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      if (window.confirm('¿Estás seguro de que deseas eliminar esta publicación?')) {
        executeDeleteService(id);
      }
    } else {
      Alert.alert(
        'Eliminar publicación',
        '¿Estás seguro? Esta acción no se puede deshacer.',
        [
          { text: 'Cancelar', style: 'cancel' },
          { text: 'Eliminar', style: 'destructive', onPress: () => executeDeleteService(id) },
        ]
      );
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <GlobalHeader title="Mis Servicios" />

      <ScrollView style={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Header Dashboard profesional */}
        <View style={[styles.headerDashboard, { borderBottomColor: colors.divider }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}>
            <Text style={[styles.dashGreeting, { color: colors.textPrimary }]}>Mis Servicios</Text>
            {isPro && (
              <MaterialIcons name="diamond" size={20} color={colors.primary} style={{ marginLeft: 6 }} />
            )}
          </View>
          <Text style={[styles.dashSub, { color: colors.textSecondary }]}>
            Gestión en tiempo real de tu catálogo de servicios y seña congelada
          </Text>
        </View>

        {/* Lista de Servicios del Profesional */}
        <View style={{ paddingHorizontal: 16, marginTop: 20, paddingBottom: 100 }}>
          <View style={{ marginBottom: 14 }}>
            <Text style={[styles.sectionTitle, { color: colors.textPrimary, marginBottom: 0 }]}>
              Servicios Publicados ({proServices.length})
            </Text>
          </View>

          {loading ? (
            <ActivityIndicator size="large" color={colors.primary} style={{ marginTop: 20 }} />
          ) : proServices.length === 0 ? (
            <View style={[styles.emptyServiceBox, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
              <MaterialIcons name="content-cut" size={40} color={colors.primary} style={{ marginBottom: 10 }} />
              <Text style={[styles.emptyServiceTitle, { color: colors.textPrimary }]}>Aún no publicaste ningún servicio</Text>
              <Text style={[styles.emptyServiceSub, { color: colors.textSecondary }]}>
                Publica tu primer servicio para aparecer inmediatamente en el Feed del cliente con seña asegurada.
              </Text>
              <TouchableOpacity
                style={[styles.createFirstBtn, { backgroundColor: colors.primary }]}
                onPress={() => router.push('/create-service' as any)}
              >
                <Text style={styles.createFirstBtnText}>+ Crear Mi Primer Servicio</Text>
              </TouchableOpacity>
            </View>
          ) : (
            proServices.map((service) => (
              <View
                key={service.id}
                style={[styles.proServiceCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  {service.imageUrl ? (
                    <Image
                      source={{ uri: service.imageUrl }}
                      style={{
                        width: 56,
                        height: 56,
                        borderRadius: 12,
                        marginRight: 10,
                        backgroundColor: '#FBF7F2',
                      }}
                    />
                  ) : (
                    <View
                      style={{
                        width: 56,
                        height: 56,
                        borderRadius: 12,
                        marginRight: 10,
                        backgroundColor: '#FBF7F2',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <MaterialIcons name="spa" size={24} color={colors.primary} />
                    </View>
                  )}
                  <View style={{ flex: 1, marginRight: 10 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                      <Text style={[styles.proServiceTitle, { color: colors.textPrimary }]}>{service.title}</Text>
                      <View style={[styles.catBadge, { backgroundColor: colors.primarySoft }]}>
                        <Text style={[styles.catBadgeText, { color: colors.primary }]}>{service.category}</Text>
                      </View>
                    </View>
                    {service.description ? (
                      <Text style={[styles.proServiceDesc, { color: colors.textSecondary }]} numberOfLines={2}>
                        {service.description}
                      </Text>
                    ) : null}
                  </View>

                  {/* Switch para activar / pausar */}
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={{ fontSize: 11, fontWeight: 'bold', color: service.isActive ? colors.success : colors.textSecondary, marginBottom: 2 }}>
                      {service.isActive ? 'Activo ✓' : 'Pausado ⏸'}
                    </Text>
                    <Switch
                      value={service.isActive}
                      onValueChange={() => handleToggleActive(service.id, service.isActive)}
                      trackColor={{ false: '#E4E4E7', true: colors.primarySoft }}
                      thumbColor={service.isActive ? colors.primary : '#FFFFFF'}
                    />
                  </View>
                </View>

                {/* Métricas: Duración, Precio Total, Seña */}
                <View style={[styles.proServiceMetricsRow, { borderTopColor: colors.border }]}>
                  <View style={styles.metricItem}>
                    <MaterialIcons name="schedule" size={14} color={colors.textSecondary} style={{ marginRight: 4 }} />
                    <Text style={[styles.metricText, { color: colors.textSecondary }]}>
                      Duración: <Text style={{ color: colors.textPrimary, fontWeight: 'bold' }}>{service.duration} min</Text>
                    </Text>
                  </View>

                  <View style={styles.metricItem}>
                    <MaterialIcons name="payments" size={14} color={colors.primary} style={{ marginRight: 4 }} />
                    <Text style={[styles.metricText, { color: colors.textSecondary }]}>
                      Precio: <Text style={{ color: colors.primary, fontWeight: 'bold' }}>${service.price.toLocaleString('es-AR')}</Text>
                    </Text>
                  </View>

                  <View style={styles.metricItem}>
                    <MaterialIcons name="lock-clock" size={14} color={colors.success} style={{ marginRight: 4 }} />
                    <Text style={[styles.metricText, { color: colors.textSecondary }]}>
                      Seña: <Text style={{ color: colors.success, fontWeight: 'bold' }}>${service.depositPrice.toLocaleString('es-AR')}</Text>
                    </Text>
                  </View>
                </View>

                {/* Botones de Edición y Eliminación del Servicio */}
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                  <TouchableOpacity
                    style={{
                      flex: 1,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: colors.primarySoft,
                      borderColor: colors.primary,
                      borderWidth: 1,
                      paddingVertical: 8,
                      borderRadius: 10,
                    }}
                    onPress={() => router.push(`/service/edit/${service.id}` as any)}
                  >
                    <MaterialIcons name="edit" size={16} color={colors.primary} style={{ marginRight: 6 }} />
                    <Text style={{ color: colors.primary, fontWeight: 'bold', fontSize: 13 }}>Editar Servicio</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: '#FEE2E2',
                      borderColor: '#EF4444',
                      borderWidth: 1,
                      paddingHorizontal: 14,
                      paddingVertical: 8,
                      borderRadius: 10,
                    }}
                    onPress={() => confirmDeleteService(service.id)}
                  >
                    <MaterialIcons name="delete-outline" size={16} color="#DC2626" style={{ marginRight: 4 }} />
                    <Text style={{ color: '#DC2626', fontWeight: 'bold', fontSize: 13 }}>Eliminar</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))
          )}
        </View>
      </ScrollView>

      {/* Floating Action Button (+ Nuevo Servicio) si hay servicios */}
      {!loading && proServices.length > 0 && (
        <TouchableOpacity
          style={[styles.fabButton, { backgroundColor: colors.primary }]}
          onPress={() => router.push('/create-service' as any)}
          activeOpacity={0.85}
        >
          <MaterialIcons name="add" size={24} color="#FFFFFF" style={{ marginRight: 6 }} />
          <Text style={styles.fabText}>+ Nuevo Servicio</Text>
        </TouchableOpacity>
      )}
    </View>
  );
};

const ProviderFeed = () => {
  const router = useRouter();
  const { colors } = useTheme();
  const { user } = useAuth();

  const [myProducts, setMyProducts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // Estado para Modal de Edición de Producto con datos precargados
  const [editingProduct, setEditingProduct] = useState<any | null>(null);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editStock, setEditStock] = useState('');
  const [editCategory, setEditCategory] = useState('Insumos Uñas');
  const [editImageUri, setEditImageUri] = useState<string | null>(null);
  const [initialEditImageUrl, setInitialEditImageUrl] = useState<string | null>(null);
  const [isUploadingEditImage, setIsUploadingEditImage] = useState(false);
  const [isSubmittingEdit, setIsSubmittingEdit] = useState(false);

  const PRODUCT_CATEGORIES = [
    'Insumos Uñas',
    'Peluquería',
    'Pestañas/Cejas',
    'Herramientas/Equipamiento',
    'Descartables',
    'General',
  ];

  // 1. Consultar productos propios en Firestore usando exclusivamente auth.currentUser.uid como sellerId
  useEffect(() => {
    const currentSellerId = auth.currentUser?.uid || user?.uid || '';
    if (!currentSellerId) {
      setMyProducts([]);
      setLoading(false);
      return;
    }

    setLoading(true);

    // Migrar automáticamente cualquier producto previo huérfano creado por este usuario sin sellerId fijo
    const healOrphanProducts = async () => {
      try {
        const snap = await getDocs(collection(db, 'products'));
        snap.forEach((d) => {
          const data = d.data();
          if (
            !data.sellerId ||
            data.sellerId === 'seller_default' ||
            data.sellerId === 'p1' ||
            (data.vendorId === currentSellerId && data.sellerId !== currentSellerId)
          ) {
            updateDoc(doc(db, 'products', d.id), {
              sellerId: currentSellerId,
              vendorId: currentSellerId,
            }).catch(() => {});
          }
        });
      } catch (e) {
        // Ignorar error de migración silenciosamente
      }
    };
    healOrphanProducts();

    try {
      const q = query(
        collection(db, 'products'),
        where('sellerId', '==', currentSellerId)
      );

      const unsubscribe = onSnapshot(
        q,
        (snapshot) => {
          const loaded: any[] = [];
          snapshot.forEach((docSnap) => {
            const data = docSnap.data();
            const resolvedProdImg = resolveItemImageUrl(data) || '';
            const isPaused = data.isActive === false || data.paused === true;
            const cleanItemPrice =
              typeof data.price === 'number'
                ? data.price
                : Number(String(data.price ?? '0').replace(/\./g, '').replace(',', '.')) || 0;

            loaded.push({
              ...data,
              id: docSnap.id,
              title: data.title || data.name || 'Insumo Profesional',
              name: data.title || data.name || 'Insumo Profesional',
              price: cleanItemPrice,
              stock: Number(data.stock) || 0,
              imageUrl: resolvedProdImg,
              image: resolvedProdImg,
              images:
                Array.isArray(data.images) && data.images.filter(Boolean).length > 0
                  ? data.images.filter(Boolean)
                  : resolvedProdImg
                    ? [resolvedProdImg]
                    : [],
              category: data.category || 'General',
              type: data.type || 'Minorista',
              isActive: !isPaused,
              paused: isPaused,
            });
          });

          setMyProducts(loaded);
          setLoading(false);
        },
        (err) => {
          console.warn('Error al escuchar productos del vendedor:', err);
          setLoading(false);
        }
      );

      return () => unsubscribe();
    } catch (e) {
      console.warn('Error al consultar Firestore para Mi Tienda:', e);
      setLoading(false);
    }
  }, [user?.uid, auth.currentUser?.uid]);

  // 2. Acción Pausar / Activar (updateDoc)
  const handleToggleActive = async (id: string, currentStatus: boolean) => {
    try {
      await updateDoc(doc(db, 'products', id), {
        isActive: !currentStatus,
        paused: currentStatus,
        updatedAt: serverTimestamp(),
      });
    } catch (error: any) {
      console.error('Error al actualizar estado:', error);
    }
  };

  // 1. Acción Eliminar (deleteDoc) Compatible con Móvil y Web
  const executeDelete = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'products', id));
    } catch (error: any) {
      console.error('Error al eliminar:', error);
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.alert('No se pudo eliminar: ' + error.message);
      } else {
        Alert.alert('Error', 'No se pudo eliminar: ' + error.message);
      }
    }
  };

  const confirmDelete = (id: string) => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      if (window.confirm('¿Estás seguro de que deseas eliminar esta publicación?')) {
        executeDelete(id);
      }
    } else {
      Alert.alert(
        'Eliminar publicación',
        '¿Estás seguro? Esta acción no se puede deshacer.',
        [
          { text: 'Cancelar', style: 'cancel' },
          { text: 'Eliminar', style: 'destructive', onPress: () => executeDelete(id) },
        ]
      );
    }
  };

  // 3. Acción Editar (updateDoc sin sobreescribir sellerId/vendorId/ownerId/uid)
  const handleSaveEdit = async () => {
    if (!editingProduct) return;

    const cleanPrice = Number(String(editPrice).replace(/\./g, '').replace(',', '.')) || editingProduct.price || 0;
    if (cleanPrice <= 0) {
      Alert.alert('Precio Inválido', 'Ingresá un precio mayor a 0.');
      return;
    }
    const parsedStock = parseInt(String(editStock).replace(/\D/g, ''), 10);
    const newStockNum = Number.isNaN(parsedStock) ? Math.max(0, Number(editingProduct.stock) || 0) : Math.max(0, parsedStock);
    const newNameStr = editName.trim() || editingProduct.title || editingProduct.name || '';

    try {
      setIsSubmittingEdit(true);
      const currentUid = auth.currentUser?.uid || user?.uid || '';
      let finalImageUrl = initialEditImageUrl || '';
      if (editImageUri === null) {
        finalImageUrl = '';
      } else if (editImageUri !== initialEditImageUrl) {
        setIsUploadingEditImage(true);
        try {
          finalImageUrl = await uploadItemImage(editImageUri, 'products', currentUid);
        } finally {
          setIsUploadingEditImage(false);
        }
      }

      await updateDoc(doc(db, 'products', editingProduct.id), {
        title: newNameStr,
        name: newNameStr,
        description: editDescription.trim() || '',
        price: Number(cleanPrice),
        stock: newStockNum,
        category: editCategory || 'General',
        imageUrl: finalImageUrl,
        image: finalImageUrl,
        images: finalImageUrl ? [finalImageUrl] : [],
        updatedAt: serverTimestamp(),
      });
      setEditingProduct(null);
      Alert.alert('✨ Cambios Guardados', 'Los datos del producto han sido actualizados en Firestore.');
    } catch (error: any) {
      console.error(error);
      Alert.alert('Error', error?.message || 'No se pudo completar la operación.');
    } finally {
      setIsSubmittingEdit(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <GlobalHeader title="Mi Tienda" />

      <ScrollView style={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Banner Superior Mi Tienda */}
        <View style={[styles.headerDashboard, { borderBottomColor: colors.divider }]}>
          <Text style={[styles.dashGreeting, { color: colors.textPrimary }]}>Mi Catálogo de Stock 🛍️</Text>
          <Text style={[styles.dashSub, { color: colors.textSecondary }]}>
            Gestiona tus productos en stock, actualiza precios o agrega nuevas publicaciones
          </Text>
        </View>

        {/* Acceso directo a Panel Vendedor */}
        <TouchableOpacity
          style={[styles.proMiniBanner, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}
          onPress={() => router.push('/(tabs)/seller-dashboard' as any)}
        >
          <MaterialIcons name="dashboard" size={22} color={colors.primary} style={{ marginRight: 10 }} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.proMiniTitle, { color: colors.textPrimary }]}>Ir al Panel Vendedor</Text>
            <Text style={[styles.proMiniSub, { color: colors.textSecondary }]}>Ventas, Logística de Envíos y Gestión de Reseñas</Text>
          </View>
          <MaterialIcons name="chevron-right" size={24} color={colors.primary} />
        </TouchableOpacity>

        <View style={{ paddingHorizontal: 16, marginTop: 12 }}>
          <View style={{ marginBottom: 12 }}>
            <Text style={[styles.sectionTitle, { color: colors.textPrimary, marginBottom: 0 }]}>
              Productos Publicados ({myProducts.length})
            </Text>
          </View>

          {/* Lista / Grilla de Productos de Mi Tienda */}
          {loading ? (
            <View style={{ padding: 30, alignItems: 'center' }}>
              <ActivityIndicator size="small" color={colors.primary} />
            </View>
          ) : myProducts.length === 0 ? (
            <View style={{ padding: 30, alignItems: 'center', backgroundColor: colors.cardBackground, borderRadius: 16, borderWidth: 1, borderColor: colors.border }}>
              <MaterialIcons name="storefront" size={44} color={colors.textSecondary} style={{ marginBottom: 8 }} />
              <Text style={{ color: colors.textPrimary, fontWeight: 'bold', fontSize: 15, marginBottom: 4 }}>Aún no tienes productos</Text>
              <Text style={{ color: colors.textSecondary, fontSize: 13, textAlign: 'center', marginBottom: 14 }}>
                Publica tu primer insumo para empezar a vender en Noon Market.
              </Text>
              <TouchableOpacity
                style={{ backgroundColor: colors.primary, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 12 }}
                onPress={() => router.push('/add-product')}
              >
                <Text style={{ color: '#FFFFFF', fontWeight: 'bold', fontSize: 13 }}>+ Publicar Producto</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={{ gap: 14, paddingBottom: 100 }}>
              {myProducts.map((item) => (
                <TouchableOpacity
                  key={item.id}
                  activeOpacity={0.9}
                  onPress={() => router.push(`/product/${item.id}` as any)}
                  style={[
                    styles.storeProductCard,
                    { backgroundColor: colors.cardBackground, borderColor: colors.border },
                    item.paused && { opacity: 0.65 },
                  ]}
                >
                  <View style={{ flexDirection: 'row', gap: 12 }}>
                    {resolveItemImageUrl(item) ? (
                      <Image source={{ uri: resolveItemImageUrl(item)! }} style={styles.storeProductImg} />
                    ) : (
                      <View
                        style={[
                          styles.storeProductImg,
                          {
                            backgroundColor: '#FBF7F2',
                            alignItems: 'center',
                            justifyContent: 'center',
                          },
                        ]}
                      >
                        <MaterialIcons name="shopping-bag" size={28} color={colors.textSecondary} />
                      </View>
                    )}

                    <View style={{ flex: 1, justifyContent: 'space-between' }}>
                      <View>
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                          <Text style={[styles.storeProductTitle, { color: colors.textPrimary }]} numberOfLines={2}>
                            {item.name}
                          </Text>
                          <View
                            style={[
                              styles.pausedTag,
                              { backgroundColor: item.paused ? '#FEF3C7' : colors.successSoft, borderColor: item.paused ? '#F59E0B' : colors.success },
                            ]}
                          >
                            <Text style={{ fontSize: 9, fontWeight: 'bold', color: item.paused ? '#B45309' : colors.success }}>
                              {item.paused ? 'PAUSADO' : 'ACTIVO'}
                            </Text>
                          </View>
                        </View>
                        <Text style={[styles.storeProductPrice, { color: colors.primary }]}>
                          {`$${Number(item.price).toLocaleString('es-AR')}`}
                        </Text>
                      </View>

                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                        <Text style={{ fontSize: 12, color: colors.textSecondary, fontWeight: '600' }}>
                          Stock: <Text style={{ color: item.stock > 0 ? colors.textPrimary : '#EF4444', fontWeight: 'bold' }}>{item.stock} u.</Text>
                        </Text>

                        {/* Botones de Acción Rápida (Editar, Pausar/Activar, Eliminar) */}
                        <View style={{ flexDirection: 'row', gap: 6 }}>
                          <TouchableOpacity
                            style={[styles.quickActionIconBtn, { backgroundColor: colors.background, borderColor: colors.border }]}
                            onPress={() => {
                              const rawCleanPrice =
                                typeof item.price === 'number'
                                  ? item.price
                                  : Number(String(item.price ?? '').replace(/\./g, '').replace(',', '.')) || 0;
                              setEditingProduct(item);
                              setEditName(item.title || item.name || '');
                              setEditDescription(item.description || '');
                              setEditPrice(String(rawCleanPrice));
                              setEditStock(String(item.stock ?? 1));
                              setEditCategory(item.category || 'General');
                              const existingProdImg = resolveItemImageUrl(item);
                              setEditImageUri(existingProdImg);
                              setInitialEditImageUrl(existingProdImg);
                            }}
                          >
                            <MaterialIcons name="edit" size={16} color={colors.primary} />
                          </TouchableOpacity>

                          <TouchableOpacity
                            style={[styles.quickActionIconBtn, { backgroundColor: colors.background, borderColor: colors.border }]}
                            onPress={() => handleToggleActive(item.id, item.isActive)}
                          >
                            <MaterialIcons name={item.paused ? 'play-arrow' : 'pause'} size={16} color={item.paused ? colors.success : '#F59E0B'} />
                          </TouchableOpacity>

                          <TouchableOpacity
                            style={[styles.quickActionIconBtn, { backgroundColor: colors.background, borderColor: colors.border }]}
                            onPress={() => confirmDelete(item.id)}
                          >
                            <MaterialIcons name="delete-outline" size={16} color="#EF4444" />
                          </TouchableOpacity>
                        </View>
                      </View>
                    </View>
                  </View>
                </TouchableOpacity>
              ))}
            </View>
          )}
        </View>

        <View style={{ height: 60 }} />
      </ScrollView>

      {/* Botón Flotante (FAB) + Publicar si hay productos */}
      {!loading && myProducts.length > 0 && (
        <TouchableOpacity
          style={[styles.fabButton, { backgroundColor: colors.primary }]}
          onPress={() => router.push('/add-product')}
          activeOpacity={0.85}
        >
          <MaterialIcons name="add" size={24} color="#FFFFFF" style={{ marginRight: 4 }} />
          <Text style={styles.fabText}>+ Publicar</Text>
        </TouchableOpacity>
      )}

      {/* MODAL EDICIÓN DE PRODUCTO CON DATOS PRECARGADOS (updateDoc) */}
      <Modal
        visible={!!editingProduct}
        transparent={true}
        animationType="slide"
        onRequestClose={() =>
          handleSafeClose(router, '/(tabs)', () => {
            setIsSubmittingEdit(false);
            setEditingProduct(null);
          })
        }
      >
        <View style={[styles.modalBg, { backgroundColor: colors.overlay }]}>
          <View style={[styles.modalContent, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <MaterialIcons name="edit" size={22} color={colors.primary} />
                <Text style={{ fontSize: 18, fontWeight: 'bold', color: colors.textPrimary }}>Editar Producto</Text>
              </View>
              <TouchableOpacity
                onPress={() =>
                  handleSafeClose(router, '/(tabs)', () => {
                    setIsSubmittingEdit(false);
                    setEditingProduct(null);
                  })
                }
              >
                <MaterialIcons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 460 }}>
              <ItemImagePicker
                label="Imagen del Producto"
                helperText="Si no cambiás la foto, se conservará la imagen actual."
                imageUri={editImageUri}
                onChangeImage={setEditImageUri}
                aspect={[1, 1]}
                uploading={isUploadingEditImage}
                disabled={isSubmittingEdit}
                placeholderIcon="add-a-photo"
              />

              <View style={{ marginBottom: 12 }}>
                <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.textPrimary, marginBottom: 4 }}>Título / Nombre</Text>
                <TextInput
                  style={{ borderWidth: 1, borderRadius: 10, padding: 10, fontSize: 14, backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
                  value={editName}
                  onChangeText={setEditName}
                />
              </View>

              <View style={{ marginBottom: 12 }}>
                <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.textPrimary, marginBottom: 4 }}>Descripción</Text>
                <TextInput
                  style={{ borderWidth: 1, borderRadius: 10, padding: 10, fontSize: 14, minHeight: 60, textAlignVertical: 'top', backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
                  value={editDescription}
                  onChangeText={setEditDescription}
                  multiline
                />
              </View>

              <View style={{ marginBottom: 12 }}>
                <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.textPrimary, marginBottom: 6 }}>Categoría</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    {PRODUCT_CATEGORIES.map((cat) => {
                      const active = editCategory === cat;
                      return (
                        <TouchableOpacity
                          key={cat}
                          style={{
                            paddingHorizontal: 12,
                            paddingVertical: 6,
                            borderRadius: 16,
                            borderWidth: 1,
                            backgroundColor: active ? colors.primary : colors.background,
                            borderColor: active ? colors.primary : colors.border,
                          }}
                          onPress={() => setEditCategory(cat)}
                        >
                          <Text style={{ fontSize: 12, color: active ? '#FFFFFF' : colors.textSecondary, fontWeight: active ? 'bold' : 'normal' }}>
                            {cat}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </ScrollView>
              </View>

              <View style={{ flexDirection: 'row', gap: 10, marginBottom: 16 }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.textPrimary, marginBottom: 4 }}>Precio (ARS)</Text>
                  <TextInput
                    style={{ borderWidth: 1, borderRadius: 10, padding: 10, fontSize: 14, backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
                    value={editPrice}
                    onChangeText={setEditPrice}
                    keyboardType="numeric"
                  />
                </View>

                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.textPrimary, marginBottom: 4 }}>Stock (Unidades)</Text>
                  <TextInput
                    style={{ borderWidth: 1, borderRadius: 10, padding: 10, fontSize: 14, backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }}
                    value={editStock}
                    onChangeText={setEditStock}
                    keyboardType="numeric"
                  />
                </View>
              </View>
            </ScrollView>

            <TouchableOpacity
              style={[
                { backgroundColor: colors.primary, paddingVertical: 12, borderRadius: 12, alignItems: 'center', flexDirection: 'row', justifyContent: 'center' },
                isSubmittingEdit && { opacity: 0.6 },
              ]}
              onPress={handleSaveEdit}
              disabled={isSubmittingEdit}
            >
              {isSubmittingEdit ? (
                <>
                  <ActivityIndicator color="#FFFFFF" size="small" style={{ marginRight: 8 }} />
                  <Text style={{ color: '#FFFFFF', fontWeight: 'bold', fontSize: 14 }}>Guardando...</Text>
                </>
              ) : (
                <Text style={{ color: '#FFFFFF', fontWeight: 'bold', fontSize: 14 }}>Guardar Cambios</Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={{ paddingVertical: 10, alignItems: 'center', marginTop: 6 }}
              onPress={() =>
                handleSafeClose(router, '/(tabs)', () => {
                  setIsSubmittingEdit(false);
                  setEditingProduct(null);
                })
              }
            >
              <Text style={{ color: colors.textSecondary, fontSize: 13 }}>Cancelar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
};

export default function FeedScreen() {
  const { role } = useRole();

  if (role === 'Profesional') return <ProfessionalFeed />;
  if (role === 'Proveedor') return <ProviderFeed />;

  return <ClientFeed />;
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { flex: 1 },
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginTop: 16,
    marginBottom: 12,
    borderRadius: 14,
    paddingHorizontal: 14,
    borderWidth: 1,
  },
  searchIcon: { marginRight: 8 },
  searchInput: { flex: 1, height: 48, fontSize: 15 },

  categoriesWrapper: { marginTop: 12 },
  categoriesContainer: { paddingHorizontal: 16, gap: 8, paddingRight: 24 },
  categoryPill: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  categoryPillText: { fontSize: 13, fontWeight: '600' },
  filterBar: { marginTop: 10, marginBottom: 4 },
  filterBarContainer: { paddingHorizontal: 16, gap: 8, paddingRight: 24 },

  listContainer: { padding: 16, paddingBottom: 100 },
  card: {
    borderRadius: 16,
    marginBottom: 20,
    overflow: 'hidden',
    borderWidth: 1,
  },
  imageWrapper: { position: 'relative' },
  image: { width: '100%', height: 200 },

  premiumBadge: {
    position: 'absolute',
    top: 12,
    left: 12,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    zIndex: 10,
  },
  premiumText: { color: '#FFFFFF', fontSize: 10, fontWeight: '900', marginLeft: 4, letterSpacing: 1 },

  favoriteButton: {
    position: 'absolute',
    top: 12,
    right: 12,
    borderRadius: 20,
    padding: 8,
    borderWidth: 1,
    zIndex: 10,
  },

  infoContainer: { padding: 18 },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 },
  name: { fontSize: 20, fontWeight: 'bold', marginBottom: 2 },
  professionalName: { fontSize: 13 },

  categoryPillSmall: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  categoryPillTextSmall: { fontSize: 11, fontWeight: '700' },

  footerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
  price: { fontSize: 16, fontWeight: '700' },
  badgeContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  badgeText: { fontSize: 11, fontWeight: '700' },

  bookButton: {
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  bookButtonText: { color: '#FFFFFF', fontSize: 15, fontWeight: 'bold' },

  servicesContainer: { marginTop: 8, borderTopWidth: 1, paddingTop: 16 },
  servicesTitle: { fontSize: 15, fontWeight: 'bold', marginBottom: 14 },
  serviceItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 14,
    borderRadius: 12,
    marginBottom: 10,
    borderWidth: 1,
  },
  serviceItemLeft: { flex: 1 },
  serviceName: { fontSize: 14, fontWeight: '600', marginBottom: 4 },
  serviceTimeContainer: { flexDirection: 'row', alignItems: 'center' },
  serviceTime: { fontSize: 12, marginLeft: 4 },
  serviceItemRight: { alignItems: 'flex-end', flexDirection: 'row', gap: 10 },
  servicePrice: { fontSize: 15, fontWeight: 'bold' },
  bookIconContainer: { padding: 4, borderRadius: 6 },

  /* Professional & Provider Styles */
  headerDashboard: { padding: 20, paddingBottom: 16, borderBottomWidth: 1 },
  dashGreeting: { fontSize: 22, fontWeight: 'bold', marginBottom: 4 },
  dashSub: { fontSize: 13 },
  statsRow: { flexDirection: 'row', paddingHorizontal: 20, paddingTop: 16, gap: 12 },
  statBox: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
    alignItems: 'center',
  },
  statBoxTitle: { fontSize: 11, fontWeight: '700', marginBottom: 6, textTransform: 'uppercase' },
  statBoxNumber: { fontSize: 28, fontWeight: 'bold' },
  sectionPro: { padding: 20 },
  sectionTitle: { fontSize: 18, fontWeight: 'bold', marginBottom: 14 },
  apptCard: {
    borderRadius: 14,
    padding: 16,
    marginBottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
  },
  apptTime: { fontWeight: 'bold', fontSize: 16, marginRight: 14, width: 48 },
  apptClient: { fontWeight: '600', fontSize: 14, marginBottom: 4 },
  apptDetails: { fontSize: 12 },
  scanQuickBtn: {
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  courseCard: {
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 1,
  },
  courseImage: { width: '100%', height: 140 },
  courseInfo: { padding: 16 },
  courseTitle: { fontSize: 16, fontWeight: 'bold', marginBottom: 4 },
  courseSubtitle: { fontSize: 12, marginBottom: 14 },
  courseBtn: { padding: 10, borderRadius: 8, alignItems: 'center' },
  courseBtnText: { color: '#FFFFFF', fontWeight: 'bold' },
  actionBlock: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderRadius: 14,
    marginBottom: 12,
    borderWidth: 1,
  },
  actionBlockText: { fontSize: 14, fontWeight: '600' },
  proMiniBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 20,
    marginTop: 14,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1.5,
  },
  proMiniTitle: {
    fontSize: 14,
    fontWeight: 'bold',
  },
  proMiniSub: {
    fontSize: 11,
    marginTop: 2,
  },

  /* Location Chip & Modal Styles */
  locationPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 20,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  locationPillText: {
    fontSize: 14,
  },

  /* Card Address Row & Button */
  cardAddressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    marginBottom: 12,
  },
  cardAddressText: {
    fontSize: 12,
    fontWeight: '500',
    flexShrink: 1,
  },
  howToGetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
    flexShrink: 0,
  },
  howToGetBtnText: {
    fontSize: 11,
    fontWeight: 'bold',
  },
  bookButtonOutline: {
    paddingHorizontal: 14,
    paddingVertical: 14,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },

  /* Empty State */
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    marginTop: 40,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    marginBottom: 6,
    textAlign: 'center',
  },
  emptySub: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 20,
  },
  resetFilterBtn: {
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 25,
  },
  resetFilterBtnText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 14,
  },

  /* Modal Location Selector */
  modalBg: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalContent: {
    width: '100%',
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
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 16,
  },
  cityOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: 10,
    borderBottomWidth: 1,
  },
  cityOptionText: {
    fontSize: 15,
  },
  modalCloseBtn: {
    alignItems: 'center',
    paddingVertical: 14,
    marginTop: 12,
  },
  modalCloseText: {
    fontSize: 14,
    fontWeight: 'bold',
  },

  /* Estilos Vista Mis Servicios (Profesional) */
  addServiceHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
  },
  addServiceHeaderBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: 'bold',
  },
  createServiceBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
  },
  createServiceBannerIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  createServiceBannerTitle: {
    fontSize: 16,
    fontWeight: 'bold',
  },
  createServiceBannerSub: {
    fontSize: 12,
    marginTop: 2,
    lineHeight: 16,
  },
  emptyServiceBox: {
    padding: 24,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    marginTop: 10,
  },
  emptyServiceTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    marginBottom: 4,
  },
  emptyServiceSub: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 16,
  },
  createFirstBtn: {
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 24,
  },
  createFirstBtnText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 14,
  },
  proServiceCard: {
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    marginBottom: 12,
  },
  proServiceTitle: {
    fontSize: 16,
    fontWeight: 'bold',
  },
  proServiceDesc: {
    fontSize: 12,
    marginTop: 2,
  },
  catBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
  },
  catBadgeText: {
    fontSize: 11,
    fontWeight: 'bold',
  },
  proServiceMetricsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
  },
  metricItem: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  metricText: {
    fontSize: 12,
  },
  fabButton: {
    position: 'absolute',
    bottom: 24,
    right: 20,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderRadius: 30,
    elevation: 6,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
  },
  fabText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 14,
  },
  storeProductCard: {
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
  },
  storeProductImg: {
    width: 72,
    height: 72,
    borderRadius: 10,
    resizeMode: 'cover',
  },
  storeProductTitle: {
    fontSize: 14,
    fontWeight: 'bold',
    flex: 1,
    marginRight: 6,
  },
  storeProductPrice: {
    fontSize: 15,
    fontWeight: 'bold',
    marginTop: 2,
  },
  pausedTag: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  quickActionIconBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
