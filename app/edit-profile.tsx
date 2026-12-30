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
  ActivityIndicator,
  Image,
  Switch,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import {
  collection,
  doc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
  serverTimestamp,
} from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import { useRole } from '../context/RoleContext';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { GlobalHeader } from '../components/GlobalHeader';
import { handleSafeClose } from '../utils/navigation';
import { normalizeInstagramHandle } from '../utils/privacy';
import { isValidSafeImageUrl, sanitizeText } from '../utils/security';
import {
  captureCurrentGpsLocationWithAddress,
  extractExactGpsCoordinates,
  FirestoreGeoLocation,
} from '../utils/location';

export default function EditProfileScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const {
    activeMode,
    profileImage,
    setProfileImage,
    salonAddress: storedAddress,
    setSalonAddress: setStoredAddress,
  } = useRole();
  const { user, userData } = useAuth();

  const initialName =
    userData?.name ||
    userData?.fullName ||
    auth.currentUser?.displayName ||
    user?.displayName ||
    (user?.email || auth.currentUser?.email || '').split('@')[0] ||
    '';

  const [name, setName] = useState(initialName);
  const [phone, setPhone] = useState(userData?.phone || '');
  const [photoURL, setPhotoURL] = useState(userData?.photoURL || profileImage);

  // Dirección / Ubicación
  const [street, setStreet] = useState(
    (typeof userData?.address === 'string' ? userData.address : userData?.address?.street) ||
      storedAddress.street ||
      ''
  );
  const [floorDept, setFloorDept] = useState(
    (typeof userData?.address === 'object' ? userData?.address?.floorDept : '') ||
      storedAddress.floorDept ||
      ''
  );
  const [neighborhood, setNeighborhood] = useState(
    (userData as any)?.neighborhood ||
      (typeof userData?.address === 'object' ? userData?.address?.neighborhood : '') ||
      (userData as any)?.salonAddress?.neighborhood ||
      storedAddress.neighborhood ||
      ''
  );
  const [city, setCity] = useState(
    (userData as any)?.city ||
      (typeof userData?.address === 'object' ? userData?.address?.city : '') ||
      (userData as any)?.salonAddress?.city ||
      storedAddress.city ||
      ''
  );
  const [province, setProvince] = useState(
    (userData as any)?.province ||
      (typeof userData?.address === 'object' ? userData?.address?.province : '') ||
      (userData as any)?.salonAddress?.province ||
      storedAddress.province ||
      ''
  );

  // Campos adicionales según modo
  const [cuit, setCuit] = useState(userData?.cuit || userData?.fiscalSettings?.cuit || '');
  const [mpAliasOrCvu, setMpAliasOrCvu] = useState(
    userData?.mpAliasOrCvu || userData?.mpAliasCvu || userData?.cbuAlias || ''
  );
  const [instagramHandle, setInstagramHandle] = useState(
    normalizeInstagramHandle(
      (userData as any)?.instagramHandle || (userData as any)?.instagram || ''
    )
  );

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [capturedGps, setCapturedGps] = useState<FirestoreGeoLocation | null>(() => {
    const exact = extractExactGpsCoordinates(userData);
    return exact ? { lat: exact.latitude, lng: exact.longitude } : null;
  });
  const [hideExactDept, setHideExactDept] = useState<boolean>(
    Boolean((userData as any)?.hideExactDept)
  );
  const [isCapturingGps, setIsCapturingGps] = useState(false);

  const handleUseCurrentGps = async () => {
    try {
      setIsCapturingGps(true);
      const result = await captureCurrentGpsLocationWithAddress();
      if (!result) {
        Alert.alert(
          'Permiso de Ubicación',
          'No pudimos acceder a tu GPS. Verificá los permisos de ubicación en tu teléfono.'
        );
        return;
      }
      setCapturedGps({ lat: result.lat, lng: result.lng });
      if (result.street) setStreet(result.street);
      if (result.neighborhood) setNeighborhood(result.neighborhood);
      if (result.city) setCity(result.city);
      if (result.province) setProvince(result.province);
      Alert.alert(
        '📍 GPS Detectado',
        `Ubicación capturada (${result.lat.toFixed(5)}, ${result.lng.toFixed(5)}). Tocá "Guardar Cambios" para activarla en Explorar.`
      );
    } catch (e: any) {
      Alert.alert('Error GPS', e?.message || 'No se pudo obtener tu ubicación actual.');
    } finally {
      setIsCapturingGps(false);
    }
  };

  useEffect(() => {
    if (userData) {
      if (userData.name || userData.fullName) {
        setName(userData.name || userData.fullName);
      }
      if (userData.phone) {
        setPhone(userData.phone);
      }
      if (userData.photoURL) {
        setPhotoURL(userData.photoURL);
      }
      if (userData.cuit || userData.fiscalSettings?.cuit) {
        setCuit(userData.cuit || userData.fiscalSettings?.cuit);
      }
      if (userData.mpAliasOrCvu || userData.mpAliasCvu || userData.cbuAlias) {
        setMpAliasOrCvu(userData.mpAliasOrCvu || userData.mpAliasCvu || userData.cbuAlias);
      }
      if ((userData as any).instagramHandle || (userData as any).instagram) {
        setInstagramHandle(
          normalizeInstagramHandle(
            (userData as any).instagramHandle || (userData as any).instagram
          )
        );
      }
      if ((userData as any).city || (userData as any).salonAddress?.city) {
        setCity((userData as any).city || (userData as any).salonAddress?.city);
      }
      if ((userData as any).province || (userData as any).salonAddress?.province) {
        setProvince((userData as any).province || (userData as any).salonAddress?.province);
      }
      if ((userData as any).neighborhood || (userData as any).salonAddress?.neighborhood) {
        setNeighborhood(
          (userData as any).neighborhood || (userData as any).salonAddress?.neighborhood
        );
      }
    }
  }, [userData?.uid]);

  const handlePickPhoto = async () => {
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert('Permiso Requerido', 'Concede permisos de galería para actualizar tu foto.');
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.7,
      });
      if (!result.canceled && result.assets && result.assets.length > 0) {
        const uri = result.assets[0].uri;
        setPhotoURL(uri);
        setProfileImage(uri);
      }
    } catch (e) {
      Alert.alert('Error', 'No se pudo seleccionar la imagen.');
    }
  };

  const handleSave = async () => {
    if (!name.trim()) {
      Alert.alert('Campo Requerido', 'Por favor ingresa tu nombre.');
      return;
    }

    try {
      setIsSubmitting(true);

      const cleanName = sanitizeText(name, 80);
      if (!cleanName || cleanName.length < 2) {
        Alert.alert('Nombre Inválido', 'Ingresá un nombre válido (entre 2 y 80 caracteres).');
        setIsSubmitting(false);
        return;
      }

      if (photoURL && !isValidSafeImageUrl(photoURL, { allowLocalUri: true })) {
        Alert.alert('Imagen Inválida', 'La URL de la foto de perfil no es válida (debe usar HTTPS).');
        setIsSubmitting(false);
        return;
      }

      const cleanStreet = sanitizeText(street.trim() || storedAddress.street, 120);
      const cleanNeighborhood = sanitizeText(neighborhood.trim() || storedAddress.neighborhood, 80);
      const cleanCity = sanitizeText(city.trim() || storedAddress.city, 80);
      const cleanProvince = sanitizeText(province.trim() || cleanCity || storedAddress.province, 80);

      const newAddressObj = {
        street: cleanStreet,
        floorDept: sanitizeText(floorDept, 40) || undefined,
        neighborhood: cleanNeighborhood,
        city: cleanCity,
        province: cleanProvince,
      };

      setStoredAddress(newAddressObj);
      if (photoURL) {
        setProfileImage(photoURL);
      }

      const uid = auth.currentUser?.uid || user?.uid;
      if (uid) {
        const userRef = doc(db, 'users', uid);
        const formattedAddress = [
          cleanStreet,
          cleanNeighborhood,
          cleanCity,
          cleanProvince && cleanProvince !== cleanCity ? cleanProvince : '',
        ]
          .filter(Boolean)
          .join(', ');

        const cleanInstagram = normalizeInstagramHandle(instagramHandle);

        const publicAddressText = [
          hideExactDept ? '' : cleanStreet,
          cleanNeighborhood,
          cleanCity,
          cleanProvince && cleanProvince !== cleanCity ? cleanProvince : '',
        ]
          .filter(Boolean)
          .join(', ');

        const gpsFields = capturedGps
          ? {
              location: { lat: capturedGps.lat, lng: capturedGps.lng },
              latitude: capturedGps.lat,
              longitude: capturedGps.lng,
            }
          : {};

        // Construir payload guardando explícitamente location, addressText, isVisibleInExplore y datos de ubicación en users/{uid}
        const updatePayload: Record<string, any> = {
          ...gpsFields,
          addressText: publicAddressText || formattedAddress,
          isVisibleInExplore: true,
          hideExactDept,
          name: cleanName,
          fullName: cleanName,
          phone: sanitizeText(phone, 30),
          photoURL: photoURL || profileImage,
          city: cleanCity,
          province: cleanProvince,
          neighborhood: cleanNeighborhood,
          address: formattedAddress,
          instagramHandle: cleanInstagram,
          salonAddress: {
            street: cleanStreet,
            floorDept: sanitizeText(floorDept, 40),
            neighborhood: cleanNeighborhood,
            city: cleanCity,
            province: cleanProvince,
            ...(capturedGps ? { lat: capturedGps.lat, lng: capturedGps.lng } : {}),
          },
          updatedAt: serverTimestamp(),
        };

        if (cuit.trim()) {
          updatePayload.cuit = cuit.trim();
        }
        if (mpAliasOrCvu.trim()) {
          updatePayload.mpAliasOrCvu = mpAliasOrCvu.trim();
          updatePayload.mpAliasCvu = mpAliasOrCvu.trim();
          updatePayload.cbuAlias = mpAliasOrCvu.trim();
        }

        try {
          await updateDoc(userRef, updatePayload);
        } catch {
          await setDoc(userRef, updatePayload, { merge: true });
        }

        // Replicar city, province y address en los servicios activos del profesional
        try {
          const servicesSnap = await getDocs(
            query(collection(db, 'services'), where('professionalId', '==', uid))
          );
          servicesSnap.forEach((sDoc) => {
            updateDoc(doc(db, 'services', sDoc.id), {
              ...gpsFields,
              addressText: publicAddressText || formattedAddress,
              isVisibleInExplore: true,
              hideExactDept,
              city: cleanCity,
              province: cleanProvince,
              neighborhood: cleanNeighborhood,
              address: {
                street: cleanStreet,
                floorDept: floorDept.trim() || '',
                neighborhood: cleanNeighborhood,
                city: cleanCity,
                province: cleanProvince,
                ...(capturedGps ? { lat: capturedGps.lat, lng: capturedGps.lng } : {}),
              },
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          });
        } catch {}
      }

      Alert.alert('¡Guardado!', 'Tus datos de perfil fueron actualizados en Firestore.');
      handleSafeClose(router, '/(tabs)/profile');
    } catch (error: any) {
      console.error(error);
      Alert.alert('Error', error?.message || 'No se pudo completar la operación.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCloseEditProfile = () => {
    setIsSubmitting(false);
    handleSafeClose(router, '/(tabs)/profile');
  };

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: colors.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <GlobalHeader
        title="Editar Perfil & Mis Datos"
        showBack
        onBackPress={handleCloseEditProfile}
      />

      <ScrollView style={styles.formContainer} showsVerticalScrollIndicator={false}>
        {/* Foto de Perfil */}
        <View style={styles.avatarSection}>
          <TouchableOpacity
            style={[styles.avatarBox, { borderColor: colors.primary }]}
            onPress={handlePickPhoto}
            activeOpacity={0.85}
          >
            <Image source={{ uri: photoURL || profileImage }} style={styles.avatarImg} />
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.changePhotoBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}
            onPress={handlePickPhoto}
          >
            <MaterialIcons name="photo-camera" size={16} color={colors.primary} style={{ marginRight: 6 }} />
            <Text style={{ color: colors.primary, fontWeight: 'bold', fontSize: 13 }}>
              Cambiar Foto de Perfil
            </Text>
          </TouchableOpacity>
        </View>

        {/* Nombre Completo */}
        <View style={styles.inputGroup}>
          <Text style={[styles.label, { color: colors.textPrimary }]}>
            Nombre Completo / Nombre Comercial *
          </Text>
          <TextInput
            style={[styles.input, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]}
            value={name}
            onChangeText={setName}
            placeholder="Tu nombre completo"
            placeholderTextColor={colors.textSecondary}
          />
        </View>

        {/* Teléfono */}
        <View style={styles.inputGroup}>
          <Text style={[styles.label, { color: colors.textPrimary }]}>
            Teléfono / WhatsApp de Contacto
          </Text>
          <TextInput
            style={[styles.input, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]}
            value={phone}
            onChangeText={setPhone}
            keyboardType="phone-pad"
            placeholder="Ej: +54 9 11 1234 5678"
            placeholderTextColor={colors.textSecondary}
          />
        </View>

        {/* Botón GPS Hiperlocal */}
        <View style={styles.inputGroup}>
          <TouchableOpacity
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              paddingVertical: 12,
              paddingHorizontal: 14,
              borderRadius: 12,
              backgroundColor: colors.primarySoft,
              borderWidth: 1.5,
              borderColor: colors.primary,
            }}
            onPress={handleUseCurrentGps}
            disabled={isCapturingGps}
            activeOpacity={0.85}
          >
            {isCapturingGps ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <MaterialIcons name="my-location" size={18} color={colors.primary} />
            )}
            <Text style={{ fontSize: 13, fontWeight: '800', color: colors.primary }}>
              {isCapturingGps ? 'Detectando ubicación GPS...' : 'Usar mi ubicación actual (GPS)'}
            </Text>
          </TouchableOpacity>
          {capturedGps && (
            <Text style={{ fontSize: 11, color: '#15803D', fontWeight: '700', marginTop: 6 }}>
              ✓ GPS guardado ({capturedGps.lat.toFixed(5)}, {capturedGps.lng.toFixed(5)}) — Visible en búsquedas cercanas
            </Text>
          )}
        </View>

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            padding: 12,
            borderRadius: 12,
            backgroundColor: colors.cardBackground,
            borderWidth: 1,
            borderColor: colors.border,
            marginBottom: 14,
          }}
        >
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 12, fontWeight: '700', color: colors.textPrimary }}>
              🔒 Trabajo en departamento particular
            </Text>
            <Text style={{ fontSize: 11, color: colors.textSecondary, marginTop: 2 }}>
              Muestra distancia aproximada sin exponer el número de departamento hasta confirmar el turno.
            </Text>
          </View>
          <Switch
            value={hideExactDept}
            onValueChange={setHideExactDept}
            trackColor={{ false: colors.border, true: colors.primarySoft }}
            thumbColor={hideExactDept ? colors.primary : '#F4F4F5'}
          />
        </View>

        {/* Dirección */}
        <View style={styles.inputGroup}>
          <Text style={[styles.label, { color: colors.textPrimary }]}>
            Calle y Número (Dirección / Salón / Punto de Retiro)
          </Text>
          <TextInput
            style={[styles.input, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]}
            value={street}
            onChangeText={setStreet}
            placeholder="Calle y número"
            placeholderTextColor={colors.textSecondary}
          />
        </View>

        <View style={styles.inputGroup}>
          <Text style={[styles.label, { color: colors.textPrimary }]}>Barrio / Zona</Text>
          <TextInput
            style={[styles.input, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]}
            value={neighborhood}
            onChangeText={setNeighborhood}
            placeholder="Ej: Centro / Palermo / Nueva Córdoba"
            placeholderTextColor={colors.textSecondary}
          />
        </View>

        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={[styles.inputGroup, { flex: 1 }]}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>Ciudad / Localidad</Text>
            <TextInput
              style={[styles.input, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]}
              value={city}
              onChangeText={setCity}
              placeholder="Ej: Resistencia / Córdoba / CABA"
              placeholderTextColor={colors.textSecondary}
            />
          </View>

          <View style={[styles.inputGroup, { flex: 1 }]}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>Provincia</Text>
            <TextInput
              style={[styles.input, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]}
              value={province}
              onChangeText={setProvince}
              placeholder="Ej: Chaco / Córdoba / Buenos Aires"
              placeholderTextColor={colors.textSecondary}
            />
          </View>
        </View>

        {/* Instagram Comercial (Opcional) */}
        <View style={styles.inputGroup}>
          <Text style={[styles.label, { color: colors.textPrimary }]}>
            Instagram comercial (opcional)
          </Text>
          <TextInput
            style={[styles.input, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]}
            value={instagramHandle}
            onChangeText={setInstagramHandle}
            autoCapitalize="none"
            placeholder="Ej: @estudio.jazmin"
            placeholderTextColor={colors.textSecondary}
          />
        </View>

        {/* Datos de Cobro & CUIT (Opcionales / Modo Profesional y Proveedor) */}
        <View style={styles.inputGroup}>
          <Text style={[styles.label, { color: colors.textPrimary }]}>
            Alias o CVU / CBU (Mercado Pago / Banco)
          </Text>
          <TextInput
            style={[styles.input, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]}
            value={mpAliasOrCvu}
            onChangeText={setMpAliasOrCvu}
            autoCapitalize="none"
            placeholder="Ej: mi.alias.mp"
            placeholderTextColor={colors.textSecondary}
          />
        </View>

        {(activeMode === 'seller' || activeMode === 'professional') && (
          <View style={styles.inputGroup}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>CUIT / CUIL</Text>
            <TextInput
              style={[styles.input, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]}
              value={cuit}
              onChangeText={setCuit}
              keyboardType="numeric"
              placeholder="Ej: 20-34567890-1"
              placeholderTextColor={colors.textSecondary}
            />
          </View>
        )}

        <View style={{ height: 100 }} />
      </ScrollView>

      <View style={[styles.footer, { backgroundColor: colors.cardBackground, borderTopColor: colors.border }]}>
        <TouchableOpacity
          style={[
            styles.saveButton,
            { backgroundColor: colors.primary },
            isSubmitting && { opacity: 0.6 },
          ]}
          onPress={handleSave}
          disabled={isSubmitting}
        >
          {isSubmitting ? (
            <>
              <ActivityIndicator color="#FFFFFF" size="small" style={{ marginRight: 8 }} />
              <Text style={styles.saveButtonText}>Guardando...</Text>
            </>
          ) : (
            <>
              <MaterialIcons name="save" size={20} color="#FFFFFF" style={{ marginRight: 8 }} />
              <Text style={styles.saveButtonText}>Guardar Cambios</Text>
            </>
          )}
        </TouchableOpacity>
        <TouchableOpacity
          style={{ paddingVertical: 10, alignItems: 'center', marginTop: 4 }}
          onPress={handleCloseEditProfile}
        >
          <Text style={{ color: colors.textSecondary, fontSize: 14, fontWeight: '600' }}>
            Cancelar
          </Text>
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  formContainer: { flex: 1, padding: 20 },
  avatarSection: {
    alignItems: 'center',
    marginBottom: 20,
  },
  avatarBox: {
    width: 88,
    height: 88,
    borderRadius: 44,
    borderWidth: 2.5,
    overflow: 'hidden',
    marginBottom: 10,
  },
  avatarImg: {
    width: '100%',
    height: '100%',
  },
  changePhotoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
  },
  inputGroup: { marginBottom: 16 },
  label: { fontSize: 13, fontWeight: 'bold', marginBottom: 6 },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    fontSize: 15,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  footer: {
    padding: 20,
    paddingBottom: 34,
    borderTopWidth: 1,
  },
  saveButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 15,
    borderRadius: 28,
  },
  saveButtonText: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#FFFFFF',
  },
});
