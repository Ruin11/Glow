import { Alert, ImageSourcePropType, Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { storage } from '../config/firebase';

export type MediaUploadFolder = 'services' | 'products';

/**
 * Imágenes locales predeterminadas (Soft Neumorphism en beige pastel / blanco cálido)
 * que se muestran cuando `imageUrl` es `null` o está vacío para que nunca quede un espacio en blanco.
 */
export const DEFAULT_SERVICE_PLACEHOLDER: ImageSourcePropType = require('../assets/images/service-placeholder.png');
export const DEFAULT_PRODUCT_PLACEHOLDER: ImageSourcePropType = require('../assets/images/product-placeholder.png');

const isRemoteHttpUrl = (uri: string): boolean => /^https?:\/\//i.test(uri.trim());

/**
 * Resuelve la URL de imagen real de un documento de servicio o producto
 * priorizando `imageUrl`, luego `images[0]` y por último `image`.
 * Devuelve `null` si está vacío o no existe.
 */
export const resolveItemImageUrl = (item?: Record<string, any> | null): string | null => {
  if (!item) return null;
  const candidates: Array<unknown> = [
    item.imageUrl,
    Array.isArray(item.images) ? item.images[0] : null,
    item.image,
  ];
  for (const raw of candidates) {
    if (typeof raw === 'string' && raw.trim().length > 0) {
      return raw.trim();
    }
  }
  return null;
};

/**
 * Devuelve un `ImageSourcePropType` listo para `<Image source={...} />` en tarjetas/detalles de Servicios:
 * usa `{ uri: item.imageUrl }` si existe, o el placeholder local Soft Neumorphism si es `null`.
 */
export const getServiceImageSource = (item?: Record<string, any> | null): ImageSourcePropType => {
  const url = resolveItemImageUrl(item);
  return url ? { uri: url } : DEFAULT_SERVICE_PLACEHOLDER;
};

/**
 * Devuelve un `ImageSourcePropType` listo para `<Image source={...} />` en tarjetas/detalles de Productos:
 * usa `{ uri: item.imageUrl }` si existe, o el placeholder local Soft Neumorphism si es `null`.
 */
export const getProductImageSource = (item?: Record<string, any> | null): ImageSourcePropType => {
  const url = resolveItemImageUrl(item);
  return url ? { uri: url } : DEFAULT_PRODUCT_PLACEHOLDER;
};

/**
 * Convierte una URI local (file://, content://, blob:, data:) en Blob compatible
 * con React Native (Android/iOS) y Expo Web.
 */
const uriToBlob = async (uri: string): Promise<Blob> => {
  try {
    const response = await fetch(uri);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return await response.blob();
  } catch (fetchErr) {
    // Fallback con XMLHttpRequest para URIs content:// o file:// en Android
    if (typeof XMLHttpRequest !== 'undefined') {
      return await new Promise<Blob>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.onload = () => resolve(xhr.response as Blob);
        xhr.onerror = () => reject(fetchErr);
        xhr.responseType = 'blob';
        xhr.open('GET', uri, true);
        xhr.send(null);
      });
    }
    throw fetchErr;
  }
};

/**
 * Abre la galería solicitando permisos, con compresión y recorte consistentes (`quality: 0.7`).
 */
export const pickImageFromGalleryAsync = async (
  aspect: [number, number] = [4, 3]
): Promise<string | null> => {
  try {
    if (Platform.OS !== 'web') {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          'Permiso de Galería Requerido',
          'Necesitamos acceso a tu galería para seleccionar una imagen.'
        );
        return null;
      }
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect,
      quality: 0.7,
    });

    if (!result.canceled && result.assets && result.assets.length > 0 && result.assets[0]?.uri) {
      return result.assets[0].uri;
    }
    return null;
  } catch (error: any) {
    console.error('[mediaUploadService:pickImageFromGalleryAsync]', error);
    Alert.alert('Error', 'No se pudo abrir la galería de imágenes.');
    return null;
  }
};

/**
 * Abre la cámara solicitando permisos, con compresión y recorte consistentes (`quality: 0.7`).
 */
export const takePhotoWithCameraAsync = async (
  aspect: [number, number] = [4, 3]
): Promise<string | null> => {
  try {
    if (Platform.OS === 'web') {
      return await pickImageFromGalleryAsync(aspect);
    }

    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      Alert.alert(
        'Permiso de Cámara Requerido',
        'Necesitamos acceso a la cámara para tomar una foto.'
      );
      return null;
    }

    const result = await ImagePicker.launchCameraAsync({
      allowsEditing: true,
      aspect,
      quality: 0.7,
    });

    if (!result.canceled && result.assets && result.assets.length > 0 && result.assets[0]?.uri) {
      return result.assets[0].uri;
    }
    return null;
  } catch (error: any) {
    console.error('[mediaUploadService:takePhotoWithCameraAsync]', error);
    Alert.alert('Error', 'No se pudo abrir la cámara.');
    return null;
  }
};

/**
 * Sube una imagen local a Firebase Storage bajo una ruta ÚNICA:
 * - services/{userId}/{timestamp}_{random}.jpg
 * - products/{userId}/{timestamp}_{random}.jpg
 * Si recibe una URL https:// existente (edición sin cambio de foto), la conserva sin re-subirla.
 */
export const uploadItemImage = async (
  uri: string,
  folder: MediaUploadFolder,
  userId: string
): Promise<string> => {
  const cleanUri = String(uri || '').trim();
  if (!cleanUri) {
    throw new Error('No se seleccionó ninguna imagen válida para subir.');
  }

  // Conservar URL remota existente (por ejemplo al editar sin cambiar la foto)
  if (isRemoteHttpUrl(cleanUri)) {
    return cleanUri;
  }

  const cleanUid = String(userId || '').trim();
  if (!cleanUid) {
    throw new Error('Debes iniciar sesión para subir imágenes.');
  }

  const uniqueFilename = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}.jpg`;
  const storagePath = `${folder}/${cleanUid}/${uniqueFilename}`;
  const storageRef = ref(storage, storagePath);

  const blob = await uriToBlob(cleanUri);
  try {
    await uploadBytes(storageRef, blob, {
      contentType: 'image/jpeg',
    });
    const downloadUrl = await getDownloadURL(storageRef);
    return downloadUrl;
  } finally {
    // Liberar recursos del blob en React Native cuando esté disponible
    try {
      (blob as any)?.close?.();
    } catch {}
  }
};
