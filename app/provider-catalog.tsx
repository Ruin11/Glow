import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, FlatList, Image, TouchableOpacity, TextInput, Modal, KeyboardAvoidingView, Platform, Alert, ActivityIndicator } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import { useAuth } from '../context/AuthContext';
import { useRole } from '../context/RoleContext';
import { useCatalog } from '../context/CatalogContext';
import { useTheme } from '../context/ThemeContext';
import { ProductType } from '../data/ecommerce_mock';
import { handleSafeClose } from '../utils/navigation';
import { ItemImagePicker } from '../components/ItemImagePicker';
import { getProductImageSource, uploadItemImage } from '../services/mediaUploadService';

export default function ProviderCatalogScreen() {
  const router = useRouter();
  const { products, removeProduct } = useCatalog();
  const { user, userData } = useAuth();
  const { activeRole } = useRole();
  const { colors } = useTheme();

  const isSellerAuthorized = activeRole === 'seller';

  useEffect(() => {
    if (!isSellerAuthorized) {
      if (router.canGoBack()) {
        router.back();
      } else {
        router.replace('/(tabs)' as any);
      }
    }
  }, [isSellerAuthorized]);

  const currentSellerId = auth.currentUser?.uid || user?.uid || '';
  const myProducts = products.filter((p) => p.sellerId === currentSellerId);

  const [isModalVisible, setModalVisible] = useState(false);

  const [name, setName] = useState('');
  const [category, setCategory] = useState('Esmaltes');
  const [price, setPrice] = useState('');
  const [type, setType] = useState<ProductType>('Minorista');
  const [selectedImageUri, setSelectedImageUri] = useState<string | null>(null);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const CATEGORIES = ['Esmaltes', 'Cabinas', 'Maquinaría', 'Descartables'];

  const handleSaveProduct = async () => {
    if (!name.trim() || !price) {
      Alert.alert('Campos Requeridos', 'Por favor completa el nombre y el precio del producto.');
      return;
    }

    const uid = auth.currentUser?.uid || user?.uid || '';
    if (!uid) {
      Alert.alert('Sesión Requerida', 'Debes iniciar sesión para publicar un producto.');
      return;
    }

    const cleanPrice = Number(String(price).replace(/\./g, '').replace(',', '.')) || 0;
    if (cleanPrice <= 0) {
      Alert.alert('Precio Inválido', 'Ingresá un precio mayor a 0.');
      return;
    }

    try {
      setIsSubmitting(true);
      let uploadedImageUrl: string | null = null;
      if (selectedImageUri) {
        setIsUploadingImage(true);
        try {
          uploadedImageUrl = await uploadItemImage(selectedImageUri, 'products', uid);
        } finally {
          setIsUploadingImage(false);
        }
      }

      const newProduct = {
        sellerId: uid,
        vendorId: uid,
        sellerName:
          (userData as any)?.storeName ||
          (userData as any)?.businessName ||
          (userData as any)?.name ||
          userData?.fullName ||
          'Vendedor Noon',
        sellerPhone: userData?.phone || '',
        title: name.trim(),
        name: name.trim(),
        description: '',
        price: Number(cleanPrice),
        stock: parseInt('1', 10),
        category: category || 'General',
        type: type || 'Minorista',
        imageUrl: uploadedImageUrl,
        image: uploadedImageUrl ?? '',
        images: uploadedImageUrl ? [uploadedImageUrl] : [],
        isActive: true,
        createdAt: serverTimestamp(),
      };

      await addDoc(collection(db, 'products'), newProduct);
      setName('');
      setPrice('');
      setCategory('Esmaltes');
      setType('Minorista');
      setSelectedImageUri(null);
      setModalVisible(false);
      Alert.alert('¡Publicado!', 'Tu producto ya está disponible en Noon Market.');
    } catch (error: any) {
      console.error(error);
      Alert.alert('Error', error?.message || 'No se pudo completar la operación.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
        <TouchableOpacity style={styles.backButton} onPress={() => handleSafeClose(router, '/(tabs)')}>
          <MaterialIcons name="arrow-back" size={24} color={colors.textPrimary} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>Mi Catálogo (Noon Supplies)</Text>
        <View style={{ width: 24 }} />
      </View>

      <FlatList
        data={myProducts}
        keyExtractor={item => item.id}
        contentContainerStyle={styles.listContainer}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <MaterialIcons name="inventory" size={48} color={colors.disabled} />
            <Text style={[styles.emptyText, { color: colors.textSecondary }]}>No tienes productos listados.</Text>
          </View>
        }
        renderItem={({ item }) => (
          <TouchableOpacity
            activeOpacity={0.9}
            onPress={() => router.push(`/product/${item.id}` as any)}
            style={[styles.productCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}
          >
            <Image source={getProductImageSource(item)} style={styles.productImage} />
            <View style={styles.productInfo}>
              <Text style={[styles.productName, { color: colors.textPrimary }]} numberOfLines={1}>{item.title || item.name}</Text>
              <Text style={[styles.productCategory, { color: colors.textSecondary }]}>{item.category} • {item.type}</Text>
              <Text style={[styles.productPrice, { color: colors.primaryDark }]}>{`$${Number(item.price).toLocaleString('es-AR')}`}</Text>
            </View>
            <TouchableOpacity style={[styles.deleteButton, { backgroundColor: colors.primarySoft }]} onPress={() => removeProduct(item.id)}>
              <MaterialIcons name="delete-outline" size={22} color={colors.error} />
            </TouchableOpacity>
          </TouchableOpacity>
        )}
      />

      <TouchableOpacity style={[styles.fab, { backgroundColor: colors.primary }]} onPress={() => setModalVisible(true)}>
        <MaterialIcons name="add" size={28} color="#FFFFFF" />
      </TouchableOpacity>

      {/* Modal Nuevo Insumo */}
      <Modal
        visible={isModalVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() =>
          handleSafeClose(router, '/(tabs)', () => {
            setIsSubmitting(false);
            setModalVisible(false);
          })
        }
      >
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={[styles.modalBg, { backgroundColor: colors.background }]}>
          <View style={[styles.modalHeader, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
            <Text style={[styles.modalTitle, { color: colors.primary }]}>Nuevo Insumo</Text>
            <TouchableOpacity
              onPress={() =>
                handleSafeClose(router, '/(tabs)', () => {
                  setIsSubmitting(false);
                  setModalVisible(false);
                })
              }
            >
              <MaterialIcons name="close" size={24} color={colors.textPrimary} />
            </TouchableOpacity>
          </View>

          <View style={styles.formContainer}>
            <ItemImagePicker
              label="Imagen del Producto"
              helperText="Subí una foto real de tu insumo (1:1)."
              imageUri={selectedImageUri}
              onChangeImage={setSelectedImageUri}
              aspect={[1, 1]}
              uploading={isUploadingImage}
              disabled={isSubmitting}
              placeholderIcon="add-a-photo"
            />

            <Text style={[styles.label, { color: colors.textPrimary }]}>Nombre del Producto</Text>
            <TextInput style={[styles.input, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]} value={name} onChangeText={setName} placeholder="Ej: Lima Magic 100/180" placeholderTextColor={colors.textSecondary} />

            <Text style={[styles.label, { color: colors.textPrimary }]}>Precio (AR$)</Text>
            <TextInput style={[styles.input, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]} value={price} onChangeText={setPrice} keyboardType="numeric" placeholder="15000" placeholderTextColor={colors.textSecondary} />

            <Text style={[styles.label, { color: colors.textPrimary }]}>Categoría</Text>
            <View style={styles.chipsRow}>
              {CATEGORIES.map(cat => (
                <TouchableOpacity
                  key={cat}
                  style={[styles.chip, { backgroundColor: colors.cardBackground, borderColor: colors.border }, category === cat && { backgroundColor: colors.primary, borderColor: colors.primary }]}
                  onPress={() => setCategory(cat)}
                >
                  <Text style={[styles.chipText, { color: colors.textSecondary }, category === cat && { color: '#FFFFFF', fontWeight: 'bold' }]}>{cat}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={[styles.label, { color: colors.textPrimary }]}>Modelo de Venta</Text>
            <View style={styles.chipsRow}>
              <TouchableOpacity
                style={[styles.chip, { backgroundColor: colors.cardBackground, borderColor: colors.border }, type === 'Minorista' && { backgroundColor: colors.primary, borderColor: colors.primary }]}
                onPress={() => setType('Minorista')}
              >
                <Text style={[styles.chipText, { color: colors.textSecondary }, type === 'Minorista' && { color: '#FFFFFF', fontWeight: 'bold' }]}>Minorista</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.chip, { backgroundColor: colors.cardBackground, borderColor: colors.border }, type === 'Mayorista' && { backgroundColor: colors.primary, borderColor: colors.primary }]}
                onPress={() => setType('Mayorista')}
              >
                <Text style={[styles.chipText, { color: colors.textSecondary }, type === 'Mayorista' && { color: '#FFFFFF', fontWeight: 'bold' }]}>Mayorista</Text>
              </TouchableOpacity>
            </View>
          </View>

          <TouchableOpacity
            style={[
              styles.saveButton,
              { backgroundColor: colors.primary, flexDirection: 'row', justifyContent: 'center' },
              (!name || !price || isSubmitting) && { opacity: 0.6 },
            ]}
            onPress={handleSaveProduct}
            disabled={!name || !price || isSubmitting}
          >
            {isSubmitting ? (
              <>
                <ActivityIndicator color="#FFFFFF" size="small" style={{ marginRight: 8 }} />
                <Text style={styles.saveButtonText}>Publicando...</Text>
              </>
            ) : (
              <Text style={styles.saveButtonText}>Agregar al Catálogo</Text>
            )}
          </TouchableOpacity>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 52,
    paddingBottom: 16,
    borderBottomWidth: 1,
  },
  backButton: { padding: 4 },
  headerTitle: { fontSize: 18, fontWeight: 'bold' },
  listContainer: { padding: 16, paddingBottom: 100 },
  emptyBox: { marginTop: 80, alignItems: 'center' },
  emptyText: { marginTop: 16, fontSize: 16 },
  productCard: {
    flexDirection: 'row',
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
    borderWidth: 1,
    alignItems: 'center',
  },
  productImage: { width: 60, height: 60, borderRadius: 8, marginRight: 12 },
  productInfo: { flex: 1 },
  productName: { fontSize: 15, fontWeight: 'bold', marginBottom: 4 },
  productCategory: { fontSize: 12, marginBottom: 4 },
  productPrice: { fontSize: 14, fontWeight: 'bold' },
  deleteButton: { padding: 8, borderRadius: 8 },
  fab: {
    position: 'absolute',
    bottom: 24,
    right: 24,
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
  },
  modalBg: { flex: 1 },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 20,
    borderBottomWidth: 1,
  },
  modalTitle: { fontSize: 18, fontWeight: 'bold' },
  formContainer: { flex: 1, padding: 20 },
  label: { fontSize: 14, fontWeight: 'bold', marginBottom: 8, marginTop: 12 },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    fontSize: 15,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  chipsRow: { flexDirection: 'row', flexWrap: 'wrap' },
  chip: {
    borderWidth: 1,
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 8,
    marginRight: 8,
    marginBottom: 8,
  },
  chipText: { fontSize: 13 },
  imagePickersRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 },
  imagePickerBox: {
    width: '31%',
    aspectRatio: 1,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  pickedImage: { width: '100%', height: '100%' },
  saveButton: {
    margin: 20,
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: 'center',
    marginBottom: 36,
  },
  saveButtonText: { color: '#FFFFFF', fontSize: 16, fontWeight: 'bold' },
});
