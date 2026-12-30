import { Alert } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { auth, db, storage } from '../config/firebase';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  updateDoc,
  serverTimestamp,
} from 'firebase/firestore';
import { notifyNewReviewInApp } from './notificationService';
import {
  isValidSafeImageUrl,
  sanitizeText,
  validateReviewInput,
} from '../utils/security';

export interface ReviewData {
  bookingId?: string;
  orderOrBookingId?: string;
  professionalId?: string;
  targetId?: string;
  rating: number;
  comment?: string;
  clientName?: string;
  authorName?: string;
  clientId?: string;
  authorId?: string;
  serviceId?: string | null;
  serviceTitle?: string;
  praiseChips?: string[];
  type?: 'market' | 'service';
  photoUrl?: string | null;
  localPhotoUri?: string | null;
}

export type SubmitReviewParams = ReviewData;

/**
 * Abre el selector de imágenes de la galería con compresión quality: 0.6 y máximo 1 imagen por reseña.
 */
export const pickReviewImageAsync = async (): Promise<string | null> => {
  try {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert(
        'Permiso Requerido',
        'Concede permisos de acceso a tu galería para adjuntar una foto a tu reseña.'
      );
      return null;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      quality: 0.6,
      selectionLimit: 1,
      allowsMultipleSelection: false,
    });

    if (!result.canceled && result.assets && result.assets.length > 0) {
      return result.assets[0].uri;
    }
    return null;
  } catch (err) {
    console.warn('Error al seleccionar imagen de reseña:', err);
    return null;
  }
};

/**
 * Sube la imagen opcional de la reseña a Firebase Storage bajo la ruta:
 * `reviews/{targetId}/{orderOrBookingId}.jpg`
 * y retorna la URL pública de descarga (`photoUrl`).
 */
export const uploadReviewPhotoToStorage = async (
  localUri: string,
  targetId: string,
  orderOrBookingId: string
): Promise<string | null> => {
  const cleanUri = (localUri || '').trim();
  if (!cleanUri) return null;
  if (!isValidSafeImageUrl(cleanUri, { allowLocalUri: true })) {
    throw new Error('La URL de imagen adjunta no cumple con los requisitos de seguridad (HTTPS o archivo local).');
  }
  if (cleanUri.startsWith('https://')) {
    return cleanUri;
  }

  const cleanTargetId = (targetId || 'pro_default').trim();
  const cleanRefId = (orderOrBookingId || `rev_${Date.now()}`).trim();

  try {
    const response = await fetch(cleanUri);
    const blob = await response.blob();
    const storagePath = `reviews/${cleanTargetId}/${cleanRefId}.jpg`;
    const storageRef = ref(storage, storagePath);
    await uploadBytes(storageRef, blob, { contentType: 'image/jpeg' });
    const downloadURL = await getDownloadURL(storageRef);
    return downloadURL;
  } catch (err) {
    console.warn(
      'Fallback a URI local al subir imagen de reseña a Firebase Storage:',
      err
    );
    return cleanUri;
  }
};

/**
 * Recalcula y actualiza en `users/{targetId}` los campos `ratingAverage` (promedio redondeado a 1 decimal)
 * y `reviewCount` (total de reseñas).
 */
export const recalculateAndSaveUserRating = async (
  targetId: string,
  fallbackNewRating?: number
) => {
  if (!targetId || targetId === 'pro_default') return;

  try {
    const userRef = doc(db, 'users', targetId);
    const reviewsByTargetSnap = await getDocs(
      query(collection(db, 'reviews'), where('targetId', '==', targetId))
    ).catch(() => null);
    const reviewsByProSnap = await getDocs(
      query(collection(db, 'reviews'), where('professionalId', '==', targetId))
    ).catch(() => null);
    const reviewsBySellerSnap = await getDocs(
      query(collection(db, 'reviews'), where('sellerId', '==', targetId))
    ).catch(() => null);

    const ratingsMap: Record<string, number> = {};
    [reviewsByTargetSnap, reviewsByProSnap, reviewsBySellerSnap].forEach(
      (snap) => {
        snap?.forEach((d) => {
          const val = Number(d.data()?.rating);
          if (!Number.isNaN(val) && val >= 1 && val <= 5) {
            ratingsMap[d.id] = val;
          }
        });
      }
    );

    const allRatings = Object.values(ratingsMap);
    let reviewCount = allRatings.length;
    let ratingSum = allRatings.reduce((acc, r) => acc + r, 0);

    if (reviewCount === 0 && typeof fallbackNewRating === 'number') {
      const userSnap = await getDoc(userRef);
      const uData = userSnap.exists() ? userSnap.data() : null;
      const prevCount = Number(uData?.reviewCount || uData?.totalReviews || 0);
      const prevSum =
        typeof uData?.ratingSum === 'number'
          ? uData.ratingSum
          : Number(uData?.ratingAverage || uData?.rating || 5) * prevCount;
      reviewCount = prevCount + 1;
      ratingSum = prevSum + fallbackNewRating;
    }

    if (reviewCount > 0) {
      const ratingAverage = Number((ratingSum / reviewCount).toFixed(1));
      await updateDoc(userRef, {
        ratingAverage,
        rating: ratingAverage,
        reviewCount,
        totalReviews: reviewCount,
        ratingSum,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  } catch (err) {
    console.warn('Advertencia al recalcular ratingAverage en users:', err);
  }
};

export const submitReviewToFirestore = async ({
  bookingId,
  orderOrBookingId,
  professionalId,
  targetId,
  rating,
  comment,
  clientName,
  authorName,
  clientId,
  authorId,
  serviceId,
  serviceTitle,
  praiseChips,
  type = 'service',
  photoUrl,
  localPhotoUri,
}: ReviewData) => {
  const user = auth.currentUser;
  const resolvedAuthorId =
    user?.uid || authorId || clientId || '';
  if (!resolvedAuthorId) {
    throw new Error('Debes iniciar sesión para publicar una reseña.');
  }

  const rawPhotoInput = (localPhotoUri || photoUrl || '').trim();
  const validation = validateReviewInput({
    rating,
    comment,
    photoUrl: rawPhotoInput || null,
  });
  if (!validation.valid) {
    throw new Error(validation.error || 'Los datos de la reseña no son válidos.');
  }

  const resolvedAuthorName = sanitizeText(
    authorName || clientName || user?.displayName || 'Cliente Noon',
    80
  ) || 'Cliente Noon';
  const resolvedTargetId = String(targetId || professionalId || 'pro_default').trim();
  const resolvedOrderOrBookingId = String(orderOrBookingId || bookingId || '').trim();
  const cleanRating = validation.rating;
  const cleanComment = validation.comment;

  try {
    // 0. Si hay foto opcional adjunta, subirla a Firebase Storage en reviews/{targetId}/{orderOrBookingId}.jpg
    const uploadedPhotoUrl = rawPhotoInput
      ? await uploadReviewPhotoToStorage(
          rawPhotoInput,
          resolvedTargetId,
          resolvedOrderOrBookingId || `rev_${Date.now()}`
        )
      : null;

    // 1. Guardar en la colección 'reviews' con el esquema unificado y photoUrl
    const reviewRef = await addDoc(collection(db, 'reviews'), {
      targetId: resolvedTargetId,
      authorId: resolvedAuthorId,
      authorName: resolvedAuthorName,
      rating: cleanRating,
      comment: cleanComment,
      type,
      orderOrBookingId: resolvedOrderOrBookingId,
      photoUrl: uploadedPhotoUrl || null,
      // Campos adicionales de compatibilidad para vidrieras de Tienda y Salón
      professionalId: resolvedTargetId,
      sellerId: resolvedTargetId,
      clientId: resolvedAuthorId,
      buyerId: resolvedAuthorId,
      clientName: resolvedAuthorName,
      buyerName: resolvedAuthorName,
      bookingId: type === 'service' ? resolvedOrderOrBookingId : '',
      orderId: type === 'market' ? resolvedOrderOrBookingId : null,
      serviceId: serviceId || null,
      serviceTitle:
        serviceTitle || (type === 'market' ? 'Compra Noon Market' : 'Servicio'),
      productName: serviceTitle || 'Compra Noon Market',
      praiseChips: praiseChips || [],
      sellerReply: null,
      createdAt: serverTimestamp(),
    });

    // 2. Marcar `reviewed: true` en la orden o turno para evitar reseñas duplicadas y ocultar el banner
    if (resolvedOrderOrBookingId) {
      try {
        const targetCollection = type === 'market' ? 'orders' : 'bookings';
        const targetRef = doc(db, targetCollection, resolvedOrderOrBookingId);
        const targetSnap = await getDoc(targetRef).catch(() => null);

        if (targetSnap?.exists()) {
          await updateDoc(targetRef, {
            reviewed: true,
            isReviewed: true,
            reviewRating: cleanRating,
            reviewComment: cleanComment,
            ...(uploadedPhotoUrl ? { reviewPhotoUrl: uploadedPhotoUrl } : {}),
            reviewedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (markErr) {
        console.warn('Advertencia al marcar turno/orden como reviewed:', markErr);
      }
    }

    // 3. Recalcular ratingAverage/reviewCount en users/{targetId} y notificar al profesional/vendedor
    // en segundo plano sin bloquear el cierre del modal ni la redirección del cliente.
    if (resolvedTargetId && resolvedTargetId !== 'pro_default') {
      recalculateAndSaveUserRating(resolvedTargetId, cleanRating).catch((err) => {
        console.warn('Advertencia al recalcular ratingAverage:', err);
      });

      notifyNewReviewInApp({
        recipientId: resolvedTargetId,
        senderId: resolvedAuthorId,
        clientName: resolvedAuthorName,
        rating: cleanRating,
        comment: cleanComment,
        source: type === 'market' ? 'market' : 'service',
        reviewId: reviewRef.id,
        bookingId: type === 'service' ? resolvedOrderOrBookingId : undefined,
        orderId: type === 'market' ? resolvedOrderOrBookingId : undefined,
        itemTitle: serviceTitle,
      }).catch((notifErr) => {
        console.warn('Advertencia al notificar reseña:', notifErr);
      });
    }

    return reviewRef.id;
  } catch (error) {
    console.error('Error al guardar la reseña en Firestore:', error);
    throw error;
  }
};
