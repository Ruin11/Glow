import { httpsCallable } from 'firebase/functions';
import { Linking, Platform } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import app, { auth, functions, db } from '../config/firebase';
import { doc, getDoc, setDoc, Timestamp, serverTimestamp } from 'firebase/firestore';
import {
  MP_COUNTRY_CONFIG,
  CountryPaymentConfig,
  getCountryPaymentConfig,
} from '../config/mercadopago';
import {
  getProPlanConfig,
  getMarketPlanConfig,
  normalizeUnifiedPlanId,
} from '../constants/plans';
import { getPublicDisplayName, cleanServiceTitle } from '../utils/privacy';
import {
  buildAppointmentTimestamp,
  parseBookingDateToLocalDate,
  resolveBookingAmounts,
  resolveSellerDisplayName,
  resolveSellerIdFromRecord,
  toLocalISODateString,
} from '../utils/bookingUtils';
import {
  initiateUnifiedPayment,
  calculatePlatformFee,
  sanitizeFirestoreData,
  FRIENDLY_MP_UNCONFIGURED_ALERT,
  showFriendlyMerchantMpAlert,
  verifyPaymentStatusByExternalReference,
} from './checkoutService';

export {
  initiateUnifiedPayment,
  calculatePlatformFee,
  sanitizeFirestoreData,
  FRIENDLY_MP_UNCONFIGURED_ALERT,
  showFriendlyMerchantMpAlert,
  verifyPaymentStatusByExternalReference,
};

export const MP_UNLINKED_ERROR_MESSAGE =
  'Este profesional/tienda aún no completó su vinculación con Mercado Pago';

/**
 * Inicia el flujo oficial de vinculación OAuth de Mercado Pago a través de Cloud Functions.
 */
export const initiateMercadoPagoOAuth = async (): Promise<{ url: string; authUrl: string }> => {
  const uid = String(auth.currentUser?.uid || '').trim();
  if (!uid) {
    throw new Error('Debes iniciar sesión para vincular tu cuenta de Mercado Pago.');
  }
  const getOAuthUrlCall = httpsCallable<any, { success?: boolean; url?: string; authUrl?: string }>(
    functions,
    'getMercadoPagoOAuthUrl'
  );
  try {
    const res = await getOAuthUrlCall({});
    const resolvedUrl = String(res?.data?.url || res?.data?.authUrl || '').trim();
    if (!resolvedUrl || !resolvedUrl.startsWith('https://')) {
      throw new Error(
        'No se pudo generar el enlace oficial de vinculación con Mercado Pago. Intentá nuevamente más tarde.'
      );
    }
    return { url: resolvedUrl, authUrl: resolvedUrl };
  } catch (err: any) {
    const code = String(err?.code || '').toLowerCase();
    const rawMsg = String(err?.message || '').trim();
    if (code === 'functions/not-found') {
      throw new Error(
        'La función de vinculación con Mercado Pago (getMercadoPagoOAuthUrl) todavía no está desplegada en southamerica-east1.'
      );
    }
    if (code === 'functions/internal' || rawMsg.toLowerCase() === 'internal') {
      throw new Error(
        'No se pudo conectar con el servidor de Mercado Pago en southamerica-east1. Verificá que la función getMercadoPagoOAuthUrl esté desplegada con los secretos MP_CLIENT_ID y MP_CLIENT_SECRET.'
      );
    }
    if (code === 'functions/unauthenticated') {
      throw new Error('Tu sesión expiró. Volvé a iniciar sesión para vincular Mercado Pago.');
    }
    throw new Error(
      rawMsg ||
        'No se pudo iniciar la vinculación oficial con Mercado Pago. Intentá nuevamente en unos minutos.'
    );
  }
};

export interface FinancialStructure {
  basePrice: number;
  clientFee: number;
  totalPaid: number;
  proFee: number;
  proPayout: number;
  depositHold: number;
}

/**
 * Calculador de Estructura Financiera para Custodia de Fondos (Escrow)
 * Clientes Consumidores: Siempre $0 (sin recargos de plataforma).
 * Comisión Noon según el plan unificado activo sobre el valor bruto del servicio:
 * base = 15% (0.15), pro = 8% (0.08), integral = 5% (0.05).
 */
export const calculateBookingFinancials = (
  basePrice: number,
  proPlanId?: string | null
): FinancialStructure => {
  const safeBasePrice = Math.max(0, basePrice);
  const planConfig = getProPlanConfig(proPlanId);
  const clientFee = 0; // Clientes consumidores: Siempre $0
  const totalPaid = safeBasePrice;
  const proFee = Math.round(safeBasePrice * planConfig.commissionRate);
  const proPayout = Math.max(0, safeBasePrice - proFee);
  const depositHold = Math.round(safeBasePrice * 0.25);

  return {
    basePrice: safeBasePrice,
    clientFee,
    totalPaid,
    proFee,
    proPayout,
    depositHold,
  };
};

export interface ServiceItemData {
  id: string;
  title?: string;
  name?: string;
  price: number;
  duration?: number;
}

export interface SaveBookingParams {
  bookingId: string;
  basePrice?: number;
  serviceTotalPrice?: number;
  depositAmount?: number;
  platformFee?: number;
  proPlan?: string;
  commissionRate?: number;
  professionalId: string;
  sellerId?: string;
  sellerName?: string;
  clientId?: string;
  appointmentDate?: Date | number | any;
  date?: string;
  time?: string;
  specialistName?: string;
  specialistSpecialty?: string;
  specialistPhoto?: string;
  serviceId?: string;
  serviceTitle?: string;
  serviceName?: string;
  services?: ServiceItemData[];
  duration?: number;
  totalDuration?: number;
  proName?: string;
  clientName?: string;
  country?: string;
  countryCode?: string;
  currency?: string;
  isHomeService?: boolean;
  clientAddress?: string;
  clientAddressNotes?: string;
  clientNeighborhood?: string;
  homeDeliveryFee?: number;
}

/**
 * Persiste la reserva con estructura de Custodia de Fondos (Escrow) en Firestore bookings/{bookingId}
 * con status: 'PENDING_PAYMENT', clientId: user.uid, professionalId, serviceTotalPrice, depositAmount y platformFee.
 */
export const saveEscrowBookingToFirestore = async (params: SaveBookingParams) => {
  const {
    bookingId,
    basePrice,
    serviceTotalPrice,
    depositAmount: inputDepositAmount,
    platformFee: inputPlatformFee,
    proPlan = 'free',
    commissionRate,
    professionalId,
    sellerId: inputSellerId,
    sellerName: inputSellerName,
    clientId,
    appointmentDate,
    date,
    time,
    specialistName,
    specialistSpecialty,
    specialistPhoto,
    serviceId = 'service_default',
    serviceTitle: inputServiceTitle,
    serviceName = 'Servicio Noon',
    services = [],
    duration: inputDuration,
    totalDuration,
    proName = '',
    clientName = 'Cliente',
    country,
    countryCode,
    currency,
    isHomeService = false,
    clientAddress = '',
    clientAddressNotes = '',
    clientNeighborhood = '',
    homeDeliveryFee = 0,
  } = params;

  let resolvedBasePrice = Number(serviceTotalPrice ?? basePrice ?? 0) || 0;
  let resolvedTotalDuration = Number(inputDuration ?? totalDuration ?? 0) || 0;

  if (services && services.length > 0) {
    const sumPrice = services.reduce((acc, item) => acc + (Number(item.price) || 0), 0);
    const sumDuration = services.reduce((acc, item) => acc + (Number(item.duration) || 60), 0);
    if (sumPrice > 0 && !resolvedBasePrice) resolvedBasePrice = sumPrice;
    if (sumDuration > 0 && !resolvedTotalDuration) resolvedTotalDuration = sumDuration;
  }

  if (resolvedBasePrice === 0) resolvedBasePrice = 12000;
  if (resolvedTotalDuration === 0) resolvedTotalDuration = 60;

  let resolvedServiceName = cleanServiceTitle(
    inputServiceTitle || serviceName,
    'Servicio Noon'
  );
  if (services && services.length > 1) {
    resolvedServiceName = services
      .map((s) => cleanServiceTitle(s.title || s.name, 'Servicio'))
      .join(' + ');
  } else if (services && services.length === 1) {
    resolvedServiceName = cleanServiceTitle(
      services[0].title || services[0].name || serviceName,
      'Servicio Noon'
    );
  }

  const financials = calculateBookingFinancials(resolvedBasePrice, proPlan);
  const resolvedDepositAmount = Math.max(
    1,
    Number(inputDepositAmount ?? financials.depositHold) || financials.depositHold
  );
  const resolvedPlatformFee =
    typeof inputPlatformFee === 'number' ? inputPlatformFee : financials.proFee;
  const resolvedRemainingAmount = Math.max(0, resolvedBasePrice - resolvedDepositAmount);
  const resolvedClientId = String(clientId || auth.currentUser?.uid || '').trim();

  if (!resolvedClientId) {
    throw new Error('Debes iniciar sesión para confirmar una reserva de turno.');
  }

  let resolvedSellerId = String(inputSellerId || professionalId || '').trim();
  if (
    (!resolvedSellerId || resolvedSellerId === 'pro_default' || resolvedSellerId === '1') &&
    serviceId &&
    serviceId !== 'service_default'
  ) {
    try {
      const srvSnap = await getDoc(doc(db, 'services', serviceId));
      if (srvSnap.exists()) {
        const fromSrv = resolveSellerIdFromRecord(srvSnap.data());
        if (fromSrv) resolvedSellerId = fromSrv;
      }
    } catch {}
  }
  if (!resolvedSellerId) resolvedSellerId = 'pro_default';

  let resolvedProPublicName = resolveSellerDisplayName(
    { sellerName: inputSellerName, proName },
    undefined,
    'Profesional'
  );
  if (resolvedSellerId && resolvedSellerId !== 'pro_default' && resolvedSellerId !== '1') {
    try {
      const proSnap = await getDoc(doc(db, 'users', resolvedSellerId));
      if (proSnap.exists()) {
        resolvedProPublicName = getPublicDisplayName(
          proSnap.data(),
          resolvedProPublicName
        );
      }
    } catch {}
  }

  let resolvedClientPublicName = getPublicDisplayName(
    clientName && clientName !== 'Cliente'
      ? clientName
      : { displayName: auth.currentUser?.displayName },
    'Cliente Noon'
  );
  try {
    const clientSnap = await getDoc(doc(db, 'users', resolvedClientId));
    if (clientSnap.exists()) {
      resolvedClientPublicName = getPublicDisplayName(
        clientSnap.data(),
        resolvedClientPublicName
      );
    }
  } catch {}

  const resolvedCountryCode = (countryCode || country || 'AR').toUpperCase().trim();
  const countryConfig = getCountryPaymentConfig(resolvedCountryCode);
  const resolvedCurrency = currency || countryConfig.currencyId;

  const resolvedTime = String(time || '15:00').trim();
  const parsedLocalDate = parseBookingDateToLocalDate(
    date,
    appointmentDate,
    resolvedTime
  );
  const resolvedDateIso = parsedLocalDate
    ? toLocalISODateString(parsedLocalDate)
    : typeof date === 'string' && date.trim()
      ? date.trim()
      : toLocalISODateString(new Date());

  const apptTimestamp: any =
    buildAppointmentTimestamp(appointmentDate, resolvedDateIso, resolvedTime) ||
    (parsedLocalDate ? Timestamp.fromDate(parsedLocalDate) : serverTimestamp());

  const resolvedServices =
    services && services.length > 0
      ? services
      : [{ id: serviceId, title: resolvedServiceName, price: resolvedBasePrice, duration: resolvedTotalDuration }];

  const bookingData = {
    id: bookingId,
    type: 'booking' as const,
    services: resolvedServices,
    duration: resolvedTotalDuration,
    totalDuration: resolvedTotalDuration,
    serviceTotalPrice: resolvedBasePrice,
    basePrice: resolvedBasePrice,
    totalAmount: resolvedBasePrice,
    clientFee: 0,
    totalPaid: resolvedDepositAmount,
    depositAmount: resolvedDepositAmount,
    depositHold: resolvedDepositAmount,
    remainingBalance: resolvedRemainingAmount,
    remainingAmount: resolvedRemainingAmount,
    balanceCollected: false,
    platformFee: resolvedPlatformFee,
    proFee: resolvedPlatformFee,
    proPayout: Math.max(0, resolvedBasePrice - resolvedPlatformFee),
    proPlan,
    commissionRate:
      typeof commissionRate === 'number'
        ? commissionRate
        : getProPlanConfig(proPlan).commissionRate,
    escrowStatus: 'HELD' as const,
    status: 'PENDING_PAYMENT' as const,
    rescheduleCount: 0,
    appointmentDate: apptTimestamp,
    date: resolvedDateIso,
    time: resolvedTime,
    ...(specialistName ? { specialistName } : {}),
    ...(specialistSpecialty ? { specialistSpecialty } : {}),
    ...(specialistPhoto ? { specialistPhoto } : {}),
    clientId: resolvedClientId,
    buyerId: resolvedClientId,
    clientName: resolvedClientPublicName,
    sellerId: resolvedSellerId,
    sellerName: resolvedProPublicName,
    professionalId: resolvedSellerId,
    proId: resolvedSellerId,
    serviceId,
    serviceTitle: resolvedServiceName,
    serviceName: resolvedServiceName,
    proName: resolvedProPublicName,
    professionalName: resolvedProPublicName,
    isHomeService: Boolean(isHomeService),
    clientAddress: (clientAddress || '').trim(),
    clientAddressNotes: (clientAddressNotes || '').trim(),
    clientNeighborhood: (clientNeighborhood || '').trim(),
    homeDeliveryFee: Number(homeDeliveryFee) || 0,
    country: resolvedCountryCode,
    countryCode: resolvedCountryCode,
    currency: resolvedCurrency,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const bookingRef = doc(db, 'bookings', bookingId);
  await setDoc(bookingRef, sanitizeFirestoreData(bookingData), { merge: true });
  return bookingData;
};

export interface ProductOrderItem {
  id?: string;
  productId: string;
  title: string;
  name?: string;
  price: number;
  quantity: number;
  subtotal?: number;
  sellerId?: string;
  sellerName?: string;
  image?: string;
  product?: any;
}

export interface ProductOrderPaymentParams {
  orderId?: string;
  itemTitle: string;
  totalAmount: number;
  buyerId?: string;
  buyerEmail?: string;
  buyerName?: string;
  buyerPhone?: string;
  sellerId?: string;
  sellerName?: string;
  items?: ProductOrderItem[];
  country?: string;
  countryCode?: string;
  currencyId?: string;
}

/**
 * Registra la orden de compra de Noon Market en Firestore (`orders/{orderId}`) con status: 'PENDING'
 * tras validar el stock disponible en Firestore, y genera la preferencia de pago en Mercado Pago por el monto total.
 */
export const processProductOrderPayment = async ({
  orderId: inputOrderId,
  itemTitle,
  totalAmount,
  buyerId,
  buyerEmail,
  buyerName,
  buyerPhone,
  sellerId = 'v1',
  sellerName = 'Vendedor Noon',
  items = [],
  country = 'AR',
  countryCode: inputCountryCode,
  currencyId,
}: ProductOrderPaymentParams) => {
  const { collection, addDoc, updateDoc, getDoc } = await import('firebase/firestore');

  // 0. Validar que ningún producto supere el stock disponible en Firestore
  for (const item of items) {
    const pid = item.productId || item.id || item.product?.id;
    const reqQty = Number(item.quantity) || 1;
    if (pid) {
      const prodSnap = await getDoc(doc(db, 'products', pid));
      if (prodSnap.exists()) {
        const prodData = prodSnap.data();
        const availableStock = Number(prodData?.stock ?? 0);
        if (prodData?.isActive === false || prodData?.paused === true) {
          throw new Error(
            `El producto "${prodData?.title || prodData?.name || item.title}" ya no se encuentra activo.`
          );
        }
        if (reqQty > availableStock) {
          throw new Error(
            `Stock insuficiente para "${prodData?.title || prodData?.name || item.title}". Solicitado: ${reqQty} u. • Disponible: ${availableStock} u.`
          );
        }
      }
    }
  }

  const resolvedCountryCode = (inputCountryCode || country || 'AR').toUpperCase().trim();
  const config = getCountryPaymentConfig(resolvedCountryCode);
  const resolvedCurrencyId = currencyId || config.currencyId || MP_COUNTRY_CONFIG['AR'].currencyId;

  const resolvedBuyerId = String(buyerId || auth.currentUser?.uid || '').trim();
  const resolvedRootSellerId = String(
    sellerId || items?.[0]?.sellerId || items?.[0]?.product?.sellerId || items?.[0]?.product?.vendorId || 'v1'
  ).trim();
  const resolvedEmail =
    buyerEmail ||
    auth.currentUser?.email ||
    'comprador@noonapp.com';
  let resolvedName = getPublicDisplayName(
    buyerName || { displayName: auth.currentUser?.displayName },
    'Cliente Noon'
  );

  const cleanTotalAmount = Math.max(1, Number(totalAmount) || 0);

  // 1. Obtener datos comerciales y estado de vinculación de Mercado Pago del vendedor (sin leer tokens privados en el cliente)
  let resolvedStoreName = getPublicDisplayName(sellerName, 'Tienda Oficial Noon');
  let resolvedPickupAddress = 'Punto de retiro a coordinar con el vendedor';
  let resolvedSellerPhone = '';
  let isSellerMpConnected = false;
  let resolvedMarketPlanId = 'base';

  if (resolvedRootSellerId) {
    try {
      const sellerSnap = await getDoc(doc(db, 'users', resolvedRootSellerId));
      if (sellerSnap.exists()) {
        const sData = sellerSnap.data();
        resolvedStoreName = getPublicDisplayName(sData, resolvedStoreName);
        resolvedPickupAddress =
          sData?.pickupAddress ||
          sData?.fiscalSettings?.address ||
          sData?.address ||
          resolvedPickupAddress;
        resolvedSellerPhone = sData?.phone || sData?.whatsapp || sData?.sellerPhone || '';
        isSellerMpConnected = Boolean(sData?.mpConnected === true);
        resolvedMarketPlanId = normalizeUnifiedPlanId(sData);
      }
    } catch {}
  }

  // Validación previa de vinculación sin exponer tokens privados en el cliente
  if (!isSellerMpConnected) {
    throw new Error(MP_UNLINKED_ERROR_MESSAGE);
  }

  let resolvedBuyerPhone = buyerPhone || auth.currentUser?.phoneNumber || '';
  if (resolvedBuyerId) {
    try {
      const buyerSnap = await getDoc(doc(db, 'users', resolvedBuyerId));
      if (buyerSnap.exists()) {
        const bData = buyerSnap.data();
        resolvedName = getPublicDisplayName(bData, resolvedName);
        if (!resolvedBuyerPhone) {
          resolvedBuyerPhone = bData?.phone || bData?.whatsapp || bData?.buyerPhone || '';
        }
      }
    } catch {}
  }

  const sellerMarketPlanConfig = getMarketPlanConfig(resolvedMarketPlanId);
  const calculatedMarketplaceFee = Math.round(
    cleanTotalAmount * sellerMarketPlanConfig.commissionRate
  );
  const calculatedNetAmount = Math.round(
    cleanTotalAmount * (1 - sellerMarketPlanConfig.commissionRate)
  );

  // Registrar la orden en Firestore (colección `orders`) con todos los campos contables y de logística en la raíz
  let orderId = inputOrderId || '';
  const normalizedItems =
    items.length > 0
      ? items.map((it: any) => {
          const unitPrice = Number(it.price ?? it.product?.price ?? 0) || 0;
          const qty = Math.max(1, Number(it.quantity) || 1);
          return {
            productId: String(it.productId || it.id || it.product?.id || 'prod_cart'),
            id: String(it.productId || it.id || it.product?.id || 'prod_cart'),
            title: String(it.title || it.name || it.product?.title || it.product?.name || 'Producto Noon Market'),
            name: String(it.title || it.name || it.product?.title || it.product?.name || 'Producto Noon Market'),
            quantity: qty,
            price: unitPrice,
            subtotal: unitPrice * qty,
            image: String(it.image || it.product?.image || ''),
            sellerId: String(it.sellerId || resolvedRootSellerId),
            sellerName: String(it.sellerName || resolvedStoreName),
          };
        })
      : [
          {
            productId: 'prod_cart',
            id: 'prod_cart',
            title: itemTitle || 'Compra Noon Market',
            name: itemTitle || 'Compra Noon Market',
            price: cleanTotalAmount,
            quantity: 1,
            subtotal: cleanTotalAmount,
            image: '',
            sellerId: resolvedRootSellerId,
            sellerName: resolvedStoreName,
          },
        ];

  const orderPayload = {
    buyerId: resolvedBuyerId || auth.currentUser?.uid || 'guest_buyer',
    buyerName: resolvedName,
    buyerPhone: resolvedBuyerPhone,
    buyerEmail: resolvedEmail,
    sellerId: resolvedRootSellerId,
    sellerName: resolvedStoreName,
    sellerPhone: resolvedSellerPhone,
    storeName: resolvedStoreName,
    pickupAddress: resolvedPickupAddress,
    status: 'PENDING',
    type: 'product',
    isReviewed: false,
    stockDeducted: false,
    itemTitle: itemTitle || 'Compra Noon Market',
    items: normalizedItems,
    totalAmount: cleanTotalAmount,
    marketPlan: sellerMarketPlanConfig.id,
    commissionRate: sellerMarketPlanConfig.commissionRate,
    marketplaceFee: calculatedMarketplaceFee,
    netAmount: calculatedNetAmount,
    shippingCode: '',
    shippingCarrier: '',
    carrier: '',
    trackingCode: '',
    countryCode: resolvedCountryCode,
    currencyId: resolvedCurrencyId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    if (orderId) {
      await setDoc(doc(db, 'orders', orderId), { id: orderId, ...orderPayload }, { merge: true });
    } else {
      const orderRef = await addDoc(collection(db, 'orders'), orderPayload);
      orderId = orderRef.id;
      await updateDoc(orderRef, { id: orderId }).catch(() => {});
    }
  } catch (firestoreError) {
    console.warn('Advertencia al registrar orden en Firestore:', firestoreError);
    if (!orderId) {
      orderId = `order_${Date.now()}`;
    }
  }

  const returnBaseUrl = (
    Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : process.env.EXPO_PUBLIC_APP_URL || 'https://noonapp.com.ar'
  ).replace(/\/$/, '');

  const backUrls = {
    success: `${returnBaseUrl}/pago-resultado?type=order&id=${orderId}&orderId=${orderId}&status=approved`,
    pending: `${returnBaseUrl}/pago-resultado?type=order&id=${orderId}&orderId=${orderId}&status=pending`,
    failure: `${returnBaseUrl}/pago-resultado?type=order&id=${orderId}&orderId=${orderId}&status=failure`,
  };

  let checkoutUrl: string | null = null;
  let preferenceId: string | null = null;

  // 2. Generar la preferencia en Mercado Pago EXCLUSIVAMENTE vía Cloud Function segura (validando context.auth.uid)
  try {
    const createPaymentPrefCall = httpsCallable<any, any>(functions, 'createPaymentPreference');
    const result = await createPaymentPrefCall({
      title: itemTitle || 'Compra Noon Market',
      price: cleanTotalAmount,
      orderSubtotal: cleanTotalAmount,
      marketplace_fee: calculatedMarketplaceFee,
      bookingId: orderId,
      orderId,
      sellerId: resolvedRootSellerId,
      type: 'order',
      clientEmail: resolvedEmail,
      country: resolvedCountryCode,
      countryCode: resolvedCountryCode,
      platform: Platform.OS,
      returnBaseUrl,
      redirectOrigin: returnBaseUrl,
      backUrls,
    });
    const data = result?.data as any;
    checkoutUrl = data?.initPoint || data?.preferenceUrl || null;
    preferenceId = data?.preferenceId || data?.prefId || null;
  } catch (cfErr) {
    console.warn('Error en Cloud Function createPaymentPreference:', cfErr);
  }

  if (!checkoutUrl && !preferenceId) {
    throw new Error('No se pudo generar la preferencia de pago en Mercado Pago. Verificá la vinculación de la cuenta.');
  }

  // Actualizar la orden con mpPreferenceId
  if (orderId && preferenceId) {
    try {
      await setDoc(
        doc(db, 'orders', orderId),
        { mpPreferenceId: preferenceId, updatedAt: serverTimestamp() },
        { merge: true }
      );
    } catch {}
  }

  return {
    type: 'success',
    orderId,
    checkoutUrl,
    initPoint: checkoutUrl,
    preferenceId,
    currencyId: resolvedCurrencyId,
  };
};

export interface PaymentPreferenceParams {
  bookingId: string;
  serviceId?: string;
  serviceTitle: string;
  depositAmount?: number;
  basePrice?: number;
  serviceTotalPrice?: number;
  clientId?: string;
  clientEmail?: string;
  clientName?: string;
  country?: string;
  countryCode?: string;
  currencyId?: string;
  professionalId?: string;
  sellerId?: string;
  sellerName?: string;
  proName?: string;
  duration?: number;
  appointmentDate?: Date | number | any;
  date?: string;
  time?: string;
  specialistName?: string;
  specialistSpecialty?: string;
  specialistPhoto?: string;
  isHomeService?: boolean;
  clientAddress?: string;
  clientAddressNotes?: string;
  clientNeighborhood?: string;
  homeDeliveryFee?: number;
}

/**
 * Unifica el flujo de reserva y pago de turnos (`bookings`) con la arquitectura de Noon Market (`orders`):
 * 1. Guarda el documento en `bookings/{bookingId}` con `status: 'PENDING_PAYMENT'`, `clientId: user.uid`,
 *    `professionalId`, `serviceTotalPrice`, `depositAmount` y `platformFee` (15% base, 8% pro, 5% integral).
 * 2. Genera la preferencia de Mercado Pago exclusivamente vía Cloud Function segura en producción,
 *    enviando `amount: depositAmount`, `marketplace_fee: platformFee`, `external_reference: bookingId`
 *    y `metadata: { type: 'booking', bookingId }`.
 */
export const processDepositPayment = async ({
  bookingId,
  serviceId = 'service_default',
  serviceTitle,
  depositAmount,
  basePrice,
  serviceTotalPrice: inputServiceTotalPrice,
  clientId,
  clientEmail,
  clientName,
  country = 'AR',
  countryCode: inputCountryCode,
  currencyId,
  professionalId = 'pro_default',
  sellerId,
  sellerName,
  proName,
  duration,
  appointmentDate,
  date,
  time,
  specialistName,
  specialistSpecialty,
  specialistPhoto,
  isHomeService = false,
  clientAddress = '',
  clientAddressNotes = '',
  clientNeighborhood = '',
  homeDeliveryFee = 0,
}: PaymentPreferenceParams) => {
  const resolvedClientId = String(clientId || auth.currentUser?.uid || '').trim();
  if (!resolvedClientId) {
    throw new Error('Debes iniciar sesión con tu cuenta para reservar un turno.');
  }

  // Resolver configuración por país y moneda dinámica
  const resolvedCountryCode = (inputCountryCode || country || 'AR').toUpperCase().trim();
  const config = getCountryPaymentConfig(resolvedCountryCode);
  const resolvedCurrencyId = currencyId || config.currencyId || MP_COUNTRY_CONFIG['AR'].currencyId;

  // 1. Leer el plan activo del profesional desde users/{sellerId} (nunca leer tokens privados en el cliente)
  const resolvedMerchantUid = String(sellerId || professionalId || 'pro_default').trim();
  let resolvedProPlanId = 'base';
  let resolvedProDisplayName = resolveSellerDisplayName(
    { sellerName, proName },
    undefined,
    'Profesional'
  );

  if (resolvedMerchantUid && resolvedMerchantUid !== 'pro_default' && resolvedMerchantUid !== '1') {
    try {
      const proSnap = await getDoc(doc(db, 'users', resolvedMerchantUid));
      if (proSnap.exists()) {
        const pData = proSnap.data();
        resolvedProDisplayName = getPublicDisplayName(pData, resolvedProDisplayName);
        resolvedProPlanId = normalizeUnifiedPlanId(pData);
      }
    } catch {}
  }

  const proPlanConfig = getProPlanConfig(resolvedProPlanId);

  // 2. Calcular serviceTotalPrice, depositAmount (monto cobrado online) y platformFee (15% base, 8% pro, 5% integral sobre el valor bruto del servicio)
  const serviceTotalPrice = Math.max(
    1,
    Number(inputServiceTotalPrice ?? basePrice ?? depositAmount ?? 12000)
  );
  const financials = calculateBookingFinancials(serviceTotalPrice, resolvedProPlanId);
  const resolvedDepositAmount = Math.max(1, Number(depositAmount || financials.depositHold));
  const platformFee = Math.round(serviceTotalPrice * proPlanConfig.commissionRate);
  const appliedMarketplaceFee = Math.min(
    platformFee,
    Math.max(0, Math.floor(resolvedDepositAmount * 0.9))
  );

  // 3. Guardar el documento en `bookings/{bookingId}` con esquema unificado
  await saveEscrowBookingToFirestore({
    bookingId,
    serviceId,
    serviceTitle,
    serviceTotalPrice,
    basePrice: serviceTotalPrice,
    depositAmount: resolvedDepositAmount,
    platformFee,
    proPlan: proPlanConfig.id,
    commissionRate: proPlanConfig.commissionRate,
    sellerId: resolvedMerchantUid,
    sellerName: resolvedProDisplayName,
    professionalId: resolvedMerchantUid,
    proName: resolvedProDisplayName,
    duration,
    clientId: resolvedClientId,
    clientName,
    appointmentDate: appointmentDate || undefined,
    date,
    time,
    specialistName,
    specialistSpecialty,
    specialistPhoto,
    serviceName: serviceTitle,
    country: resolvedCountryCode,
    countryCode: resolvedCountryCode,
    currency: resolvedCurrencyId,
    isHomeService,
    clientAddress,
    clientAddressNotes,
    clientNeighborhood,
    homeDeliveryFee,
  });

  // 4. Armar back_urls apuntando a `/pago-resultado` (HTTPS configurable por dominio web)
  const returnBaseUrl = (
    Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : process.env.EXPO_PUBLIC_APP_URL || 'https://noonapp.com.ar'
  ).replace(/\/$/, '');

  const backUrls = {
    success: `${returnBaseUrl}/pago-resultado?type=booking&id=${bookingId}&bookingId=${bookingId}&status=approved`,
    pending: `${returnBaseUrl}/pago-resultado?type=booking&id=${bookingId}&bookingId=${bookingId}&status=pending`,
    failure: `${returnBaseUrl}/pago-resultado?type=booking&id=${bookingId}&bookingId=${bookingId}&status=failure`,
  };

  const resolvedEmail =
    clientEmail ||
    auth.currentUser?.email ||
    'cliente@noonapp.com';

  const resolvedName = getPublicDisplayName(
    clientName || { displayName: auth.currentUser?.displayName },
    'Cliente Noon'
  );

  let checkoutUrl: string | null = null;
  let preferenceId: string | null = null;

  // 5. Generar la preferencia en Mercado Pago enviando amount: depositAmount, marketplace_fee: platformFee, external_reference: bookingId y metadata: { type: 'booking', bookingId }
  // Crear preferencia de turno EXCLUSIVAMENTE vía Cloud Function segura (con context.auth.uid y token en servidor)
  try {
    const createPaymentPrefCall = httpsCallable<any, any>(functions, 'createPaymentPreference');
    const result = await createPaymentPrefCall({
      title: serviceTitle ? `Seña: ${serviceTitle}` : 'Seña Reserva Noon',
      price: resolvedDepositAmount,
      amount: resolvedDepositAmount,
      serviceTotalPrice,
      marketplace_fee: appliedMarketplaceFee,
      bookingId,
      sellerId: resolvedMerchantUid,
      type: 'booking',
      metadata: {
        type: 'booking',
        bookingId: String(bookingId),
      },
      clientEmail: resolvedEmail,
      country: resolvedCountryCode,
      countryCode: resolvedCountryCode,
      platform: Platform.OS,
      returnBaseUrl,
      redirectOrigin: returnBaseUrl,
      backUrls,
    });
    const data = result?.data as any;
    checkoutUrl = data?.initPoint || data?.preferenceUrl || null;
    preferenceId = data?.preferenceId || data?.prefId || null;
  } catch (cfErr) {
    console.warn('Error en Cloud Function createPaymentPreference para turno:', cfErr);
  }

  if (!checkoutUrl && !preferenceId) {
    throw new Error('No se pudo generar la preferencia de pago en Mercado Pago.');
  }

  // Guardar mpPreferenceId en bookings/{bookingId}
  if (bookingId && preferenceId) {
    try {
      await setDoc(
        doc(db, 'bookings', bookingId),
        { mpPreferenceId: preferenceId, updatedAt: serverTimestamp() },
        { merge: true }
      );
    } catch {}
  }

  return {
    type: 'success',
    status: 'pending' as string | undefined,
    bookingId,
    checkoutUrl,
    url: checkoutUrl,
    initPoint: checkoutUrl,
    preferenceId,
    currencyId: resolvedCurrencyId,
    financials,
    serviceTotalPrice,
    depositAmount: resolvedDepositAmount,
    platformFee,
  };
};

/**
 * Liberación de Fondos por Check-in con QR (Requirement 3)
 */
export const releaseEscrowFundsByQR = async (qrPayloadString: string) => {
  let rawData = (qrPayloadString || '').trim();
  let bookingId = rawData;
  let qrCodeId = rawData;

  // 1. Normalizar el contenido escaneado (JSON o texto plano)
  if (rawData.startsWith('{') && rawData.endsWith('}')) {
    try {
      const parsed = JSON.parse(rawData);
      bookingId = parsed.bookingId || parsed.id || rawData;
      qrCodeId = parsed.qrCodeId || parsed.qrId || rawData;
    } catch (e) {
      console.warn('Error al parsear JSON del QR:', e);
    }
  }

  // Si viene con prefijo "QR_" removerlo para obtener el ID de documento
  if (bookingId && typeof bookingId === 'string' && bookingId.startsWith('QR_')) {
    bookingId = bookingId.replace('QR_', '');
  }

  const { collection, query, where, getDocs, getDoc, updateDoc, increment } = await import('firebase/firestore');

  let targetDoc: any = null;
  let bookingRef: any = null;

  // 2. Búsqueda resiliente en Firestore (bookings)
  // Intento 1: Buscar directamente por el ID del documento
  if (bookingId) {
    try {
      const docRef = doc(db, 'bookings', bookingId);
      const snap = await getDoc(docRef);
      if (snap.exists()) {
        targetDoc = { id: snap.id, ...snap.data() };
        bookingRef = docRef;
      }
    } catch (e) {
      console.warn('Intento 1 fallo al buscar por doc ID:', e);
    }
  }

  // Intento 2: Buscar por el campo qrCodeId con qrCodeId o rawData
  if (!targetDoc && qrCodeId) {
    try {
      const q = query(collection(db, 'bookings'), where('qrCodeId', '==', qrCodeId));
      const snapQuery = await getDocs(q);
      if (!snapQuery.empty) {
        const found = snapQuery.docs[0];
        targetDoc = { id: found.id, ...found.data() };
        bookingRef = found.ref;
      }
    } catch (e) {
      console.warn('Intento 2 fallo al buscar por qrCodeId:', e);
    }
  }

  // Intento 3: Buscar por el campo qrCodeId con "QR_" + bookingId
  if (!targetDoc && bookingId) {
    try {
      const qPrefixed = query(collection(db, 'bookings'), where('qrCodeId', '==', `QR_${bookingId}`));
      const snapPrefixed = await getDocs(qPrefixed);
      if (!snapPrefixed.empty) {
        const found = snapPrefixed.docs[0];
        targetDoc = { id: found.id, ...found.data() };
        bookingRef = found.ref;
      }
    } catch (e) {
      console.warn('Intento 3 fallo al buscar por QR_ + bookingId:', e);
    }
  }

  if (!targetDoc) {
    return {
      success: false,
      message: `No se encontró ninguna reserva para el código: ${rawData}`,
    };
  }

  // 3. Validaciones de Estado y Ejecución
  if (targetDoc.status === 'COMPLETED' || targetDoc.escrowStatus === 'RELEASED') {
    return {
      success: false,
      booking: targetDoc,
      message: `Este servicio ya fue canjeado con anterioridad (Reserva: ${targetDoc.id}).`,
    };
  }

  const isAptoStatus =
    targetDoc.status === 'CONFIRMED' ||
    targetDoc.status === 'RESERVED' ||
    targetDoc.status === 'PAID' ||
    targetDoc.status === 'RESCHEDULED';
  const isAptoEscrow = targetDoc.escrowStatus === 'HELD' || !targetDoc.escrowStatus;

  if (!isAptoStatus && !isAptoEscrow) {
    return {
      success: false,
      booking: targetDoc,
      message: `La reserva no se encuentra en estado apto para liberar custodia (Estado: ${targetDoc.status || 'Desconocido'}, Escrow: ${targetDoc.escrowStatus || 'Desconocido'}).`,
    };
  }

  const resolvedAmounts = resolveBookingAmounts(targetDoc);
  const basePrice = resolvedAmounts.totalAmount || 12000;
  const depositAmount = resolvedAmounts.depositAmount;
  const remainingBalance = resolvedAmounts.remainingAmount;
  const platformFee =
    typeof targetDoc.platformFee === 'number'
      ? targetDoc.platformFee
      : calculatePlatformFee({
          type: 'booking',
          plan: targetDoc.proPlan || 'free',
          serviceTotalPrice: basePrice,
          amountToCharge: depositAmount,
        });
  const proPayout = Math.max(0, basePrice - platformFee);

  // Actualizar documento de la reserva a COMPLETED, RELEASED y balanceCollected: true
  await updateDoc(bookingRef, {
    status: 'COMPLETED',
    escrowStatus: 'RELEASED',
    balanceCollected: true,
    serviceTotalPrice: basePrice,
    depositAmount,
    remainingBalance,
    remainingAmount: remainingBalance,
    platformFee,
    proPayout,
    completedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // Acreditar el ingreso neto completo en users/{sellerId}
  const proId = targetDoc.sellerId || targetDoc.professionalId || targetDoc.proId;
  if (proId) {
    const userRef = doc(db, 'users', proId);
    await updateDoc(userRef, {
      walletBalance: increment(proPayout),
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }

  return {
    success: true,
    bookingId: targetDoc.id,
    booking: {
      ...targetDoc,
      status: 'COMPLETED',
      balanceCollected: true,
      serviceTotalPrice: basePrice,
      depositAmount,
      remainingBalance,
      platformFee,
      proPayout,
    },
    serviceTotalPrice: basePrice,
    depositAmount,
    remainingBalance,
    platformFee,
    proPayout,
    message: `Seña online pagada: $${depositAmount.toLocaleString('es-AR')} • Saldo a cobrar en local: $${remainingBalance.toLocaleString('es-AR')}`,
    reminder:
      remainingBalance > 0
        ? `Saldo cobrado en local: $${remainingBalance.toLocaleString('es-AR')} • Ingreso neto total del servicio: $${proPayout.toLocaleString('es-AR')}`
        : `El cliente abonó el 100% online. Ingreso neto total del servicio: $${proPayout.toLocaleString('es-AR')}`,
  };
};

/**
 * Consulta una reserva por código QR antes de confirmarla como COMPLETED,
 * devolviendo depositAmount (seña online pagada), remainingBalance (saldo a cobrar en local),
 * serviceTotalPrice y platformFee.
 */
export const inspectBookingByQR = async (qrPayloadString: string) => {
  let rawData = (qrPayloadString || '').trim();
  let bookingId = rawData;
  let qrCodeId = rawData;

  if (rawData.startsWith('{') && rawData.endsWith('}')) {
    try {
      const parsed = JSON.parse(rawData);
      bookingId = parsed.bookingId || parsed.id || rawData;
      qrCodeId = parsed.qrCodeId || parsed.qrId || rawData;
    } catch {}
  }

  if (bookingId && typeof bookingId === 'string' && bookingId.startsWith('QR_')) {
    bookingId = bookingId.replace('QR_', '');
  }

  const { collection, query, where, getDocs, getDoc } = await import('firebase/firestore');

  let targetDoc: any = null;

  if (bookingId) {
    try {
      const snap = await getDoc(doc(db, 'bookings', bookingId));
      if (snap.exists()) {
        targetDoc = { id: snap.id, ...snap.data() };
      }
    } catch {}
  }

  if (!targetDoc && qrCodeId) {
    try {
      const q = query(collection(db, 'bookings'), where('qrCodeId', '==', qrCodeId));
      const snapQuery = await getDocs(q);
      if (!snapQuery.empty) {
        const found = snapQuery.docs[0];
        targetDoc = { id: found.id, ...found.data() };
      }
    } catch {}
  }

  if (!targetDoc && bookingId) {
    try {
      const qPrefixed = query(
        collection(db, 'bookings'),
        where('qrCodeId', '==', `QR_${bookingId}`)
      );
      const snapPrefixed = await getDocs(qPrefixed);
      if (!snapPrefixed.empty) {
        const found = snapPrefixed.docs[0];
        targetDoc = { id: found.id, ...found.data() };
      }
    } catch {}
  }

  if (!targetDoc) {
    return {
      success: false,
      message: `No se encontró ninguna reserva para el código: ${rawData}`,
    };
  }

  if (targetDoc.status === 'COMPLETED' || targetDoc.balanceCollected === true) {
    return {
      success: false,
      booking: targetDoc,
      message: `Este turno ya fue validado y completado anteriormente (Reserva: ${targetDoc.id}).`,
    };
  }

  const isAptoStatus =
    targetDoc.status === 'PAID' ||
    targetDoc.status === 'CONFIRMED' ||
    targetDoc.status === 'RESERVED' ||
    targetDoc.status === 'RESCHEDULED';

  if (!isAptoStatus) {
    return {
      success: false,
      booking: targetDoc,
      message: `La reserva no se encuentra en estado PAID / CONFIRMADO (Estado actual: ${targetDoc.status || 'Desconocido'}).`,
    };
  }

  const inspectedAmounts = resolveBookingAmounts(targetDoc);
  const serviceTotalPrice = inspectedAmounts.totalAmount || 12000;
  const depositAmount = inspectedAmounts.depositAmount;
  const remainingBalance = inspectedAmounts.remainingAmount;
  const platformFee =
    typeof targetDoc.platformFee === 'number'
      ? targetDoc.platformFee
      : calculatePlatformFee({
          type: 'booking',
          plan: targetDoc.proPlan || 'free',
          serviceTotalPrice,
          amountToCharge: depositAmount,
        });
  const proPayout = Math.max(0, serviceTotalPrice - platformFee);

  return {
    success: true,
    bookingId: targetDoc.id,
    booking: targetDoc,
    serviceTotalPrice,
    depositAmount,
    remainingBalance,
    platformFee,
    proPayout,
    message: `Seña online pagada: $${depositAmount.toLocaleString('es-AR')} • Saldo a cobrar en local: $${remainingBalance.toLocaleString('es-AR')}`,
  };
};

/**
 * Gestión de Inasistencia (No-Show empático - Requirement 4)
 */
export const settleNoShowBookingInFirestore = async (bookingId: string) => {
  const { getDoc, updateDoc, increment } = await import('firebase/firestore');

  const bookingRef = doc(db, 'bookings', bookingId);
  const snap = await getDoc(bookingRef);

  if (!snap.exists()) {
    return {
      success: false,
      message: `No se encontró la reserva con ID ${bookingId}.`
    };
  }

  const booking = snap.data();
  const basePrice = booking.basePrice || booking.totalAmount || 12000;
  const financials = calculateBookingFinancials(basePrice);

  const depositHold = booking.depositHold || financials.depositHold;
  const clientFee = booking.clientFee || financials.clientFee;
  const totalPaid = booking.totalPaid || financials.totalPaid;

  const reducedCommission = Math.round(depositHold * 0.10);
  const proCompensationNet = depositHold - reducedCommission;
  const refundAmountToClient = totalPaid - depositHold - clientFee;

  // Actualizar la reserva
  await updateDoc(bookingRef, {
    status: 'NO_SHOW',
    escrowStatus: 'NO_SHOW_SETTLED',
    proCompensationNet,
    refundAmountToClient,
    settledAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // Sumar proCompensationNet al walletBalance del vendedor en users/{sellerId}
  const proId = booking.sellerId || booking.professionalId || booking.proId;
  if (proId) {
    const userRef = doc(db, 'users', proId);
    await updateDoc(userRef, {
      walletBalance: increment(proCompensationNet),
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }

  return {
    success: true,
    bookingId,
    proCompensationNet,
    refundAmountToClient,
    reducedCommission,
    depositHold,
    message: `Inasistencia registrada con éxito. Compensación neta acreditada: $${proCompensationNet.toLocaleString('es-AR')}. Remanente a reembolsar al cliente: $${refundAmountToClient.toLocaleString('es-AR')}.`
  };
};

export interface ProcessMercadoPagoRefundParams {
  type: 'booking' | 'order';
  recordId: string;
  amount?: number;
  reason: string;
}

export interface ProcessMercadoPagoRefundResult {
  success: boolean;
  type: 'booking' | 'order';
  recordId: string;
  refundId: string;
  refundedAmount: number;
  refundReason: string;
  status: 'REFUNDED';
  message: string;
}

/**
 * Calcula las horas restantes hasta la fecha/hora de un turno en `bookings/{recordId}`
 */
export const computeHoursUntilBookingRecord = (bookingData: Record<string, any>): number => {
  const nowMs = Date.now();

  if (bookingData?.scheduledAt) {
    const scheduledMs = new Date(bookingData.scheduledAt).getTime();
    if (!Number.isNaN(scheduledMs)) {
      return (scheduledMs - nowMs) / (1000 * 60 * 60);
    }
  }

  const parsedLocal = parseBookingDateToLocalDate(
    bookingData?.date,
    bookingData?.appointmentDate,
    bookingData?.time,
    bookingData?.createdAt
  );
  if (parsedLocal) {
    return (parsedLocal.getTime() - nowMs) / (1000 * 60 * 60);
  }

  const createdField = bookingData?.createdAt;
  const createdMs =
    typeof createdField?.toMillis === 'function'
      ? createdField.toMillis()
      : typeof createdField?.seconds === 'number'
        ? createdField.seconds * 1000
        : typeof createdField === 'string'
          ? new Date(createdField).getTime() || nowMs
          : nowMs;

  return (createdMs + 48 * 3600 * 1000 - nowMs) / (1000 * 60 * 60);
};

/**
 * Procesa el reembolso integrado de un turno (`booking`) o una orden de compra (`order`)
 * invocando la Cloud Function `processMercadoPagoRefund` (POST /v1/payments/{mpPaymentId}/refunds)
 * y actualizando Firestore + notificaciones en tiempo real para ambas partes.
 */
export const processMercadoPagoRefund = async (
  params: ProcessMercadoPagoRefundParams
): Promise<ProcessMercadoPagoRefundResult> => {
  const { type, recordId, amount, reason } = params;
  const cleanRecordId = String(recordId || '').trim();
  const cleanReason = String(reason || 'Cancelación con reembolso en Noon').trim();
  const callerUid = String(auth.currentUser?.uid || '').trim();

  if (!cleanRecordId) {
    throw new Error('Se requiere el identificador del turno u orden para procesar el reembolso.');
  }

  if (!callerUid) {
    throw new Error('Debes iniciar sesión para procesar un reembolso seguro.');
  }

  // Invocar EXCLUSIVAMENTE la Cloud Function segura `processMercadoPagoRefund` (nunca exponer tokens ni llamar a api.mercadopago.com desde el frontend)
  // En Noon Market (type === 'order') SIEMPRE se reembolsa el 100% del monto total pagado (nunca parcial).
  const effectiveRequestedAmount = type === 'order' ? undefined : amount;
  try {
    const callable = httpsCallable<any, ProcessMercadoPagoRefundResult>(
      functions,
      'processMercadoPagoRefund'
    );
    const res = await callable({
      type,
      recordId: cleanRecordId,
      amount: effectiveRequestedAmount,
      reason: cleanReason,
    });
    if (res?.data?.success) {
      return res.data;
    }
    throw new Error('El servidor de pagos no confirmó el reembolso.');
  } catch (cfError: any) {
    const msg =
      cfError?.message ||
      'No se pudo procesar el reembolso seguro en Mercado Pago. Verificá tu conexión e intentá nuevamente.';
    throw new Error(msg);
  }
};
