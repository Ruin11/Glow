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
import { auth, db } from '../config/firebase';
import { collection, addDoc, getDocs, query, where, serverTimestamp } from 'firebase/firestore';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { handleSafeClose } from '../utils/navigation';
import { getProPlanConfig } from '../constants/plans';
import { SERVICE_CATEGORIES_MASTER } from '../constants/categories';
import { getPublicDisplayName, cleanServiceTitle } from '../utils/privacy';
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_TITLE_LENGTH,
  parseAndValidatePrice,
  sanitizeText,
} from '../utils/security';
import { extractExactGpsCoordinates } from '../utils/location';
import { ItemImagePicker } from '../components/ItemImagePicker';
import { uploadItemImage } from '../services/mediaUploadService';

export default function CreateServiceScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { user, userData } = useAuth();
  const currentProPlan = getProPlanConfig(
    userData?.proPlan,
    userData?.marketPlan
  );
  const [isLimitModalVisible, setLimitModalVisible] = useState(false);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState('');
  const [depositPercentageInput, setDepositPercentageInput] = useState('25');
  const [duration, setDuration] = useState('60');
  const [category, setCategory] = useState('Estética');
  const [proPhone, setProPhone] = useState('');
  const [modality, setModality] = useState<'salon' | 'home' | 'both'>('salon');
  const [homeDeliveryFee, setHomeDeliveryFee] = useState('0');
  const [coverageZones, setCoverageZones] = useState('');
  const [selectedImageUri, setSelectedImageUri] = useState<string | null>(null);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const numPrice = Number(String(price).replace(/\./g, '').replace(',', '.')) || 0;
  const depositPercentage = Math.round(
    Number(String(depositPercentageInput).replace(/\./g, '').replace(',', '.')) || 0
  );
  const depositAmount = Math.round(
    (numPrice * Math.min(Math.max(depositPercentage, 0), 100)) / 100
  );
  const commissionRatePercent = Math.round(currentProPlan.commissionRate * 100);
  const platformFee = Math.round(numPrice * currentProPlan.commissionRate);
  const estimatedNetMp = Math.max(0, depositAmount - platformFee);
  const remainingInSalon = Math.max(0, numPrice - depositAmount);

  const handleSave = async () => {
    const uid = auth.currentUser?.uid || user?.uid;
    if (!uid) {
      Alert.alert('Sesión Requerida', 'Debes iniciar sesión con tu cuenta profesional para publicar un servicio.');
      return;
    }
    if (currentProPlan.maxServices !== null) {
      try {
        const snap = await getDocs(
          query(collection(db, 'services'), where('professionalId', '==', uid))
        );
        let activeCount = 0;
        snap.forEach((d) => {
          if (d.data()?.isActive !== false) activeCount += 1;
        });
        if (activeCount >= currentProPlan.maxServices) {
          setLimitModalVisible(true);
          return;
        }
      } catch {}
    }

    if (!title.trim()) {
      Alert.alert('Campo Requerido', 'Por favor ingresa el título o nombre del servicio.');
      return;
    }
    if (!numPrice || numPrice <= 0) {
      Alert.alert('Precio Inválido', 'Por favor ingresa un precio total mayor a 0.');
      return;
    }

    if (depositPercentage < 25 || depositPercentage > 100) {
      const msg = 'La seña mínima obligatoria es del 25% para cubrir los costos operativos';
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.alert(msg);
      } else {
        Alert.alert('Seña Mínima del 25%', msg);
      }
      return;
    }
    const cleanDeposit = depositAmount;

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

      const proUser = auth.currentUser;
      const publicProName = getPublicDisplayName(
        userData || { displayName: proUser?.displayName },
        'Profesional'
      );
      const cleanedTitle = cleanServiceTitle(title.trim(), title.trim());

      const cleanHomeFee =
        modality === 'home' || modality === 'both'
          ? Math.max(0, Number(String(homeDeliveryFee).replace(/\./g, '').replace(',', '.')) || 0)
          : 0;
      const sanitizedTitle = sanitizeText(title, MAX_TITLE_LENGTH);
      if (!sanitizedTitle || sanitizedTitle.length < 2) {
        Alert.alert('Título Inválido', `Ingresá un nombre válido (entre 2 y ${MAX_TITLE_LENGTH} caracteres).`);
        setIsSubmitting(false);
        return;
      }
      const priceCheck = parseAndValidatePrice(price, { min: 1, label: 'precio' });
      if (!priceCheck.valid) {
        Alert.alert('Precio Inválido', priceCheck.error || 'Ingresá un precio mayor a 0.');
        setIsSubmitting(false);
        return;
      }
      const sanitizedDesc = sanitizeText(description, MAX_DESCRIPTION_LENGTH);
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

      const existingGps = extractExactGpsCoordinates(userData);
      const existingAddressText =
        String((userData as any)?.addressText || '').trim() ||
        [proStreet, proNeighborhood, proCity, proProvince].filter(Boolean).join(', ');

      await addDoc(collection(db, 'services'), {
        name: cleanServiceTitle(sanitizedTitle, sanitizedTitle),
        title: cleanServiceTitle(sanitizedTitle, sanitizedTitle),
        description: sanitizedDesc || `${cleanServiceTitle(sanitizedTitle, sanitizedTitle)} por ${publicProName}`,
        price: Number(priceCheck.value),
        depositPrice: Number(cleanDeposit),
        depositPercentage,
        depositType: 'percentage',
        depositValue: depositPercentage,
        duration: Number(duration) || 60,
        time: duration ? `${duration} min` : '1h',
        category: category || 'Estética',
        modality,
        homeDeliveryFee: cleanHomeFee,
        coverageZones: cleanZones,
        sellerId: uid,
        sellerName: publicProName,
        professionalId: uid,
        professionalName: publicProName,
        professionalPhone: proPhone.trim() || '',
        ...(existingGps
          ? {
              location: { lat: existingGps.latitude, lng: existingGps.longitude },
              latitude: existingGps.latitude,
              longitude: existingGps.longitude,
            }
          : {}),
        addressText: existingAddressText,
        isVisibleInExplore: true,
        hideExactDept: Boolean((userData as any)?.hideExactDept),
        city: proCity,
        province: proProvince,
        neighborhood: proNeighborhood,
        address: {
          street: proStreet,
          neighborhood: proNeighborhood,
          city: proCity,
          province: proProvince,
          ...(existingGps ? { lat: existingGps.latitude, lng: existingGps.longitude } : {}),
        },
        isActive: true,
        status: 'active',
        imageUrl: uploadedImageUrl,
        image: uploadedImageUrl ?? '',
        rating: 5.0,
        reviewCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // Limpiar estados
      setTitle('');
      setDescription('');
      setPrice('');
      setDepositPercentageInput('25');
      setDuration('60');
      setProPhone('');
      setSelectedImageUri(null);

      Alert.alert('¡Publicado!', 'El servicio fue registrado exitosamente en Firestore.');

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
    setTitle('');
    setDescription('');
    setPrice('');
    setDepositPercentageInput('25');
    setDuration('60');
    setProPhone('');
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
        <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>Nuevo Servicio</Text>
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

        {/* Título */}
        <View style={styles.inputGroup}>
          <Text style={[styles.label, { color: colors.textPrimary }]}>Título del Servicio *</Text>
          <TextInput
            style={[styles.input, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]}
            value={title}
            onChangeText={setTitle}
            placeholder="Ej: Esmaltado Semipermanente + Nail Art"
            placeholderTextColor={colors.textSecondary}
          />
        </View>

        {/* Descripción */}
        <View style={styles.inputGroup}>
          <Text style={[styles.label, { color: colors.textPrimary }]}>Descripción</Text>
          <TextInput
            style={[styles.input, styles.textArea, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]}
            value={description}
            onChangeText={setDescription}
            placeholder="Describe qué incluye tu servicio, materiales o preparación previa..."
            placeholderTextColor={colors.textSecondary}
            multiline
            numberOfLines={3}
          />
        </View>

        {/* Categoría */}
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

        {/* Precios y Duración */}
        <View style={styles.rowTwo}>
          <View style={[styles.inputGroup, { flex: 1, marginRight: 6 }]}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>Precio Total ($) *</Text>
            <TextInput
              style={[styles.input, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]}
              value={price}
              onChangeText={setPrice}
              keyboardType="numeric"
              placeholder="Ej: 15000"
              placeholderTextColor={colors.textSecondary}
            />
          </View>

          <View style={[styles.inputGroup, { flex: 1, marginLeft: 6 }]}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>Porcentaje de Seña (%) *</Text>
            <TextInput
              style={[
                styles.input,
                {
                  backgroundColor: colors.cardBackground,
                  borderColor:
                    depositPercentage < 25 || depositPercentage > 100
                      ? '#EF4444'
                      : colors.border,
                  color: colors.textPrimary,
                },
              ]}
              value={depositPercentageInput}
              onChangeText={setDepositPercentageInput}
              keyboardType="numeric"
              placeholder="Ej: 25 (mín. 25%)"
              placeholderTextColor={colors.textSecondary}
            />
          </View>
        </View>

        {/* Tarjeta Informativa con Leyenda y Simulador Dinámico en Tiempo Real */}
        <View
          style={{
            backgroundColor: colors.cardBackground,
            borderColor: colors.primary,
            borderWidth: 1.5,
            borderRadius: 14,
            padding: 14,
            marginBottom: 16,
          }}
        >
          <Text style={{ fontSize: 12, color: colors.textSecondary, lineHeight: 17, marginBottom: 10 }}>
            Recordá que la seña mínima es del 25%. A partir de este porcentaje configurado, la aplicación descuenta automáticamente la comisión de uso de plataforma de Noon (calculada sobre el valor total del servicio) en el momento en que el cliente abona la seña online.
          </Text>

          <View style={{ height: 1, backgroundColor: colors.border, marginBottom: 10 }} />

          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}>
            <Text style={{ fontSize: 12, color: colors.textSecondary, flex: 1, flexShrink: 1 }}>
              {`Seña online al reservar (${depositPercentage}%):`}
            </Text>
            <Text style={{ fontSize: 13, fontWeight: 'bold', color: colors.textPrimary, flexShrink: 0, textAlign: 'right' }}>
              ${depositAmount.toLocaleString('es-AR')}
            </Text>
          </View>

          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}>
            <Text style={{ fontSize: 12, color: colors.textSecondary, flex: 1, flexShrink: 1 }}>
              {`Comisión Noon (${commissionRatePercent}% sobre el total):`}
            </Text>
            <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#DC2626', flexShrink: 0, textAlign: 'right' }}>
              -${platformFee.toLocaleString('es-AR')}
            </Text>
          </View>

          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 2 }}>
            <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.success, flex: 1, flexShrink: 1 }}>
              Neto estimado en tu Mercado Pago:
            </Text>
            <Text style={{ fontSize: 14, fontWeight: '900', color: colors.success, flexShrink: 0, textAlign: 'right' }}>
              ${estimatedNetMp.toLocaleString('es-AR')}
            </Text>
          </View>
          <Text style={{ fontSize: 11, color: colors.textSecondary, marginBottom: 6 }}>
            (sujeto a arancel MP)
          </Text>

          <View style={{ height: 1, backgroundColor: colors.border, marginVertical: 6 }} />

          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.primary, flex: 1, flexShrink: 1 }}>
              Saldo restante a cobrar en el local:
            </Text>
            <Text style={{ fontSize: 14, fontWeight: 'bold', color: colors.primary, flexShrink: 0, textAlign: 'right' }}>
              ${remainingInSalon.toLocaleString('es-AR')}
            </Text>
          </View>
        </View>

        <View style={styles.rowTwo}>
          <View style={[styles.inputGroup, { flex: 1, marginRight: 6 }]}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>Duración (minutos)</Text>
            <TextInput
              style={[styles.input, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]}
              value={duration}
              onChangeText={setDuration}
              keyboardType="numeric"
              placeholder="Ej: 60"
              placeholderTextColor={colors.textSecondary}
            />
          </View>

          <View style={[styles.inputGroup, { flex: 1, marginLeft: 6 }]}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>Teléfono de Contacto</Text>
            <TextInput
              style={[styles.input, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]}
              value={proPhone}
              onChangeText={setProPhone}
              keyboardType="phone-pad"
              placeholder="Ej: +54 9 11..."
              placeholderTextColor={colors.textSecondary}
            />
          </View>
        </View>

        {/* Modalidad de Atención (Salón / A Domicilio / Ambos) */}
        <View style={styles.inputGroup}>
          <Text style={[styles.label, { color: colors.textPrimary }]}>Modalidad de Atención</Text>
          <View style={{ gap: 8 }}>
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
                    backgroundColor: isSelected ? colors.primarySoft : colors.cardBackground,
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
            <View style={{ gap: 12, marginTop: 12 }}>
              <View>
                <Text style={[styles.label, { color: colors.textPrimary }]}>
                  Adicional por traslado ($ ARS) (0 = Sin cargo)
                </Text>
                <TextInput
                  style={[styles.input, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]}
                  value={homeDeliveryFee}
                  onChangeText={setHomeDeliveryFee}
                  keyboardType="numeric"
                  placeholder="Ej: 3000"
                  placeholderTextColor={colors.textSecondary}
                />
              </View>

              <View>
                <Text style={[styles.label, { color: colors.textPrimary }]}>
                  Zonas / Barrios de cobertura
                </Text>
                <TextInput
                  style={[styles.input, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]}
                  value={coverageZones}
                  onChangeText={setCoverageZones}
                  placeholder="Ej: Palermo, Belgrano, Recoleta o Radio 5 km"
                  placeholderTextColor={colors.textSecondary}
                />
              </View>
            </View>
          )}
        </View>

        <View style={{ height: 40 }} />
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
            <Text style={styles.saveButtonText}>Guardar & Publicar Servicio</Text>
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
  inputGroup: { marginBottom: 18 },
  rowTwo: { flexDirection: 'row' },
  label: { fontSize: 13, fontWeight: 'bold', marginBottom: 6 },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    fontSize: 15,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  textArea: {
    minHeight: 80,
    textAlignVertical: 'top',
  },
  chipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    borderWidth: 1,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  chipText: { fontSize: 13 },
  footer: { padding: 20, paddingBottom: 36, borderTopWidth: 1 },
  saveButton: { paddingVertical: 16, borderRadius: 30, alignItems: 'center' },
  saveButtonText: { color: '#FFFFFF', fontSize: 16, fontWeight: 'bold' },
});
