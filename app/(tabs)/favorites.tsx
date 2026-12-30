import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Image,
  TouchableOpacity,
  ScrollView,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../../config/firebase';
import { useFavorites } from '../../context/FavoritesContext';
import { useCatalog } from '../../context/CatalogContext';
import { useCart } from '../../context/CartContext';
import { useTheme } from '../../context/ThemeContext';
import { GlobalHeader } from '../../components/GlobalHeader';
import { ProductCard } from '../../components/ProductCard';
import { getPublicDisplayName, cleanServiceTitle } from '../../utils/privacy';
import { getServiceImageSource, resolveItemImageUrl } from '../../services/mediaUploadService';

type TabFilter = 'todos' | 'servicios' | 'productos';

export default function FavoritesScreen() {
  const router = useRouter();
  const { favorites, toggleFavorite } = useFavorites();
  const { products } = useCatalog();
  const { addToCart } = useCart();
  const { colors } = useTheme();

  const [activeTab, setActiveTab] = useState<TabFilter>('todos');
  const [firestoreServices, setFirestoreServices] = useState<any[]>([]);
  const [proNamesByUid, setProNamesByUid] = useState<Record<string, string>>(
    {}
  );

  useEffect(() => {
    const unsubUsers = onSnapshot(
      collection(db, 'users'),
      (snap) => {
        const nextMap: Record<string, string> = {};
        snap.forEach((uDoc) => {
          nextMap[uDoc.id] = getPublicDisplayName(
            uDoc.data(),
            'Profesional Noon'
          );
        });
        setProNamesByUid(nextMap);
      },
      () => {}
    );
    return () => unsubUsers();
  }, []);

  useEffect(() => {
    const q = query(collection(db, 'services'), where('isActive', '==', true));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: any[] = [];
        snap.forEach((docSnap) => {
          const data = docSnap.data();
          const rawPrice =
            typeof data.price === 'number'
              ? data.price
              : Number(
                  String(data.price ?? '0')
                    .replace(/\./g, '')
                    .replace(',', '.')
                ) || 0;
          const cleanTitle = cleanServiceTitle(
            data.title || data.name,
            'Servicio Noon'
          );
          list.push({
            id: docSnap.id,
            professionalId: data.professionalId || data.proId || docSnap.id,
            name: cleanTitle,
            category: data.category || 'Estética',
            professional: getPublicDisplayName(
              data.professionalName || data.professional,
              'Profesional Noon'
            ),
            price: `Desde $${rawPrice.toLocaleString('es-AR')}`,
            imageUrl: resolveItemImageUrl(data),
            image: resolveItemImageUrl(data) ?? '',
            safeSpace: data.safeSpace ?? true,
            services: [
              {
                id: docSnap.id,
                name: cleanTitle,
                price: `$${rawPrice.toLocaleString('es-AR')}`,
              },
            ],
          });
        });
        setFirestoreServices(list);
      },
      () => {}
    );
    return () => unsub();
  }, []);

  const favoriteServices = firestoreServices.filter(
    (item) =>
      favorites.includes(item.id) || favorites.includes(item.professionalId)
  );
  const favoriteProducts = products.filter((item) =>
    favorites.includes(item.id)
  );

  const totalFavorites = favoriteServices.length + favoriteProducts.length;

  const renderServiceCard = (item: any) => {
    const proName =
      proNamesByUid[item.professionalId] ||
      getPublicDisplayName(item.professional, 'Profesional Noon');
    const favTargetId = favorites.includes(item.id)
      ? item.id
      : item.professionalId;

    return (
      <TouchableOpacity
        key={`srv-${item.id}`}
        activeOpacity={0.9}
        style={[
          styles.card,
          { backgroundColor: colors.cardBackground, borderColor: colors.border },
        ]}
        onPress={() =>
          router.push(`/salon/${item.professionalId || item.id}` as any)
        }
      >
        <Image source={getServiceImageSource(item)} style={styles.image} />
        <TouchableOpacity
          activeOpacity={0.7}
          style={[
            styles.favoriteButton,
            {
              backgroundColor: colors.cardBackground,
              borderColor: colors.border,
            },
          ]}
          onPress={(e) => {
            e?.stopPropagation?.();
            toggleFavorite(favTargetId);
          }}
        >
          <MaterialIcons name="favorite" size={22} color={colors.primary} />
        </TouchableOpacity>
        <View style={styles.infoContainer}>
          <Text style={[styles.name, { color: colors.textPrimary }]}>
            {item.name}
          </Text>
          <Text style={[styles.category, { color: colors.textSecondary }]}>
            {item.category} • por {proName}
          </Text>
          <View style={styles.footerRow}>
            <Text style={[styles.price, { color: colors.primaryDark }]}>
              {item.price}
            </Text>
            {item.safeSpace && (
              <View
                style={[
                  styles.badgeContainer,
                  {
                    backgroundColor: colors.successSoft,
                    borderColor: colors.success,
                  },
                ]}
              >
                <MaterialIcons
                  name="verified-user"
                  size={12}
                  color={colors.success}
                  style={{ marginRight: 4 }}
                />
                <Text style={[styles.badgeText, { color: colors.success }]}>
                  Espacio Seguro
                </Text>
              </View>
            )}
          </View>
          <TouchableOpacity
            style={[styles.bookButton, { backgroundColor: colors.primary }]}
            onPress={(e) => {
              e?.stopPropagation?.();
              router.push({
                pathname: '/booking/[id]' as any,
                params: { id: item.id, serviceId: item.services?.[0]?.id },
              });
            }}
          >
            <Text style={styles.bookButtonText}>Reservar Turno</Text>
          </TouchableOpacity>
        </View>
      </TouchableOpacity>
    );
  };

  const displayServices = activeTab === 'todos' || activeTab === 'servicios';
  const displayProducts = activeTab === 'todos' || activeTab === 'productos';

  const isCurrentEmpty =
    (activeTab === 'todos' && totalFavorites === 0) ||
    (activeTab === 'servicios' && favoriteServices.length === 0) ||
    (activeTab === 'productos' && favoriteProducts.length === 0);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <GlobalHeader title="Mis Favoritos" />

      <View
        style={[
          styles.tabBarContainer,
          {
            backgroundColor: colors.cardBackground,
            borderBottomColor: colors.border,
          },
        ]}
      >
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabBarScroll}
        >
          <TouchableOpacity
            style={[
              styles.tabPill,
              { backgroundColor: colors.background, borderColor: colors.border },
              activeTab === 'todos' && {
                backgroundColor: colors.primary,
                borderColor: colors.primary,
              },
            ]}
            onPress={() => setActiveTab('todos')}
          >
            <Text
              style={[
                styles.tabPillText,
                { color: colors.textSecondary },
                activeTab === 'todos' && {
                  color: '#FFFFFF',
                  fontWeight: 'bold',
                },
              ]}
            >
              Todos ({totalFavorites})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.tabPill,
              { backgroundColor: colors.background, borderColor: colors.border },
              activeTab === 'servicios' && {
                backgroundColor: colors.primary,
                borderColor: colors.primary,
              },
            ]}
            onPress={() => setActiveTab('servicios')}
          >
            <Text
              style={[
                styles.tabPillText,
                { color: colors.textSecondary },
                activeTab === 'servicios' && {
                  color: '#FFFFFF',
                  fontWeight: 'bold',
                },
              ]}
            >
              Servicios ({favoriteServices.length})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.tabPill,
              { backgroundColor: colors.background, borderColor: colors.border },
              activeTab === 'productos' && {
                backgroundColor: colors.primary,
                borderColor: colors.primary,
              },
            ]}
            onPress={() => setActiveTab('productos')}
          >
            <Text
              style={[
                styles.tabPillText,
                { color: colors.textSecondary },
                activeTab === 'productos' && {
                  color: '#FFFFFF',
                  fontWeight: 'bold',
                },
              ]}
            >
              Insumos & Productos ({favoriteProducts.length})
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </View>

      {isCurrentEmpty ? (
        <View style={styles.emptyContainer}>
          <MaterialIcons
            name="favorite-border"
            size={64}
            color={colors.textSecondary}
          />
          <Text style={[styles.emptyText, { color: colors.textPrimary }]}>
            Aún no tienes favoritos en esta sección
          </Text>
          <Text style={[styles.emptySubtext, { color: colors.textSecondary }]}>
            Explora la app y guarda tus servicios e insumos de Noon Market
            preferidos.
          </Text>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.listContainer}
          showsVerticalScrollIndicator={false}
        >
          {displayProducts && favoriteProducts.length > 0 && (
            <View style={styles.sectionContainer}>
              <View style={styles.sectionHeaderRow}>
                <MaterialIcons
                  name="shopping-bag"
                  size={20}
                  color={colors.primary}
                />
                <Text
                  style={[styles.sectionTitle, { color: colors.textPrimary }]}
                >
                  Insumos & Productos Guardados
                </Text>
              </View>

              <View style={styles.productGrid}>
                {favoriteProducts.map((prod) => (
                  <View key={`prod-${prod.id}`} style={{ width: '50%' }}>
                    <ProductCard
                      product={prod}
                      onAddToCart={(p) => addToCart(p, 1)}
                      onPressVendor={(vId) =>
                        router.push(
                          `/store/${vId || prod.sellerId || 'v1'}` as any
                        )
                      }
                    />
                  </View>
                ))}
              </View>
            </View>
          )}

          {displayServices && favoriteServices.length > 0 && (
            <View style={styles.sectionContainer}>
              <View style={styles.sectionHeaderRow}>
                <MaterialIcons
                  name="content-cut"
                  size={20}
                  color={colors.primary}
                />
                <Text
                  style={[styles.sectionTitle, { color: colors.textPrimary }]}
                >
                  Servicios Guardados
                </Text>
              </View>

              {favoriteServices.map(renderServiceCard)}
            </View>
          )}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  tabBarContainer: {
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  tabBarScroll: {
    paddingHorizontal: 16,
    gap: 8,
  },
  tabPill: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 18,
    borderWidth: 1,
  },
  tabPillText: {
    fontSize: 13,
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  emptyText: {
    fontSize: 18,
    fontWeight: 'bold',
    marginTop: 16,
    textAlign: 'center',
  },
  emptySubtext: {
    fontSize: 14,
    marginTop: 8,
    textAlign: 'center',
  },
  listContainer: {
    padding: 12,
    paddingBottom: 100,
  },
  sectionContainer: {
    marginBottom: 20,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
    paddingHorizontal: 4,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: 'bold',
  },
  productGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginHorizontal: -4,
  },
  card: {
    borderRadius: 16,
    marginBottom: 16,
    overflow: 'hidden',
    borderWidth: 1,
  },
  image: {
    width: '100%',
    height: 190,
  },
  favoriteButton: {
    position: 'absolute',
    top: 12,
    right: 12,
    borderRadius: 20,
    padding: 8,
    borderWidth: 1,
    zIndex: 10,
  },
  infoContainer: {
    padding: 16,
  },
  name: {
    fontSize: 18,
    fontWeight: 'bold',
    marginBottom: 4,
  },
  category: {
    fontSize: 14,
    marginBottom: 12,
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  price: {
    fontSize: 17,
    fontWeight: 'bold',
  },
  badgeContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '600',
  },
  bookButton: {
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  bookButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: 'bold',
  },
});
