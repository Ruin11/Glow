import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Image,
  TouchableOpacity,
  ActivityIndicator,
  Linking,
  Alert,
  Modal,
  TextInput,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { doc, getDoc, onSnapshot, updateDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '../../config/firebase';
import { useTheme } from '../../context/ThemeContext';
import { useCart } from '../../context/CartContext';
import { useRole } from '../../context/RoleContext';
import { useAuth } from '../../context/AuthContext';
import { GlobalHeader } from '../../components/GlobalHeader';
import { ItemImagePicker } from '../../components/ItemImagePicker';
import { formatE164Phone } from '../../utils/whatsapp';
import { handleSafeClose } from '../../utils/navigation';
import { resolveItemImageUrl, uploadItemImage } from '../../services/mediaUploadService';

const PRODUCT_CATEGORIES = [
  'Insumos Uñas',
  'Peluquería',
  'Pestañas/Cejas',
  'Herramientas/Equipamiento',
  'Descartables',
  'General',
];

export default function ProductDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const { addToCart, totalItems, totalAmount } = useCart();
  const { role, activeRole } = useRole();
  const { user, userData } = useAuth();
  const [justAddedToCart, setJustAddedToCart] = useState(false);

  const [product, setProduct] = useState<any | null>(null);
  const [sellerInfo, setSellerInfo] = useState<{
    name: string;
    phone: string;
    address: string;
  }>({
    name: 'Vendedor Noon',
    phone: '',
    address: 'Punto de retiro a coordinar con la tienda',
  });
  const [selectedImageIndex, setSelectedImageIndex] = useState(0);
  const [loading, setLoading] = useState(true);

  // Estados del Modal de Edición Precargado para el dueño del producto
  const [isEditModalVisible, setEditModalVisible] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editStock, setEditStock] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editCategory, setEditCategory] = useState('Insumos Uñas');
  const [editImageUri, setEditImageUri] = useState<string | null>(null);
  const [initialEditImageUrl, setInitialEditImageUrl] = useState<string | null>(null);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleGoBack = () => {
    const fallbackRoute = role === 'Proveedor' ? '/(tabs)' : '/(tabs)/market';
    handleSafeClose(router, fallbackRoute);
  };

  const handleCloseEditModal = () => {
    const fallbackRoute = role === 'Proveedor' ? '/(tabs)' : '/(tabs)/market';
    handleSafeClose(router, fallbackRoute, () => {
      setIsSubmitting(false);
      setEditModalVisible(false);
    });
  };

  useEffect(() => {
    if (!id) {
      setLoading(false);
      return;
    }

    setLoading(true);
    const productRef = doc(db, 'products', id as string);

    const unsubscribe = onSnapshot(
      productRef,
      async (productSnap) => {
        if (!productSnap.exists()) {
          setProduct(null);
          setLoading(false);
          return;
        }

        const data = productSnap.data();
        const cleanNumericPrice =
          typeof data.price === 'number'
            ? data.price
            : Number(String(data.price ?? '0').replace(/\./g, '').replace(',', '.')) || 0;

        const primaryImg = resolveItemImageUrl(data);
        const rawList = Array.isArray(data.images) ? data.images.filter(Boolean) : [];
        const imagesArray: string[] = primaryImg
          ? Array.from(new Set([primaryImg, ...rawList]))
          : rawList;

        const loadedProduct = {
          id: productSnap.id,
          title: data.title || data.name || 'Producto Noon Market',
          name: data.title || data.name || 'Producto Noon Market',
          description:
            data.description ||
            'Insumo profesional verificado disponible en Noon Market.',
          price: cleanNumericPrice,
          stock: Number(data.stock) ?? 1,
          category: data.category || 'General',
          type: data.type === 'Mayorista' ? 'Mayorista' : 'Minorista',
          sellerId: data.sellerId || data.vendorId || '',
          vendorId: data.vendorId || data.sellerId || '',
          sellerName: data.sellerName || 'Vendedor Noon',
          sellerPhone: data.sellerPhone || '',
          pickupAddress: data.pickupAddress || data.address || '',
          imageUrl: imagesArray[0] || '',
          image: imagesArray[0] || '',
          images: imagesArray,
          isActive: data.isActive !== false && !data.paused,
        };

        setProduct(loadedProduct);
        setLoading(false);

        let resolvedName = loadedProduct.sellerName || 'Vendedor Noon';
        let resolvedPhone = loadedProduct.sellerPhone || '';
        let resolvedAddress =
          loadedProduct.pickupAddress || 'Av. Cabildo 2400, CABA (Coordinar horario de retiro)';

        if (loadedProduct.sellerId) {
          try {
            const sellerSnap = await getDoc(doc(db, 'users', loadedProduct.sellerId));
            if (sellerSnap.exists()) {
              const sData = sellerSnap.data();
              resolvedName =
                sData.storeName ||
                sData.businessName ||
                sData.fiscalSettings?.businessName ||
                sData.fullName ||
                resolvedName;
              resolvedPhone = sData.phone || resolvedPhone;
              if (sData.address) {
                resolvedAddress =
                  typeof sData.address === 'string'
                    ? sData.address
                    : `${sData.address.street || ''} ${sData.address.city || ''}`.trim() ||
                      resolvedAddress;
              }
            }
          } catch (e) {
            console.warn('No se pudo cargar información adicional del vendedor:', e);
          }
        }

        setSellerInfo({
          name: resolvedName,
          phone: resolvedPhone,
          address: resolvedAddress,
        });
      },
      (error) => {
        console.error('Error al cargar detalle del producto desde Firestore:', error);
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, [id]);

  const handleOpenEditModal = () => {
    if (!product) return;
    const rawCleanPrice =
      typeof product.price === 'number'
        ? product.price
        : Number(String(product.price ?? '').replace(/\./g, '').replace(',', '.')) || 0;

    setEditTitle(product.title || product.name || '');
    setEditPrice(String(rawCleanPrice));
    setEditStock(String(product.stock ?? 1));
    setEditDescription(product.description || '');
    setEditCategory(product.category || 'General');
    const existingImg = resolveItemImageUrl(product);
    setEditImageUri(existingImg);
    setInitialEditImageUrl(existingImg);
    setEditModalVisible(true);
  };

  const handleSaveEditedProduct = async () => {
    if (!product?.id) return;
    if (!editTitle.trim()) {
      Alert.alert('Campo Requerido', 'Ingresa el título del producto.');
      return;
    }

    const cleanPrice = Number(String(editPrice).replace(/\./g, '').replace(',', '.')) || 0;
    if (cleanPrice <= 0) {
      Alert.alert('Precio Inválido', 'Ingresa un precio mayor a 0.');
      return;
    }
    const parsedStock = parseInt(String(editStock).replace(/\D/g, ''), 10);
    const cleanStock = Number.isNaN(parsedStock) ? 0 : Math.max(0, parsedStock);

    try {
      setIsSubmitting(true);
      const currentUid = auth.currentUser?.uid || user?.uid || '';
      let finalImg = initialEditImageUrl || '';
      if (editImageUri === null) {
        finalImg = '';
      } else if (editImageUri !== initialEditImageUrl) {
        setIsUploadingImage(true);
        try {
          finalImg = await uploadItemImage(editImageUri, 'products', currentUid);
        } finally {
          setIsUploadingImage(false);
        }
      }

      // Al editar, no sobrescribir sellerId, vendorId, ownerId ni uid
      await updateDoc(doc(db, 'products', product.id), {
        title: editTitle.trim(),
        name: editTitle.trim(),
        price: Number(cleanPrice),
        stock: cleanStock,
        description: editDescription.trim() || '',
        category: editCategory || 'General',
        imageUrl: finalImg,
        image: finalImg,
        images: finalImg ? [finalImg] : [],
        updatedAt: serverTimestamp(),
      });

      setEditModalVisible(false);
      Alert.alert('✨ Producto Actualizado', 'Los cambios fueron guardados en Firestore.');
    } catch (error: any) {
      console.error(error);
      Alert.alert('Error', error?.message || 'No se pudo completar la operación.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCoordinateWhatsApp = async () => {
    if (!product) return;
    const phoneClean = formatE164Phone(sellerInfo.phone || product.sellerPhone);
    const formattedPrice = `$${Number(product.price).toLocaleString('es-AR')}`;
    const message = `¡Hola ${sellerInfo.name}! Vi tu publicación "${product.title}" (${formattedPrice}) en Noon Market y me gustaría coordinar la compra.`;
    const url = `https://wa.me/${phoneClean}?text=${encodeURIComponent(message)}`;

    try {
      await Linking.openURL(url);
    } catch (error) {
      Alert.alert(
        'No se pudo abrir WhatsApp',
        'Asegúrate de tener WhatsApp instalado o intenta nuevamente.'
      );
    }
  };

  const handleAddToCart = () => {
    if (!product) return;
    addToCart(
      {
        id: product.id,
        title: product.title,
        name: product.title,
        category: product.category,
        price: Number(product.price) || 0,
        type: product.type,
        vendorId: product.sellerId || 'v1',
        sellerId: product.sellerId,
        sellerName: sellerInfo.name,
        imageUrl: resolveItemImageUrl(product) || '',
        image: resolveItemImageUrl(product) || '',
        images: product.images,
        stock: product.stock,
        description: product.description,
      },
      1
    );
    setJustAddedToCart(true);
    setTimeout(() => {
      setJustAddedToCart(false);
    }, 1800);
  };

  if (loading) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <GlobalHeader title="Detalle del Producto" showBack onBackPress={handleGoBack} />
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[styles.loadingText, { color: colors.textSecondary }]}>
            Cargando información del producto...
          </Text>
        </View>
      </View>
    );
  }

  if (!product) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <GlobalHeader title="Detalle del Producto" showBack onBackPress={handleGoBack} />
        <View style={styles.centerBox}>
          <MaterialIcons name="inventory-2" size={54} color={colors.textSecondary} />
          <Text style={[styles.notFoundTitle, { color: colors.textPrimary }]}>
            Producto no encontrado
          </Text>
          <Text style={[styles.notFoundSub, { color: colors.textSecondary }]}>
            Esta publicación ya no está disponible o fue eliminada de Noon Market.
          </Text>
          <TouchableOpacity
            style={[styles.backBtn, { backgroundColor: colors.primary }]}
            onPress={handleGoBack}
          >
            <Text style={styles.backBtnText}>Volver a Noon Market</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  const activeImage = product.images?.[selectedImageIndex] || resolveItemImageUrl(product);
  const currentUid = auth.currentUser?.uid || user?.uid;

  const canEditProduct =
    activeRole === 'seller' &&
    (userData?.role === 'seller' ||
      userData?.role === 'MARKET' ||
      userData?.isSeller === true) &&
    Boolean(currentUid) &&
    product?.sellerId === currentUid;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <GlobalHeader title="Detalle del Producto" showBack onBackPress={handleGoBack} />

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Galería / Foto Principal */}
        <View style={[styles.imageCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
          {activeImage ? (
            <Image source={{ uri: activeImage }} style={styles.mainImage} resizeMode="cover" />
          ) : (
            <View
              style={[
                styles.mainImage,
                {
                  backgroundColor: '#FBF7F2',
                  alignItems: 'center',
                  justifyContent: 'center',
                },
              ]}
            >
              <MaterialIcons name="shopping-bag" size={56} color={colors.textSecondary} />
            </View>
          )}
          <View
            style={[
              styles.typeBadge,
              { backgroundColor: product.type === 'Mayorista' ? colors.primary : colors.success },
            ]}
          >
            <Text style={styles.typeBadgeText}>{product.type}</Text>
          </View>
        </View>

        {/* Miniaturas de Galería si hay más de 1 foto */}
        {product.images && product.images.length > 1 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.thumbsRow}
          >
            {product.images.map((imgUri: string, idx: number) => (
              <TouchableOpacity
                key={idx}
                style={[
                  styles.thumbBox,
                  { borderColor: idx === selectedImageIndex ? colors.primary : colors.border },
                ]}
                onPress={() => setSelectedImageIndex(idx)}
              >
                <Image source={{ uri: imgUri }} style={styles.thumbImg} />
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}

        {/* Información Principal: Título, Categoría, Precio y Stock */}
        <View style={[styles.infoCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
          <View style={styles.categoryRow}>
            <View style={[styles.categoryChip, { backgroundColor: colors.primarySoft }]}>
              <Text style={[styles.categoryChipText, { color: colors.primary }]}>
                {product.category}
              </Text>
            </View>
            <View
              style={[
                styles.stockBadge,
                {
                  backgroundColor: product.stock > 0 ? colors.successSoft : '#FEE2E2',
                },
              ]}
            >
              <MaterialIcons
                name={product.stock > 0 ? 'check-circle' : 'error-outline'}
                size={14}
                color={product.stock > 0 ? colors.success : '#EF4444'}
                style={{ marginRight: 4 }}
              />
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: 'bold',
                  color: product.stock > 0 ? colors.success : '#EF4444',
                }}
              >
                {product.stock > 0 ? `Stock disponible: ${product.stock} u.` : 'Sin stock'}
              </Text>
            </View>
          </View>

          <Text style={[styles.productTitle, { color: colors.textPrimary }]}>{product.title}</Text>

          <Text style={[styles.productPrice, { color: colors.primaryDark }]}>
            {`$${Number(product.price).toLocaleString('es-AR')}`}
          </Text>

          <View style={[styles.divider, { backgroundColor: colors.divider }]} />

          {/* Descripción Completa */}
          <Text style={[styles.sectionLabel, { color: colors.textPrimary }]}>
            Descripción del Producto
          </Text>
          <Text style={[styles.descriptionText, { color: colors.textSecondary }]}>
            {product.description || 'Sin descripción adicional.'}
          </Text>
        </View>

        {/* Datos de la Tienda y Dirección de Retiro */}
        <View style={[styles.infoCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
          <Text style={[styles.sectionLabel, { color: colors.textPrimary, marginBottom: 12 }]}>
            Información de la Tienda & Retiro
          </Text>

          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => router.push(`/store/${product.sellerId || 'v1'}` as any)}
            style={styles.storeRow}
          >
            <View style={[styles.iconCircle, { backgroundColor: colors.primarySoft }]}>
              <MaterialIcons name="storefront" size={22} color={colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.storeLabel, { color: colors.textSecondary }]}>Tienda Oficial</Text>
              <Text style={[styles.storeValue, { color: colors.textPrimary }]}>
                {sellerInfo.name} ✓
              </Text>
            </View>
            <MaterialIcons name="chevron-right" size={22} color={colors.textSecondary} />
          </TouchableOpacity>

          <View style={[styles.storeRow, { marginTop: 12 }]}>
            <View style={[styles.iconCircle, { backgroundColor: colors.successSoft }]}>
              <MaterialIcons name="location-on" size={22} color={colors.success} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.storeLabel, { color: colors.textSecondary }]}>
                Dirección de Retiro / Despacho
              </Text>
              <Text style={[styles.storeValue, { color: colors.textPrimary }]}>
                {sellerInfo.address}
              </Text>
            </View>
          </View>
        </View>

        {/* Acción Secundaria de Compra: Solo para Vista de Comprador (!canEditProduct) */}
        {!canEditProduct && (
          <TouchableOpacity
            style={[
              styles.cartSecondaryBtn,
              {
                backgroundColor: justAddedToCart ? colors.success : colors.cardBackground,
                borderColor: justAddedToCart ? colors.success : colors.primary,
              },
            ]}
            onPress={handleAddToCart}
            activeOpacity={0.85}
          >
            <MaterialIcons
              name={justAddedToCart ? 'check-circle' : 'add-shopping-cart'}
              size={20}
              color={justAddedToCart ? '#FFFFFF' : colors.primary}
              style={{ marginRight: 8 }}
            />
            <Text
              style={[
                styles.cartSecondaryBtnText,
                { color: justAddedToCart ? '#FFFFFF' : colors.primary },
              ]}
            >
              {justAddedToCart ? '✓ Agregado al Carrito' : 'Agregar al Carrito'}
            </Text>
          </TouchableOpacity>
        )}
      </ScrollView>

      {/* Barra Flotante Persistente de Acceso Inmediato al Carrito */}
      {!canEditProduct && totalItems > 0 && (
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

      {/* Barra Inferior Diferenciada Según canEditProduct */}
      <View style={[styles.footer, { backgroundColor: colors.cardBackground, borderTopColor: colors.border }]}>
        {canEditProduct ? (
          <TouchableOpacity
            style={[styles.whatsappPrimaryBtn, { backgroundColor: colors.primary }]}
            onPress={handleOpenEditModal}
            activeOpacity={0.85}
          >
            <MaterialIcons name="edit" size={22} color="#FFFFFF" style={{ marginRight: 8 }} />
            <Text style={styles.whatsappPrimaryBtnText}>Editar Producto</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={[styles.whatsappPrimaryBtn, { backgroundColor: '#25D366' }]}
            onPress={handleCoordinateWhatsApp}
            activeOpacity={0.85}
          >
            <MaterialIcons name="chat" size={22} color="#FFFFFF" style={{ marginRight: 8 }} />
            <Text style={styles.whatsappPrimaryBtnText}>
              Coordinar Compra / Contactar por WhatsApp
            </Text>
          </TouchableOpacity>
        )}
      </View>

      {/* MODAL DE EDICIÓN PRECARGADO CON LOS DATOS DEL PRODUCTO */}
      <Modal
        visible={isEditModalVisible}
        transparent={true}
        animationType="slide"
        onRequestClose={handleCloseEditModal}
      >
        <View style={[styles.modalOverlay, { backgroundColor: colors.overlay }]}>
          <View style={[styles.modalCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
            <View style={styles.modalHeaderRow}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <MaterialIcons name="edit" size={22} color={colors.primary} />
                <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>Editar Producto</Text>
              </View>
              <TouchableOpacity onPress={handleCloseEditModal}>
                <MaterialIcons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 460 }}>
              {/* Imagen del Producto */}
              <ItemImagePicker
                label="Imagen del Producto"
                helperText="Si no cambiás la foto, se conservará la imagen actual."
                imageUri={editImageUri}
                onChangeImage={setEditImageUri}
                aspect={[1, 1]}
                uploading={isUploadingImage}
                disabled={isSubmitting}
                placeholderIcon="add-a-photo"
              />

              {/* Título */}
              <View style={styles.inputGroup}>
                <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>Título del Producto</Text>
                <TextInput
                  style={[styles.input, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                  value={editTitle}
                  onChangeText={setEditTitle}
                  placeholder="Nombre del producto"
                  placeholderTextColor={colors.textSecondary}
                />
              </View>

              {/* Categoría */}
              <View style={styles.inputGroup}>
                <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>Categoría</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    {PRODUCT_CATEGORIES.map((cat) => {
                      const active = editCategory === cat;
                      return (
                        <TouchableOpacity
                          key={cat}
                          style={[
                            styles.catChipBtn,
                            {
                              backgroundColor: active ? colors.primary : colors.background,
                              borderColor: active ? colors.primary : colors.border,
                            },
                          ]}
                          onPress={() => setEditCategory(cat)}
                        >
                          <Text
                            style={{
                              fontSize: 12,
                              color: active ? '#FFFFFF' : colors.textSecondary,
                              fontWeight: active ? 'bold' : 'normal',
                            }}
                          >
                            {cat}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </ScrollView>
              </View>

              {/* Precio y Stock */}
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={[styles.inputGroup, { flex: 1 }]}>
                  <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>Precio (ARS)</Text>
                  <TextInput
                    style={[styles.input, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                    value={editPrice}
                    onChangeText={setEditPrice}
                    keyboardType="numeric"
                    placeholder="15000"
                    placeholderTextColor={colors.textSecondary}
                  />
                </View>

                <View style={[styles.inputGroup, { flex: 1 }]}>
                  <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>Stock (u.)</Text>
                  <TextInput
                    style={[styles.input, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                    value={editStock}
                    onChangeText={setEditStock}
                    keyboardType="numeric"
                    placeholder="10"
                    placeholderTextColor={colors.textSecondary}
                  />
                </View>
              </View>

              {/* Descripción */}
              <View style={styles.inputGroup}>
                <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>Descripción</Text>
                <TextInput
                  style={[
                    styles.input,
                    {
                      backgroundColor: colors.background,
                      borderColor: colors.border,
                      color: colors.textPrimary,
                      minHeight: 76,
                      textAlignVertical: 'top',
                    },
                  ]}
                  value={editDescription}
                  onChangeText={setEditDescription}
                  multiline
                  placeholder="Descripción detallada del producto..."
                  placeholderTextColor={colors.textSecondary}
                />
              </View>
            </ScrollView>

            <TouchableOpacity
              style={[
                styles.saveModalBtn,
                { backgroundColor: colors.primary },
                isSubmitting && { opacity: 0.6 },
              ]}
              onPress={handleSaveEditedProduct}
              disabled={isSubmitting}
            >
              {isSubmitting ? (
                <>
                  <ActivityIndicator color="#FFFFFF" size="small" style={{ marginRight: 8 }} />
                  <Text style={styles.saveModalBtnText}>Guardando...</Text>
                </>
              ) : (
                <>
                  <MaterialIcons name="save" size={20} color="#FFFFFF" style={{ marginRight: 8 }} />
                  <Text style={styles.saveModalBtnText}>Guardar Cambios</Text>
                </>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.cancelModalBtn}
              onPress={handleCloseEditModal}
            >
              <Text style={{ color: colors.textSecondary, fontSize: 14 }}>Cancelar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { padding: 16, paddingBottom: 170 },
  centerBox: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 28 },
  loadingText: { marginTop: 12, fontSize: 14 },
  notFoundTitle: { fontSize: 18, fontWeight: 'bold', marginTop: 12, marginBottom: 6 },
  notFoundSub: { fontSize: 13, textAlign: 'center', marginBottom: 20, lineHeight: 19 },
  backBtn: { paddingHorizontal: 22, paddingVertical: 12, borderRadius: 24 },
  backBtnText: { color: '#FFFFFF', fontWeight: 'bold', fontSize: 14 },
  imageCard: {
    width: '100%',
    height: 280,
    borderRadius: 18,
    overflow: 'hidden',
    borderWidth: 1,
    marginBottom: 14,
    position: 'relative',
  },
  mainImage: { width: '100%', height: '100%' },
  typeBadge: {
    position: 'absolute',
    top: 12,
    left: 12,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  typeBadgeText: { color: '#FFFFFF', fontSize: 11, fontWeight: 'bold' },
  thumbsRow: { gap: 10, marginBottom: 14 },
  thumbBox: {
    width: 64,
    height: 64,
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: 2,
  },
  thumbImg: { width: '100%', height: '100%' },
  infoCard: {
    padding: 18,
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 14,
  },
  categoryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
    flexWrap: 'wrap',
    gap: 8,
  },
  categoryChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  categoryChipText: { fontSize: 12, fontWeight: 'bold' },
  stockBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  productTitle: { fontSize: 20, fontWeight: 'bold', marginBottom: 8 },
  productPrice: { fontSize: 26, fontWeight: '900', marginBottom: 4 },
  divider: { height: 1, marginVertical: 14 },
  sectionLabel: { fontSize: 15, fontWeight: 'bold', marginBottom: 6 },
  descriptionText: { fontSize: 14, lineHeight: 21 },
  storeRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  iconCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
  storeLabel: { fontSize: 12, marginBottom: 2 },
  storeValue: { fontSize: 14, fontWeight: 'bold' },
  cartSecondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 14,
    borderWidth: 1.5,
    marginTop: 2,
  },
  cartSecondaryBtnText: { fontSize: 15, fontWeight: 'bold' },
  floatingCartBar: {
    position: 'absolute',
    bottom: 88,
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderRadius: 14,
    elevation: 8,
    zIndex: 50,
  },
  floatingCartBarText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: 'bold',
  },
  footer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    padding: 16,
    paddingBottom: 28,
    borderTopWidth: 1,
  },
  whatsappPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 15,
    borderRadius: 14,
  },
  whatsappPrimaryBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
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
  modalHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: 'bold',
  },
  editImageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginBottom: 14,
  },
  editImageThumb: {
    width: 68,
    height: 68,
    borderRadius: 12,
    borderWidth: 1,
  },
  changePhotoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  inputGroup: {
    marginBottom: 14,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: 'bold',
    marginBottom: 6,
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  catChipBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
    borderWidth: 1,
  },
  saveModalBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 12,
    marginTop: 8,
  },
  saveModalBtnText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 15,
  },
  cancelModalBtn: {
    paddingVertical: 10,
    alignItems: 'center',
    marginTop: 4,
  },
});
