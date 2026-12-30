import React from 'react';
import { View, Text, StyleSheet, Image, TouchableOpacity } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { Product } from '../data/ecommerce_mock';
import { useFavorites } from '../context/FavoritesContext';
import { useTheme } from '../context/ThemeContext';
import { formatPublicUserName } from '../utils/privacy';
import { getProductImageSource } from '../services/mediaUploadService';

interface ProductCardProps {
  product: Product;
  onAddToCart: (product: Product) => void;
  onPressVendor?: (vendorId: string) => void;
  onPressProduct?: (productId: string) => void;
}

export const ProductCard: React.FC<ProductCardProps> = ({
  product,
  onAddToCart,
  onPressVendor,
  onPressProduct,
}) => {
  const router = useRouter();
  const { colors } = useTheme();
  const { favorites, toggleFavorite } = useFavorites();
  const isFav = favorites.includes(product.id);
  const [justAdded, setJustAdded] = React.useState(false);
  const productImageSource = getProductImageSource(product);

  const handleOpenDetail = () => {
    if (onPressProduct) {
      onPressProduct(product.id);
    } else {
      router.push(`/product/${product.id}` as any);
    }
  };

  const handleQuickAdd = (e?: any) => {
    e?.stopPropagation?.();
    onAddToCart(product);
    setJustAdded(true);
    setTimeout(() => {
      setJustAdded(false);
    }, 1400);
  };

  return (
    <TouchableOpacity
      activeOpacity={0.9}
      onPress={handleOpenDetail}
      style={[styles.productCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}
    >
      <View style={[styles.imageContainer, { backgroundColor: '#FBF7F2' }]}>
        <Image source={productImageSource} style={styles.productImage} resizeMode="cover" />

        {/* Tag de Tipo (Mayorista / Minorista) en esquina superior izquierda */}
        <View
          style={[
            styles.typeTag,
            { backgroundColor: product.type === 'Mayorista' ? colors.primary : colors.success },
          ]}
        >
          <Text style={styles.typeTagText}>{product.type}</Text>
        </View>

        {/* Botón flotante de Favorito (Corazón) en esquina superior derecha - VISIBILIDAD UNIVERSAL PARA TODOS LOS ROLES */}
        <TouchableOpacity
          activeOpacity={0.7}
          accessibilityLabel="Guardar producto en favoritos"
          style={[styles.favoriteButton, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}
          onPress={() => toggleFavorite(product.id)}
        >
          <MaterialIcons
            name={isFav ? 'favorite' : 'favorite-border'}
            size={18}
            color={isFav ? colors.primary : colors.textSecondary}
          />
        </TouchableOpacity>
      </View>

      <Text style={[styles.productName, { color: colors.textPrimary }]} numberOfLines={2}>
        {product.title || product.name}
      </Text>

      <TouchableOpacity
        onPress={(e) => {
          e?.stopPropagation?.();
          const targetSellerId = product.sellerId || product.vendorId || 'v1';
          if (onPressVendor) {
            onPressVendor(targetSellerId);
          } else {
            router.push(`/store/${targetSellerId}` as any);
          }
        }}
      >
        <Text style={[styles.vendorName, { color: colors.primary, fontWeight: '600' }]}>
          {formatPublicUserName(product.sellerName, 'Tienda Oficial Noon')} ✓
        </Text>
      </TouchableOpacity>

      <Text style={[styles.price, { color: colors.primaryDark }]}>
        {`$${Number(product.price).toLocaleString('es-AR')}`}
      </Text>

      <View style={{ flexDirection: 'row', gap: 6 }}>
        <TouchableOpacity
          style={[
            styles.buyButton,
            { flex: 1, backgroundColor: justAdded ? colors.success : colors.primary },
          ]}
          onPress={handleQuickAdd}
          activeOpacity={0.85}
        >
          <MaterialIcons
            name={justAdded ? 'check' : 'add-shopping-cart'}
            size={15}
            color="#FFFFFF"
            style={{ marginRight: 4 }}
          />
          <Text style={styles.buyButtonText} numberOfLines={1}>
            {justAdded ? '✓ Agregado' : 'Agregar'}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.buyButton,
            {
              paddingHorizontal: 10,
              backgroundColor: colors.primarySoft,
              borderWidth: 1,
              borderColor: colors.primary,
            },
          ]}
          onPress={handleOpenDetail}
          activeOpacity={0.85}
        >
          <MaterialIcons name="visibility" size={16} color={colors.primary} />
        </TouchableOpacity>
      </View>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  productCard: {
    flex: 1,
    margin: 6,
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
  },
  imageContainer: {
    position: 'relative',
    width: '100%',
    height: 120,
    borderRadius: 10,
    overflow: 'hidden',
    marginBottom: 8,
  },
  productImage: {
    width: '100%',
    height: '100%',
  },
  imagePlaceholder: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FBF7F2',
  },
  typeTag: {
    position: 'absolute',
    top: 6,
    left: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    zIndex: 5,
  },
  typeTagText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: 'bold',
  },
  favoriteButton: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    zIndex: 10,
    elevation: 3,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 2,
  },
  productName: {
    fontSize: 13,
    fontWeight: 'bold',
    marginBottom: 2,
    height: 34,
  },
  vendorName: {
    fontSize: 11,
    marginBottom: 4,
  },
  escrowBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    marginBottom: 6,
    alignSelf: 'flex-start',
  },
  escrowBadgeText: {
    fontSize: 9,
    fontWeight: 'bold',
  },
  price: {
    fontSize: 16,
    fontWeight: 'bold',
    marginBottom: 8,
  },
  buyButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: 8,
  },
  buyButtonText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: 'bold',
  },
});

export default ProductCard;
