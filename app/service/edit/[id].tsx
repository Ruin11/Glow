import React, { useState, useEffect } from 'react';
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
  Switch,
  ActivityIndicator,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTheme } from '../../../context/ThemeContext';
import { useAuth } from '../../../context/AuthContext';
import { auth, db } from '../../../config/firebase';
import { doc, getDoc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { handleSafeClose } from '../../../utils/navigation';
import { SERVICE_CATEGORIES_MASTER } from '../../../constants/categories';
import { cleanServiceTitle } from '../../../utils/privacy';
import { ItemImagePicker } from '../../../components/ItemImagePicker';
import { resolveItemImageUrl, uploadItemImage } from '../../../services/mediaUploadService';

const DURATION_PRESETS = [30, 45, 60, 90, 120];

export default function EditServiceScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const { user } = useAuth();

  const [loading, setLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploadingImage, setIsUploadingImage] = useState(false);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Uñas');
  const [price, setPrice] = useState('');
  const [duration, setDuration] = useState('60');
  const [depositType, setDepositType] = useState<'percentage' | 'fixed'>('percentage');
  const [depositValue, setDepositValue] = useState('25');
  const [modality, setModality] = useState<'salon' | 'home' | 'both'>('salon');
  const [homeDeliveryFee, setHomeDeliveryFee] = useState('0');
  const [coverageZones, setCoverageZones] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [selectedImageUri, setSelectedImageUri] = useState<string | null>(null);
  const [initialImageUrl, setInitialImageUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!id) {
      setLoading(false);
      return;
    }

    const fetchServiceData = async () => {
      try {
        setLoading(true);
        const docRef = doc(db, 'services', id);
        const docSnap = await getDoc(docRef);

        if (docSnap.exists()) {
          const data = docSnap.data();
          const cleanExistingPrice =
            typeof data.price === 'number'
              ? data.price
              : Number(String(data.price ?? '').replace(/\./g, '').replace(',', '.')) || 0;
          const rawExistingDeposit =
            typeof data.depositValue === 'number'
              ? data.depositValue
              : Number(String(data.depositValue ?? '25').replace(/\./g, '').replace(',', '.')) || 25;
          const cleanExistingDeposit =
            (data.depositType || 'percentage') === 'percentage' && rawExistingDeposit < 25
              ? 25
              : rawExistingDeposit;
          setTitle(data.title || data.name || '');
          setDescription(data.description || '');
          setCategory(data.category || 'Uñas');
          setPrice(cleanExistingPrice > 0 ? String(cleanExistingPrice) : '');
          setDuration(String(data.duration || 60));
          setDepositType(data.depositType || 'percentage');
          setDepositValue(String(cleanExistingDeposit));
          setModality(
            data.modality === 'home' || data.modality === 'both' ? data.modality : 'salon'
          );
          setHomeDeliveryFee(String(Number(data.homeDeliveryFee) || 0));
          setCoverageZones(data.coverageZones || '');
          setIsActive(data.isActive !== false);
          const existingImg = resolveItemImageUrl(data);
          setSelectedImageUri(existingImg);
          setInitialImageUrl(existingImg);
        } else {
          Alert.alert('Error', 'No se encontró el servicio solicitado.');
          handleSafeClose(router, '/(tabs)');
        }
      } catch (error) {
        console.error('Error al cargar datos del servicio para editar:', error);
        Alert.alert('Error', 'No se pudieron cargar los datos del servicio.');
      } finally {
        setLoading(false);
      }
    };

    fetchServiceData();
  }, [id]);

  const numericPrice = Number(String(price).replace(/\./g, '').replace(',', '.')) || 0;
  const numericDeposit = Number(String(depositValue).replace(/\./g, '').replace(',', '.')) || 0;

  // Cálculo en tiempo real de la seña
  let calculatedDeposit = 0;
  if (depositType === 'percentage') {
    calculatedDeposit = Math.round((numericPrice * Math.min(numericDeposit, 100)) / 100);
  } else {
    calculatedDeposit = Math.min(numericDeposit, numericPrice);
  }
  const calculatedRemaining = Math.max(0, numericPrice - calculatedDeposit);

  const handleSaveChanges = async () => {
    if (!id) return;

    if (!title.trim()) {
      Alert.alert('Campo Requerido', 'Por favor ingresa un título para el servicio.');
      return;
    }
    if (numericPrice <= 0) {
      Alert.alert('Precio Inválido', 'Ingresa un precio total válido mayor a $0.');
      return;
    }
    const numericDuration = parseInt(duration) || 60;
    if (numericDuration <= 0) {
      Alert.alert('Duración Inválida', 'Por favor ingresa la duración en minutos.');
      return;
    }

    const minDepositAmount = Math.ceil(numericPrice * 0.25);
    if (
      numericDeposit <= 0 ||
      (depositType === 'percentage' && (numericDeposit < 25 || numericDeposit > 100)) ||
      calculatedDeposit < minDepositAmount ||
      calculatedDeposit > numericPrice
    ) {
      const msg = `La seña online mínima debe ser al menos el 25% del valor total del servicio ($${minDepositAmount.toLocaleString('es-AR')}) o hasta el 100% ($${numericPrice.toLocaleString('es-AR')}) para garantizar que cubra la comisión de plataforma y los costos financieros.`;
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.alert(msg);
      } else {
        Alert.alert('Seña Mínima del 25% Requerida', msg);
      }
      return;
    }

    try {
      setIsSaving(true);
      const currentUid = auth.currentUser?.uid || user?.uid || '';
      let finalImageUrl: string | null = initialImageUrl || null;
      if (selectedImageUri === null) {
        finalImageUrl = null;
      } else if (selectedImageUri !== initialImageUrl) {
        setIsUploadingImage(true);
        try {
          finalImageUrl = await uploadItemImage(selectedImageUri, 'services', currentUid);
        } finally {
          setIsUploadingImage(false);
        }
      }

      const serviceRef = doc(db, 'services', id);
      const cleanedTitle = cleanServiceTitle(title.trim(), title.trim());

      const cleanHomeFee =
        modality === 'home' || modality === 'both'
          ? Math.max(0, Number(String(homeDeliveryFee).replace(/\./g, '').replace(',', '.')) || 0)
          : 0;
      const cleanZones =
        modality === 'home' || modality === 'both' ? coverageZones.trim() : '';

      // No enviar ni sobrescribir sellerId/professionalId/proId/ownerId/uid en updateDoc
      await updateDoc(serviceRef, {
        title: cleanedTitle,
        name: cleanedTitle,
        description: description.trim(),
        category,
        price: Number(numericPrice),
        duration: numericDuration,
        durationMinutes: numericDuration,
        time: `${numericDuration} min`,
        depositType,
        depositValue: Number(numericDeposit),
        depositPrice: Number(calculatedDeposit),
        imageUrl: finalImageUrl,
        image: finalImageUrl ?? '',
        modality,
        homeDeliveryFee: cleanHomeFee,
        coverageZones: cleanZones,
        isActive,
        updatedAt: serverTimestamp(),
      });

      Alert.alert('✨ Servicio Actualizado', 'Los cambios han sido guardados correctamente en Firestore.');
      handleSafeClose(router, '/(tabs)');
    } catch (error: any) {
      console.error(error);
      Alert.alert('Error', error?.message || 'No se pudo completar la operación.');
    } finally {
      setIsSaving(false);
    }
  };

  const executeDelete = async (serviceId: string) => {
    try {
      setIsSaving(true);
      await deleteDoc(doc(db, 'services', serviceId));
      Alert.alert('Servicio Eliminado', 'El servicio se eliminó con éxito.');
      handleSafeClose(router, '/(tabs)');
    } catch (error: any) {
      console.error('Error al eliminar:', error);
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.alert('No se pudo eliminar: ' + error.message);
      } else {
        Alert.alert('Error', 'No se pudo eliminar: ' + error.message);
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteService = () => {
    if (!id) return;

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

  if (loading) {
    return (
      <View style={[styles.centerContainer, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={{ marginTop: 12, color: colors.textSecondary }}>Cargando datos del servicio...</Text>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: colors.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      {/* Header */}
      <View style={[styles.header, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
        <TouchableOpacity
          style={styles.iconBtn}
          onPress={() => {
            setIsSaving(false);
            handleSafeClose(router, '/(tabs)');
          }}
        >
          <MaterialIcons name="arrow-back" size={24} color={colors.textPrimary} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>Editar Servicio</Text>
        <TouchableOpacity style={styles.iconBtn} onPress={handleSaveChanges} disabled={isSaving}>
          {isSaving ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <MaterialIcons name="check" size={26} color={colors.primary} />
          )}
        </TouchableOpacity>
      </View>

      <ScrollView style={styles.formContainer} showsVerticalScrollIndicator={false}>
        <ItemImagePicker
          label="Foto del Servicio"
          helperText="Si no cambiás la foto, se conservará tu imagen actual."
          imageUri={selectedImageUri}
          onChangeImage={setSelectedImageUri}
          aspect={[4, 3]}
          uploading={isUploadingImage}
          disabled={isSaving}
          placeholderIcon="add-a-photo"
        />

        {/* Toggle Activo / Pausado */}
        <View style={[styles.statusToggleCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
          <View style={{ flex: 1, marginRight: 10 }}>
            <Text style={[styles.statusTitle, { color: colors.textPrimary }]}>
              Estado del Servicio: {isActive ? 'Activo ✓' : 'Pausado ⏸'}
            </Text>
            <Text style={[styles.statusSub, { color: colors.textSecondary }]}>
              {isActive
                ? 'El servicio es visible en el Feed público para reservas de clientes.'
                : 'Pausado: No aparecerá en las búsquedas ni Feed de los clientes.'}
            </Text>
          </View>
          <Switch
            value={isActive}
            onValueChange={setIsActive}
            trackColor={{ false: '#E4E4E7', true: colors.primarySoft }}
            thumbColor={isActive ? colors.primary : '#FFFFFF'}
          />
        </View>

        {/* Título / Nombre */}
        <View style={styles.inputGroup}>
          <Text style={[styles.label, { color: colors.textPrimary }]}>Título del Servicio</Text>
          <TextInput
            style={[styles.input, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]}
            value={title}
            onChangeText={setTitle}
            placeholder="Ej: Kapping Gel + Nail Art"
            placeholderTextColor={colors.textSecondary}
          />
        </View>

        {/* Descripción */}
        <View style={styles.inputGroup}>
          <Text style={[styles.label, { color: colors.textPrimary }]}>Descripción del Servicio</Text>
          <TextInput
            style={[
              styles.input,
              {
                backgroundColor: colors.cardBackground,
                borderColor: colors.border,
                color: colors.textPrimary,
                height: 80,
                textAlignVertical: 'top',
                paddingTop: 10,
              },
            ]}
            value={description}
            onChangeText={setDescription}
            placeholder="Describe qué incluye el servicio, materiales utilizados..."
            placeholderTextColor={colors.textSecondary}
            multiline={true}
            numberOfLines={3}
          />
        </View>

        {/* Categoría */}
        <View style={styles.inputGroup}>
          <Text style={[styles.label, { color: colors.textPrimary }]}>Categoría</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipsRow}>
            {SERVICE_CATEGORIES_MASTER.map((catItem) => {
              const active = category === catItem.label;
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
                    active && { backgroundColor: colors.primary, borderColor: colors.primary },
                  ]}
                  onPress={() => setCategory(catItem.label)}
                >
                  <MaterialIcons
                    name={catItem.icon as any}
                    size={15}
                    color={active ? '#FFFFFF' : colors.primary}
                  />
                  <Text style={[styles.chipText, { color: colors.textSecondary }, active && { color: '#FFFFFF', fontWeight: 'bold' }]}>
                    {catItem.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>

        {/* Duración en minutos */}
        <View style={styles.inputGroup}>
          <Text style={[styles.label, { color: colors.textPrimary }]}>Duración (en minutos)</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 }}>
            <TextInput
              style={[
                styles.input,
                { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary, flex: 1 },
              ]}
              value={duration}
              onChangeText={setDuration}
              placeholder="60"
              placeholderTextColor={colors.textSecondary}
              keyboardType="numeric"
            />
            <Text style={{ color: colors.textSecondary, fontWeight: 'bold' }}>minutos</Text>
          </View>

          <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
            {DURATION_PRESETS.map((preset) => {
              const active = String(preset) === duration;
              return (
                <TouchableOpacity
                  key={preset}
                  style={[
                    styles.miniPresetChip,
                    { backgroundColor: colors.cardBackground, borderColor: colors.border },
                    active && { backgroundColor: colors.primarySoft, borderColor: colors.primary },
                  ]}
                  onPress={() => setDuration(String(preset))}
                >
                  <Text style={{ fontSize: 12, fontWeight: 'bold', color: active ? colors.primary : colors.textSecondary }}>
                    {preset} min
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {/* Precio Total */}
        <View style={styles.inputGroup}>
          <Text style={[styles.label, { color: colors.textPrimary }]}>Precio Total del Servicio ($ ARS)</Text>
          <View style={styles.priceInputWrapper}>
            <Text style={[styles.currencyPrefix, { color: colors.primary }]}>$</Text>
            <TextInput
              style={[
                styles.priceInput,
                { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary },
              ]}
              value={price}
              onChangeText={setPrice}
              placeholder="12000"
              placeholderTextColor={colors.textSecondary}
              keyboardType="numeric"
            />
          </View>
        </View>

        {/* Modalidad de Atención (Salón / A Domicilio / Ambos) */}
        <View style={[styles.depositConfigCard, { backgroundColor: colors.cardBackground, borderColor: colors.border, marginBottom: 16 }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10 }}>
            <MaterialIcons name="home-work" size={20} color={colors.primary} style={{ marginRight: 6 }} />
            <Text style={[styles.depositTitle, { color: colors.textPrimary }]}>Modalidad de Atención</Text>
          </View>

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
            <View style={{ gap: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border }}>
              <View>
                <Text style={[styles.label, { color: colors.textSecondary, fontSize: 13 }]}>
                  Adicional por traslado ($ ARS) (0 = Sin cargo)
                </Text>
                <TextInput
                  style={[
                    styles.input,
                    { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary },
                  ]}
                  value={homeDeliveryFee}
                  onChangeText={setHomeDeliveryFee}
                  placeholder="Ej: 3000"
                  placeholderTextColor={colors.textSecondary}
                  keyboardType="numeric"
                />
              </View>

              <View>
                <Text style={[styles.label, { color: colors.textSecondary, fontSize: 13 }]}>
                  Zonas / Barrios de cobertura
                </Text>
                <TextInput
                  style={[
                    styles.input,
                    { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary },
                  ]}
                  value={coverageZones}
                  onChangeText={setCoverageZones}
                  placeholder="Ej: Palermo, Belgrano, Recoleta o Radio 5 km"
                  placeholderTextColor={colors.textSecondary}
                />
              </View>
            </View>
          )}
        </View>

        {/* Configuración de Seña Escrow */}
        <View style={[styles.depositConfigCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
            <MaterialIcons name="security" size={20} color={colors.success} style={{ marginRight: 6 }} />
            <Text style={[styles.depositTitle, { color: colors.textPrimary }]}>Configuración de Seña del Servicio</Text>
          </View>

          <View style={styles.depositTypeRow}>
            <TouchableOpacity
              style={[
                styles.depositTypeBtn,
                { backgroundColor: colors.background, borderColor: colors.border },
                depositType === 'percentage' && { backgroundColor: colors.primary, borderColor: colors.primary },
              ]}
              onPress={() => setDepositType('percentage')}
            >
              <Text
                style={[
                  styles.depositTypeText,
                  { color: colors.textSecondary },
                  depositType === 'percentage' && { color: '#FFFFFF', fontWeight: 'bold' },
                ]}
              >
                Porcentaje (%)
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.depositTypeBtn,
                { backgroundColor: colors.background, borderColor: colors.border },
                depositType === 'fixed' && { backgroundColor: colors.primary, borderColor: colors.primary },
              ]}
              onPress={() => setDepositType('fixed')}
            >
              <Text
                style={[
                  styles.depositTypeText,
                  { color: colors.textSecondary },
                  depositType === 'fixed' && { color: '#FFFFFF', fontWeight: 'bold' },
                ]}
              >
                Monto Fijo ($)
              </Text>
            </TouchableOpacity>
          </View>

          <View style={styles.inputGroup}>
            <Text style={[styles.label, { color: colors.textSecondary, fontSize: 13 }]}>
              {depositType === 'percentage'
                ? 'Porcentaje de Seña (mín. 25% o hasta 100%)'
                : `Monto de Seña (mín. 25%: $${Math.ceil(numericPrice * 0.25).toLocaleString('es-AR')})`}
            </Text>
            <TextInput
              style={[
                styles.input,
                { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary },
              ]}
              value={depositValue}
              onChangeText={setDepositValue}
              placeholder={depositType === 'percentage' ? '25' : '3000'}
              placeholderTextColor={colors.textSecondary}
              keyboardType="numeric"
            />
          </View>

          {/* Resumen Calculado */}
          <View style={[styles.depositCalcSummary, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}>
            <View style={styles.calcRow}>
              <Text style={{ fontSize: 13, color: colors.textSecondary, flex: 1, flexShrink: 1 }}>
                Seña retenida vía Mercado Pago:
              </Text>
              <Text style={{ fontSize: 15, fontWeight: 'bold', color: colors.primary, flexShrink: 0, textAlign: 'right' }}>
                ${calculatedDeposit.toLocaleString('es-AR')}
              </Text>
            </View>
            <View style={styles.calcRow}>
              <Text style={{ fontSize: 13, color: colors.textSecondary, flex: 1, flexShrink: 1 }}>
                Saldo restante a cobrar post-servicio:
              </Text>
              <Text style={{ fontSize: 14, fontWeight: 'bold', color: colors.textPrimary, flexShrink: 0, textAlign: 'right' }}>
                ${calculatedRemaining.toLocaleString('es-AR')}
              </Text>
            </View>
          </View>
        </View>

        {/* Botón Guardar Cambios */}
        <TouchableOpacity
          style={[styles.saveBtn, { backgroundColor: colors.primary }, isSaving && { opacity: 0.6 }]}
          onPress={handleSaveChanges}
          disabled={isSaving}
          activeOpacity={0.85}
        >
          {isSaving ? (
            <>
              <ActivityIndicator color="#FFFFFF" size="small" style={{ marginRight: 8 }} />
              <Text style={styles.saveBtnText}>Guardando...</Text>
            </>
          ) : (
            <>
              <MaterialIcons name="save" size={20} color="#FFFFFF" style={{ marginRight: 8 }} />
              <Text style={styles.saveBtnText}>Guardar Cambios</Text>
            </>
          )}
        </TouchableOpacity>

        {/* Botón Eliminar Servicio (Peligro / Destructivo) */}
        <TouchableOpacity
          style={[styles.deleteBtn, { backgroundColor: '#FEE2E2', borderColor: '#EF4444' }]}
          onPress={handleDeleteService}
          disabled={isSaving}
          activeOpacity={0.85}
        >
          <MaterialIcons name="delete" size={20} color="#DC2626" style={{ marginRight: 8 }} />
          <Text style={styles.deleteBtnText}>Eliminar Servicio</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={{ paddingVertical: 14, alignItems: 'center', marginTop: 4 }}
          onPress={() => {
            setIsSaving(false);
            handleSafeClose(router, '/(tabs)');
          }}
        >
          <Text style={{ color: colors.textSecondary, fontSize: 14, fontWeight: '600' }}>
            Cancelar
          </Text>
        </TouchableOpacity>

        <View style={{ height: 60 }} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  centerContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 52,
    paddingBottom: 16,
    borderBottomWidth: 1,
  },
  iconBtn: { padding: 6 },
  headerTitle: { fontSize: 18, fontWeight: 'bold' },
  formContainer: { padding: 18 },

  statusToggleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 18,
  },
  statusTitle: { fontSize: 15, fontWeight: 'bold', marginBottom: 4 },
  statusSub: { fontSize: 12, lineHeight: 17 },

  inputGroup: { marginBottom: 18 },
  label: { fontSize: 14, fontWeight: 'bold', marginBottom: 8 },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
  },

  chipsRow: { flexDirection: 'row', paddingVertical: 4 },
  chip: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    marginRight: 8,
  },
  chipText: { fontSize: 13 },

  miniPresetChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
    borderWidth: 1,
  },

  priceInputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  currencyPrefix: {
    fontSize: 22,
    fontWeight: 'bold',
    marginRight: 10,
  },
  priceInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 18,
    fontWeight: 'bold',
  },

  depositConfigCard: {
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 24,
  },
  depositTitle: { fontSize: 15, fontWeight: 'bold' },
  depositTypeRow: { flexDirection: 'row', gap: 10, marginBottom: 14 },
  depositTypeBtn: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
  },
  depositTypeText: { fontSize: 13 },

  depositCalcSummary: {
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    gap: 6,
    marginTop: 6,
  },
  calcRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },

  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
    borderRadius: 14,
    marginBottom: 12,
  },
  saveBtnText: { color: '#FFFFFF', fontWeight: 'bold', fontSize: 16 },

  deleteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 14,
    borderWidth: 1,
  },
  deleteBtnText: { color: '#DC2626', fontWeight: 'bold', fontSize: 15 },
});
