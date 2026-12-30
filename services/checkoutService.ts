import { Alert, Platform } from 'react-native';
import { httpsCallable } from 'firebase/functions';
import {
  collection,
  addDoc,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  Timestamp,
  serverTimestamp,
} from 'firebase/firestore';
import { auth, db, functions } from '../config/firebase';
import {
  MP_COUNTRY_CONFIG,
  getCountryPaymentConfig,
} from '../config/mercadopago';
import {
  getProPlanConfig,
  getMarketPlanConfig,
  normalizeUnifiedPlanId,
  UnifiedPlanId,
} from '../constants/plans';
import { getPublicDisplayName, cleanServiceTitle } from '../utils/privacy';
import {
  BASE_DEPOSIT_PERCENTAGE,
  buildAppointmentTimestamp,
  parseBookingDateToLocalDate,
  resolveSellerDisplayName,
  toLocalISODateString,
} from '../utils/bookingUtils';

export const FRIENDLY_MP_UNCONFIGURED_ALERT =
  'El comercio aún está configurando su cuenta de Mercado Pago';

export type UnifiedCheckoutType = 'booking' | 'order';
export type { UnifiedPlanId };

export interface CalculatePlatformFeeParams {
  type: UnifiedCheckoutType;
  plan?: string | null;
  serviceTotalPrice?: number;
  orderSubtotal?: number;
  amountToCharge: number;
}

/**
 * Función pura que calcula la comisión variable unificada (platformFee) según el plan activo
 * (mismas tasas para Servicios y Noon Market):
 * - base (Plan Base): 15% (0.15)
 * - pro (Plan Pro): 8% (0.08)
 * - integral (Plan Integral — Estudio + Tienda Oficial Pro): 5% (0.05)
 *
 * En Servicios se aplica sobre el valor bruto del servicio (`serviceTotalPrice`), deducida
 * prioritariamente de la seña online (`amountToCharge`), con tope estricto del 90% de `amountToCharge`
 * para que Mercado Pago jamás rechace una preferencia.
 */
export const calculatePlatformFee = ({
  type,
  plan,
  serviceTotalPrice = 0,
  orderSubtotal = 0,
  amountToCharge,
}: CalculatePlatformFeeParams): number => {
  const normalizedPlan = normalizeUnifiedPlanId(plan);
  const safeAmountToCharge = Math.max(0, Number(amountToCharge) || 0);

  const rate =
    normalizedPlan === 'integral'
      ? 0.05
      : normalizedPlan === 'pro'
        ? 0.08
        : 0.15;

  const baseForFee =
    type === 'order'
      ? Math.max(0, Number(orderSubtotal) || safeAmountToCharge)
      : Math.max(0, Number(serviceTotalPrice) || safeAmountToCharge);

  const rawFee = Math.max(0, Math.round(baseForFee * rate));
  const maxAllowedFee = Math.max(0, Math.floor(safeAmountToCharge * 0.9));
  return Math.min(rawFee, maxAllowedFee);
};

/**
 * Elimina recursivamente cualquier campo `undefined` antes de guardar en Firestore
 * para evitar errores de escritura (`Unsupported field value: undefined`),
 * preservando instancias especiales de Firestore (`FieldValue`, `Timestamp`, `Date`).
 */
export function sanitizeFirestoreData<T>(input: T): T {
  if (input === null || input === undefined) {
    return input;
  }

  if (Array.isArray(input)) {
    return input
      .filter((item) => item !== undefined)
      .map((item) => sanitizeFirestoreData(item)) as unknown as T;
  }

  if (typeof input === 'object') {
    // Preservar instancias de Date, Timestamp de Firestore y FieldValue (serverTimestamp, increment, etc.)
    const proto = Object.getPrototypeOf(input);
    if (
      input instanceof Date ||
      input instanceof Timestamp ||
      (proto && proto !== Object.prototype)
    ) {
      return input;
    }

    const cleaned: Record<string, any> = {};
    for (const [key, value] of Object.entries(input as Record<string, any>)) {
      if (value !== undefined) {
        cleaned[key] = sanitizeFirestoreData(value);
      }
    }
    return cleaned as T;
  }

  return input;
}

export const showFriendlyMerchantMpAlert = (customMessage?: string) => {
  const msg = customMessage || FRIENDLY_MP_UNCONFIGURED_ALERT;
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.alert(msg);
  } else {
    Alert.alert('Mercado Pago en configuración', msg);
  }
};

export interface UnifiedOrderItemPayload {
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

export interface InitiateUnifiedPaymentPayload {
  type: UnifiedCheckoutType;
  recordId?: string;
  userId?: string;
  merchantId: string;
  merchantName?: string;
  buyerOrClientName?: string;
  buyerOrClientEmail?: string;
  buyerOrClientPhone?: string;
  title: string;
  amountToCharge: number;
  depositAmount?: number;
  serviceTotalPrice?: number;
  orderSubtotal?: number;
  serviceId?: string;
  serviceTitle?: string;
  duration?: number;
  sellerId?: string;
  sellerName?: string;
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
  items?: UnifiedOrderItemPayload[];
  countryCode?: string;
  currencyId?: string;
  allowTestTokenFallback?: boolean;
}

export interface InitiateUnifiedPaymentResult {
  success: boolean;
  type: 'success' | 'unconfigured_mp' | 'error';
  status?: string;
  recordId: string;
  bookingId?: string;
  orderId?: string;
  checkoutUrl: string | null;
  url: string | null;
  initPoint: string | null;
  preferenceId: string | null;
  currencyId: string;
  amountToCharge: number;
  platformFee: number;
  serviceTotalPrice: number;
  depositAmount: number;
  remainingBalance: number;
  errorMessage?: string;
}

/**
 * Servicio Centralizado de Checkout para toda la aplicación Noon:
 * Maneja tanto compras de Noon Market (`orders`) como reservas de Servicios (`bookings`)
 * bajo una misma arquitectura blindada.
 */
export const initiateUnifiedPayment = async (
  payload: InitiateUnifiedPaymentPayload
): Promise<InitiateUnifiedPaymentResult> => {
  const {
    type,
    recordId: inputRecordId,
    userId: inputUserId,
    merchantId: rawMerchantId,
    merchantName: rawMerchantName,
    buyerOrClientName,
    buyerOrClientEmail,
    buyerOrClientPhone,
    title,
    amountToCharge: rawAmountToCharge,
    serviceTotalPrice: rawServiceTotalPrice,
    orderSubtotal: rawOrderSubtotal,
    serviceId = 'service_default',
    serviceTitle: inputServiceTitle,
    duration: inputDuration,
    sellerId: inputSellerId,
    sellerName: inputSellerName,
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
    items = [],
    countryCode: inputCountryCode,
    currencyId: inputCurrencyId,
    allowTestTokenFallback = true,
  } = payload;

  // 1. Guard Clauses: Verificar user.uid y calcular depositAmount / serviceTotalPrice / remainingBalance
  const callerUid = String(inputUserId || auth.currentUser?.uid || '').trim();
  if (!callerUid) {
    throw new Error('Debes iniciar sesión con tu cuenta para continuar al pago.');
  }

  // Para turnos (`booking`), amountToCharge enviado a Mercado Pago es únicamente el valor de la seña (`depositAmount`),
  // mientras que `serviceTotalPrice` es el valor total del servicio y `remainingBalance = serviceTotalPrice - depositAmount`.
  const resolvedServiceTotalPrice =
    type === 'booking'
      ? Math.max(
          1,
          Math.round(Number(rawServiceTotalPrice ?? rawAmountToCharge) || 0)
        )
      : Math.max(1, Math.round(Number(rawAmountToCharge) || 0));

  const resolvedDepositAmount =
    type === 'booking'
      ? Math.max(
          1,
          Math.min(
            resolvedServiceTotalPrice,
            Math.round(
              Number(payload.depositAmount ?? rawAmountToCharge) ||
                Math.round(
                  (resolvedServiceTotalPrice * BASE_DEPOSIT_PERCENTAGE) / 100
                )
            )
          )
        )
      : resolvedServiceTotalPrice;

  const amountToCharge =
    type === 'booking'
      ? resolvedDepositAmount
      : Math.round(Number(rawAmountToCharge) || 0);

  const remainingBalance =
    type === 'booking'
      ? Math.max(0, resolvedServiceTotalPrice - resolvedDepositAmount)
      : 0;

  if (amountToCharge <= 0) {
    throw new Error('El monto a abonar debe ser mayor a $0 ARS.');
  }

  let merchantId = String(
    inputSellerId || rawMerchantId || (type === 'order' ? 'v1' : '')
  ).trim();
  const resolvedCountryCode = String(inputCountryCode || 'AR').toUpperCase().trim();
  const countryConfig = getCountryPaymentConfig(resolvedCountryCode);
  const resolvedCurrencyId =
    inputCurrencyId || countryConfig.currencyId || MP_COUNTRY_CONFIG['AR'].currencyId;

  // Si es reserva de servicio y el merchantId llegó vacío o genérico, intentar recuperarlo del documento services/{serviceId}
  let loadedServiceDoc: Record<string, any> | null = null;
  if (type === 'booking' && serviceId && serviceId !== 'service_default') {
    try {
      const srvSnap = await getDoc(doc(db, 'services', String(serviceId)));
      if (srvSnap.exists()) {
        loadedServiceDoc = srvSnap.data() || null;
        if (
          !merchantId ||
          merchantId === 'pro_default' ||
          merchantId === '1'
        ) {
          const fromServiceUid = String(
            loadedServiceDoc?.sellerId ||
              loadedServiceDoc?.professionalId ||
              loadedServiceDoc?.proId ||
              loadedServiceDoc?.vendorId ||
              loadedServiceDoc?.ownerId ||
              ''
          ).trim();
          if (fromServiceUid) {
            merchantId = fromServiceUid;
          }
        }
      }
    } catch {}
  }

  if (!merchantId) {
    merchantId = type === 'order' ? 'v1' : 'pro_default';
  }

  // 2. Si es compra de Noon Market (`order`), validar stock disponible de los productos
  if (type === 'order' && Array.isArray(items) && items.length > 0) {
    for (const item of items) {
      const pid = item.productId || item.id || item.product?.id;
      const reqQty = Number(item.quantity) || 1;
      if (pid && pid !== 'prod_cart') {
        try {
          const prodSnap = await getDoc(doc(db, 'products', String(pid)));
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
        } catch (stockErr: any) {
          if (
            stockErr?.message?.includes('Stock insuficiente') ||
            stockErr?.message?.includes('ya no se encuentra activo')
          ) {
            throw stockErr;
          }
        }
      }
    }
  }

  // 3. Leer perfil del comercio (Vendedor) en users/{merchantId}
  let merchantPublicName = resolveSellerDisplayName(
    {
      sellerName: inputSellerName || rawMerchantName || loadedServiceDoc?.sellerName,
      businessName: loadedServiceDoc?.businessName,
      nick: loadedServiceDoc?.nick,
      nickname: loadedServiceDoc?.nickname,
      salonName: loadedServiceDoc?.salonName,
      proName: loadedServiceDoc?.proName,
      professionalName: loadedServiceDoc?.professionalName,
      professional: loadedServiceDoc?.professional,
    },
    undefined,
    type === 'order' ? 'Tienda Oficial Noon' : 'Profesional'
  );
  let merchantPickupAddress = 'Punto de retiro a coordinar con el vendedor';
  let merchantPhone = '';
  let merchantMpConnected = false;
  let resolvedPlanId: UnifiedPlanId = 'base';

  if (merchantId && merchantId !== 'pro_default' && merchantId !== '1') {
    try {
      const merchantSnap = await getDoc(doc(db, 'users', merchantId));
      if (merchantSnap.exists()) {
        const mData = merchantSnap.data();
        merchantPublicName = getPublicDisplayName(mData, merchantPublicName);
        merchantPickupAddress =
          mData?.pickupAddress ||
          mData?.fiscalSettings?.address ||
          (typeof mData?.address === 'string' ? mData.address : '') ||
          merchantPickupAddress;
        merchantPhone = mData?.phone || mData?.whatsapp || mData?.sellerPhone || '';
        merchantMpConnected = Boolean(mData?.mpConnected === true);
        resolvedPlanId = normalizeUnifiedPlanId(mData);
      }
    } catch (err: any) {
      console.warn('[CheckoutService:readMerchant]', err?.code || err);
    }
  }

  // Si el comercio aún no vinculó su cuenta MP y no se permite fallback en backend, mostrar aviso amigable
  if (!merchantMpConnected && !allowTestTokenFallback) {
    showFriendlyMerchantMpAlert(FRIENDLY_MP_UNCONFIGURED_ALERT);
    return {
      success: false,
      type: 'unconfigured_mp',
      status: 'unconfigured_mp',
      recordId: inputRecordId || '',
      checkoutUrl: null,
      url: null,
      initPoint: null,
      preferenceId: null,
      currencyId: resolvedCurrencyId,
      amountToCharge,
      platformFee: 0,
      serviceTotalPrice: resolvedServiceTotalPrice,
      depositAmount: resolvedDepositAmount,
      remainingBalance,
      errorMessage: FRIENDLY_MP_UNCONFIGURED_ALERT,
    };
  }

  // 4. Resolver datos públicos del cliente/comprador
  let clientPublicName = getPublicDisplayName(
    buyerOrClientName || { displayName: auth.currentUser?.displayName },
    'Cliente Noon'
  );
  let clientPhone = buyerOrClientPhone || auth.currentUser?.phoneNumber || '';
  const clientEmail =
    buyerOrClientEmail || auth.currentUser?.email || 'cliente@noonapp.com';

  try {
    const clientSnap = await getDoc(doc(db, 'users', callerUid));
    if (clientSnap.exists()) {
      const cData = clientSnap.data();
      clientPublicName = getPublicDisplayName(cData, clientPublicName);
      if (!clientPhone) {
        clientPhone = cData?.phone || cData?.whatsapp || cData?.buyerPhone || '';
      }
    }
  } catch {}

  // 5. Calcular platformFee sobre el valor bruto (15% base, 8% pro, 5% integral) deducida prioritariamente de la seña online
  const serviceTotalPrice = resolvedServiceTotalPrice;
  const orderSubtotal = Math.max(
    amountToCharge,
    Number(rawOrderSubtotal) || amountToCharge
  );

  const platformFee = calculatePlatformFee({
    type,
    plan: resolvedPlanId,
    serviceTotalPrice,
    orderSubtotal,
    amountToCharge,
  });

  // 6. Persistir documento saneado (`sanitizeFirestoreData`) en `orders` o `bookings`
  let recordId = String(inputRecordId || '').trim();

  if (type === 'order') {
    const marketPlanCfg = getMarketPlanConfig(resolvedPlanId);
    const normalizedItems =
      items.length > 0
        ? items.map((it) => {
            const unitPrice = Number(it.price ?? it.product?.price ?? 0) || 0;
            const qty = Math.max(1, Number(it.quantity) || 1);
            return {
              productId: String(it.productId || it.id || it.product?.id || 'prod_cart'),
              id: String(it.productId || it.id || it.product?.id || 'prod_cart'),
              title: String(
                it.title || it.name || it.product?.title || it.product?.name || 'Producto Noon Market'
              ),
              name: String(
                it.title || it.name || it.product?.title || it.product?.name || 'Producto Noon Market'
              ),
              quantity: qty,
              price: unitPrice,
              subtotal: unitPrice * qty,
              image: String(it.image || it.product?.image || ''),
              sellerId: String(it.sellerId || merchantId),
              sellerName: String(it.sellerName || merchantPublicName),
            };
          })
        : [
            {
              productId: 'prod_cart',
              id: 'prod_cart',
              title: title || 'Compra Noon Market',
              name: title || 'Compra Noon Market',
              price: amountToCharge,
              quantity: 1,
              subtotal: amountToCharge,
              image: '',
              sellerId: merchantId,
              sellerName: merchantPublicName,
            },
          ];

    const rawOrderDoc = sanitizeFirestoreData({
      buyerId: callerUid,
      clientId: callerUid,
      buyerName: clientPublicName,
      buyerPhone: clientPhone,
      buyerEmail: clientEmail,
      sellerId: merchantId,
      professionalId: merchantId,
      sellerName: merchantPublicName,
      sellerPhone: merchantPhone,
      storeName: merchantPublicName,
      pickupAddress: merchantPickupAddress,
      status: 'PENDING',
      type: 'product',
      isReviewed: false,
      stockDeducted: false,
      itemTitle: title || 'Compra Noon Market',
      items: normalizedItems,
      totalAmount: amountToCharge,
      orderSubtotal,
      marketPlan: marketPlanCfg.id,
      commissionRate: marketPlanCfg.commissionRate,
      platformFee,
      marketplaceFee: platformFee,
      netAmount: Math.max(0, amountToCharge - platformFee),
      shippingCode: '',
      shippingCarrier: '',
      carrier: '',
      trackingCode: '',
      countryCode: resolvedCountryCode,
      currencyId: resolvedCurrencyId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (recordId) {
      await setDoc(
        doc(db, 'orders', recordId),
        sanitizeFirestoreData({ id: recordId, ...rawOrderDoc }),
        { merge: true }
      );
    } else {
      const orderRef = await addDoc(collection(db, 'orders'), rawOrderDoc);
      recordId = orderRef.id;
      await updateDoc(orderRef, { id: recordId }).catch(() => {});
    }
  } else {
    // type === 'booking'
    if (!recordId) {
      recordId = `booking_${Date.now()}`;
    }
    const proPlanCfg = getProPlanConfig(resolvedPlanId);
    const cleanedServiceTitle = cleanServiceTitle(
      inputServiceTitle || title || loadedServiceDoc?.title || loadedServiceDoc?.name,
      'Servicio Noon'
    );
    const remainingAmount = remainingBalance;
    const resolvedDuration = Math.max(
      15,
      Math.round(
        Number(inputDuration ?? loadedServiceDoc?.duration ?? 60) || 60
      )
    );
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

    const rawBookingDoc = sanitizeFirestoreData({
      id: recordId,
      type: 'booking',
      services: [
        {
          id: serviceId,
          title: cleanedServiceTitle,
          price: serviceTotalPrice,
          duration: resolvedDuration,
        },
      ],
      duration: resolvedDuration,
      totalDuration: resolvedDuration,
      serviceTotalPrice,
      basePrice: serviceTotalPrice,
      totalAmount: serviceTotalPrice,
      clientFee: 0,
      totalPaid: resolvedDepositAmount,
      depositAmount: resolvedDepositAmount,
      depositHold: resolvedDepositAmount,
      remainingBalance,
      remainingAmount,
      balanceCollected: false,
      platformFee,
      proFee: platformFee,
      proPayout: Math.max(0, serviceTotalPrice - platformFee),
      proPlan: proPlanCfg.id,
      commissionRate: proPlanCfg.commissionRate,
      escrowStatus: 'HELD',
      status: 'PENDING_PAYMENT',
      rescheduleCount: 0,
      appointmentDate: apptTimestamp,
      date: resolvedDateIso,
      time: resolvedTime,
      specialistName: specialistName || merchantPublicName,
      specialistSpecialty: specialistSpecialty || 'Especialista',
      specialistPhoto: specialistPhoto || '',
      clientId: callerUid,
      buyerId: callerUid,
      clientName: clientPublicName,
      sellerId: merchantId,
      sellerName: merchantPublicName,
      professionalId: merchantId,
      proId: merchantId,
      providerId: merchantId,
      proName: merchantPublicName,
      professionalName: merchantPublicName,
      serviceId,
      serviceTitle: cleanedServiceTitle,
      serviceName: cleanedServiceTitle,
      isHomeService: Boolean(isHomeService),
      clientAddress: (clientAddress || '').trim(),
      clientAddressNotes: (clientAddressNotes || '').trim(),
      clientNeighborhood: (clientNeighborhood || '').trim(),
      homeDeliveryFee: Number(homeDeliveryFee) || 0,
      country: resolvedCountryCode,
      countryCode: resolvedCountryCode,
      currency: resolvedCurrencyId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await setDoc(doc(db, 'bookings', recordId), rawBookingDoc, { merge: true });
  }

  // 7. Construir URLs de retorno (`/pago-resultado`) y payload de Preferencia de Mercado Pago
  const returnBaseUrl = (
    Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : process.env.EXPO_PUBLIC_APP_URL || 'https://noonapp.com.ar'
  ).replace(/\/$/, '');

  const backUrls =
    type === 'order'
      ? {
          success: `${returnBaseUrl}/pago-resultado?type=order&id=${recordId}&orderId=${recordId}&status=approved`,
          pending: `${returnBaseUrl}/pago-resultado?type=order&id=${recordId}&orderId=${recordId}&status=pending`,
          failure: `${returnBaseUrl}/pago-resultado?type=order&id=${recordId}&orderId=${recordId}&status=failure`,
        }
      : {
          success: `${returnBaseUrl}/pago-resultado?type=booking&id=${recordId}&bookingId=${recordId}&status=approved`,
          pending: `${returnBaseUrl}/pago-resultado?type=booking&id=${recordId}&bookingId=${recordId}&status=pending`,
          failure: `${returnBaseUrl}/pago-resultado?type=booking&id=${recordId}&bookingId=${recordId}&status=failure`,
        };

  const preferenceItems =
    type === 'order' && Array.isArray(items) && items.length > 0
      ? items.map((it, idx) => ({
          id: String(it.productId || it.id || `${recordId}_${idx}`),
          title: String(it.title || it.name || title || 'Producto Noon Market'),
          quantity: Math.max(1, Number(it.quantity) || 1),
          unit_price: Math.max(1, Number(it.price) || amountToCharge),
          currency_id: resolvedCurrencyId,
        }))
      : [
          {
            id: String(recordId),
            title:
              type === 'booking'
                ? `Seña: ${cleanServiceTitle(title, 'Servicio Noon')}`
                : title || 'Compra Noon Market',
            quantity: 1,
            unit_price: amountToCharge,
            currency_id: resolvedCurrencyId,
          },
        ];

  const preferencePayload: Record<string, any> = {
    items: preferenceItems,
    payer: {
      name: clientPublicName,
      email: clientEmail,
    },
    back_urls: backUrls,
    auto_return: 'approved',
    external_reference: String(recordId),
    metadata: {
      type,
      ...(type === 'booking' ? { bookingId: recordId } : { orderId: recordId }),
      recordId,
      merchantId,
      clientId: callerUid,
      platformFee,
    },
    ...(platformFee > 0 ? { marketplace_fee: platformFee } : {}),
    notification_url:
      'https://southamerica-east1-glow-77ada.cloudfunctions.net/mercadoPagoWebhook',
  };

  let checkoutUrl: string | null = null;
  let preferenceId: string | null = null;

  // 8. Crear preferencia EXCLUSIVAMENTE vía Cloud Function segura (nunca con Access Token ni llamadas directas desde el cliente)
  try {
    const createPaymentPrefCall = httpsCallable<any, any>(
      functions,
      'createPaymentPreference'
    );
    const cfResult = await createPaymentPrefCall({
      title:
        type === 'booking'
          ? `Seña: ${cleanServiceTitle(title, 'Servicio Noon')}`
          : title || 'Compra Noon Market',
      price: amountToCharge,
      serviceTotalPrice: type === 'booking' ? serviceTotalPrice : undefined,
      orderSubtotal: type === 'order' ? orderSubtotal : undefined,
      marketplace_fee: platformFee,
      bookingId: recordId,
      orderId: recordId,
      sellerId: merchantId,
      type,
      items: preferenceItems,
      clientEmail,
      country: resolvedCountryCode,
      countryCode: resolvedCountryCode,
      platform: Platform.OS,
      returnBaseUrl,
      redirectOrigin: returnBaseUrl,
      backUrls,
    });
    const data = cfResult?.data as any;
    checkoutUrl = data?.initPoint || data?.preferenceUrl || null;
    preferenceId = data?.preferenceId || data?.prefId || null;
  } catch (cfErr) {
    console.warn('[CheckoutService:createPaymentPreferenceCF]', cfErr);
  }

  if (!checkoutUrl && !preferenceId) {
    showFriendlyMerchantMpAlert(FRIENDLY_MP_UNCONFIGURED_ALERT);
    return {
      success: false,
      type: 'unconfigured_mp',
      status: 'unconfigured_mp',
      recordId,
      ...(type === 'booking' ? { bookingId: recordId } : { orderId: recordId }),
      checkoutUrl: null,
      url: null,
      initPoint: null,
      preferenceId: null,
      currencyId: resolvedCurrencyId,
      amountToCharge,
      platformFee,
      serviceTotalPrice,
      depositAmount: resolvedDepositAmount,
      remainingBalance,
      errorMessage: FRIENDLY_MP_UNCONFIGURED_ALERT,
    };
  }

  // Guardar mpPreferenceId en el documento creado
  if (recordId && preferenceId) {
    const targetCollection = type === 'order' ? 'orders' : 'bookings';
    await setDoc(
      doc(db, targetCollection, recordId),
      { mpPreferenceId: preferenceId, updatedAt: serverTimestamp() },
      { merge: true }
    ).catch(() => {});
  }

  return {
    success: true,
    type: 'success',
    status: 'pending',
    recordId,
    ...(type === 'booking' ? { bookingId: recordId } : { orderId: recordId }),
    checkoutUrl,
    url: checkoutUrl,
    initPoint: checkoutUrl,
    preferenceId,
    currencyId: resolvedCurrencyId,
    amountToCharge,
    platformFee,
    serviceTotalPrice,
    depositAmount: resolvedDepositAmount,
    remainingBalance,
  };
};

export interface VerifyPaymentReturnParams {
  type: UnifiedCheckoutType;
  recordId: string;
}

export interface VerifyPaymentReturnResult {
  isPaid: boolean;
  awaitingWebhook?: boolean;
  failed?: boolean;
  status: string;
  paymentId: string | null;
  recordId: string;
  data?: Record<string, any> | null;
}

const isRecordAlreadyPaidStatus = (status?: string | null): boolean => {
  const st = String(status || '').toUpperCase().trim();
  return (
    st === 'PAID' ||
    st === 'CONFIRMED' ||
    st === 'RESERVED' ||
    st === 'SHIPPED' ||
    st === 'DELIVERED' ||
    st === 'COMPLETED' ||
    st === 'APPROVED'
  );
};

/**
 * Verifica inmediatamente el estado de un turno (`bookings/{recordId}`) u orden (`orders/{recordId}`)
 * al regresar del navegador (WebBrowser.openBrowserAsync / AppState / window.focus).
 * Si sigue en 'PENDING_PAYMENT' o 'PENDING', invoca la Cloud Function `verifyPaymentByExternalReference`
 * (y fallback directo a la API de Mercado Pago) para sincronizar el pago por external_reference.
 */
export const verifyPaymentStatusByExternalReference = async ({
  type,
  recordId,
}: VerifyPaymentReturnParams): Promise<VerifyPaymentReturnResult> => {
  const cleanId = String(recordId || '').trim();
  if (!cleanId) {
    return {
      isPaid: false,
      status: 'PENDING_PAYMENT',
      paymentId: null,
      recordId: '',
      data: null,
    };
  }

  const targetCollection = type === 'order' ? 'orders' : 'bookings';
  const recordRef = doc(db, targetCollection, cleanId);

  try {
    // 1. Verificar estado actual en Firestore
    const initialSnap = await getDoc(recordRef);
    if (initialSnap.exists()) {
      const initialData = initialSnap.data() || {};
      if (isRecordAlreadyPaidStatus(initialData.status)) {
        return {
          isPaid: true,
          status: String(initialData.status || 'PAID').toUpperCase(),
          paymentId: String(
            initialData.mpPaymentId || initialData.paymentId || ''
          ) || null,
          recordId: cleanId,
          data: { id: initialSnap.id, ...initialData },
        };
      }

      // 2. Si sigue en 'PENDING_PAYMENT' o 'PENDING', invocar Cloud Function verifyPaymentByExternalReference
      try {
        const verifyCall = httpsCallable<any, any>(
          functions,
          'verifyPaymentByExternalReference'
        );
        const cfRes = await verifyCall({
          type,
          recordId: cleanId,
          externalReference: cleanId,
        });
        const cfData = cfRes?.data as any;
        if (cfData?.failed || String(cfData?.status || '').toUpperCase() === 'PAYMENT_FAILED') {
          return {
            isPaid: false,
            failed: true,
            status: 'PAYMENT_FAILED',
            paymentId: null,
            recordId: cleanId,
            data: initialData ? { id: cleanId, ...initialData, status: 'PAYMENT_FAILED' } : null,
          };
        }
        if (cfData?.awaitingWebhook) {
          // Re-consultar Firestore brevemente por si el webhook acaba de completar
          const refreshedSnap = await getDoc(recordRef).catch(() => null);
          const refreshedData = refreshedSnap?.exists() ? refreshedSnap.data() : initialData;
          if (refreshedData && isRecordAlreadyPaidStatus(refreshedData.status)) {
            return {
              isPaid: true,
              status: String(refreshedData.status || 'CONFIRMED').toUpperCase(),
              paymentId: String(
                cfData?.paymentId || refreshedData?.mpPaymentId || refreshedData?.paymentId || ''
              ) || null,
              recordId: cleanId,
              data: { id: cleanId, ...refreshedData },
            };
          }
          return {
            isPaid: false,
            awaitingWebhook: true,
            status: String(refreshedData?.status || 'PENDING_PAYMENT').toUpperCase(),
            paymentId: cfData?.paymentId ? String(cfData.paymentId) : null,
            recordId: cleanId,
            data: refreshedData ? { id: cleanId, ...refreshedData } : null,
          };
        }
        if (cfData?.isPaid || isRecordAlreadyPaidStatus(cfData?.status)) {
          const refreshedSnap = await getDoc(recordRef).catch(() => null);
          const refreshedData = refreshedSnap?.exists()
            ? refreshedSnap.data()
            : initialData;
          return {
            isPaid: true,
            status: String(refreshedData?.status || cfData?.status || 'PAID').toUpperCase(),
            paymentId: String(
              cfData?.paymentId ||
                refreshedData?.mpPaymentId ||
                refreshedData?.paymentId ||
                ''
            ) || null,
            recordId: cleanId,
            data: refreshedData ? { id: cleanId, ...refreshedData } : null,
          };
        }
      } catch (cfError) {
        console.warn('[CheckoutService:verifyPaymentCF]', cfError);
      }

      // 3. Re-leer Firestore por si el webhook actualizó el documento mientras consultábamos
      // (Nunca consultar api.mercadopago.com directamente desde el frontend con tokens privados)
      const finalSnap = await getDoc(recordRef).catch(() => null);
      if (finalSnap && finalSnap.exists()) {
        const finalData = finalSnap.data() || {};
        if (isRecordAlreadyPaidStatus(finalData.status)) {
          return {
            isPaid: true,
            status: String(finalData.status || 'PAID').toUpperCase(),
            paymentId: String(
              finalData.mpPaymentId || finalData.paymentId || ''
            ) || null,
            recordId: cleanId,
            data: { id: finalSnap.id, ...finalData },
          };
        }
        return {
          isPaid: false,
          status: String(finalData.status || 'PENDING_PAYMENT').toUpperCase(),
          paymentId: null,
          recordId: cleanId,
          data: { id: finalSnap.id, ...finalData },
        };
      }
    }
  } catch (err) {
    console.warn('[CheckoutService:verifyPaymentStatusByExternalReference]', err);
  }

  return {
    isPaid: false,
    status: 'PENDING_PAYMENT',
    paymentId: null,
    recordId: cleanId,
    data: null,
  };
};

