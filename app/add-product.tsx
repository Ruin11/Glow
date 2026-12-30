import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Image,
  KeyboardAvoidingView,
  Platform,
  Alert,
  Modal,
  ActivityIndicator,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { useCatalog } from '../context/CatalogContext';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { useRole } from '../context/RoleContext';
import { ProductType } from '../data/ecommerce_mock';
import { addDoc, collection, doc, getDoc, getDocs, query, where, updateDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import { handleSafeClose } from '../utils/navigation';
import { getMarketPlanConfig } from '../constants/plans';
import {
  isValidSafeImageUrl,
  MAX_DESCRIPTION_LENGTH,
  MAX_TITLE_LENGTH,
  parseAndValidatePrice,
  parseAndValidateStock,
  sanitizeText,
} from '../utils/security';
import { ItemImagePicker } from '../components/ItemImagePicker';
import { resolveItemImageUrl, uploadItemImage } from '../services/mediaUploadService';

const CATEGORIES = [
  'Insumos Uñas',
  'Peluquería',
  'Pestañas/Cejas',
  'Herramientas/Equipamiento',
  'Descartables',
];

export default function AddProductScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { colors } = useTheme();
  const { user, userData } = useAuth();
  const { activeRole, activateSellerMode } = useRole();

  const isSellerAuthorized = activeRole === 'seller';

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Insumos Uñas');
  const [type, setType] = useState<ProductType>('Minorista');
  const [price, setPrice] = useState('');
  const [stock, setStock] = useState('10');
  const [description, setDescription] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isUploadingImage, setIsUploadingImage] = useState(false);

  // URI local o URL pública de la imagen seleccionada
  const [selectedImageUri, setSelectedImageUri] = useState<string | null>(null);
  const [initialImageUrl, setInitialImageUrl] = useState<string | null>(null);
  const [isPickerModalVisible, setPickerModalVisible] = useState(false);

  // Configuración del plan de Noon Market (market_free vs market_pro; unificado con studio)
  const currentMarketPlan = getMarketPlanConfig(
    userData?.marketPlan,
    userData?.proPlan
  );
  const [activeProductsCount, setActiveProductsCount] = useState(0);
  const [planLimitModalType, setPlanLimitModalType] = useState<'products' | 'wholesale' | null>(null);

  useEffect(() => {
    const uid = auth.currentUser?.uid || user?.uid;
    if (!uid) return;
    getDocs(query(collection(db, 'products'), where('sellerId', '==', uid)))
      .then((snap) => {
        let count = 0;
        snap.forEach((d) => {
          const data = d.data();
          if (data?.isActive !== false && !data?.paused) count += 1;
        });
        setActiveProductsCount(count);
      })
      .catch(() => {});
  }, [user?.uid]);

  // 2. Bloqueo Estricto: Solo permitir acceso si activeRole === 'seller'
  useEffect(() => {
    if (!isSellerAuthorized) {
      Alert.alert(
        'Modo Vendedor Requerido',
        'Para crear o editar productos debes activar explícitamente el Modo Vendedor.'
      );
    }
  }, [isSellerAuthorized]);

  useEffect(() => {
    if (!id) return;
    const loadExistingProduct = async () => {
      try {
        const snap = await getDoc(doc(db, 'products', id));
        if (snap.exists()) {
          const data = snap.data();
          const cleanExistingPrice =
            typeof data.price === 'number'
              ? data.price
              : Number(String(data.price ?? '').replace(/\./g, '').replace(',', '.')) || 0;
          setTitle(data.title || data.name || '');
          setDescription(data.description || '');
          setPrice(cleanExistingPrice > 0 ? String(cleanExistingPrice) : '');
          setStock(String(data.stock ?? 1));
          setCategory(data.category || 'Insumos Uñas');
          setType(data.type === 'Mayorista' ? 'Mayorista' : 'Minorista');
          const img = resolveItemImageUrl(data);
          setSelectedImageUri(img);
          setInitialImageUrl(img);
        }
      } catch (err) {
        console.error('Error al precargar producto:', err);
      }
    };
    loadExistingProduct();
  }, [id]);

  // 1. Abrir Galería de Imágenes del Dispositivo
  const pickImageFromGallery = async () => {
    try {
      const permissionResult = await ImagePicker.requestMediaLibraryPermissionsAsync();

      if (!permissionResult.granted) {
        Alert.alert(
          'Permiso Denegado',
          'Se requieren permisos de acceso a la galería para subir la foto de tu producto.'
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.7,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        setSelectedImageUri(result.assets[0].uri);
        setPickerModalVisible(false);
      }
    } catch (error) {
      Alert.alert('Error', 'No se pudo abrir la galería de imágenes.');
    }
  };

  // 2. Tomar Foto con la Cámara del Dispositivo
  const takePhotoWithCamera = async () => {
    try {
      const cameraPermission = await ImagePicker.requestCameraPermissionsAsync();

      if (!cameraPermission.granted) {
        Alert.alert(
          'Permiso Denegado',
          'Se requiere permiso de cámara para tomar fotos directamente.'
        );
        return;
      }

      const result = await ImagePicker.launchCameraAsync({
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.7,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        setSelectedImageUri(result.assets[0].uri);
        setPickerModalVisible(false);
      }
    } catch (error) {
      Alert.alert('Error', 'No se pudo abrir la cámara.');
    }
  };

  const handlePublish = async () => {
    if (activeRole !== 'seller') {
      Alert.alert('Modo Vendedor Requerido', 'Debes estar en Modo Vendedor para publicar productos.');
      return;
    }

    const currentUid = auth.currentUser?.uid || user?.uid;
    if (!currentUid) {
      Alert.alert('Sesión Requerida', 'Debes iniciar sesión para publicar un producto.');
      return;
    }

    // Validar que el vendedor tenga su cuenta de Mercado Pago vinculada (userData.mpConnected) antes de publicar un nuevo producto
    if (!id && !(userData as any)?.mpConnected) {
      if (Platform.OS === 'web') {
        const goLink = window.confirm(
          '⚠️ Cuenta de Mercado Pago no vinculada\n\nPara publicar productos en Noon Market y recibir el dinero de tus ventas directamente en tu cuenta, primero debes vincular tu cuenta de Mercado Pago en tu Perfil Vendedor.\n\n¿Deseas ir a Configuración de Cobros ahora?'
        );
        if (goLink) {
          router.push('/(tabs)/profile' as any);
        }
      } else {
        Alert.alert(
          '⚠️ Vinculá tu Cuenta de Mercado Pago',
          'Para publicar productos en Noon Market y recibir el dinero de tus ventas directamente en tu cuenta, primero debes vincular tu cuenta de Mercado Pago en Perfil Vendedor.',
          [
            { text: 'Cancelar', style: 'cancel' },
            {
              text: 'Ir a Vincular Mercado Pago',
              onPress: () => router.push('/(tabs)/profile' as any),
            },
          ]
        );
      }
      return;
    }

    // Validar límite de productos (Tienda Base market_free = máx. 10 productos activos) y modalidad Mayorista
    if (!id && currentMarketPlan.maxProducts !== null) {
      try {
        const snap = await getDocs(
          query(collection(db, 'products'), where('sellerId', '==', currentUid))
        );
        let activeCount = 0;
        snap.forEach((d) => {
          const data = d.data();
          if (data?.isActive !== false && !data?.paused) activeCount += 1;
        });
        setActiveProductsCount(activeCount);
        if (activeCount >= currentMarketPlan.maxProducts) {
          setPlanLimitModalType('products');
          return;
        }
      } catch {}
    }

    if (type === 'Mayorista' && !currentMarketPlan.allowWholesale) {
      setPlanLimitModalType('wholesale');
      return;
    }

    const sanitizedTitle = sanitizeText(title, MAX_TITLE_LENGTH);
    if (!sanitizedTitle || sanitizedTitle.length < 2) {
      Alert.alert(
        'Nombre Inválido',
        `Ingresá un nombre válido para el producto (entre 2 y ${MAX_TITLE_LENGTH} caracteres).`
      );
      return;
    }

    if (description.trim().length > MAX_DESCRIPTION_LENGTH) {
      Alert.alert(
        'Descripción demasiado larga',
        `La descripción no puede superar los ${MAX_DESCRIPTION_LENGTH} caracteres.`
      );
      return;
    }
    const sanitizedDescription = sanitizeText(description, MAX_DESCRIPTION_LENGTH);

    const priceValidation = parseAndValidatePrice(price, { min: 1, label: 'precio' });
    if (!priceValidation.valid) {
      Alert.alert('Precio Inválido', priceValidation.error || 'Ingresa un precio válido mayor a 0.');
      return;
    }
    const cleanPrice = Number(priceValidation.value);

    const stockValidation = parseAndValidateStock(stock);
    if (!stockValidation.valid) {
      Alert.alert('Stock Inválido', stockValidation.error || 'El stock debe ser un entero mayor o igual a 0.');
      return;
    }
    const cleanStock = parseInt(String(stockValidation.value), 10);

    if (selectedImageUri && !isValidSafeImageUrl(selectedImageUri, { allowLocalUri: true })) {
      Alert.alert('Imagen Inválida', 'La URL o archivo de imagen seleccionado no es válido.');
      return;
    }

    try {
      setIsSubmitting(true);

      let finalImageUrl: string | null = id ? initialImageUrl || null : null;
      if (selectedImageUri === null) {
        finalImageUrl = null;
      } else if (selectedImageUri !== initialImageUrl || !id) {
        setIsUploadingImage(true);
        try {
          finalImageUrl = await uploadItemImage(selectedImageUri, 'products', currentUid);
        } finally {
          setIsUploadingImage(false);
        }
      }

      if (id) {
        // Al editar, no enviar ni sobreescribir sellerId, vendorId, ownerId ni uid
        await updateDoc(doc(db, 'products', id), {
          title: sanitizedTitle,
          name: sanitizedTitle,
          description: sanitizedDescription,
          price: cleanPrice,
          stock: cleanStock,
          category: category || 'General',
          type: type || 'Minorista',
          imageUrl: finalImageUrl,
          image: finalImageUrl ?? '',
          images: finalImageUrl ? [finalImageUrl] : [],
          updatedAt: serverTimestamp(),
        });
      } else {
        const newProduct = {
          sellerId: currentUid,
          vendorId: currentUid,
          sellerName: sanitizeText(
            (userData as any)?.storeName ||
              (userData as any)?.businessName ||
              (userData as any)?.name ||
              userData?.fullName ||
              auth.currentUser?.displayName ||
              'Vendedor Noon',
            80
          ),
          sellerPhone: sanitizeText(userData?.phone || '', 30),
          title: sanitizedTitle,
          name: sanitizedTitle,
          description: sanitizedDescription,
          price: cleanPrice,
          stock: cleanStock,
          category: category || 'General',
          type: type || 'Minorista',
          imageUrl: finalImageUrl,
          image: finalImageUrl ?? '',
          images: finalImageUrl ? [finalImageUrl] : [],
          isActive: true,
          createdAt: serverTimestamp(),
        };
        await addDoc(collection(db, 'products'), newProduct);
      }

      // Limpiar estados del formulario
      setTitle('');
      setPrice('');
      setStock('10');
      setDescription('');
      setSelectedImageUri(null);
      setInitialImageUrl(null);

      Alert.alert(
        id ? '¡Actualizado!' : '¡Publicado!',
        id
          ? 'Los cambios del producto fueron guardados en Firestore.'
          : 'Tu producto ya está disponible en Noon Market.'
      );

      handleSafeClose(router, '/(tabs)');
    } catch (error: any) {
      console.error(error);
      Alert.alert('Error', error?.message || 'No se pudo completar la operación.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCloseScreen = () => {
    setIsSubmitting(false);
    setPickerModalVisible(false);
    if (!id) {
      setTitle('');
      setPrice('');
      setStock('10');
      setDescription('');
      setSelectedImageUri(null);
    }
    handleSafeClose(router, '/(tabs)');
  };

  if (!isSellerAuthorized) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: colors.background, justifyContent: 'center', alignItems: 'center', padding: 24 }]} edges={['top']}>
        <MaterialIcons name="lock-outline" size={52} color={colors.primary} style={{ marginBottom: 12 }} />
        <Text style={{ fontSize: 18, fontWeight: 'bold', color: colors.textPrimary, marginBottom: 6, textAlign: 'center' }}>
          Acceso Exclusivo para Vendedores
        </Text>
        <Text style={{ fontSize: 13, color: colors.textSecondary, textAlign: 'center', marginBottom: 20, lineHeight: 19 }}>
          Para publicar o editar productos en Noon Market debes activar el modo Vendedor en tu perfil.
        </Text>
        <TouchableOpacity
          style={{ backgroundColor: colors.primary, paddingHorizontal: 22, paddingVertical: 12, borderRadius: 24, marginBottom: 10 }}
          onPress={async () => {
            await activateSellerMode();
          }}
        >
          <Text style={{ color: '#FFFFFF', fontWeight: 'bold', fontSize: 14 }}>
            Activar Modo Vendedor / Vender en Noon Market
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={{ paddingVertical: 10 }}
          onPress={() => handleSafeClose(router, '/(tabs)')}
        >
          <Text style={{ color: colors.textSecondary, fontSize: 14 }}>Volver a mi vista principal</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top']}>
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: colors.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <View style={[styles.header, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
        <TouchableOpacity style={styles.headerBtn} onPress={handleCloseScreen}>
          <MaterialIcons name="close" size={24} color={colors.textPrimary} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
          {id ? 'Editar Producto' : 'Publicar en Noon Market'}
        </Text>
        <TouchableOpacity style={[styles.headerBtn, isSubmitting && { opacity: 0.5 }]} onPress={handlePublish} disabled={isSubmitting}>
          {isSubmitting ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <MaterialIcons name="check" size={24} color={colors.primary} />
          )}
        </TouchableOpacity>
      </View>

      <ScrollView style={styles.formContainer} contentContainerStyle={{ paddingBottom: 100 }} showsVerticalScrollIndicator={false}>
        {!(userData as any)?.mpConnected && (
          <TouchableOpacity
            style={{
              backgroundColor: '#FEF3C7',
              borderColor: '#F59E0B',
              borderWidth: 1.5,
              borderRadius: 14,
              padding: 14,
              marginBottom: 16,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
            }}
            onPress={() => router.push('/(tabs)/profile' as any)}
            activeOpacity={0.85}
          >
            <MaterialIcons name="account-balance-wallet" size={24} color="#D97706" />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#92400E' }}>
                Vinculá tu cuenta de Mercado Pago para recibir pagos
              </Text>
              <Text style={{ fontSize: 12, color: '#B45309', marginTop: 2, lineHeight: 16 }}>
                Tocá aquí para vincular tu cuenta de Mercado Pago en Perfil Vendedor y habilitar tus publicaciones.
              </Text>
            </View>
            <MaterialIcons name="chevron-right" size={22} color="#D97706" />
          </TouchableOpacity>
        )}

        <ItemImagePicker
          label="Imagen del Producto"
          helperText="Foto cuadrada 1:1 comprimida automáticamente y guardada en Storage con ruta única."
          imageUri={selectedImageUri}
          onChangeImage={setSelectedImageUri}
          aspect={[1, 1]}
          uploading={isUploadingImage}
          disabled={isSubmitting}
          placeholderIcon="add-a-photo"
        />

        {/* Nombre del Producto */}
        <View style={styles.inputGroup}>
          <Text style={[styles.label, { color: colors.textPrimary }]}>Nombre del Producto</Text>
          <TextInput
            style={[styles.input, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]}
            value={title}
            onChangeText={setTitle}
            placeholder="Ej: Esmalte Semipermanente Nude 15ml"
            placeholderTextColor={colors.textSecondary}
          />
        </View>

        {/* Categoría */}
        <View style={styles.inputGroup}>
          <Text style={[styles.label, { color: colors.textPrimary }]}>Categoría del Insumo</Text>
          <View style={styles.chipsRow}>
            {CATEGORIES.map((cat) => {
              const isActive = category === cat;
              return (
                <TouchableOpacity
                  key={cat}
                  style={[
                    styles.chip,
                    { backgroundColor: colors.cardBackground, borderColor: colors.border },
                    isActive && { backgroundColor: colors.primary, borderColor: colors.primary },
                  ]}
                  onPress={() => setCategory(cat)}
                >
                  <Text
                    style={[
                      styles.chipText,
                      { color: colors.textSecondary },
                      isActive && { color: '#FFFFFF', fontWeight: 'bold' },
                    ]}
                  >
                    {cat}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {/* Modelo de Venta */}
        <View style={styles.inputGroup}>
          <Text style={[styles.label, { color: colors.textPrimary }]}>Modelo de Venta</Text>
          <View style={[styles.toggleRow, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
            <TouchableOpacity
              style={[styles.toggleBtn, type === 'Minorista' && { backgroundColor: colors.primary }]}
              onPress={() => setType('Minorista')}
            >
              <MaterialIcons
                name="storefront"
                size={18}
                color={type === 'Minorista' ? '#FFFFFF' : colors.textSecondary}
                style={{ marginRight: 6 }}
              />
              <Text
                style={[
                  styles.toggleText,
                  { color: colors.textSecondary },
                  type === 'Minorista' && { color: '#FFFFFF', fontWeight: 'bold' },
                ]}
              >
                Minorista
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.toggleBtn,
                type === 'Mayorista' && { backgroundColor: colors.primary },
                !currentMarketPlan.allowWholesale && { opacity: 0.75 },
              ]}
              onPress={() => {
                if (!currentMarketPlan.allowWholesale) {
                  setPlanLimitModalType('wholesale');
                  return;
                }
                setType('Mayorista');
              }}
            >
              <MaterialIcons
                name={currentMarketPlan.allowWholesale ? 'local-shipping' : 'lock'}
                size={18}
                color={type === 'Mayorista' ? '#FFFFFF' : colors.textSecondary}
                style={{ marginRight: 6 }}
              />
              <Text
                style={[
                  styles.toggleText,
                  { color: colors.textSecondary },
                  type === 'Mayorista' && { color: '#FFFFFF', fontWeight: 'bold' },
                ]}
              >
                {currentMarketPlan.allowWholesale ? 'Mayorista (Lotes)' : 'Mayorista 🔒 (Integral)'}
              </Text>
            </TouchableOpacity>
          </View>
          {!currentMarketPlan.allowWholesale && (
            <Text style={{ fontSize: 11, color: colors.textSecondary, marginTop: 6 }}>
              🔒 La modalidad de venta Mayorista está incluida en el Plan Integral ($34.900 ARS/mes • 5% de comisión en Servicios y Market).
            </Text>
          )}
        </View>

        {/* Precio y Stock */}
        <View style={styles.rowTwo}>
          <View style={[styles.inputGroup, { flex: 1, marginRight: 8 }]}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>Precio (ARS)</Text>
            <TextInput
              style={[styles.input, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]}
              value={price}
              onChangeText={setPrice}
              keyboardType="numeric"
              placeholder="Ej: 6500"
              placeholderTextColor={colors.textSecondary}
            />
          </View>

          <View style={[styles.inputGroup, { flex: 1, marginLeft: 8 }]}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>Stock Disponible</Text>
            <TextInput
              style={[styles.input, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]}
              value={stock}
              onChangeText={setStock}
              keyboardType="numeric"
              placeholder="Ej: 15"
              placeholderTextColor={colors.textSecondary}
            />
          </View>
        </View>

        {/* Descripción Corta */}
        <View style={styles.inputGroup}>
          <Text style={[styles.label, { color: colors.textPrimary }]}>Descripción Corta del Insumo</Text>
          <TextInput
            style={[styles.input, styles.textArea, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]}
            value={description}
            onChangeText={setDescription}
            multiline={true}
            numberOfLines={3}
            placeholder="Detalle técnico (Ej: Secado en cabina UV/LED 60s)..."
            placeholderTextColor={colors.textSecondary}
          />
        </View>

        <View style={styles.spacer} />
      </ScrollView>

      {/* Botón Principal de Publicación / Guardado */}
      <View style={[styles.footer, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
        <TouchableOpacity
          style={[styles.publishButton, { backgroundColor: colors.primary }, isSubmitting && { opacity: 0.6 }]}
          onPress={handlePublish}
          disabled={isSubmitting}
        >
          {isSubmitting ? (
            <>
              <ActivityIndicator color="#FFFFFF" size="small" style={{ marginRight: 8 }} />
              <Text style={styles.publishButtonText}>{id ? 'Guardando...' : 'Publicando...'}</Text>
            </>
          ) : (
            <>
              <MaterialIcons name={id ? 'save' : 'cloud-upload'} size={20} color="#FFFFFF" style={{ marginRight: 8 }} />
              <Text style={styles.publishButtonText}>{id ? 'Guardar Cambios' : 'Publicar en Noon Market'}</Text>
            </>
          )}
        </TouchableOpacity>
        <TouchableOpacity
          style={{ paddingVertical: 10, alignItems: 'center', marginTop: 4 }}
          onPress={handleCloseScreen}
        >
          <Text style={{ color: colors.textSecondary, fontSize: 14, fontWeight: '600' }}>
            Cancelar
          </Text>
        </TouchableOpacity>
      </View>

      {/* Modal Opciones de Carga de Imagen */}
      <Modal
        visible={isPickerModalVisible}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setPickerModalVisible(false)}
      >
        <View style={[styles.modalBg, { backgroundColor: colors.overlay }]}>
          <View style={[styles.modalContent, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
            <Text style={[styles.modalTitle, { color: colors.primary }]}>Cargar Imagen del Insumo</Text>

            <TouchableOpacity style={[styles.modalOptionBtn, { backgroundColor: colors.background, borderColor: colors.border }]} onPress={pickImageFromGallery}>
              <View style={[styles.modalOptionIcon, { backgroundColor: colors.primarySoft }]}>
                <MaterialIcons name="photo-library" size={22} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.modalOptionText, { color: colors.textPrimary }]}>Elegir desde Galería / Archivos</Text>
                <Text style={[styles.modalOptionSub, { color: colors.textSecondary }]}>Selecciona una imagen de tu dispositivo</Text>
              </View>
            </TouchableOpacity>

            <TouchableOpacity style={[styles.modalOptionBtn, { backgroundColor: colors.background, borderColor: colors.border }]} onPress={takePhotoWithCamera}>
              <View style={[styles.modalOptionIcon, { backgroundColor: colors.primarySoft }]}>
                <MaterialIcons name="photo-camera" size={22} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.modalOptionText, { color: colors.textPrimary }]}>Tomar Foto con la Cámara</Text>
                <Text style={[styles.modalOptionSub, { color: colors.textSecondary }]}>Captura el insumo directamente</Text>
              </View>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.modalCloseBtn}
              onPress={() => setPickerModalVisible(false)}
            >
              <Text style={[styles.modalCloseText, { color: colors.textSecondary }]}>Cancelar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* MODAL DE LÍMITE DE TIENDA BASE (10 PRODUCTOS / MODALIDAD MAYORISTA) */}
      <Modal
        visible={planLimitModalType !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setPlanLimitModalType(null)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.55)',
            justifyContent: 'center',
            padding: 20,
          }}
        >
          <View
            style={{
              backgroundColor: colors.cardBackground,
              borderColor: colors.primary,
              borderWidth: 1.5,
              borderRadius: 20,
              padding: 22,
            }}
          >
            <View style={{ alignItems: 'center', marginBottom: 12 }}>
              <View
                style={{
                  width: 56,
                  height: 56,
                  borderRadius: 28,
                  backgroundColor: colors.primarySoft,
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginBottom: 10,
                }}
              >
                <MaterialIcons
                  name={planLimitModalType === 'wholesale' ? 'local-shipping' : 'inventory-2'}
                  size={30}
                  color={colors.primary}
                />
              </View>
              <Text style={{ fontSize: 18, fontWeight: 'bold', color: colors.textPrimary, textAlign: 'center' }}>
                {planLimitModalType === 'wholesale'
                  ? 'Venta Mayorista Exclusiva del Plan Integral'
                  : 'Alcanzaste el límite de 10 productos del Plan Base'}
              </Text>
            </View>

            <Text style={{ fontSize: 13, color: colors.textSecondary, textAlign: 'center', lineHeight: 19, marginBottom: 18 }}>
              {planLimitModalType === 'wholesale'
                ? 'Tu plan actual habilita únicamente venta minorista. Con el Plan Integral ($34.900 ARS/mes) habilitás venta minorista y mayorista, productos y servicios ilimitados, comisión del 5% y las insignias Estudio Oficial y Tienda Oficial Verificada.'
                : 'Tu Plan Base ($0 ARS/mes) permite hasta 10 productos/SKUs activos. Pasá al Plan Pro ($19.900 ARS/mes • 8% comisión) para productos y servicios ilimitados, o al Plan Integral ($34.900 ARS/mes • 5% comisión) para sumar venta mayorista y hasta 10 especialistas.'}
            </Text>

            <TouchableOpacity
              style={{
                backgroundColor: colors.primary,
                paddingVertical: 14,
                borderRadius: 12,
                alignItems: 'center',
                flexDirection: 'row',
                justifyContent: 'center',
                marginBottom: 10,
              }}
              onPress={() => {
                setPlanLimitModalType(null);
                router.push('/plans' as any);
              }}
            >
              <MaterialIcons name="workspace-premium" size={18} color="#FFFFFF" style={{ marginRight: 6 }} />
              <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: 'bold' }}>
                {planLimitModalType === 'wholesale'
                  ? 'Ver Plan Integral ($34.900/mes)'
                  : 'Ver Planes Pro e Integral'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={{ paddingVertical: 10, alignItems: 'center' }}
              onPress={() => setPlanLimitModalType(null)}
            >
              <Text style={{ color: colors.textSecondary, fontSize: 14 }}>Ahora no</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 14,
    borderBottomWidth: 1,
  },
  headerTitle: { fontSize: 18, fontWeight: 'bold' },
  headerBtn: { padding: 4 },
  formContainer: { flex: 1, padding: 20 },
  label: { fontSize: 14, fontWeight: 'bold', marginBottom: 8 },
  uploadDashedBox: {
    borderWidth: 2,
    borderStyle: 'dashed',
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
    minHeight: 140,
  },
  uploadIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  uploadTitle: { fontSize: 14, fontWeight: 'bold', marginBottom: 4 },
  uploadSubtitle: { fontSize: 12, textAlign: 'center' },
  imagePreviewContainer: {
    position: 'relative',
    height: 180,
    borderRadius: 16,
    overflow: 'hidden',
    marginBottom: 20,
    borderWidth: 1,
  },
  selectedImageFull: { width: '100%', height: '100%', resizeMode: 'cover' },
  imageOverlayBadge: {
    position: 'absolute',
    bottom: 12,
    right: 12,
    flexDirection: 'row',
    alignItems: 'center',
  },
  changeImageBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    marginRight: 8,
  },
  changeImageText: { color: '#FFFFFF', fontSize: 12, fontWeight: 'bold' },
  removeImageBtn: {
    backgroundColor: 'rgba(239, 68, 68, 0.85)',
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inputGroup: { marginBottom: 20 },
  rowTwo: { flexDirection: 'row' },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    fontSize: 15,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  textArea: { height: 80, textAlignVertical: 'top' },
  chipsRow: { flexDirection: 'row', flexWrap: 'wrap' },
  chip: {
    borderWidth: 1,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 8,
    marginRight: 8,
    marginBottom: 8,
  },
  chipText: { fontSize: 13 },
  toggleRow: {
    flexDirection: 'row',
    borderRadius: 12,
    padding: 4,
    borderWidth: 1,
  },
  toggleBtn: {
    flex: 1,
    flexDirection: 'row',
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
  },
  toggleText: { fontWeight: '600', fontSize: 13 },
  spacer: { height: 100 },
  footer: { padding: 20, paddingBottom: 36, borderTopWidth: 1 },
  publishButton: {
    flexDirection: 'row',
    paddingVertical: 16,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  publishButtonText: { color: '#FFFFFF', fontSize: 16, fontWeight: 'bold' },
  modalBg: { flex: 1, justifyContent: 'flex-end' },
  modalContent: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 24,
    borderTopWidth: 1,
  },
  modalTitle: { fontSize: 18, fontWeight: 'bold', marginBottom: 16, textAlign: 'center' },
  modalOptionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 10,
  },
  modalOptionIcon: {
    width: 40,
    height: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  modalOptionText: { fontSize: 15, fontWeight: 'bold', marginBottom: 2 },
  modalOptionSub: { fontSize: 12 },
  presetHeaderTitle: { fontSize: 12, marginTop: 10, marginBottom: 8 },
  presetsGrid: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 16 },
  presetThumb: {
    width: '23%',
    aspectRatio: 1,
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: 1,
  },
  presetImg: { width: '100%', height: '100%' },
  modalCloseBtn: { paddingVertical: 12, alignItems: 'center' },
  modalCloseText: { fontSize: 15 },
});
