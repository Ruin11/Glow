import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Alert,
  ActivityIndicator,
  Modal,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useBooking } from '../context/BookingContext';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { auth, db } from '../config/firebase';
import { collection, addDoc, doc, setDoc, getDocs, query, where, serverTimestamp } from 'firebase/firestore';
import { handleSafeClose } from '../utils/navigation';
import { getProPlanConfig } from '../constants/plans';
import { SERVICE_CATEGORIES_MASTER } from '../constants/categories';
import { getPublicDisplayName, cleanServiceTitle } from '../utils/privacy';
import {
  MAX_TITLE_LENGTH,
  parseAndValidatePrice,
  sanitizeText,
} from '../utils/security';
import {
  captureCurrentGpsLocationWithAddress,
  extractExactGpsCoordinates,
  FirestoreGeoLocation,
} from '../utils/location';
import { ItemImagePicker } from '../components/ItemImagePicker';
import { uploadItemImage } from '../services/mediaUploadService';

export default function AddServiceScreen() {
  const router = useRouter();
  const { addService } = useBooking();
  const { colors } = useTheme();
  const { user, userData } = useAuth();
  const currentProPlan = getProPlanConfig(
    userData?.proPlan,
    userData?.marketPlan
  );
  const [isLimitModalVisible, setLimitModalVisible] = useState(false);
  const [activeServicesCount, setActiveServicesCount] = useState(0);

  React.useEffect(() => {
    const uid = auth.currentUser?.uid || user?.uid;
    if (!uid) return;
    getDocs(query(collection(db, 'services'), where('professionalId', '==', uid)))
      .then((snap) => {
        let count = 0;
        snap.forEach((d) => {
          if (d.data()?.isActive !== false) count += 1;
        });
        setActiveServicesCount(count);
      })
      .catch(() => {});
  }, [user?.uid]);

  const [name, setName] = useState('');
  const [category, setCategory] = useState('Uñas');
  const [price, setPrice] = useState('');
  const [time, setTime] = useState('1.5h');
  const [modality, setModality] = useState<'salon' | 'home' | 'both'>('salon');
  const [homeDeliveryFee, setHomeDeliveryFee] = useState('0');
  const [coverageZones, setCoverageZones] = useState('');
  const [serviceGps, setServiceGps] = useState<FirestoreGeoLocation | null>(() => {
    const exact = extractExactGpsCoordinates(userData);
    return exact ? { lat: exact.latitude, lng: exact.longitude } : null;
  });
  const [serviceAddressText, setServiceAddressText] = useState<string>(
    String((userData as any)?.addressText || (typeof userData?.address === 'string' ? userData.address : '') || '').trim()
  );
  const [isCapturingServiceGps, setIsCapturingServiceGps] = useState(false);

  const handleCaptureServiceGps = async () => {
    try {
      setIsCapturingServiceGps(true);
      const captured = await captureCurrentGpsLocationWithAddress();
      if (!captured) {
        Alert.alert(
          'Permiso de Ubicación',
          'Activá el GPS y otorgá permiso de ubicación para que clientes cercanos te encuentren.'
        );
        return;
      }
      setServiceGps({ lat: captured.lat, lng: captured.lng });
      setServiceAddressText(captured.addressText);
      const uid = auth.currentUser?.uid || user?.uid;
      if (uid) {
        await setDoc(
          doc(db, 'users', uid),
          {
            location: { lat: captured.lat, lng: captured.lng },
            latitude: captured.lat,
            longitude: captured.lng,
            addressText: captured.addressText,
            isVisibleInExplore: true,
            ...(captured.city ? { city: captured.city } : {}),
            ...(captured.province ? { province: captured.province } : {}),
            ...(captured.neighborhood ? { neighborhood: captured.neighborhood } : {}),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ).catch(() => {});
      }
      Alert.alert('📍 Ubicación GPS Guardada', `Tu servicio aparecerá en búsquedas cercanas (${captured.addressText}).`);
    } catch (err: any) {
      Alert.alert('Error GPS', err?.message || 'No se pudo obtener tu ubicación.');
    } finally {
      setIsCapturingServiceGps(false);
    }
  };

  // Configuración de Seña Personalizable (mínimo 25% o hasta 100% del valor del servicio)
  const [depositType, setDepositType] = useState<'percentage' | 'fixed'>('percentage');
  const [depositValue, setDepositValue] = useState('25');
  const [selectedImageUri, setSelectedImageUri] = useState<string | null>(null);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const numericPrice = Number(String(price).replace(/\./g, '').replace(',', '.')) || 0;
  const numericDeposit = Number(String(depositValue).replace(/\./g, '').replace(',', '.')) || 0;
  const minDepositAmount = Math.ceil(numericPrice * 0.25);

  // Cálculo de la Seña, Porcentaje Efectivo (depositPercentage), Comisión Noon (platformFee) y Neto Estimado
  let calculatedDeposit = 0;
  if (depositType === 'percentage') {
    calculatedDeposit = Math.round((numericPrice * Math.min(Math.max(numericDeposit, 0), 100)) / 100);
  } else {
    calculatedDeposit = Math.min(Math.max(numericDeposit, 0), numericPrice);
  }
  const depositPercentage =
    depositType === 'percentage'
      ? Math.round(numericDeposit || 0)
      : numericPrice > 0
        ? Math.round((calculatedDeposit / numericPrice) * 100)
        : 25;
  const calculatedRemaining = Math.max(0, numericPrice - calculatedDeposit);
  const commissionRatePercent = Math.round(currentProPlan.commissionRate * 100);
  const calculatedPlatformFee = Math.round(numericPrice * currentProPlan.commissionRate);
  const estimatedNetMp = Math.max(0, calculatedDeposit - calculatedPlatformFee);

  const handleSave = async () => {
    const uid = auth.currentUser?.uid || user?.uid;
    if (!uid) {
      Alert.alert('Sesión Requerida', 'Debes iniciar sesión con tu cuenta profesional para publicar un servicio.');
      return;
    }

    // Validar límite real de servicios según el plan del profesional (Plan Inicial free = máx. 3 servicios activos)
    if (currentProPlan.maxServices !== null) {
      try {
        const snap = await getDocs(
          query(collection(db, 'services'), where('professionalId', '==', uid))
        );
        let activeCount = 0;
        snap.forEach((d) => {
          if (d.data()?.isActive !== false) activeCount += 1;
        });
        setActiveServicesCount(activeCount);
        if (activeCount >= currentProPlan.maxServices) {
          setLimitModalVisible(true);
          return;
        }
      } catch {}
    }

    const sanitizedName = sanitizeText(name, MAX_TITLE_LENGTH);
    if (!sanitizedName || sanitizedName.length < 2) {
      Alert.alert(
        'Campo Requerido',
        `Por favor ingresá un nombre válido del servicio (entre 2 y ${MAX_TITLE_LENGTH} caracteres).`
      );
      return;
    }
    const priceCheck = parseAndValidatePrice(price, { min: 1, label: 'precio' });
    if (!priceCheck.valid || numericPrice <= 0) {
      Alert.alert('Precio Inválido', priceCheck.error || 'Por favor ingresa un precio válido mayor a 0.');
      return;
    }
    if (
      numericDeposit <= 0 ||
      depositPercentage < 25 ||
      depositPercentage > 100 ||
      (depositType === 'percentage' && (numericDeposit < 25 || numericDeposit > 100)) ||
      calculatedDeposit < minDepositAmount ||
      calculatedDeposit > numericPrice
    ) {
      const msg = 'La seña mínima obligatoria es del 25% para cubrir los costos operativos';
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.alert(msg);
      } else {
        Alert.alert('Seña Mínima del 25%', msg);
      }
      return;
    }

    try {
      setIsSubmitting(true);
      let uploadedImageUrl: string | null = null;
      if (selectedImageUri) {
        setIsUploadingImage(true);
        try {
          uploadedImageUrl = await uploadItemImage(selectedImageUri, 'services', uid);
        } finally {
          setIsUploadingImage(false);
        }
      }

      const publicProName = getPublicDisplayName(
        userData || { displayName: user?.displayName },
        'Profesional'
      );
      const cleanedTitle = cleanServiceTitle(sanitizedName, sanitizedName);

      const cleanHomeFee =
        modality === 'home' || modality === 'both'
          ? Math.max(0, Number(String(homeDeliveryFee).replace(/\./g, '').replace(',', '.')) || 0)
          : 0;
      const cleanZones =
        modality === 'home' || modality === 'both' ? sanitizeText(coverageZones, 300) : '';

      const proCity =
        (userData as any)?.city ||
        (userData as any)?.salonAddress?.city ||
        (typeof userData?.address === 'object' ? (userData?.address as any)?.city : '') ||
        'CABA';
      const proProvince =
        (userData as any)?.province ||
        (userData as any)?.salonAddress?.province ||
        (typeof userData?.address === 'object' ? (userData?.address as any)?.province : '') ||
        proCity;
      const proNeighborhood =
        (userData as any)?.neighborhood ||
        (userData as any)?.salonAddress?.neighborhood ||
        (typeof userData?.address === 'object' ? (userData?.address as any)?.neighborhood : '') ||
        'Centro';
      const proStreet =
        (userData as any)?.salonAddress?.street ||
        (typeof userData?.address === 'string'
          ? userData.address.split(',')[0]?.trim()
          : (userData?.address as any)?.street) ||
        'Dirección del Estudio';

      const resolvedGps =
        serviceGps ||
        (() => {
          const exact = extractExactGpsCoordinates(userData);
          return exact ? { lat: exact.latitude, lng: exact.longitude } : null;
        })();
      const resolvedAddressText =
        serviceAddressText ||
        String((userData as any)?.addressText || '').trim() ||
        [proStreet, proNeighborhood, proCity, proProvince].filter(Boolean).join(', ');
      const resolvedHideExactDept = Boolean((userData as any)?.hideExactDept);

      const serviceData = {
        name: cleanedTitle,
        title: cleanedTitle,
        description: `${cleanedTitle} por ${publicProName}`,
        price: Number(numericPrice),
        depositPrice: Number(calculatedDeposit || Math.round(numericPrice * 0.25)),
        depositPercentage,
        depositType,
        depositValue: numericDeposit,
        duration: parseInt(time) || 60,
        time: time || '1.5h',
        modality,
        homeDeliveryFee: cleanHomeFee,
        coverageZones: cleanZones,
        sellerId: uid,
        sellerName: publicProName,
        professionalId: uid,
        professionalName: publicProName,
        professional: publicProName,
        proPlan: currentProPlan.id,
        category: category || 'Uñas',
        isActive: true,
        isVisibleInExplore: true,
        hideExactDept: resolvedHideExactDept,
        ...(resolvedGps
          ? {
              location: { lat: resolvedGps.lat, lng: resolvedGps.lng },
              latitude: resolvedGps.lat,
              longitude: resolvedGps.lng,
            }
          : {}),
        addressText: resolvedAddressText,
        status: 'active',
        imageUrl: uploadedImageUrl,
        image: uploadedImageUrl ?? '',
        city: proCity,
        province: proProvince,
        neighborhood: proNeighborhood,
        address: {
          street: proStreet,
          neighborhood: proNeighborhood,
          city: proCity,
          province: proProvince,
          ...(resolvedGps ? { lat: resolvedGps.lat, lng: resolvedGps.lng } : {}),
        },
        rating: 5.0,
        reviewCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      const docRef = await addDoc(collection(db, 'services'), serviceData);

      addService({
        id: docRef.id,
        name: name.trim(),
        category,
        price: numericPrice,
        time,
        professional: getPublicDisplayName(
          userData || { displayName: user?.displayName },
          'Profesional'
        ),
        depositType,
        depositValue: numericDeposit,
      } as any);

      // Limpiar estados del formulario
      setName('');
      setPrice('');
      setTime('1.5h');
      setDepositValue('25');
      setSelectedImageUri(null);

      Alert.alert(
        '¡Publicado!',
        'El servicio fue registrado exitosamente y ya se encuentra disponible en el Feed principal.'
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
    setIsUploadingImage(false);
    setName('');
    setPrice('');
    setTime('1.5h');
    setDepositValue('25');
    setSelectedImageUri(null);
    handleSafeClose(router, '/(tabs)');
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top']}>
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: colors.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <View style={[styles.header, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
        <TouchableOpacity style={styles.closeBtn} onPress={handleCloseScreen}>
          <MaterialIcons name="close" size={24} color={colors.textPrimary} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>Nuevo Servicio & Seña</Text>
        <TouchableOpacity style={[styles.closeBtn, isSubmitting && { opacity: 0.5 }]} onPress={handleSave} disabled={isSubmitting}>
          {isSubmitting ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <MaterialIcons name="check" size={24} color={colors.primary} />
          )}
        </TouchableOpacity>
      </View>

      <ScrollView style={styles.formContainer} contentContainerStyle={{ paddingBottom: 100 }} showsVerticalScrollIndicator={false}>
        <ItemImagePicker
          label="Foto del Servicio"
          helperText="Subí una foto real de tu trabajo (formato 4:3, comprimida automáticamente)."
          imageUri={selectedImageUri}
          onChangeImage={setSelectedImageUri}
          aspect={[4, 3]}
          uploading={isUploadingImage}
          disabled={isSubmitting}
          placeholderIcon="add-a-photo"
        />

        {currentProPlan.maxServices !== null && (
          <View
            style={{
              backgroundColor: colors.primarySoft,
              borderColor: colors.primary,
              borderWidth: 1,
              borderRadius: 12,
              padding: 12,
              marginBottom: 16,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.primary }}>
                {currentProPlan.name}: {activeServicesCount} / {currentProPlan.maxServices} servicios activos
              </Text>
              <Text style={{ fontSize: 11, color: colors.textSecondary, marginTop: 2 }}>
                Pasá a Plan Pro ($19.900/mes • 8%) o Plan Integral ($34.900/mes • 5%) para publicar servicios y productos ilimitados.
              </Text>
            </View>
            <TouchableOpacity
              style={{
                backgroundColor: colors.primary,
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 8,
              }}
              onPress={() => router.push('/plans' as any)}
            >
              <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: 'bold' }}>Mejorar</Text>
            </TouchableOpacity>
          </View>
        )}

        <View style={styles.inputGroup}>
          <Text style={[styles.label, { color: colors.textPrimary }]}>Nombre del Servicio</Text>
          <TextInput
            style={[styles.input, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]}
            value={name}
            onChangeText={setName}
            placeholder="Ej: Kapping Gel + Nail Art"
            placeholderTextColor={colors.textSecondary}
          />
        </View>

        <View style={styles.inputGroup}>
          <Text style={[styles.label, { color: colors.textPrimary }]}>Categoría</Text>
          <View style={styles.chipsRow}>
            {SERVICE_CATEGORIES_MASTER.map((catItem) => {
              const isActive = category === catItem.label;
              return (
                <TouchableOpacity
                  key={catItem.id}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: colors.cardBackground,
                      borderColor: colors.border,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 5,
                    },
                    isActive && { backgroundColor: colors.primary, borderColor: colors.primary },
                  ]}
                  onPress={() => setCategory(catItem.label)}
                >
                  <MaterialIcons
                    name={catItem.icon as any}
                    size={15}
                    color={isActive ? '#FFFFFF' : colors.primary}
                  />
                  <Text
                    style={[
                      styles.chipText,
                      { color: colors.textSecondary },
                      isActive && { color: '#FFFFFF', fontWeight: 'bold' },
                    ]}
                  >
                    {catItem.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        <View style={styles.rowTwo}>
          <View style={[styles.inputGroup, { flex: 1, marginRight: 8 }]}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>Precio Total (ARS)</Text>
            <TextInput
              style={[styles.input, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]}
              value={price}
              onChangeText={setPrice}
              keyboardType="numeric"
              placeholder="Ej: 15000"
              placeholderTextColor={colors.textSecondary}
            />
          </View>
          <View style={[styles.inputGroup, { flex: 1, marginLeft: 8 }]}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>Duración</Text>
            <TextInput
              style={[styles.input, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]}
              value={time}
              onChangeText={setTime}
              placeholder="Ej: 1.5h"
              placeholderTextColor={colors.textSecondary}
            />
          </View>
        </View>

        {/* Sección de Modalidad de Atención (Salón / A Domicilio / Ambos) */}
        <View style={[styles.depositCard, { backgroundColor: colors.cardBackground, borderColor: colors.border, marginBottom: 16 }]}>
          <View style={styles.depositHeaderRow}>
            <MaterialIcons name="home-work" size={22} color={colors.primary} />
            <Text style={[styles.depositCardTitle, { color: colors.textPrimary }]}>Modalidad de Atención</Text>
          </View>
          <Text style={[styles.depositSubtitle, { color: colors.textSecondary }]}>
            Selecciona dónde brindás este servicio (en tu estudio, a domicilio del cliente o ambas opciones).
          </Text>

          <View style={{ gap: 8, marginBottom: (modality === 'home' || modality === 'both') ? 14 : 4 }}>
            {(
              [
                { id: 'salon', label: 'Solo en Salón / Estudio', icon: 'storefront' },
                { id: 'home', label: 'Solo a Domicilio', icon: 'home' },
                { id: 'both', label: 'En Salón y a Domicilio', icon: 'swap-horiz' },
              ] as const
            ).map((opt) => {
              const isSelected = modality === opt.id;
              return (
                <TouchableOpacity
                  key={opt.id}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    paddingVertical: 11,
                    paddingHorizontal: 14,
                    borderRadius: 12,
                    borderWidth: 1.5,
                    borderColor: isSelected ? colors.primary : colors.border,
                    backgroundColor: isSelected ? colors.primarySoft : colors.background,
                    gap: 10,
                  }}
                  onPress={() => setModality(opt.id)}
                >
                  <MaterialIcons
                    name={opt.icon as any}
                    size={20}
                    color={isSelected ? colors.primary : colors.textSecondary}
                  />
                  <Text
                    style={{
                      flex: 1,
                      fontSize: 14,
                      fontWeight: isSelected ? 'bold' : '600',
                      color: isSelected ? colors.primary : colors.textPrimary,
                    }}
                  >
                    {opt.label}
                  </Text>
                  <MaterialIcons
                    name={isSelected ? 'radio-button-checked' : 'radio-button-unchecked'}
                    size={20}
                    color={isSelected ? colors.primary : colors.textSecondary}
                  />
                </TouchableOpacity>
              );
            })}
          </View>

          {(modality === 'home' || modality === 'both') && (
            <View style={{ gap: 12, paddingTop: 8, borderTopWidth: 1, borderTopColor: colors.border }}>
              <View>
                <Text style={[styles.label, { color: colors.textPrimary, fontSize: 13 }]}>
                  Adicional por traslado ($ ARS) (0 = Sin cargo)
                </Text>
                <TextInput
                  style={[styles.input, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                  value={homeDeliveryFee}
                  onChangeText={setHomeDeliveryFee}
                  keyboardType="numeric"
                  placeholder="Ej: 3000 (o 0 si es sin cargo)"
                  placeholderTextColor={colors.textSecondary}
                />
              </View>

              <View>
                <Text style={[styles.label, { color: colors.textPrimary, fontSize: 13 }]}>
                  Zonas / Barrios de cobertura
                </Text>
                <TextInput
                  style={[styles.input, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                  value={coverageZones}
                  onChangeText={setCoverageZones}
                  placeholder="Ej: Palermo, Belgrano, Recoleta o Radio 5 km"
                  placeholderTextColor={colors.textSecondary}
                />
              </View>
            </View>
          )}

          {/* Captura GPS del Local / Estudio para búsqueda hiperlocal */}
          <View style={{ paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border, gap: 6 }}>
            <Text style={[styles.label, { color: colors.textPrimary, fontSize: 13 }]}>
              Ubicación GPS para clientes cercanos
            </Text>
            <TouchableOpacity
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                paddingVertical: 11,
                paddingHorizontal: 14,
                borderRadius: 12,
                backgroundColor: colors.primarySoft,
                borderWidth: 1.5,
                borderColor: colors.primary,
              }}
              onPress={handleCaptureServiceGps}
              disabled={isCapturingServiceGps}
              activeOpacity={0.85}
            >
              {isCapturingServiceGps ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <MaterialIcons name="my-location" size={17} color={colors.primary} />
              )}
              <Text style={{ fontSize: 13, fontWeight: '800', color: colors.primary }}>
                {isCapturingServiceGps
                  ? 'Detectando GPS...'
                  : 'Usar mi ubicación actual (GPS)'}
              </Text>
            </TouchableOpacity>
            {serviceGps ? (
              <Text style={{ fontSize: 11, color: '#15803D', fontWeight: '700' }}>
                ✓ GPS vinculado ({serviceGps.lat.toFixed(5)}, {serviceGps.lng.toFixed(5)})
                {serviceAddressText ? ` • ${serviceAddressText}` : ''}
              </Text>
            ) : (
              <Text style={{ fontSize: 11, color: colors.textSecondary }}>
                Activá tu GPS para aparecer a clientes desde 100 metros en Explorar.
              </Text>
            )}
          </View>
        </View>

        {/* Sección de Seña Personalizable */}
        <View style={[styles.depositCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
          <View style={styles.depositHeaderRow}>
            <MaterialIcons name="payments" size={22} color={colors.primary} />
            <Text style={[styles.depositCardTitle, { color: colors.textPrimary }]}>Configuración de Seña</Text>
          </View>
          <Text style={[styles.depositSubtitle, { color: colors.textSecondary }]}>
            Define la seña online que abonará el cliente para reservar el turno (mínimo 25% o hasta 100% del valor total del servicio).
          </Text>

          {/* Selector Tipo de Seña */}
          <View style={[styles.toggleRow, { backgroundColor: colors.background, borderColor: colors.border }]}>
            <TouchableOpacity
              style={[styles.toggleBtn, depositType === 'percentage' && { backgroundColor: colors.primary }]}
              onPress={() => {
                setDepositType('percentage');
                setDepositValue('25');
              }}
            >
              <Text
                style={[
                  styles.toggleText,
                  { color: colors.textSecondary },
                  depositType === 'percentage' && { color: '#FFFFFF', fontWeight: 'bold' },
                ]}
              >
                % Porcentaje
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.toggleBtn, depositType === 'fixed' && { backgroundColor: colors.primary }]}
              onPress={() => {
                setDepositType('fixed');
                setDepositValue(numericPrice > 0 ? String(Math.ceil(numericPrice * 0.25)) : '3750');
              }}
            >
              <Text
                style={[
                  styles.toggleText,
                  { color: colors.textSecondary },
                  depositType === 'fixed' && { color: '#FFFFFF', fontWeight: 'bold' },
                ]}
              >
                $ Monto Fijo ARS
              </Text>
            </TouchableOpacity>
          </View>

          {/* Presets de Porcentaje (25%, 40%, 50%, 100%) */}
          {depositType === 'percentage' && (
            <View style={styles.presetsRow}>
              {['25', '40', '50', '100'].map((val) => {
                const isActive = depositValue === val;
                return (
                  <TouchableOpacity
                    key={val}
                    style={[
                      styles.presetBadge,
                      { backgroundColor: colors.background, borderColor: colors.border },
                      isActive && { borderColor: colors.primary, backgroundColor: colors.primarySoft },
                    ]}
                    onPress={() => setDepositValue(val)}
                  >
                    <Text
                      style={[
                        styles.presetBadgeText,
                        { color: colors.textSecondary },
                        isActive && { color: colors.primary, fontWeight: 'bold' },
                      ]}
                    >
                      {val}%
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          {/* Input de Valor */}
          <View style={styles.inputGroup}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>
              {depositType === 'percentage'
                ? 'Porcentaje de Seña (%) (mín. 25%)'
                : 'Monto Fijo de Seña (ARS) (mín. 25%)'}
            </Text>
            <TextInput
              style={[
                styles.input,
                {
                  backgroundColor: colors.background,
                  borderColor:
                    depositPercentage < 25 || depositPercentage > 100
                      ? '#EF4444'
                      : colors.border,
                  color: colors.textPrimary,
                },
              ]}
              value={depositValue}
              onChangeText={setDepositValue}
              keyboardType="numeric"
              placeholder={depositType === 'percentage' ? 'Ej: 25' : 'Ej: 3000'}
              placeholderTextColor={colors.textSecondary}
            />
            {(depositPercentage < 25 || depositPercentage > 100) && (
              <Text style={{ fontSize: 12, color: '#DC2626', fontWeight: 'bold', marginTop: 6 }}>
                ⚠️ La seña mínima obligatoria es del 25% para cubrir los costos operativos
              </Text>
            )}
          </View>

          {/* Tarjeta Informativa con Leyenda y Simulador Dinámico en Tiempo Real */}
          <View
            style={[
              styles.calcPreviewBox,
              {
                backgroundColor: colors.background,
                borderColor: colors.primary,
                borderWidth: 1.5,
                marginTop: 6,
              },
            ]}
          >
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginBottom: 10 }}>
              <MaterialIcons name="info-outline" size={18} color={colors.primary} style={{ marginTop: 1 }} />
              <Text style={{ flex: 1, fontSize: 12, color: colors.textSecondary, lineHeight: 17 }}>
                Recordá que la seña mínima es del 25%. A partir de este porcentaje configurado, la aplicación descuenta automáticamente la comisión de uso de plataforma de Noon (calculada sobre el valor total del servicio) en el momento en que el cliente abona la seña online.
              </Text>
            </View>

            <View style={{ height: 1, backgroundColor: colors.border, marginBottom: 10 }} />

            <Text style={[styles.calcTitle, { color: colors.primary, marginBottom: 8 }]}>
              Simulador de Liquidación en Tiempo Real ({currentProPlan.name} • {commissionRatePercent}%)
            </Text>

            <View style={styles.calcRow}>
              <Text style={[styles.calcLabel, { color: colors.textSecondary }]}>
                {`Seña online al reservar (${depositPercentage}%):`}
              </Text>
              <Text style={[styles.calcValue, { color: colors.textPrimary }]}>
                ${calculatedDeposit.toLocaleString('es-AR')}
              </Text>
            </View>

            <View style={styles.calcRow}>
              <Text style={[styles.calcLabel, { color: colors.textSecondary }]}>
                {`Comisión Noon (${commissionRatePercent}% sobre el total):`}
              </Text>
              <Text style={[styles.calcValue, { color: '#DC2626' }]}>
                -${calculatedPlatformFee.toLocaleString('es-AR')}
              </Text>
            </View>

            <View style={[styles.calcRow, { marginTop: 2 }]}>
              <Text style={[styles.calcLabel, { color: colors.success, fontWeight: 'bold' }]}>
                Neto estimado en tu Mercado Pago:
              </Text>
              <Text style={[styles.calcValueHighlight, { color: colors.success }]}>
                ${estimatedNetMp.toLocaleString('es-AR')}
              </Text>
            </View>
            <Text style={[styles.calcFootnote, { color: colors.textSecondary }]}>
              (sujeto a arancel MP)
            </Text>

            <View style={{ height: 1, backgroundColor: colors.border, marginVertical: 8 }} />

            <View style={styles.calcRow}>
              <Text style={[styles.calcLabel, { color: colors.primary, fontWeight: 'bold' }]}>
                Saldo restante a cobrar en el local:
              </Text>
              <Text style={[styles.calcValueHighlight, { color: colors.primary }]}>
                ${calculatedRemaining.toLocaleString('es-AR')}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.spacer} />
      </ScrollView>

      <View style={[styles.footer, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
        <TouchableOpacity
          style={[
            styles.saveButton,
            { backgroundColor: colors.primary, flexDirection: 'row', justifyContent: 'center' },
            isSubmitting && { opacity: 0.6 },
          ]}
          onPress={handleSave}
          disabled={isSubmitting}
        >
          {isSubmitting ? (
            <>
              <ActivityIndicator color="#FFFFFF" size="small" style={{ marginRight: 8 }} />
              <Text style={styles.saveButtonText}>Publicando...</Text>
            </>
          ) : (
            <Text style={styles.saveButtonText}>Guardar Servicio & Seña</Text>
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

      {/* MODAL LÍMITE DE 3 SERVICIOS ACTIVOS (PLAN INICIAL FREE) */}
      <Modal
        visible={isLimitModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setLimitModalVisible(false)}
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
                <MaterialIcons name="workspace-premium" size={30} color={colors.primary} />
              </View>
              <Text style={{ fontSize: 18, fontWeight: 'bold', color: colors.textPrimary, textAlign: 'center' }}>
                Alcanzaste el límite de 3 servicios del Plan Base
              </Text>
            </View>

            <Text style={{ fontSize: 13, color: colors.textSecondary, textAlign: 'center', lineHeight: 19, marginBottom: 18 }}>
              Tu cuenta se encuentra en el <Text style={{ fontWeight: 'bold', color: colors.textPrimary }}>Plan Base ($0 ARS/mes)</Text>, que incluye hasta 3 servicios activos y 10 productos/SKUs.{'\n\n'}
              Pasá al <Text style={{ fontWeight: 'bold', color: colors.primary }}>Plan Pro ($19.900 ARS/mes)</Text> para publicar servicios y productos ilimitados, reducir tu comisión del 15% al 8% y obtener la insignia Profesional Verificado.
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
                setLimitModalVisible(false);
                router.push('/plans' as any);
              }}
            >
              <MaterialIcons name="stars" size={18} color="#FFFFFF" style={{ marginRight: 6 }} />
              <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: 'bold' }}>
                Pasar a Plan Pro ($19.900/mes)
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={{ paddingVertical: 10, alignItems: 'center' }}
              onPress={() => setLimitModalVisible(false)}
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
    paddingTop: 52,
    paddingBottom: 16,
    borderBottomWidth: 1,
  },
  headerTitle: { fontSize: 18, fontWeight: 'bold' },
  closeBtn: { padding: 4 },
  formContainer: { flex: 1, padding: 20 },
  inputGroup: { marginBottom: 20 },
  rowTwo: { flexDirection: 'row' },
  label: { fontSize: 14, fontWeight: 'bold', marginBottom: 8 },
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
  chipText: { fontSize: 14 },
  depositCard: {
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    marginTop: 10,
    marginBottom: 20,
  },
  depositHeaderRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 6 },
  depositCardTitle: { fontSize: 17, fontWeight: 'bold', marginLeft: 8 },
  depositSubtitle: { fontSize: 13, marginBottom: 16, lineHeight: 18 },
  toggleRow: {
    flexDirection: 'row',
    borderRadius: 12,
    padding: 4,
    marginBottom: 16,
    borderWidth: 1,
  },
  toggleBtn: { flex: 1, paddingVertical: 10, alignItems: 'center', borderRadius: 10 },
  toggleText: { fontWeight: '600', fontSize: 13 },
  presetsRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 16, gap: 8 },
  presetBadge: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  presetBadgeText: { fontWeight: '600', fontSize: 14 },
  calcPreviewBox: { borderRadius: 12, padding: 16, marginTop: 10, borderWidth: 1 },
  calcTitle: { fontSize: 13, fontWeight: 'bold', marginBottom: 8 },
  calcRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
  },
  calcLabel: { fontSize: 13, flex: 1, flexShrink: 1 },
  calcValue: { fontSize: 14, fontWeight: 'bold', flexShrink: 0, textAlign: 'right' },
  calcValueHighlight: { fontSize: 15, fontWeight: '900', flexShrink: 0, textAlign: 'right' },
  calcFootnote: { fontSize: 11, marginTop: -2, marginBottom: 4 },
  spacer: { height: 100 },
  footer: { padding: 20, paddingBottom: 36, borderTopWidth: 1 },
  saveButton: { paddingVertical: 16, borderRadius: 30, alignItems: 'center' },
  saveButtonText: { color: '#FFFFFF', fontSize: 16, fontWeight: 'bold' },
});
