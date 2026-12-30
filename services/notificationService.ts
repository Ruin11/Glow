import { Alert, Platform } from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Device from 'expo-device';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import {
  formatBookingDateTime,
  resolveSellerDisplayName,
} from '../utils/bookingUtils';

export type SupportedAppLocale = 'es' | 'pt' | 'en';

export const NOTIFICATION_PRE_PERMISSION_COPY: Record<
  SupportedAppLocale,
  {
    title: string;
    message: string;
    confirmText: string;
    cancelText: string;
  }
> = {
  es: {
    title: '🔔 Notificaciones de Noon',
    message:
      'Activá las notificaciones para enterarte al instante cuando recibas un turno, una compra o el código de envío de tu pedido',
    confirmText: 'Activar notificaciones',
    cancelText: 'Ahora no',
  },
  pt: {
    title: '🔔 Notificações do Noon',
    message:
      'Ative as notificações para saber instantaneamente quando receber um agendamento, uma compra ou o código de rastreamento do seu pedido',
    confirmText: 'Ativar notificações',
    cancelText: 'Agora não',
  },
  en: {
    title: '🔔 Noon Notifications',
    message:
      'Enable notifications to know instantly when you receive an appointment, a purchase, or the tracking code for your order',
    confirmText: 'Enable notifications',
    cancelText: 'Not now',
  },
};

const NOTIFICATION_PROMPT_DISMISSED_KEY = 'notification_prompt_dismissed';
const LEGACY_PRE_PERMISSION_SHOWN_STORAGE_KEY = '@noon_notif_pre_prompt_shown_v1';
let sessionNotificationPromptHandled = false;

/**
 * Lee el flag persistente `notification_prompt_dismissed` (localStorage en Web, AsyncStorage en Móvil).
 */
export const hasDismissedNotificationPrompt = async (): Promise<boolean> => {
  if (sessionNotificationPromptHandled) return true;

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    try {
      const dismissed =
        window.localStorage?.getItem(NOTIFICATION_PROMPT_DISMISSED_KEY) ||
        window.localStorage?.getItem(LEGACY_PRE_PERMISSION_SHOWN_STORAGE_KEY);
      if (dismissed === 'true') {
        sessionNotificationPromptHandled = true;
        return true;
      }
    } catch {}
  }

  try {
    const [dismissedFlag, legacyFlag] = await Promise.all([
      AsyncStorage.getItem(NOTIFICATION_PROMPT_DISMISSED_KEY).catch(() => null),
      AsyncStorage.getItem(LEGACY_PRE_PERMISSION_SHOWN_STORAGE_KEY).catch(() => null),
    ]);
    if (dismissedFlag === 'true' || legacyFlag === 'true') {
      sessionNotificationPromptHandled = true;
      return true;
    }
  } catch {}

  return false;
};

/**
 * Persiste `notification_prompt_dismissed = 'true'` en localStorage (Web) y AsyncStorage (Móvil)
 * al tocar "Ahora no", cerrar el aviso o responder el permiso del sistema.
 */
export const markNotificationPromptDismissed = async (): Promise<void> => {
  sessionNotificationPromptHandled = true;
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    try {
      window.localStorage?.setItem(NOTIFICATION_PROMPT_DISMISSED_KEY, 'true');
      window.localStorage?.setItem(LEGACY_PRE_PERMISSION_SHOWN_STORAGE_KEY, 'true');
    } catch {}
  }
  try {
    await AsyncStorage.setItem(NOTIFICATION_PROMPT_DISMISSED_KEY, 'true');
    await AsyncStorage.setItem(LEGACY_PRE_PERMISSION_SHOWN_STORAGE_KEY, 'true');
  } catch {}
};

/**
 * Devuelve el estado real del permiso de notificaciones del sistema:
 * - 'granted': concedido
 * - 'denied': denegado de forma permanente (no se puede volver a preguntar)
 * - 'undetermined': aún no definido o configurable
 */
export const getSystemNotificationPermissionStatus = async (): Promise<
  'granted' | 'denied' | 'undetermined'
> => {
  if (Platform.OS === 'web') {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'denied';
    }
    const perm = window.Notification.permission;
    if (perm === 'granted') return 'granted';
    if (perm === 'denied') return 'denied';
    return 'undetermined';
  }

  if (Platform.OS !== 'android' && Platform.OS !== 'ios') {
    return 'denied';
  }

  if (!Notifications || !Device.isDevice || isExpoGo) {
    return 'undetermined';
  }

  try {
    const perms: any = await Notifications.getPermissionsAsync();
    if (perms?.status === 'granted') return 'granted';
    if (perms?.status === 'denied' && perms?.canAskAgain === false) {
      return 'denied';
    }
    return 'undetermined';
  } catch {
    return 'undetermined';
  }
};

let activePrePromptDialogHandler:
  | ((copy: {
      title: string;
      message: string;
      confirmText: string;
      cancelText: string;
      onConfirm: () => Promise<void>;
      onDismiss?: () => Promise<void>;
    }) => void)
  | null = null;

export const setNotificationPrePromptDialogHandler = (
  handler: typeof activePrePromptDialogHandler
) => {
  activePrePromptDialogHandler = handler;
};

export const getActiveAppLocale = (countryCode?: string): SupportedAppLocale => {
  const code = String(countryCode || '').toUpperCase().trim();
  if (code === 'BR' || code === 'PT') return 'pt';
  if (code === 'US' || code === 'GB') return 'en';
  return 'es';
};

export type InAppNotificationType =
  | 'NEW_BOOKING'
  | 'BOOKING_RESCHEDULED'
  | 'BOOKING_CANCELLED_LATE'
  | 'BOOKING_CANCELLED_ON_TIME'
  | 'BOOKING_COMPLETED_REVIEW'
  | 'SELLER_SLOT_PROPOSAL'
  | 'booking'
  | 'order'
  | 'NEW_REVIEW'
  | 'MARKET_REVIEW'
  | 'SERVICE_REVIEW'
  | 'review';

export interface NotificationSuggestedAction {
  id: 'view_agenda' | 'offer_slot' | 'view_wallet' | 'contact_client' | 'view_bookings' | 'rate_booking' | 'view_review';
  label: string;
}

export interface CreateInAppNotificationParams {
  notificationId?: string;
  recipientId?: string;
  senderId?: string;
  userId: string;
  title: string;
  body: string;
  type: InAppNotificationType;
  bookingId?: string;
  orderId?: string;
  productId?: string;
  reviewId?: string;
  referenceId: string;
  clientId?: string;
  clientName?: string;
  sellerId?: string;
  sellerName?: string;
  serviceTitle?: string;
  amount?: number;
  suggestedActions?: NotificationSuggestedAction[];
  sendPush?: boolean;
}

const DEFAULT_EAS_PROJECT_ID = '66f7d426-53d5-4531-92fb-3a577ca008a8';

// Verificar si se está ejecutando dentro del cliente Expo Go estándar
const isExpoGo =
  Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

let Notifications: typeof import('expo-notifications') | null = null;

if (Platform.OS === 'android' || Platform.OS === 'ios') {
  try {
    Notifications = require('expo-notifications');

    // Configurar Notifications.setNotificationHandler para que las alertas también se muestren en primer plano cuando la app está abierta
    Notifications?.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowAlert: true,
        shouldPlaySound: true,
        shouldSetBadge: true,
        shouldShowBanner: true,
        shouldShowList: true,
      }),
    });
  } catch (e) {
    console.warn('No se pudo inicializar expo-notifications:', e);
  }
}

/**
 * Reproduce un tono suave de notificación en Web (Web Audio API) sin requerir archivos externos.
 */
export const playNotificationChime = () => {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  try {
    const AudioCtx =
      (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime); // A5
    osc.frequency.exponentialRampToValueAtTime(1174.66, ctx.currentTime + 0.12); // D6
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.35);
  } catch {
    // Ignorar si el navegador bloquea autoplay antes de interacción del usuario
  }
};

/**
 * Dispara una notificación nativa de escritorio del navegador en Expo Web si el permiso fue concedido.
 */
export const triggerBrowserDesktopNotification = (
  title: string,
  body: string
) => {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  try {
    if ('Notification' in window && window.Notification.permission === 'granted') {
      new window.Notification(title, { body });
    }
  } catch {
    // Fallback silencioso en navegadores que restringen el constructor Notification
  }
};

/**
 * Invoca directamente el permiso nativo del sistema operativo (Android/iOS o navegador Web)
 * luego de que el usuario presionó "Activar notificaciones" en el diálogo explicativo,
 * y guarda el expoPushToken en users/{uid}.
 */
export const requestSystemNotificationPermissionAndSaveToken = async (
  uid?: string
): Promise<string | null> => {
  await markNotificationPromptDismissed();

  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      if (window.Notification.permission === 'default') {
        try {
          await window.Notification.requestPermission();
        } catch {}
      }
    }
    return null;
  }

  if (Platform.OS !== 'android' && Platform.OS !== 'ios') {
    return null;
  }

  if (!Notifications || !Device.isDevice || isExpoGo) {
    return null;
  }

  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'Noon Notificaciones',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#FF2A85',
      }).catch(() => {});
    }

    const { status: existingStatus } =
      await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;

    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }

    if (finalStatus !== 'granted') {
      return null;
    }

    const projectId =
      Constants?.expoConfig?.extra?.eas?.projectId ??
      (Constants as any)?.easConfig?.projectId ??
      DEFAULT_EAS_PROJECT_ID;

    const tokenData = await Notifications.getExpoPushTokenAsync({ projectId });
    const expoPushToken = tokenData?.data || null;

    if (expoPushToken && uid) {
      await setDoc(
        doc(db, 'users', uid),
        {
          expoPushToken,
          pushTokenUpdatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }

    return expoPushToken;
  } catch (error) {
    console.warn('Error al registrar y guardar el expoPushToken:', error);
    return null;
  }
};

/**
 * Sincroniza silenciosamente el `expoPushToken` si el permiso del sistema YA está concedido (`granted`).
 * Nunca muestra banners, modales ni diálogos intrusivos al cambiar de pantalla o módulo;
 * la activación manual queda centralizada en Perfil / Configuración.
 */
export const registerForPushNotificationsAsync = async (
  uid?: string,
  locale: SupportedAppLocale = 'es',
  options?: { allowInteractivePrompt?: boolean }
): Promise<string | null> => {
  const permissionStatus = await getSystemNotificationPermissionStatus();

  // 1. Si el permiso ya está concedido, actualizar el token silenciosamente sin mostrar aviso
  if (permissionStatus === 'granted') {
    await markNotificationPromptDismissed();
    if (Platform.OS === 'android' || Platform.OS === 'ios') {
      return await requestSystemNotificationPermissionAndSaveToken(uid);
    }
    return null;
  }

  // 2. Si el permiso fue denegado de forma permanente, persistir descarte y no molestar
  if (permissionStatus === 'denied') {
    await markNotificationPromptDismissed();
    return null;
  }

  // 3. Por defecto (al cambiar de módulo/pantalla o iniciar sesión), NO mostrar modal ni banner intrusivo.
  // La opción de activar notificaciones queda disponible en Perfil / Configuración.
  if (!options?.allowInteractivePrompt) {
    return null;
  }

  // 4. Incluso en modo interactivo, respetar el flag persistente `notification_prompt_dismissed`
  const alreadyDismissed = await hasDismissedNotificationPrompt();
  if (alreadyDismissed) {
    return null;
  }

  const copy =
    NOTIFICATION_PRE_PERMISSION_COPY[locale] ||
    NOTIFICATION_PRE_PERMISSION_COPY.es;

  if (activePrePromptDialogHandler) {
    sessionNotificationPromptHandled = true;
    activePrePromptDialogHandler({
      ...copy,
      onConfirm: async () => {
        await requestSystemNotificationPermissionAndSaveToken(uid);
      },
      onDismiss: async () => {
        await markNotificationPromptDismissed();
      },
    });
    return null;
  }

  return await requestSystemNotificationPermissionAndSaveToken(uid);
};

/**
 * Envía un push remoto a través del endpoint oficial de Expo Push Service
 * si el destinatario tiene un expoPushToken válido en users/{userId}.
 */
export const sendExpoPushToUser = async (
  userId: string,
  title: string,
  body: string,
  data?: Record<string, any>
): Promise<void> => {
  if (!userId || Platform.OS === 'web') return;

  try {
    const userSnap = await getDoc(doc(db, 'users', userId));
    if (!userSnap.exists()) return;

    const expoPushToken = userSnap.data()?.expoPushToken;
    if (
      !expoPushToken ||
      typeof expoPushToken !== 'string' ||
      (!expoPushToken.startsWith('ExponentPushToken[') &&
        !expoPushToken.startsWith('ExpoPushToken['))
    ) {
      return;
    }

    await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Accept-encoding': 'gzip, deflate',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        to: expoPushToken,
        sound: 'default',
        title,
        body,
        data: data || {},
      }),
    });
  } catch (err) {
    // El envío principal se realiza desde Firebase Cloud Functions; ignorar errores de red en cliente
  }
};

/**
 * Crea un documento en la colección `notifications` de Firestore para la campanita interna en tiempo real:
 * { recipientId, userId, title, body, type, bookingId, referenceId, suggestedActions, read: false, createdAt: serverTimestamp() }
 */
export const createInAppNotification = async ({
  notificationId,
  recipientId,
  senderId,
  userId,
  title,
  body,
  type,
  bookingId,
  orderId,
  productId,
  reviewId,
  referenceId,
  clientId,
  clientName,
  sellerId,
  sellerName,
  serviceTitle,
  amount,
  suggestedActions,
  sendPush = false,
}: CreateInAppNotificationParams): Promise<void> => {
  const targetUid = String(recipientId || userId || '').trim();
  if (
    !targetUid ||
    targetUid === 'guest_client' ||
    targetUid === 'guest_buyer' ||
    targetUid === 'pro_default'
  ) {
    return;
  }

  try {
    const resolvedSenderId = String(senderId || auth.currentUser?.uid || '').trim();
    const resolvedRefId = String(orderId || bookingId || reviewId || referenceId || '').trim();
    const payload: Record<string, any> = {
      recipientId: targetUid,
      ...(resolvedSenderId ? { senderId: resolvedSenderId } : {}),
      userId: targetUid,
      title,
      body,
      type,
      referenceId: resolvedRefId,
      ...(bookingId ? { bookingId: String(bookingId) } : {}),
      ...(orderId ? { orderId: String(orderId) } : {}),
      ...(productId ? { productId: String(productId) } : {}),
      ...(reviewId ? { reviewId: String(reviewId) } : {}),
      ...(clientId ? { clientId: String(clientId) } : {}),
      ...(clientName ? { clientName: String(clientName) } : {}),
      ...(sellerId ? { sellerId: String(sellerId) } : {}),
      ...(sellerName ? { sellerName: String(sellerName) } : {}),
      ...(serviceTitle ? { serviceTitle: String(serviceTitle) } : {}),
      ...(typeof amount === 'number' && Number.isFinite(amount) ? { amount } : {}),
      ...(Array.isArray(suggestedActions) && suggestedActions.length > 0
        ? { suggestedActions }
        : {}),
      read: false,
      createdAt: serverTimestamp(),
    };

    if (notificationId) {
      await setDoc(doc(db, 'notifications', notificationId), payload);
    } else {
      await addDoc(collection(db, 'notifications'), payload);
    }

    if (sendPush) {
      await sendExpoPushToUser(targetUid, title, body, {
        type,
        bookingId: bookingId || resolvedRefId,
        orderId: orderId || undefined,
        productId: productId || undefined,
        referenceId: resolvedRefId,
      });
    }
  } catch (err) {
    console.warn('Advertencia al guardar notificación interna:', err);
  }
};

/**
 * Notifica en tiempo real al vendedor (Noon Market) o profesional (Servicios)
 * cuando un cliente publica una nueva reseña / calificación.
 * - Omite la notificación si `recipientId === senderId`.
 */
export const notifyNewReviewInApp = async (params: {
  recipientId: string;
  senderId?: string;
  clientName: string;
  rating: number;
  comment?: string;
  source: 'market' | 'service';
  reviewId: string;
  orderId?: string;
  productId?: string;
  bookingId?: string;
  itemTitle?: string;
}): Promise<void> => {
  const cleanRecipientId = String(params.recipientId || '').trim();
  const cleanSenderId = String(params.senderId || auth.currentUser?.uid || '').trim();

  if (
    !cleanRecipientId ||
    !cleanSenderId ||
    cleanRecipientId === cleanSenderId ||
    cleanRecipientId === 'pro_default' ||
    cleanRecipientId === 'v1'
  ) {
    return;
  }

  const safeRating = Math.min(5, Math.max(1, Math.round(Number(params.rating) || 5)));
  const safeClientName = String(params.clientName || 'Cliente Noon').trim() || 'Cliente Noon';
  const rawComment = String(params.comment || '').trim();
  const truncatedComment =
    rawComment.length > 100 ? `${rawComment.slice(0, 97).trim()}...` : rawComment;

  const title = `Nueva calificación recibida (⭐ ${safeRating}/5)`;
  const body = truncatedComment
    ? `${safeClientName} opinó: "${truncatedComment}"`
    : `${safeClientName} calificó tu ${
        params.source === 'market' ? 'producto' : 'atención'
      } con ${safeRating} estrellas.`;

  await createInAppNotification({
    notificationId: `notif_review_${params.reviewId}`,
    recipientId: cleanRecipientId,
    senderId: cleanSenderId,
    userId: cleanRecipientId,
    type: params.source === 'market' ? 'MARKET_REVIEW' : 'SERVICE_REVIEW',
    title,
    body,
    reviewId: params.reviewId,
    orderId: params.orderId,
    productId: params.productId,
    bookingId: params.bookingId,
    referenceId: params.orderId || params.productId || params.bookingId || params.reviewId,
    clientId: cleanSenderId,
    clientName: safeClientName,
    serviceTitle: params.itemTitle,
    suggestedActions: [
      {
        id: 'view_review',
        label: params.source === 'market' ? 'Ver reseña en mi tienda' : 'Ver reseña en mi perfil',
      },
    ],
    sendPush: true,
  });
};

/**
 * Sincroniza en la colección `notifications` el aviso de nuevo turno reservado (CONFIRMED / PAID) para el Vendedor.
 */
export const notifyBookingPaidInApp = async (bookingId: string) => {
  if (!bookingId) return;
  try {
    const snap = await getDoc(doc(db, 'bookings', bookingId));
    if (!snap.exists()) return;
    const data = snap.data();
    const sellerId = data?.sellerId || data?.professionalId || data?.proId;
    if (!sellerId) return;
    const serviceName =
      data?.serviceTitle || data?.serviceName || data?.services?.[0]?.title || 'Servicio Noon';
    const clientName = data?.clientName || 'Cliente Noon';
    const sellerName = resolveSellerDisplayName(data, undefined, 'Profesional');
    const depositAmount = Number(data?.depositAmount ?? data?.depositHold ?? 0) || 0;
    const dateLabel = formatBookingDateTime(
      data?.date,
      data?.time,
      data?.appointmentDate,
      data?.createdAt
    );

    await createInAppNotification({
      notificationId: `notif_booking_${bookingId}_paid_${sellerId}`,
      recipientId: sellerId,
      senderId: data?.clientId || '',
      userId: sellerId,
      title: '✨ Nuevo turno reservado',
      body: `${clientName} reservó ${serviceName} (${dateLabel}). Seña abonada: $${depositAmount.toLocaleString('es-AR')}.`,
      type: 'NEW_BOOKING',
      bookingId,
      referenceId: bookingId,
      clientId: data?.clientId,
      clientName,
      sellerId,
      sellerName,
      serviceTitle: serviceName,
      amount: depositAmount,
      suggestedActions: [
        { id: 'view_agenda', label: 'Ver en agenda' },
        { id: 'offer_slot', label: 'Recomendar horario' },
      ],
    });
  } catch {}
};

/**
 * Notifica al vendedor (y al cliente si aplica) cuando un turno es reprogramado.
 */
export const notifyBookingRescheduledInApp = async (params: {
  bookingId: string;
  newDateTimeLabel: string;
  previousDateTimeLabel?: string;
  actorRole?: 'client' | 'seller';
}) => {
  const { bookingId, newDateTimeLabel, previousDateTimeLabel, actorRole = 'client' } = params;
  if (!bookingId) return;
  try {
    const snap = await getDoc(doc(db, 'bookings', bookingId));
    if (!snap.exists()) return;
    const data = snap.data();
    const clientId = data?.clientId;
    const sellerId = data?.sellerId || data?.professionalId || data?.proId;
    const serviceName =
      data?.serviceTitle || data?.serviceName || data?.services?.[0]?.title || 'Servicio Noon';
    const sellerName = resolveSellerDisplayName(data, undefined, 'Profesional');
    const clientName = data?.clientName || 'Cliente Noon';
    const rescheduleCount = Number(data?.rescheduleCount || 1);
    const prevPart = previousDateTimeLabel ? ` (antes: ${previousDateTimeLabel})` : '';

    if (sellerId && (actorRole === 'client' || sellerId !== clientId)) {
      await createInAppNotification({
        notificationId: `notif_booking_${bookingId}_rescheduled_${rescheduleCount}_${Date.now()}_${sellerId}`,
        recipientId: sellerId,
        senderId: clientId || '',
        userId: sellerId,
        title: '🔄 Turno reprogramado',
        body: `${clientName} reprogramó ${serviceName} para ${newDateTimeLabel}${prevPart}. El horario anterior ya quedó liberado.`,
        type: 'BOOKING_RESCHEDULED',
        bookingId,
        referenceId: bookingId,
        clientId,
        clientName,
        sellerId,
        sellerName,
        serviceTitle: serviceName,
        suggestedActions: [
          { id: 'view_agenda', label: 'Ver en agenda' },
          { id: 'offer_slot', label: 'Recomendar horario' },
          { id: 'contact_client', label: 'Contactar cliente' },
        ],
      });
    }

    if (clientId && actorRole === 'seller') {
      await createInAppNotification({
        notificationId: `notif_booking_${bookingId}_rescheduled_${rescheduleCount}_${Date.now()}_${clientId}`,
        recipientId: clientId,
        senderId: sellerId || '',
        userId: clientId,
        title: '🔄 Tu turno fue reprogramado',
        body: `${sellerName} reprogramó tu turno de ${serviceName} para ${newDateTimeLabel}.`,
        type: 'BOOKING_RESCHEDULED',
        bookingId,
        referenceId: bookingId,
        clientId,
        clientName,
        sellerId,
        sellerName,
        serviceTitle: serviceName,
        suggestedActions: [{ id: 'view_bookings', label: 'Ver Mis Turnos' }],
      });
    }
  } catch {}
};

/**
 * Notifica al vendedor cuando un cliente cancela fuera de término (<24hs) con seña acreditada automáticamente.
 */
export const notifyBookingCancelledLateInApp = async (params: {
  bookingId: string;
  creditedAmount: number;
  reason?: string;
}) => {
  const { bookingId, creditedAmount, reason } = params;
  if (!bookingId) return;
  try {
    const snap = await getDoc(doc(db, 'bookings', bookingId));
    if (!snap.exists()) return;
    const data = snap.data();
    const sellerId = data?.sellerId || data?.professionalId || data?.proId;
    const clientId = data?.clientId;
    const serviceName =
      data?.serviceTitle || data?.serviceName || data?.services?.[0]?.title || 'Servicio Noon';
    const clientName = data?.clientName || 'Cliente Noon';
    const sellerName = resolveSellerDisplayName(data, undefined, 'Profesional');
    const dateLabel = formatBookingDateTime(
      data?.date,
      data?.time,
      data?.appointmentDate,
      data?.createdAt
    );

    if (sellerId) {
      await createInAppNotification({
        notificationId: `notif_booking_${bookingId}_cancelled_late_${sellerId}`,
        recipientId: sellerId,
        senderId: clientId || '',
        userId: sellerId,
        title: '💰 Cancelación <24hs • Seña acreditada',
        body: `${clientName} canceló ${serviceName} (${dateLabel}) con menos de 24 hs. Se acreditaron $${creditedAmount.toLocaleString('es-AR')} ARS en tu billetera.${reason ? ` Motivo: ${reason}` : ''}`,
        type: 'BOOKING_CANCELLED_LATE',
        bookingId,
        referenceId: bookingId,
        clientId,
        clientName,
        sellerId,
        sellerName,
        serviceTitle: serviceName,
        amount: creditedAmount,
        suggestedActions: [
          { id: 'view_wallet', label: 'Ver billetera' },
          { id: 'offer_slot', label: 'Recomendar horario' },
          { id: 'contact_client', label: 'Contactar cliente' },
        ],
      });
    }
  } catch {}
};

/**
 * Notifica al vendedor cuando un cliente cancela en término (>=24hs), liberando el horario sin penalidad.
 */
export const notifyBookingCancelledOnTimeInApp = async (params: {
  bookingId: string;
  refundAmount: number;
  actorRole?: 'client' | 'seller';
  reason?: string;
}) => {
  const { bookingId, refundAmount, actorRole = 'client', reason } = params;
  if (!bookingId) return;
  try {
    const snap = await getDoc(doc(db, 'bookings', bookingId));
    if (!snap.exists()) return;
    const data = snap.data();
    const sellerId = data?.sellerId || data?.professionalId || data?.proId;
    const clientId = data?.clientId;
    const serviceName =
      data?.serviceTitle || data?.serviceName || data?.services?.[0]?.title || 'Servicio Noon';
    const clientName = data?.clientName || 'Cliente Noon';
    const sellerName = resolveSellerDisplayName(data, undefined, 'Profesional');
    const dateLabel = formatBookingDateTime(
      data?.date,
      data?.time,
      data?.appointmentDate,
      data?.createdAt
    );

    if (sellerId && actorRole === 'client') {
      await createInAppNotification({
        notificationId: `notif_booking_${bookingId}_cancelled_ontime_${sellerId}`,
        recipientId: sellerId,
        senderId: clientId || '',
        userId: sellerId,
        title: '📅 Turno cancelado en término',
        body: `${clientName} canceló ${serviceName} (${dateLabel}) con más de 24 hs de anticipación. El horario volvió a quedar disponible y la seña ($${refundAmount.toLocaleString('es-AR')}) quedó marcada para reembolso/saldo a favor.`,
        type: 'BOOKING_CANCELLED_ON_TIME',
        bookingId,
        referenceId: bookingId,
        clientId,
        clientName,
        sellerId,
        sellerName,
        serviceTitle: serviceName,
        amount: refundAmount,
        suggestedActions: [
          { id: 'view_agenda', label: 'Ver en agenda' },
          { id: 'offer_slot', label: 'Recomendar horario' },
          { id: 'contact_client', label: 'Contactar cliente' },
        ],
      });
    }

    if (clientId && actorRole === 'seller') {
      await createInAppNotification({
        notificationId: `notif_booking_${bookingId}_cancelled_by_seller_${clientId}`,
        recipientId: clientId,
        senderId: sellerId || '',
        userId: clientId,
        title: '⚠️ Turno cancelado por el profesional',
        body: `${sellerName} canceló tu turno de ${serviceName} (${dateLabel}). Tu seña de $${refundAmount.toLocaleString('es-AR')} fue marcada para reembolso.${reason ? ` Motivo: ${reason}` : ''}`,
        type: 'BOOKING_CANCELLED_ON_TIME',
        bookingId,
        referenceId: bookingId,
        clientId,
        clientName,
        sellerId,
        sellerName,
        serviceTitle: serviceName,
        amount: refundAmount,
        suggestedActions: [{ id: 'view_bookings', label: 'Ver Mis Turnos' }],
      });
    }
  } catch {}
};

/**
 * Notifica al cliente cuando el profesional completa el turno mediante Check-in QR,
 * invitándolo a calificar la atención recibida.
 */
export const notifyBookingCompletedReviewInApp = async (params: {
  bookingId: string;
  clientId: string;
  professionalId: string;
  professionalName: string;
  serviceTitle: string;
}) => {
  const { bookingId, clientId, professionalId, professionalName, serviceTitle } = params;
  if (!clientId || !bookingId) return;

  await createInAppNotification({
    notificationId: `notif_booking_${bookingId}_completed_review_${clientId}`,
    recipientId: clientId,
    senderId: professionalId || '',
    userId: clientId,
    title: '⭐ ¡Servicio completado! Calificá tu atención',
    body: `Tu turno de ${serviceTitle} con ${professionalName} fue validado con éxito. Dejá tu puntaje y comentario para ayudar a la comunidad Noon.`,
    type: 'BOOKING_COMPLETED_REVIEW',
    bookingId,
    referenceId: bookingId,
    clientId,
    sellerId: professionalId,
    sellerName: professionalName,
    serviceTitle,
    suggestedActions: [{ id: 'rate_booking', label: 'Calificar atención' }],
  });
};

/**
 * Envía al cliente una propuesta de nuevo horario desde el panel de notificaciones del vendedor.
 */
export const notifyClientSlotProposalInApp = async (params: {
  bookingId: string;
  clientId: string;
  sellerId: string;
  sellerName: string;
  serviceTitle: string;
  proposedDateLabel: string;
  note?: string;
}) => {
  const {
    bookingId,
    clientId,
    sellerId,
    sellerName,
    serviceTitle,
    proposedDateLabel,
    note,
  } = params;
  if (!clientId) return;
  await createInAppNotification({
    notificationId: `notif_proposal_${bookingId || Date.now()}_${clientId}`,
    recipientId: clientId,
    senderId: sellerId,
    userId: clientId,
    title: '🕒 Nuevo horario recomendado',
    body: `${sellerName} te recomienda cambiar tu turno de ${serviceTitle} para ${proposedDateLabel}.${note ? ` "${note}"` : ''} Ingresá a Mis Turnos para aceptar o rechazar sin penalidad.`,
    type: 'SELLER_SLOT_PROPOSAL',
    bookingId,
    referenceId: bookingId,
    clientId,
    sellerId,
    sellerName,
    serviceTitle,
    suggestedActions: [{ id: 'view_bookings', label: 'Responder propuesta' }],
  });
};

/**
 * Notifica al profesional en tiempo real cuando el cliente acepta el horario recomendado.
 */
export const notifyProProposalAcceptedInApp = async (params: {
  bookingId: string;
  newDateTimeLabel: string;
  previousDateTimeLabel?: string;
}) => {
  const { bookingId, newDateTimeLabel, previousDateTimeLabel } = params;
  if (!bookingId) return;
  try {
    const snap = await getDoc(doc(db, 'bookings', bookingId));
    if (!snap.exists()) return;
    const data = snap.data();
    const sellerId = data?.sellerId || data?.professionalId || data?.proId;
    if (!sellerId) return;
    const clientId = data?.clientId || '';
    const clientName = data?.clientName || 'Cliente Noon';
    const sellerName = resolveSellerDisplayName(data, undefined, 'Profesional');
    const serviceTitle =
      data?.serviceTitle || data?.serviceName || data?.services?.[0]?.title || 'Servicio Noon';

    await createInAppNotification({
      notificationId: `notif_booking_${bookingId}_proposal_accepted_${Date.now()}_${sellerId}`,
      recipientId: sellerId,
      senderId: clientId,
      userId: sellerId,
      title: '✅ Horario recomendado aceptado',
      body: `${clientName} aceptó tu propuesta para ${serviceTitle}: nuevo horario ${newDateTimeLabel}${previousDateTimeLabel ? ` (antes: ${previousDateTimeLabel})` : ''}.`,
      type: 'BOOKING_RESCHEDULED',
      bookingId,
      referenceId: bookingId,
      clientId,
      clientName,
      sellerId,
      sellerName,
      serviceTitle,
      suggestedActions: [{ id: 'view_agenda', label: 'Ver en agenda' }],
    });
  } catch {}
};

/**
 * Notifica al profesional en tiempo real cuando el cliente rechaza el horario recomendado
 * (cancelación con reembolso íntegro 100% de la seña al cliente y liberación del horario).
 */
export const notifyProProposalRejectedInApp = async (params: {
  bookingId: string;
  refundAmount: number;
  reason?: string;
}) => {
  const { bookingId, refundAmount, reason } = params;
  if (!bookingId) return;
  try {
    const snap = await getDoc(doc(db, 'bookings', bookingId));
    if (!snap.exists()) return;
    const data = snap.data();
    const sellerId = data?.sellerId || data?.professionalId || data?.proId;
    if (!sellerId) return;
    const clientId = data?.clientId || '';
    const clientName = data?.clientName || 'Cliente Noon';
    const sellerName = resolveSellerDisplayName(data, undefined, 'Profesional');
    const serviceTitle =
      data?.serviceTitle || data?.serviceName || data?.services?.[0]?.title || 'Servicio Noon';

    await createInAppNotification({
      notificationId: `notif_booking_${bookingId}_proposal_rejected_${Date.now()}_${sellerId}`,
      recipientId: sellerId,
      senderId: clientId,
      userId: sellerId,
      title: '❌ Propuesta rechazada • Turno cancelado',
      body: `${clientName} no pudo asistir al horario recomendado para ${serviceTitle}. El turno se canceló con reembolso íntegro de la seña ($${refundAmount.toLocaleString('es-AR')} ARS) y tu horario quedó libre.${reason ? ` Motivo: ${reason}` : ''}`,
      type: 'BOOKING_CANCELLED_ON_TIME',
      bookingId,
      referenceId: bookingId,
      clientId,
      clientName,
      sellerId,
      sellerName,
      serviceTitle,
      amount: refundAmount,
      suggestedActions: [{ id: 'view_agenda', label: 'Ver en agenda' }],
    });
  } catch {}
};

/**
 * Sincroniza en la colección `notifications` el aviso de reprogramación o cancelación de turno (wrapper retrocompatible).
 */
export const notifyBookingStatusChangeInApp = async (
  bookingId: string,
  action: 'rescheduled' | 'cancelled',
  newDateTimeLabel?: string
) => {
  if (!bookingId) return;
  if (action === 'rescheduled') {
    await notifyBookingRescheduledInApp({
      bookingId,
      newDateTimeLabel: newDateTimeLabel || 'nueva fecha confirmada',
      actorRole: 'client',
    });
    return;
  }
  try {
    const snap = await getDoc(doc(db, 'bookings', bookingId));
    const amt = snap.exists()
      ? Number(snap.data()?.depositAmount ?? snap.data()?.depositHold ?? 0) || 0
      : 0;
    await notifyBookingCancelledOnTimeInApp({
      bookingId,
      refundAmount: amt,
      actorRole: 'client',
    });
  } catch {}
};

/**
 * Sincroniza en la colección `notifications` el aviso de nueva venta pagada (PAID) para el Vendedor.
 */
export const notifyOrderPaidInApp = async (orderId: string) => {
  if (!orderId) return;
  try {
    const snap = await getDoc(doc(db, 'orders', orderId));
    if (!snap.exists()) return;
    const data = snap.data();
    const sellerId = data?.sellerId;
    if (!sellerId) return;
    const buyerName = data?.buyerName || 'Cliente Noon';
    const itemTitle = data?.itemTitle || 'Compra Noon Market';
    const shortId = orderId.slice(0, 6).toUpperCase();

    await createInAppNotification({
      notificationId: `notif_order_${orderId}_paid_${sellerId}`,
      userId: sellerId,
      title: '🛍️ ¡Nueva Venta Confirmada!',
      body: `${buyerName} abonó la Orden #${shortId} (${itemTitle}). Lista para preparar y despachar.`,
      type: 'order',
      referenceId: orderId,
    });
  } catch {}
};

/**
 * Sincroniza en la colección `notifications` el aviso de orden enviada (SHIPPED) para el Comprador.
 */
export const notifyOrderShippedInApp = async (
  orderId: string,
  carrier?: string,
  trackingCode?: string
) => {
  if (!orderId) return;
  try {
    const snap = await getDoc(doc(db, 'orders', orderId));
    if (!snap.exists()) return;
    const data = snap.data();
    const buyerId = data?.buyerId;
    if (!buyerId) return;
    const storeName =
      data?.storeName || data?.sellerName || 'Tienda Noon Market';
    const resolvedCarrier =
      carrier || data?.shippingCarrier || data?.carrier || 'Envío';
    const resolvedCode =
      trackingCode ||
      data?.shippingCode ||
      data?.trackingCode ||
      'Listo para retirar';
    const shortId = orderId.slice(0, 6).toUpperCase();

    await createInAppNotification({
      notificationId: `notif_order_${orderId}_shipped_${buyerId}`,
      userId: buyerId,
      title: '🚚 ¡Tu compra está en camino!',
      body: `${storeName} despachó tu Orden #${shortId} (${resolvedCarrier}: ${resolvedCode}).`,
      type: 'order',
      referenceId: orderId,
    });
  } catch {}
};

export const scheduleLocalReminder = async (
  title: string,
  body: string,
  seconds: number
) => {
  if (isExpoGo || Platform.OS === 'web' || !Notifications) {
    console.log(
      `[Recordatorio simulado en Expo Go en ${seconds}s]: ${title} - ${body}`
    );
    return;
  }

  try {
    await Notifications.scheduleNotificationAsync({
      content: { title, body },
      trigger: { seconds } as any,
    });
  } catch (error) {
    console.warn('Error al programar notificación local:', error);
  }
};

/**
 * Programa recordatorios locales de calificación a los 7 y 60 minutos
 * si el cliente pospuso la calificación ("Más tarde").
 */
export async function scheduleReviewReminderNotifications(
  proName: string,
  bookingId: string
) {
  if (isExpoGo || Platform.OS === 'web' || !Notifications) {
    console.log(
      `[Recordatorio simulado en Expo Go] Reseña pendiente para ${proName} (${bookingId})`
    );
    return;
  }

  try {
    const { status: existingStatus } =
      await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== 'granted') {
      const copy = NOTIFICATION_PRE_PERMISSION_COPY.es;
      const userAccepted = await new Promise<boolean>((resolve) => {
        Alert.alert(copy.title, copy.message, [
          {
            text: copy.cancelText,
            style: 'cancel',
            onPress: () => resolve(false),
          },
          {
            text: copy.confirmText,
            onPress: () => resolve(true),
          },
        ]);
      });
      if (!userAccepted) return;
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }
    if (finalStatus !== 'granted') return;

    // 1. Recordatorio a los 7 minutos (420 s)
    await Notifications.scheduleNotificationAsync({
      content: {
        title: '⭐ Calificá tu atención en Noon',
        body: `Contanos cómo estuvo tu servicio con ${proName}. ¡Tu opinión importa!`,
        data: { bookingId, type: 'REVIEW_REMINDER' },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
        seconds: 420,
        repeats: false,
      } as any,
    }).catch(() => {});

    // 2. Recordatorio a los 60 minutos (3600 s)
    await Notifications.scheduleNotificationAsync({
      content: {
        title: '✨ No olvides calificar a ' + proName,
        body: 'Solo te llevará unos segundos dejar tu reseña en Noon.',
        data: { bookingId, type: 'REVIEW_REMINDER' },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
        seconds: 3600,
        repeats: false,
      } as any,
    }).catch(() => {});

    console.log(
      `[NotificationService] Recordatorios programados para la reserva ${bookingId}`
    );
  } catch (error) {
    console.warn(
      'Advertencia al programar notificaciones locales de reseña:',
      error
    );
  }
}
