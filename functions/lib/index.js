"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.onAuthUserCreate = exports.verifyPaymentByExternalReference = exports.processMercadoPagoRefund = exports.refundMercadoPagoPayment = exports.onOrderStatusWrite = exports.onBookingStatusWrite = exports.getProfessionalBusySlots = exports.mercadoPagoOAuthCallback = exports.getMercadoPagoOAuthUrl = exports.createSubscriptionPreference = exports.createPaymentPreference = exports.createBookingPreference = exports.validateQRAndReleaseEscrow = exports.mercadoPagoWebhook = exports.createBookingPayment = void 0;
const admin = __importStar(require("firebase-admin"));
const crypto = __importStar(require("crypto"));
const functions = __importStar(require("firebase-functions/v1"));
const https = __importStar(require("https"));
const mercadopago_1 = __importStar(require("mercadopago"));
const mercadopago_2 = require("./config/mercadopago");
// Inicializar Firebase Admin SDK
admin.initializeApp();
const db = admin.firestore();
const SERVER_UNIFIED_PLANS = {
    base: {
        id: 'base',
        name: 'Plan Base',
        priceArs: 0,
        commissionRate: 0.15,
    },
    pro: {
        id: 'pro',
        name: 'Plan Pro',
        priceArs: 19900,
        commissionRate: 0.08,
    },
    integral: {
        id: 'integral',
        name: 'Plan Integral (Estudio + Tienda Oficial Pro)',
        priceArs: 34900,
        commissionRate: 0.05,
    },
};
/**
 * Normaliza cualquier identificador de plan (actual o legacy en Firestore)
 * hacia el esquema unificado de 3 planes: base (15%), pro (8%), integral (5%).
 */
const normalizeServerPlanId = (planOrUser) => {
    const candidates = [];
    if (typeof planOrUser === 'object' && planOrUser !== null) {
        if (planOrUser.plan)
            candidates.push(String(planOrUser.plan));
        if (planOrUser.proPlan)
            candidates.push(String(planOrUser.proPlan));
        if (planOrUser.marketPlan)
            candidates.push(String(planOrUser.marketPlan));
    }
    else if (planOrUser) {
        candidates.push(String(planOrUser));
    }
    const normalized = candidates.map((c) => c.toLowerCase().trim());
    if (normalized.some((c) => c === 'integral' || c === 'studio' || c === 'market_pro')) {
        return 'integral';
    }
    if (normalized.some((c) => c === 'pro')) {
        return 'pro';
    }
    return 'base';
};
/**
 * Calcula autoritativamente el `marketplace_fee` en el backend según el plan activo
 * del profesional/vendedor en Firestore (`base`: 15%, `pro`: 8%, `integral`: 5%):
 * - En Servicios (`booking`): sobre el valor bruto del servicio, deducida prioritariamente de la seña online.
 * - En Noon Market (`order` / `product`): sobre el valor bruto del producto/orden.
 */
const computeAuthoritativeMarketplaceFee = async (params) => {
    const { sellerId, paymentType, bookingId, orderId, amountToCharge, inputServiceTotalPrice, inputOrderSubtotal, } = params;
    const cleanSellerId = String(sellerId || '').trim();
    const normalizedType = String(paymentType || 'booking').toLowerCase().trim();
    const isMarketOrder = normalizedType === 'order' || normalizedType === 'product';
    let planId = 'base';
    if (cleanSellerId && cleanSellerId !== 'pro_default' && cleanSellerId !== '1') {
        try {
            const sellerSnap = await db.collection('users').doc(cleanSellerId).get();
            if (sellerSnap.exists) {
                planId = normalizeServerPlanId(sellerSnap.data());
            }
        }
        catch {
            // Fallback seguro a Plan Base (15%)
        }
    }
    const commissionRate = SERVER_UNIFIED_PLANS[planId].commissionRate;
    let grossBaseAmount = Math.max(0, Number(amountToCharge) || 0);
    if (isMarketOrder) {
        let orderGross = Number(inputOrderSubtotal) || 0;
        const targetOrderId = String(orderId || bookingId || '').trim();
        if (targetOrderId) {
            try {
                const orderSnap = await db.collection('orders').doc(targetOrderId).get();
                if (orderSnap.exists) {
                    const oData = orderSnap.data() || {};
                    const docGross = Number(oData.orderSubtotal || oData.totalAmount || oData.amount || 0);
                    if (docGross > 0) {
                        orderGross = docGross;
                    }
                }
            }
            catch { }
        }
        grossBaseAmount = orderGross > 0 ? orderGross : grossBaseAmount;
    }
    else {
        let serviceGross = Number(inputServiceTotalPrice) || 0;
        const targetBookingId = String(bookingId || orderId || '').trim();
        if (targetBookingId) {
            try {
                const bookingSnap = await db.collection('bookings').doc(targetBookingId).get();
                if (bookingSnap.exists) {
                    const bData = bookingSnap.data() || {};
                    const docGross = Number(bData.serviceTotalPrice || bData.totalAmount || bData.basePrice || 0);
                    if (docGross > 0) {
                        serviceGross = docGross;
                    }
                }
            }
            catch { }
        }
        grossBaseAmount = serviceGross > 0 ? serviceGross : grossBaseAmount;
    }
    const rawFee = Math.max(0, Math.round(grossBaseAmount * commissionRate));
    // Deducida prioritariamente de la seña online / monto procesado (tope 90% exigido por MP)
    const maxAllowedFee = Math.max(0, Math.floor(amountToCharge * 0.9));
    const marketplaceFee = Math.min(rawFee, maxAllowedFee);
    return {
        planId,
        commissionRate,
        grossBaseAmount,
        marketplaceFee,
    };
};
// Configuración segura de Mercado Pago Access Token de PRODUCCIÓN desde variables de entorno / Secret Manager (nunca hardcodeado ni sandbox)
const getPlatformMpAccessToken = () => {
    const token = String(process.env.MP_ACCESS_TOKEN || '').trim();
    if (!token) {
        throw new functions.https.HttpsError('failed-precondition', 'Falta configurar la variable de entorno de producción MP_ACCESS_TOKEN en Firebase Cloud Functions.');
    }
    if (token.startsWith('TEST-')) {
        throw new functions.https.HttpsError('failed-precondition', 'Se detectó un Access Token de prueba (TEST-). Configurá el Access Token de producción (APP_USR-...) en Firebase.');
    }
    return token;
};
const getDefaultMpClient = () => {
    return new mercadopago_1.default({ accessToken: getPlatformMpAccessToken() });
};
/**
 * Resuelve el Access Token OAuth privado de PRODUCCIÓN de un comercio (vendedor/profesional)
 * leyendo la subcolección restringida `users/{uid}/private/mercadopago` (inaccesible desde clientes).
 * Rechaza e ignora cualquier token de prueba (`TEST-...`).
 */
const getMerchantMpAccessToken = async (merchantId) => {
    const cleanId = String(merchantId || '').trim();
    if (!cleanId || cleanId === 'pro_default' || cleanId === 'v1') {
        return '';
    }
    try {
        const privateMpDoc = await db
            .collection('users')
            .doc(cleanId)
            .collection('private')
            .doc('mercadopago')
            .get();
        const oauthToken = String(privateMpDoc.data()?.accessToken || '').trim();
        if (oauthToken && !oauthToken.startsWith('TEST-')) {
            return oauthToken;
        }
    }
    catch {
        // Continuar con respaldo si la subcolección no existe todavía
    }
    try {
        const userDoc = await db.collection('users').doc(cleanId).get();
        const legacyToken = String(userDoc.data()?.mpAccessToken || '').trim();
        if (legacyToken && !legacyToken.startsWith('TEST-')) {
            return legacyToken;
        }
    }
    catch {
        // Sin token propio de producción
    }
    return '';
};
const sanitizeProductionPayerEmail = (rawEmail) => {
    const email = String(rawEmail || '').trim();
    if (!email || !email.includes('@'))
        return undefined;
    const lower = email.toLowerCase();
    if (lower.includes('@testuser.com') ||
        lower.includes('test_user_') ||
        lower === 'comprador@noonapp.com' ||
        lower === 'comprador@noonapp.com.ar' ||
        lower === 'cliente@noonapp.com' ||
        lower === 'usuario@noonapp.com') {
        return undefined;
    }
    return email;
};
/**
 * Helper HTTPS para consultar la API REST de Mercado Pago (OAuth token y /users/me)
 */
const mpApiJsonRequest = (options) => {
    return new Promise((resolve, reject) => {
        const payload = options.body ? JSON.stringify(options.body) : undefined;
        const req = https.request({
            hostname: 'api.mercadopago.com',
            port: 443,
            path: options.path,
            method: options.method,
            headers: {
                Accept: 'application/json',
                ...(payload
                    ? {
                        'Content-Type': 'application/json',
                        'Content-Length': Buffer.byteLength(payload),
                    }
                    : {}),
                ...(options.headers || {}),
            },
        }, (res) => {
            let raw = '';
            res.on('data', (chunk) => {
                raw += chunk;
            });
            res.on('end', () => {
                let parsed = null;
                try {
                    parsed = raw ? JSON.parse(raw) : {};
                }
                catch {
                    parsed = { raw };
                }
                resolve({ statusCode: res.statusCode || 500, data: parsed });
            });
        });
        req.on('error', (err) => reject(err));
        if (payload) {
            req.write(payload);
        }
        req.end();
    });
};
const renderOAuthResultHtml = (params) => {
    const accent = params.success ? '#10B981' : '#EF4444';
    const badge = params.success ? '✓ VINCULADO' : '✕ NO COMPLETADO';
    const safeTitle = params.title.replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const safeMessage = params.message.replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const safeHint = (params.accountHint || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Noon • Mercado Pago</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #FFF8FA; color: #1F2937; display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 20px; box-sizing: border-box; }
    .card { width: 100%; max-width: 420px; background: #FFFFFF; border-radius: 20px; padding: 28px 24px; box-shadow: 0 12px 30px rgba(0,0,0,0.08); text-align: center; border: 1px solid #F3E8EE; }
    .badge { display: inline-block; padding: 6px 12px; border-radius: 999px; font-size: 12px; font-weight: 800; color: #FFFFFF; background: ${accent}; letter-spacing: 0.4px; margin-bottom: 16px; }
    h1 { font-size: 20px; margin: 0 0 10px; color: #111827; }
    p { font-size: 14px; line-height: 1.5; color: #4B5563; margin: 0 0 18px; }
    .hint { background: #F0FDF4; border: 1px solid #BBF7D0; color: #166534; padding: 10px 14px; border-radius: 12px; font-size: 13px; font-weight: 600; margin-bottom: 18px; }
    .btn { display: block; width: 100%; box-sizing: border-box; padding: 14px 16px; border-radius: 14px; text-decoration: none; font-weight: 700; font-size: 15px; background: #009EE3; color: #FFFFFF; border: none; cursor: pointer; margin-bottom: 10px; }
    .btn-secondary { background: #F3F4F6; color: #374151; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">${badge}</div>
    <h1>${safeTitle}</h1>
    <p>${safeMessage}</p>
    ${safeHint ? `<div class="hint">${safeHint}</div>` : ''}
    <a class="btn" href="noon://seller/fiscal-settings">Volver a la app Noon</a>
    <button class="btn btn-secondary" onclick="window.close()">Cerrar esta pestaña</button>
  </div>
</body>
</html>`;
};
const DEFAULT_PAYMENT_RETURN_BASE_URL = String(process.env.MP_RETURN_BASE_URL ||
    process.env.APP_PUBLIC_URL ||
    'https://noonapp.com.ar')
    .trim()
    .replace(/\/$/, '');
/**
 * Helper para generar back_urls apuntando a `/pago-resultado`
 * Soporta dominio configurable vía env (`MP_RETURN_BASE_URL` / `APP_PUBLIC_URL`)
 * o parámetro `redirectOrigin` / `returnBaseUrl` cuando se prueba en otro dominio web.
 */
const getBackUrls = (recordId, _platform, redirectOrigin, paymentType = 'booking') => {
    const resolvedType = paymentType === 'order' || paymentType === 'product' ? 'order' : 'booking';
    const idParam = resolvedType === 'order' ? 'orderId' : 'bookingId';
    const encodedId = encodeURIComponent(String(recordId || '').trim());
    let baseOrigin = DEFAULT_PAYMENT_RETURN_BASE_URL;
    if (redirectOrigin && redirectOrigin.trim().length > 0) {
        const cleanOrigin = redirectOrigin.trim();
        if (cleanOrigin.startsWith('http://') || cleanOrigin.startsWith('https://')) {
            try {
                const parsed = new URL(cleanOrigin);
                baseOrigin = `${parsed.protocol}//${parsed.host}`;
            }
            catch {
                baseOrigin = cleanOrigin.replace(/\/$/, '');
            }
        }
    }
    const returnBaseRoute = `${baseOrigin.replace(/\/$/, '')}/pago-resultado`;
    const baseQuery = `type=${resolvedType}&id=${encodedId}&${idParam}=${encodedId}`;
    return {
        success: `${returnBaseRoute}?${baseQuery}&status=approved`,
        failure: `${returnBaseRoute}?${baseQuery}&status=failure`,
        pending: `${returnBaseRoute}?${baseQuery}&status=pending`,
    };
};
/* ==================================================================== */
/* 1. CLOUD FUNCTION: createBookingPayment                             */
/* Recibe serviceId y clientId, calcula la seña y genera preferencia MP */
/* ==================================================================== */
exports.createBookingPayment = functions.region('southamerica-east1').https.onCall(async (data, context) => {
    try {
        const authenticatedUid = String(context?.auth?.uid || '').trim();
        if (!authenticatedUid) {
            throw new functions.https.HttpsError('unauthenticated', 'Debes iniciar sesión para generar el pago de un turno.');
        }
        const { serviceId, clientName, date, time, platform, redirectOrigin, countryCode: inputCountryCode, country: inputCountry, } = data || {};
        const clientId = authenticatedUid;
        if (!serviceId || !clientId) {
            throw new functions.https.HttpsError('invalid-argument', 'Se requieren los campos "serviceId" y "clientId".');
        }
        // 1. Obtener documento del servicio desde Firestore
        const serviceRef = db.collection('services').doc(serviceId);
        const serviceDoc = await serviceRef.get();
        let serviceData = serviceDoc.data();
        // Fallback de demostración si el servicio no está aún en Firestore
        if (!serviceDoc.exists || !serviceData) {
            serviceData = {
                title: 'Servicio Noon',
                price: 12000,
                proId: 'pro_default',
                proName: 'Profesional Noon',
                depositType: 'percentage',
                depositValue: 25,
            };
        }
        const countryCode = (inputCountryCode ||
            inputCountry ||
            serviceData?.countryCode ||
            serviceData?.country ||
            'AR')
            .toUpperCase()
            .trim();
        const config = (0, mercadopago_2.getCountryPaymentConfig)(countryCode);
        const client = (0, mercadopago_2.getMercadoPagoClient)(countryCode);
        const totalAmount = Number(serviceData.price) || 12000;
        const depositType = serviceData.depositType || 'percentage';
        const depositValue = Number(serviceData.depositValue) || 25;
        // 2. Calcular seña configurada por el vendedor (mínimo base 25%)
        let depositAmount = 0;
        if (depositType === 'percentage') {
            const safePct = Math.max(25, Math.min(depositValue, 100));
            depositAmount = Math.round((totalAmount * safePct) / 100);
        }
        else {
            depositAmount = Math.max(Math.round(totalAmount * 0.25), Math.min(depositValue, totalAmount));
        }
        const remainingAmount = Math.max(0, totalAmount - depositAmount);
        const resolvedSellerId = serviceData.sellerId || serviceData.professionalId || serviceData.proId || 'pro_default';
        const isGenericName = (val) => {
            const s = String(val || '').trim().toLowerCase();
            return (!s ||
                s.includes('@') ||
                s === 'profesional' ||
                s === 'profesional noon' ||
                s === 'vendedor' ||
                s === 'vendedor noon');
        };
        const serviceNameCandidate = [
            serviceData.businessName,
            serviceData.nick,
            serviceData.nickname,
            serviceData.sellerName,
            serviceData.professionalName,
            serviceData.proName,
        ].find((c) => !isGenericName(c));
        let resolvedSellerName = serviceNameCandidate
            ? String(serviceNameCandidate).trim()
            : 'Profesional';
        if (resolvedSellerId && resolvedSellerId !== 'pro_default') {
            try {
                const sellerUserDoc = await db.collection('users').doc(resolvedSellerId).get();
                if (sellerUserDoc.exists) {
                    const sData = sellerUserDoc.data() || {};
                    const cand = [
                        sData.businessName,
                        sData.nick,
                        sData.nickname,
                        sData.commercialName,
                        sData.salonName,
                        sData.studioName,
                        sData.storeName,
                        sData.displayName,
                        sData.fullName,
                        sData.name,
                    ].find((c) => !isGenericName(c));
                    if (cand) {
                        resolvedSellerName = String(cand).trim();
                    }
                }
            }
            catch { }
        }
        const resolvedDuration = Number(serviceData.duration) || 60;
        // 3. Crear documento de Reserva en estado PENDING_PAYMENT con esquema unificado
        const bookingRef = db.collection('bookings').doc();
        const bookingId = bookingRef.id;
        const newBooking = {
            id: bookingId,
            clientId,
            clientName: clientName || 'Cliente Noon',
            sellerId: resolvedSellerId,
            sellerName: resolvedSellerName,
            professionalId: resolvedSellerId,
            proId: resolvedSellerId,
            proName: resolvedSellerName,
            professionalName: resolvedSellerName,
            serviceId,
            serviceTitle: serviceData.title || serviceData.name || 'Servicio Noon',
            serviceName: serviceData.title || serviceData.name || 'Servicio Noon',
            duration: resolvedDuration,
            totalDuration: resolvedDuration,
            date: date || '',
            time: time || '14:00',
            status: 'PENDING_PAYMENT',
            country: countryCode,
            countryCode: countryCode,
            currency: config.currencyId,
            serviceTotalPrice: totalAmount,
            basePrice: totalAmount,
            totalAmount,
            depositAmount,
            depositHold: depositAmount,
            remainingAmount,
            remainingBalance: remainingAmount,
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        };
        const feeComputation = await computeAuthoritativeMarketplaceFee({
            sellerId: resolvedSellerId,
            paymentType: 'booking',
            bookingId,
            amountToCharge: depositAmount,
            inputServiceTotalPrice: totalAmount,
        });
        await bookingRef.set({
            ...newBooking,
            plan: feeComputation.planId,
            proPlan: feeComputation.planId,
            commissionRate: feeComputation.commissionRate,
            platformFee: feeComputation.marketplaceFee,
        });
        // 4. Crear preferencia de pago con Mercado Pago SDK (con token OAuth del profesional si está vinculado)
        const sellerOAuthToken = await getMerchantMpAccessToken(resolvedSellerId);
        const mpClientForBooking = sellerOAuthToken
            ? new mercadopago_1.default({ accessToken: sellerOAuthToken })
            : client;
        const backUrls = getBackUrls(bookingId, platform, redirectOrigin);
        const bodyData = {
            items: [
                {
                    id: bookingId,
                    title: `Seña Reserva Noon: ${serviceData.title}`,
                    unit_price: depositAmount,
                    quantity: 1,
                    currency_id: config.currencyId,
                },
            ],
            external_reference: bookingId,
            notification_url: `https://southamerica-east1-${process.env.GCLOUD_PROJECT || 'glow-77ada'}.cloudfunctions.net/mercadoPagoWebhook`,
            back_urls: backUrls,
            auto_return: 'approved',
            metadata: {
                type: 'booking',
                bookingId,
                sellerId: resolvedSellerId,
                clientId,
                planId: feeComputation.planId,
                commissionRate: feeComputation.commissionRate,
                grossBaseAmount: totalAmount,
                platformFee: feeComputation.marketplaceFee,
            },
            ...(feeComputation.marketplaceFee > 0
                ? { marketplace_fee: feeComputation.marketplaceFee }
                : {}),
        };
        const preference = new mercadopago_1.Preference(mpClientForBooking);
        let mpResponse;
        try {
            mpResponse = await preference.create({ body: bodyData });
        }
        catch {
            const retryBody = { ...bodyData };
            delete retryBody.marketplace_fee;
            delete retryBody.auto_return;
            mpResponse = await preference.create({ body: retryBody });
        }
        // Guardar preferenceId en la reserva
        await bookingRef.update({
            mpPreferenceId: mpResponse.id,
        });
        return {
            success: true,
            bookingId,
            totalAmount,
            depositAmount,
            remainingAmount,
            countryCode,
            currencyId: config.currencyId,
            preferenceId: mpResponse.id,
            initPoint: mpResponse.init_point,
            checkoutUrl: mpResponse.init_point,
        };
    }
    catch (error) {
        console.error('Error en createBookingPayment:', error);
        throw new functions.https.HttpsError('internal', error.message || 'Error al procesar la seña de reserva.');
    }
});
/* ==================================================================== */
/* 2. CLOUD FUNCTION: mercadoPagoWebhook                              */
/* Escucha eventos de pago de Mercado Pago (approved, refunded,         */
/* cancelled) y actualiza órdenes (`orders`) y reservas (`bookings`).   */
/* ==================================================================== */
exports.mercadoPagoWebhook = functions.region('southamerica-east1').https.onRequest(async (req, res) => {
    try {
        const query = req.query || {};
        const body = req.body || {};
        const rawTopic = query.topic ||
            query.type ||
            body.type ||
            body.topic ||
            '';
        const topic = String(rawTopic).toLowerCase().trim();
        const paymentId = String(query['data.id'] ||
            query.id ||
            body.data?.id ||
            body.id ||
            '').trim();
        if (topic === 'payment' && paymentId) {
            // 1. Consultar estado real del pago en Mercado Pago (plataforma, países y vendedor OAuth por user_id)
            let paymentData = null;
            // Intentar primero con el access_token OAuth del vendedor si Mercado Pago envió `body.user_id`
            const webhookMpUserId = String(body.user_id || '').trim();
            if (webhookMpUserId) {
                try {
                    const sellerSnap = await db
                        .collection('users')
                        .where('mpUserId', '==', webhookMpUserId)
                        .limit(1)
                        .get();
                    if (!sellerSnap.empty) {
                        const sellerToken = await getMerchantMpAccessToken(sellerSnap.docs[0].id);
                        if (sellerToken) {
                            const sellerMpClient = new mercadopago_1.default({ accessToken: sellerToken });
                            paymentData = await new mercadopago_1.Payment(sellerMpClient).get({ id: paymentId });
                        }
                    }
                }
                catch (oauthLookupErr) {
                    console.warn('[mercadoPagoWebhook] No se pudo consultar pago con token OAuth del vendedor:', oauthLookupErr);
                }
            }
            if (!paymentData) {
                try {
                    const payment = new mercadopago_1.Payment(getDefaultMpClient());
                    paymentData = await payment.get({ id: paymentId });
                }
                catch {
                    for (const countryKey of Object.keys(mercadopago_2.MP_COUNTRY_CONFIG)) {
                        try {
                            const countryClient = (0, mercadopago_2.getMercadoPagoClient)(countryKey);
                            const p = new mercadopago_1.Payment(countryClient);
                            paymentData = await p.get({ id: paymentId });
                            if (paymentData)
                                break;
                        }
                        catch { }
                    }
                }
            }
            if (paymentData) {
                const mpStatus = String(paymentData.status || '').toLowerCase().trim();
                const externalRef = String(paymentData.external_reference || '').trim();
                // Resolver documentos afectados en `orders` y `bookings` (por external_reference o por mpPaymentId/paymentId)
                let orderRef = null;
                let orderDoc = null;
                let bookingRef = null;
                let bookingDoc = null;
                if (externalRef) {
                    const candidateOrderRef = db.collection('orders').doc(externalRef);
                    const candidateOrderSnap = await candidateOrderRef.get();
                    if (candidateOrderSnap.exists) {
                        orderRef = candidateOrderRef;
                        orderDoc = candidateOrderSnap;
                    }
                    const candidateBookingRef = db.collection('bookings').doc(externalRef);
                    const candidateBookingSnap = await candidateBookingRef.get();
                    if (candidateBookingSnap.exists) {
                        bookingRef = candidateBookingRef;
                        bookingDoc = candidateBookingSnap;
                    }
                }
                // Fallback por mpPaymentId / paymentId si external_reference vino vacío
                if (!orderDoc) {
                    const byMpId = await db
                        .collection('orders')
                        .where('mpPaymentId', '==', paymentId)
                        .limit(1)
                        .get();
                    if (!byMpId.empty) {
                        orderDoc = byMpId.docs[0];
                        orderRef = orderDoc.ref;
                    }
                    else {
                        const byPayId = await db
                            .collection('orders')
                            .where('paymentId', '==', paymentId)
                            .limit(1)
                            .get();
                        if (!byPayId.empty) {
                            orderDoc = byPayId.docs[0];
                            orderRef = orderDoc.ref;
                        }
                    }
                }
                if (!bookingDoc) {
                    const byMpId = await db
                        .collection('bookings')
                        .where('mpPaymentId', '==', paymentId)
                        .limit(1)
                        .get();
                    if (!byMpId.empty) {
                        bookingDoc = byMpId.docs[0];
                        bookingRef = bookingDoc.ref;
                    }
                    else {
                        const byPayId = await db
                            .collection('bookings')
                            .where('paymentId', '==', paymentId)
                            .limit(1)
                            .get();
                        if (!byPayId.empty) {
                            bookingDoc = byPayId.docs[0];
                            bookingRef = bookingDoc.ref;
                        }
                    }
                }
                if (mpStatus === 'approved') {
                    // 0. Suscripción de Plan Unificado (`SUB_{planId}_{uid}`)
                    if (externalRef && externalRef.startsWith('SUB_')) {
                        const parts = externalRef.split('_');
                        if (parts.length >= 3) {
                            const subPlanId = normalizeServerPlanId(parts[1]);
                            const subUid = parts.slice(2).join('_').trim();
                            if (subUid) {
                                await db
                                    .collection('users')
                                    .doc(subUid)
                                    .set({
                                    plan: subPlanId,
                                    proPlan: subPlanId,
                                    marketPlan: subPlanId,
                                    isPro: subPlanId !== 'base',
                                    subscriptionStatus: 'ACTIVE',
                                    mpSubscriptionPaymentId: paymentId,
                                    subscriptionActivatedAt: admin.firestore.FieldValue.serverTimestamp(),
                                    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                                }, { merge: true });
                                console.log(`✨ Suscripción unificada ${subPlanId} activada para usuario ${subUid}`);
                            }
                        }
                    }
                    if (orderRef && orderDoc?.exists) {
                        const orderWasUpdated = await db.runTransaction(async (tx) => {
                            const freshOrderSnap = await tx.get(orderRef);
                            if (!freshOrderSnap.exists)
                                return false;
                            const oCurrent = freshOrderSnap.data() || {};
                            const oStatus = String(oCurrent.status || '').toUpperCase();
                            const oPayStatus = String(oCurrent.paymentStatus || '').toUpperCase();
                            if ((oStatus === 'PAID' || oStatus === 'SHIPPED' || oStatus === 'DELIVERED' || oStatus === 'COMPLETED') &&
                                oPayStatus === 'APPROVED') {
                                return false;
                            }
                            tx.update(orderRef, {
                                status: 'PAID',
                                paymentId,
                                mpPaymentId: paymentId,
                                paymentStatus: 'APPROVED',
                                mpPaymentStatus: 'approved',
                                paidAt: admin.firestore.FieldValue.serverTimestamp(),
                                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                            });
                            return true;
                        });
                        if (orderWasUpdated) {
                            console.log(`✨ Orden Noon Market ${orderRef.id} actualizada a PAID`);
                        }
                        else {
                            console.log(`[mercadoPagoWebhook] Idempotencia: orden ${orderRef.id} ya figuraba PAID, omitiendo escritura duplicada.`);
                        }
                    }
                    if (bookingRef && bookingDoc?.exists) {
                        const txOutcome = await db.runTransaction(async (tx) => {
                            const freshSnap = await tx.get(bookingRef);
                            if (!freshSnap.exists) {
                                return { updated: false, bBefore: null, bAfter: null };
                            }
                            const bBefore = freshSnap.data() || {};
                            const currentSt = String(bBefore.status || '').toUpperCase();
                            const currentPaySt = String(bBefore.paymentStatus || '').toUpperCase();
                            const alreadyHasQr = Boolean((typeof bBefore.qrCodeId === 'string' && bBefore.qrCodeId.trim().length > 0) ||
                                (typeof bBefore.qrToken === 'string' && bBefore.qrToken.trim().length > 0));
                            // Validación idempotente: si la reserva ya está CONFIRMED con QR y pago aprobado, no volver a escribir ni disparar otra notificación
                            if ((currentSt === 'CONFIRMED' || currentSt === 'PAID' || currentSt === 'RESERVED' || currentSt === 'COMPLETED') &&
                                alreadyHasQr &&
                                currentPaySt === 'APPROVED') {
                                return { updated: false, bBefore, bAfter: bBefore };
                            }
                            const qrCodeId = bBefore.qrCodeId || `QR_${bookingRef.id}`;
                            const qrToken = bBefore.qrToken || crypto.randomBytes(16).toString('hex');
                            const approvedBookingPatch = {
                                status: 'CONFIRMED',
                                paymentId,
                                mpPaymentId: paymentId,
                                paymentStatus: 'APPROVED',
                                mpPaymentStatus: 'approved',
                                qrCodeId,
                                qrToken,
                                paidAt: admin.firestore.FieldValue.serverTimestamp(),
                                confirmedAt: admin.firestore.FieldValue.serverTimestamp(),
                                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                            };
                            tx.update(bookingRef, approvedBookingPatch);
                            return {
                                updated: true,
                                bBefore,
                                bAfter: { ...bBefore, ...approvedBookingPatch },
                            };
                        });
                        if (!txOutcome.updated) {
                            console.log(`[mercadoPagoWebhook] Idempotencia: reserva ${bookingRef.id} ya confirmada con QR, retornando 200 OK sin re-escribir.`);
                            res.status(200).send({ status: 'ok', idempotent: true });
                            return;
                        }
                        await syncBookingAvailabilitySlot(bookingRef.id, txOutcome.bBefore, txOutcome.bAfter);
                        console.log(`✨ Reserva ${bookingRef.id} confirmada por webhook (idempotente) a CONFIRMED con QR ${txOutcome.bAfter.qrCodeId}`);
                    }
                }
                else if (mpStatus === 'refunded' || mpStatus === 'charged_back') {
                    const mpRefundList = Array.isArray(paymentData.refunds) ? paymentData.refunds : [];
                    const lastRefund = mpRefundList.length > 0 ? mpRefundList[mpRefundList.length - 1] : null;
                    const resolvedRefundId = String(lastRefund?.id || `mp_webhook_refund_${paymentId}`).trim();
                    const resolvedRefundedAmount = Number(paymentData.transaction_amount_refunded ||
                        lastRefund?.amount ||
                        paymentData.transaction_amount ||
                        0);
                    if (orderRef && orderDoc?.exists) {
                        const oData = orderDoc.data() || {};
                        const alreadyRestored = Boolean(oData.stockRestored);
                        const itemsArr = Array.isArray(oData.items) ? oData.items : [];
                        await orderRef.update({
                            status: 'REFUNDED',
                            paymentStatus: 'REFUNDED',
                            mpPaymentStatus: mpStatus,
                            paymentId,
                            mpPaymentId: paymentId,
                            refundId: oData.refundId || resolvedRefundId,
                            mpRefundId: oData.mpRefundId || resolvedRefundId,
                            refundedAmount: resolvedRefundedAmount > 0
                                ? resolvedRefundedAmount
                                : Number(oData.totalAmount || oData.amount || 0),
                            mpRefundStatus: 'approved',
                            stockRestored: true,
                            refundedAt: oData.refundedAt || admin.firestore.FieldValue.serverTimestamp(),
                            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                        });
                        if (!alreadyRestored && itemsArr.length > 0) {
                            for (const item of itemsArr) {
                                const pid = String(item?.productId || item?.id || '').trim();
                                const qty = Math.max(1, Number(item?.quantity) || 1);
                                if (pid && pid !== 'prod_cart') {
                                    await db
                                        .collection('products')
                                        .doc(pid)
                                        .update({
                                        stock: admin.firestore.FieldValue.increment(qty),
                                        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                                    })
                                        .catch(() => { });
                                }
                            }
                        }
                        const buyerId = String(oData.buyerId || oData.clientId || '').trim();
                        if (buyerId) {
                            await db
                                .collection('refunds')
                                .doc(`refund_order_${orderRef.id}`)
                                .set({
                                id: `refund_order_${orderRef.id}`,
                                type: 'MARKET_REFUND',
                                sourceType: 'order',
                                orderId: orderRef.id,
                                clientId: buyerId,
                                buyerId,
                                sellerId: String(oData.sellerId || oData.vendorId || ''),
                                amount: resolvedRefundedAmount > 0
                                    ? resolvedRefundedAmount
                                    : Number(oData.totalAmount || oData.amount || 0),
                                status: 'APPROVED',
                                mpRefundStatus: mpStatus,
                                mpRefundId: oData.refundId || resolvedRefundId,
                                mpPaymentId: paymentId,
                                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                            }, { merge: true })
                                .catch(() => { });
                        }
                        console.log(`↺ Orden Noon Market ${orderRef.id} actualizada a REFUNDED vía webhook MP`);
                    }
                    if (bookingRef && bookingDoc?.exists) {
                        const bData = bookingDoc.data() || {};
                        await bookingRef.update({
                            status: 'REFUNDED',
                            paymentStatus: 'REFUNDED',
                            escrowStatus: 'REFUNDED',
                            mpPaymentStatus: mpStatus,
                            paymentId,
                            mpPaymentId: paymentId,
                            refundId: bData.refundId || resolvedRefundId,
                            mpRefundId: bData.mpRefundId || resolvedRefundId,
                            refundedAmount: resolvedRefundedAmount > 0
                                ? resolvedRefundedAmount
                                : Number(bData.depositAmount || bData.depositHold || 0),
                            mpRefundStatus: 'approved',
                            refundedAt: bData.refundedAt || admin.firestore.FieldValue.serverTimestamp(),
                            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                        });
                        console.log(`↺ Reserva ${bookingRef.id} actualizada a REFUNDED vía webhook MP`);
                    }
                }
                else if (mpStatus === 'cancelled' || mpStatus === 'rejected') {
                    if (orderRef && orderDoc?.exists) {
                        const currentOrderStatus = String(orderDoc.data()?.status || '').toUpperCase();
                        if (currentOrderStatus !== 'REFUNDED') {
                            await orderRef.update({
                                status: 'CANCELLED',
                                paymentStatus: 'CANCELLED',
                                mpPaymentStatus: mpStatus,
                                paymentId,
                                mpPaymentId: paymentId,
                                cancelledAt: admin.firestore.FieldValue.serverTimestamp(),
                                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                            });
                            console.log(`✕ Orden Noon Market ${orderRef.id} actualizada a CANCELLED vía webhook MP (${mpStatus})`);
                        }
                    }
                    if (bookingRef && bookingDoc?.exists) {
                        const bBefore = bookingDoc.data() || {};
                        const currentBookingStatus = String(bBefore.status || '').toUpperCase();
                        if (currentBookingStatus !== 'REFUNDED' && currentBookingStatus !== 'CONFIRMED') {
                            const failedStatus = mpStatus === 'rejected' ? 'PAYMENT_FAILED' : 'CANCELLED';
                            const failedPaymentStatus = mpStatus === 'rejected' ? 'REJECTED' : 'CANCELLED';
                            await bookingRef.update({
                                status: failedStatus,
                                paymentStatus: failedPaymentStatus,
                                escrowStatus: failedStatus,
                                mpPaymentStatus: mpStatus,
                                paymentId,
                                mpPaymentId: paymentId,
                                qrCodeId: admin.firestore.FieldValue.delete(),
                                qrToken: admin.firestore.FieldValue.delete(),
                                cancelledAt: admin.firestore.FieldValue.serverTimestamp(),
                                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                            });
                            await syncBookingAvailabilitySlot(bookingRef.id, bBefore, null);
                            console.log(`✕ Reserva ${bookingRef.id} marcada ${failedStatus} vía webhook MP (${mpStatus}) sin QR`);
                        }
                    }
                }
            }
        }
        res.status(200).send({ status: 'ok' });
    }
    catch (error) {
        console.error('Error en mercadoPagoWebhook:', error);
        res.status(500).send({ error: error.message });
    }
});
/* ==================================================================== */
/* 3. CLOUD FUNCTION: validateQRAndReleaseEscrow                       */
/* Escanea el QR del cliente, cambia a COMPLETED e incrementa walletBalance */
/* ==================================================================== */
exports.validateQRAndReleaseEscrow = functions.region('southamerica-east1').https.onCall(async (data, context) => {
    try {
        const authenticatedUid = String(context?.auth?.uid || '').trim();
        if (!authenticatedUid) {
            throw new functions.https.HttpsError('unauthenticated', 'Debes iniciar sesión como Profesional para validar un QR.');
        }
        const { bookingId } = data || {};
        const proId = authenticatedUid;
        if (!bookingId) {
            throw new functions.https.HttpsError('invalid-argument', 'Se requiere el identificador "bookingId" para validar el servicio.');
        }
        const cleanId = String(bookingId).trim().replace('QR_', '');
        // Ejecutar transacción atómica en Firestore para asegurar consistencia
        const result = await db.runTransaction(async (transaction) => {
            const bookingRef = db.collection('bookings').doc(cleanId);
            const bookingDoc = await transaction.get(bookingRef);
            if (!bookingDoc.exists) {
                throw new Error(`No se encontró la reserva con ID "${cleanId}".`);
            }
            const bookingData = bookingDoc.data();
            const bookingOwnerId = String(bookingData.sellerId || bookingData.professionalId || bookingData.proId || '').trim();
            if (bookingOwnerId && bookingOwnerId !== authenticatedUid) {
                throw new functions.https.HttpsError('permission-denied', 'Solo el profesional asignado a este turno puede validar el QR de check-in.');
            }
            if (bookingData.status === 'COMPLETED') {
                throw new Error(`La reserva ${cleanId} ya fue completada y su seña liberada previamente.`);
            }
            if (bookingData.status !== 'PAID' &&
                bookingData.status !== 'RESERVED' &&
                bookingData.status !== 'CONFIRMED' &&
                bookingData.status !== 'RESCHEDULED') {
                throw new Error(`La reserva ${cleanId} no está confirmada (Estado actual: ${bookingData.status}).`);
            }
            const targetProId = proId || bookingData.sellerId || bookingData.professionalId || bookingData.proId || 'pro_default';
            const depositAmount = Number(bookingData.depositAmount ?? bookingData.depositHold) ||
                Math.round((Number(bookingData.totalAmount ?? bookingData.basePrice ?? 12000) || 12000) * 0.25);
            // 1. Marcar la reserva como COMPLETED
            transaction.update(bookingRef, {
                status: 'COMPLETED',
                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            });
            // 2. Incrementar el saldo en la billetera virtual del profesional en users/{proId}
            const userRef = db.collection('users').doc(targetProId);
            const userDoc = await transaction.get(userRef);
            let newBalance = depositAmount;
            if (userDoc.exists) {
                const currentBalance = Number(userDoc.data()?.walletBalance) || 0;
                newBalance = currentBalance + depositAmount;
                transaction.update(userRef, {
                    walletBalance: admin.firestore.FieldValue.increment(depositAmount),
                    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                });
            }
            else {
                // Crear documento del usuario si no existía aún
                transaction.set(userRef, {
                    uid: targetProId,
                    role: 'pro',
                    name: bookingData.proName || 'Profesional Noon',
                    walletBalance: depositAmount,
                    createdAt: admin.firestore.FieldValue.serverTimestamp(),
                    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                });
            }
            return {
                success: true,
                bookingId: cleanId,
                serviceName: bookingData.serviceName,
                releasedAmount: depositAmount,
                walletBalance: newBalance,
                message: `¡Turno ${cleanId} validado con éxito! Se han acreditado $${depositAmount.toLocaleString('es-AR')} a la billetera de ${bookingData.proName || 'Profesional Noon'}.`,
            };
        });
        return result;
    }
    catch (error) {
        console.error('Error en validateQRAndReleaseEscrow:', error);
        throw new functions.https.HttpsError('internal', error.message || 'Error al validar QR y liberar pago.');
    }
});
/* ==================================================================== */
/* 4. CLOUD FUNCTION: createBookingPreference                          */
/* Crea documento PENDING y genera la preferencia de seña en Mercado Pago*/
/* ==================================================================== */
exports.createBookingPreference = functions.region('southamerica-east1').https.onCall(async (data, context) => {
    try {
        if (!context?.auth?.uid) {
            throw new functions.https.HttpsError('unauthenticated', 'Debes iniciar sesión para reservar un turno.');
        }
        const { bookingId: inputBookingId, serviceId, serviceTitle, depositAmount, clientName, clientEmail, countryCode: inputCountryCode, country: inputCountry, currencyId: inputCurrencyId, platform, redirectOrigin, } = data || {};
        // Obtener el countryCode con fallback en 'AR'
        const countryCode = (inputCountryCode || inputCountry || 'AR').toUpperCase().trim();
        const config = (0, mercadopago_2.getCountryPaymentConfig)(countryCode);
        // Instanciar el cliente de Mercado Pago con el token del país respectivo
        const client = (0, mercadopago_2.getMercadoPagoClient)(countryCode);
        const payerEmail = (clientEmail || context?.auth?.token?.email || '').trim() ||
            'cliente@noonapp.com';
        const payerName = (clientName || context?.auth?.token?.name || '').trim() ||
            'Cliente Glow';
        const bookingRef = inputBookingId
            ? db.collection('bookings').doc(inputBookingId)
            : db.collection('bookings').doc();
        const bookingId = bookingRef.id;
        // 1. Crear/Actualizar documento temporal en bookings únicamente en estado PENDING_PAYMENT (sin QR)
        const safePayerEmail = sanitizeProductionPayerEmail(clientEmail || context?.auth?.token?.email);
        const pendingData = {
            id: bookingId,
            serviceId: serviceId || 's_default',
            serviceName: serviceTitle || 'Servicio Noon',
            serviceTitle: serviceTitle || 'Servicio Noon',
            depositAmount: Number(depositAmount) || 3600,
            status: 'PENDING_PAYMENT',
            paymentStatus: 'PENDING',
            clientName: payerName,
            ...(safePayerEmail ? { clientEmail: safePayerEmail } : {}),
            country: countryCode,
            countryCode: countryCode,
            currency: config.currencyId,
            currencyId: config.currencyId,
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        };
        if (!inputBookingId) {
            pendingData.createdAt = admin.firestore.FieldValue.serverTimestamp();
        }
        await bookingRef.set(pendingData, { merge: true });
        // 2. Generar preferencia de Mercado Pago de PRODUCCIÓN (init_point)
        const backUrls = getBackUrls(bookingId, platform, redirectOrigin);
        const bodyData = {
            items: [
                {
                    id: bookingId,
                    title: serviceTitle || 'Seña Reserva',
                    quantity: 1,
                    unit_price: Number(depositAmount) || 3600,
                    currency_id: config.currencyId,
                },
            ],
            ...(safePayerEmail ? { payer: { name: payerName, email: safePayerEmail } } : {}),
            external_reference: bookingId,
            notification_url: `https://southamerica-east1-${process.env.GCLOUD_PROJECT || 'glow-77ada'}.cloudfunctions.net/mercadoPagoWebhook`,
            back_urls: backUrls,
            auto_return: 'approved',
        };
        const preference = new mercadopago_1.Preference(client);
        const response = await preference.create({ body: bodyData });
        // 3. Guardar mpPreferenceId en el documento temporal
        await bookingRef.update({
            mpPreferenceId: response.id,
        });
        return {
            success: true,
            bookingId,
            preferenceId: response.id,
            initPoint: response.init_point,
            checkoutUrl: response.init_point,
            countryCode: countryCode,
            currencyId: config.currencyId,
        };
    }
    catch (error) {
        console.error('❌ MP Error en createBookingPreference:', error?.cause || error);
        throw new functions.https.HttpsError('internal', error?.message || 'No se pudo generar la orden de pago.');
    }
});
/* ==================================================================== */
/* 5. CLOUD FUNCTION: createPaymentPreference                          */
/* Genera la preferencia de pago en Mercado Pago con title y price      */
/* ==================================================================== */
exports.createPaymentPreference = functions.region('southamerica-east1').https.onCall(async (data, context) => {
    try {
        const authenticatedUid = String(context?.auth?.uid || '').trim();
        if (!authenticatedUid) {
            throw new functions.https.HttpsError('unauthenticated', 'Debes iniciar sesión para iniciar un pago en Mercado Pago.');
        }
        const { title, price, bookingId, orderId, sellerId, serviceTotalPrice: inputServiceTotalPrice, orderSubtotal: inputOrderSubtotal, items: inputItems, type: paymentType, clientEmail, platform, redirectOrigin, returnBaseUrl, backUrls: customBackUrls, countryCode: inputCountryCode, country: inputCountry, } = data || {};
        const cleanPrice = Number(price);
        if (!Number.isFinite(cleanPrice) || cleanPrice <= 0) {
            throw new functions.https.HttpsError('invalid-argument', 'El monto a cobrar debe ser un número válido mayor a 0.');
        }
        const countryCode = (inputCountryCode || inputCountry || 'AR').toUpperCase().trim();
        const config = (0, mercadopago_2.getCountryPaymentConfig)(countryCode);
        // Resolver credenciales de PRODUCCIÓN exclusivamente en backend (OAuth del vendedor o MP_ACCESS_TOKEN de entorno)
        let resolvedSellerToken = '';
        let tokenSource = 'platform_env';
        let diagSellerMpUserId = null;
        let diagSellerMpNickname = null;
        let diagSellerLiveMode = null;
        if (sellerId) {
            const cleanSellerId = String(sellerId).trim();
            try {
                const [privateMpDoc, sellerUserDoc] = await Promise.all([
                    db.collection('users').doc(cleanSellerId).collection('private').doc('mercadopago').get(),
                    db.collection('users').doc(cleanSellerId).get(),
                ]);
                const privData = privateMpDoc.exists ? privateMpDoc.data() || {} : {};
                const userDataDoc = sellerUserDoc.exists ? sellerUserDoc.data() || {} : {};
                diagSellerMpUserId = String(privData.mpUserId || privData.user_id || userDataDoc.mpUserId || '').trim() || null;
                diagSellerMpNickname = String(userDataDoc.mpNickname || '').trim() || null;
                if (typeof privData.liveMode === 'boolean') {
                    diagSellerLiveMode = privData.liveMode;
                }
                else if (typeof userDataDoc.mpLiveMode === 'boolean') {
                    diagSellerLiveMode = userDataDoc.mpLiveMode;
                }
                const oauthToken = String(privData.accessToken || privData.access_token || '').trim();
                const legacyToken = String(userDataDoc.mpAccessToken || '').trim();
                if (oauthToken && !oauthToken.startsWith('TEST-')) {
                    resolvedSellerToken = oauthToken;
                    tokenSource = 'seller_oauth_private';
                }
                else if (legacyToken && !legacyToken.startsWith('TEST-')) {
                    resolvedSellerToken = legacyToken;
                    tokenSource = 'seller_legacy_doc';
                }
            }
            catch {
                resolvedSellerToken = await getMerchantMpAccessToken(cleanSellerId);
                if (resolvedSellerToken) {
                    tokenSource = 'seller_oauth_private';
                }
            }
        }
        const activeTokenPrefix = resolvedSellerToken
            ? resolvedSellerToken.slice(0, 8)
            : String(process.env[config.accessTokenEnv] || process.env.MP_ACCESS_TOKEN || '').trim().slice(0, 8);
        const client = resolvedSellerToken
            ? new mercadopago_1.default({ accessToken: resolvedSellerToken })
            : (0, mercadopago_2.getMercadoPagoClient)(countryCode);
        // En producción, solo enviar payer.email si es un correo real (nunca @testuser.com ni placeholders)
        const safePayerEmail = sanitizeProductionPayerEmail(context?.auth?.token?.email || clientEmail);
        const refId = String(orderId || bookingId || 'servicio-noon').trim();
        const hasValidHttpCustomBackUrls = Boolean(customBackUrls?.success) &&
            Boolean(customBackUrls?.failure) &&
            Boolean(customBackUrls?.pending) &&
            /^https?:\/\//i.test(String(customBackUrls.success)) &&
            /^https?:\/\//i.test(String(customBackUrls.failure)) &&
            /^https?:\/\//i.test(String(customBackUrls.pending));
        const backUrls = hasValidHttpCustomBackUrls
            ? {
                success: String(customBackUrls.success).trim(),
                failure: String(customBackUrls.failure).trim(),
                pending: String(customBackUrls.pending).trim(),
            }
            : getBackUrls(refId, platform, returnBaseUrl || redirectOrigin, paymentType || (orderId && !bookingId ? 'order' : 'booking'));
        const safeItems = Array.isArray(inputItems) && inputItems.length > 0
            ? inputItems.map((it, idx) => ({
                id: String(it?.id || `${refId}_${idx}`),
                title: String(it?.title || title || 'Producto Noon').slice(0, 120),
                quantity: Math.max(1, Math.round(Number(it?.quantity) || 1)),
                unit_price: Math.max(1, Number(it?.unit_price) || cleanPrice),
                currency_id: config.currencyId,
            }))
            : [
                {
                    id: refId,
                    title: String(title || 'Reserva Noon').slice(0, 120),
                    quantity: 1,
                    unit_price: cleanPrice,
                    currency_id: config.currencyId,
                },
            ];
        // Calcular marketplace_fee autoritativamente en el servidor según los 3 planes unificados:
        // Plan Base (15%), Plan Pro (8%), Plan Integral (5%) sobre valor bruto del servicio o producto
        const feeComputation = await computeAuthoritativeMarketplaceFee({
            sellerId: sellerId ? String(sellerId) : null,
            paymentType: paymentType ? String(paymentType) : 'booking',
            bookingId: bookingId ? String(bookingId) : null,
            orderId: orderId ? String(orderId) : null,
            amountToCharge: cleanPrice,
            inputServiceTotalPrice: inputServiceTotalPrice !== undefined ? Number(inputServiceTotalPrice) : undefined,
            inputOrderSubtotal: inputOrderSubtotal !== undefined ? Number(inputOrderSubtotal) : undefined,
        });
        const safeMarketplaceFee = resolvedSellerToken ? feeComputation.marketplaceFee : 0;
        // Preparar el cuerpo de la preferencia de PRODUCCIÓN (init_point únicamente, sin sandbox)
        const preferenceBody = {
            items: safeItems,
            ...(safePayerEmail ? { payer: { email: safePayerEmail } } : {}),
            back_urls: backUrls,
            external_reference: refId,
            auto_return: 'approved',
            metadata: {
                type: paymentType || 'booking',
                recordId: refId,
                sellerId: sellerId ? String(sellerId) : null,
                clientId: authenticatedUid,
                planId: feeComputation.planId,
                commissionRate: feeComputation.commissionRate,
                grossBaseAmount: feeComputation.grossBaseAmount,
                platformFee: feeComputation.marketplaceFee,
            },
            ...(safeMarketplaceFee > 0 ? { marketplace_fee: safeMarketplaceFee } : {}),
            notification_url: `https://southamerica-east1-${process.env.GCLOUD_PROJECT || 'glow-77ada'}.cloudfunctions.net/mercadoPagoWebhook`,
        };
        const isHttpLocalhost = /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(backUrls.success);
        if (isHttpLocalhost) {
            delete preferenceBody.auto_return;
        }
        const preference = new mercadopago_1.Preference(client);
        let result;
        let usedRetryWithoutFee = false;
        try {
            result = await preference.create({ body: preferenceBody });
        }
        catch (prefErr) {
            // Reintento limpio si marketplace_fee requiere ajuste por configuración de cuenta, preservando auto_return en HTTPS
            usedRetryWithoutFee = true;
            const retryBody = { ...preferenceBody };
            delete retryBody.marketplace_fee;
            try {
                result = await preference.create({ body: retryBody });
            }
            catch {
                delete retryBody.auto_return;
                result = await preference.create({ body: retryBody });
            }
        }
        const returnedInitPoint = String(result?.init_point || '');
        console.log('[createPaymentPreference:DIAG]', {
            refId,
            sellerId: sellerId ? String(sellerId) : null,
            tokenSource,
            tokenPrefix: activeTokenPrefix,
            sellerMpUserId: diagSellerMpUserId,
            sellerMpNickname: diagSellerMpNickname,
            sellerLiveMode: diagSellerLiveMode,
            collectorId: result?.collector_id ?? null,
            hasInitPoint: Boolean(result?.init_point),
            hasSandboxInitPoint: Boolean(result?.sandbox_init_point),
            returnedUrlPrefix50: returnedInitPoint.slice(0, 50),
            backUrls,
            autoReturn: preferenceBody.auto_return || null,
            marketplaceFeeApplied: usedRetryWithoutFee ? 0 : safeMarketplaceFee,
            usedRetryWithoutFee,
            hasPayerEmail: Boolean(safePayerEmail),
        });
        if (!result?.init_point) {
            throw new functions.https.HttpsError('failed-precondition', 'Mercado Pago no devolvió un enlace productivo (init_point) válido.');
        }
        console.log('MP_PREFERENCE_DEBUG', {
            url: result.init_point,
            hasSandboxUrl: Boolean(result.sandbox_init_point),
            collectorId: result.collector_id,
            marketplaceFee: result.marketplace_fee,
            tokenSource,
            sellerLiveMode: diagSellerLiveMode,
        });
        return {
            preferenceId: result.id,
            initPoint: result.init_point,
            checkoutUrl: result.init_point,
            countryCode: countryCode,
            currencyId: config.currencyId,
            planId: feeComputation.planId,
            commissionRate: feeComputation.commissionRate,
            marketplaceFee: safeMarketplaceFee,
        };
    }
    catch (error) {
        console.error('❌ MP Error en createPaymentPreference:', error?.cause || error);
        throw new functions.https.HttpsError('internal', error?.message || 'No se pudo generar la orden de pago con Mercado Pago.');
    }
});
/* ==================================================================== */
/* 5B. CLOUD FUNCTION: createSubscriptionPreference                     */
/* Gestiona los 3 planes unificados (Base, Pro, Integral) en servidor   */
/* ==================================================================== */
exports.createSubscriptionPreference = functions
    .region('southamerica-east1')
    .https.onCall(async (data, context) => {
    try {
        const uid = String(context?.auth?.uid || '').trim();
        if (!uid) {
            throw new functions.https.HttpsError('unauthenticated', 'Debes iniciar sesión para gestionar tu suscripción.');
        }
        const rawPlanId = String(data?.planId || '').toLowerCase().trim();
        if (!['base', 'pro', 'integral', 'free', 'studio', 'market_free', 'market_pro'].includes(rawPlanId)) {
            throw new functions.https.HttpsError('invalid-argument', 'El plan seleccionado no es válido. Planes disponibles: base, pro, integral.');
        }
        const planId = normalizeServerPlanId(rawPlanId);
        const catalogItem = SERVER_UNIFIED_PLANS[planId];
        // Cambio a Plan Base ($0): aplicar de forma segura desde el servidor
        if (catalogItem.priceArs === 0) {
            await db
                .collection('users')
                .doc(uid)
                .set({
                plan: 'base',
                proPlan: 'base',
                marketPlan: 'base',
                isPro: false,
                subscriptionStatus: 'FREE',
                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            }, { merge: true });
            return {
                success: true,
                planId: 'base',
                checkoutUrl: null,
                preferenceId: null,
            };
        }
        const countryCode = String(data?.countryCode || 'AR').toUpperCase().trim();
        const client = (0, mercadopago_2.getMercadoPagoClient)(countryCode);
        const userSnap = await db.collection('users').doc(uid).get();
        const userDoc = userSnap.data() || {};
        const returnBase = typeof data?.returnBaseUrl === 'string' &&
            (data.returnBaseUrl.startsWith('https://') || data.returnBaseUrl.startsWith('noon://'))
            ? data.returnBaseUrl
            : 'https://glow-77ada.web.app/';
        const subPayerEmail = sanitizeProductionPayerEmail(context.auth?.token?.email || userDoc.email);
        const preference = new mercadopago_1.Preference(client);
        const result = await preference.create({
            body: {
                items: [
                    {
                        id: `plan_${planId}_${uid}`,
                        title: `Suscripción Mensual Noon - ${catalogItem.name}`,
                        quantity: 1,
                        unit_price: catalogItem.priceArs,
                        currency_id: 'ARS',
                    },
                ],
                ...(subPayerEmail ? { payer: { email: subPayerEmail } } : {}),
                back_urls: {
                    success: `${returnBase}plans?status=approved&plan=${planId}`,
                    pending: `${returnBase}plans?status=pending&plan=${planId}`,
                    failure: `${returnBase}plans?status=failure`,
                },
                external_reference: `SUB_${planId}_${uid}`,
                notification_url: `https://southamerica-east1-${process.env.GCLOUD_PROJECT || 'glow-77ada'}.cloudfunctions.net/mercadoPagoWebhook`,
            },
        });
        return {
            success: true,
            planId,
            preferenceId: result.id,
            initPoint: result.init_point,
            checkoutUrl: result.init_point || null,
        };
    }
    catch (error) {
        if (error instanceof functions.https.HttpsError)
            throw error;
        console.error('Error en createSubscriptionPreference:', error);
        throw new functions.https.HttpsError('internal', error?.message || 'No se pudo generar el checkout de suscripción.');
    }
});
/* ==================================================================== */
/* 5C. CLOUD FUNCTION: getMercadoPagoOAuthUrl                          */
/* Genera la URL oficial de autorización OAuth de Mercado Pago en backend */
/* ==================================================================== */
exports.getMercadoPagoOAuthUrl = functions
    .region('southamerica-east1')
    .runWith({ secrets: ['MP_CLIENT_ID', 'MP_CLIENT_SECRET'] })
    .https.onCall(async (_data, context) => {
    try {
        const uid = String(context?.auth?.uid || '').trim();
        if (!uid) {
            throw new functions.https.HttpsError('unauthenticated', 'Debes iniciar sesión para vincular tu cuenta de Mercado Pago.');
        }
        const clientId = String(process.env.MP_CLIENT_ID || '').trim();
        const clientSecret = String(process.env.MP_CLIENT_SECRET || '').trim();
        const projectId = String(process.env.GCLOUD_PROJECT || 'glow-77ada').trim();
        const redirectUri = String(process.env.MP_OAUTH_REDIRECT_URI ||
            `https://southamerica-east1-${projectId}.cloudfunctions.net/mercadoPagoOAuthCallback`).trim();
        if (!clientId) {
            throw new functions.https.HttpsError('failed-precondition', 'La integración OAuth oficial de Mercado Pago aún no tiene configurado el secreto MP_CLIENT_ID en el servidor.');
        }
        if (!clientSecret) {
            throw new functions.https.HttpsError('failed-precondition', 'La integración OAuth oficial de Mercado Pago aún no tiene configurado el secreto MP_CLIENT_SECRET en el servidor.');
        }
        // Generar state aleatorio de un solo uso vinculado al uid autenticado para prevenir CSRF
        const stateToken = crypto.randomBytes(24).toString('hex');
        const expiresAt = admin.firestore.Timestamp.fromMillis(Date.now() + 30 * 60 * 1000);
        await db.collection('mp_oauth_states').doc(stateToken).set({
            uid,
            used: false,
            redirectUri,
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
            expiresAt,
        });
        const url = `https://auth.mercadopago.com.ar/authorization?client_id=${encodeURIComponent(clientId)}&response_type=code&platform_id=mp&state=${encodeURIComponent(stateToken)}&redirect_uri=${encodeURIComponent(redirectUri)}`;
        return {
            success: true,
            url,
            authUrl: url,
        };
    }
    catch (error) {
        console.error('[getMercadoPagoOAuthUrl] Error iniciando OAuth de Mercado Pago:', error);
        if (error instanceof functions.https.HttpsError) {
            throw error;
        }
        throw new functions.https.HttpsError('failed-precondition', error?.message ||
            'No se pudo generar el enlace oficial de vinculación con Mercado Pago. Revisá la configuración en el servidor.');
    }
});
/* ==================================================================== */
/* 5D. CLOUD FUNCTION: mercadoPagoOAuthCallback                         */
/* Recibe `code` y `state` desde Mercado Pago, intercambia por          */
/* `access_token` / `refresh_token` usando MP_CLIENT_ID y               */
/* MP_CLIENT_SECRET, y guarda los tokens de forma segura en Firestore.  */
/* ==================================================================== */
exports.mercadoPagoOAuthCallback = functions
    .region('southamerica-east1')
    .runWith({ secrets: ['MP_CLIENT_ID', 'MP_CLIENT_SECRET'] })
    .https.onRequest(async (req, res) => {
    try {
        const oauthError = String(req.query.error || '').trim();
        const code = String(req.query.code || '').trim();
        const state = String(req.query.state || '').trim();
        if (oauthError) {
            res
                .status(400)
                .set('Content-Type', 'text/html; charset=utf-8')
                .send(renderOAuthResultHtml({
                success: false,
                title: 'Vinculación cancelada',
                message: 'No autorizaste la conexión con Mercado Pago. Podés volver a intentarlo desde Configuración Fiscal & Cuenta MP cuando quieras.',
            }));
            return;
        }
        if (!code || !state) {
            res
                .status(400)
                .set('Content-Type', 'text/html; charset=utf-8')
                .send(renderOAuthResultHtml({
                success: false,
                title: 'Enlace incompleto',
                message: 'Faltan parámetros de autorización (code o state). Iniciá nuevamente la vinculación desde la app Noon.',
            }));
            return;
        }
        const clientId = String(process.env.MP_CLIENT_ID || '').trim();
        const clientSecret = String(process.env.MP_CLIENT_SECRET || '').trim();
        const projectId = String(process.env.GCLOUD_PROJECT || 'glow-77ada').trim();
        const defaultRedirectUri = String(process.env.MP_OAUTH_REDIRECT_URI ||
            `https://southamerica-east1-${projectId}.cloudfunctions.net/mercadoPagoOAuthCallback`).trim();
        if (!clientId || !clientSecret) {
            console.error('[mercadoPagoOAuthCallback] Faltan secretos MP_CLIENT_ID o MP_CLIENT_SECRET.');
            res
                .status(500)
                .set('Content-Type', 'text/html; charset=utf-8')
                .send(renderOAuthResultHtml({
                success: false,
                title: 'Configuración pendiente en el servidor',
                message: 'No se encontraron las credenciales OAuth de Mercado Pago en el servidor. Contactá al equipo de soporte.',
            }));
            return;
        }
        // Validar y consumir el state de un solo uso de forma atómica
        const stateRef = db.collection('mp_oauth_states').doc(state);
        let resolvedUid = '';
        let resolvedRedirectUri = defaultRedirectUri;
        await db.runTransaction(async (tx) => {
            const stateSnap = await tx.get(stateRef);
            if (!stateSnap.exists) {
                throw new Error('STATE_INVALID');
            }
            const sData = stateSnap.data() || {};
            if (sData.used === true) {
                throw new Error('STATE_USED');
            }
            const expMillis = typeof sData.expiresAt?.toMillis === 'function' ? sData.expiresAt.toMillis() : 0;
            if (expMillis > 0 && Date.now() > expMillis) {
                throw new Error('STATE_EXPIRED');
            }
            resolvedUid = String(sData.uid || '').trim();
            if (!resolvedUid) {
                throw new Error('STATE_INVALID');
            }
            if (typeof sData.redirectUri === 'string' && sData.redirectUri.trim()) {
                resolvedRedirectUri = sData.redirectUri.trim();
            }
            tx.update(stateRef, {
                used: true,
                consumedAt: admin.firestore.FieldValue.serverTimestamp(),
            });
        });
        // Intercambiar `code` por `access_token` y `refresh_token` en la API oficial de Mercado Pago
        const tokenRes = await mpApiJsonRequest({
            method: 'POST',
            path: '/oauth/token',
            body: {
                client_id: clientId,
                client_secret: clientSecret,
                grant_type: 'authorization_code',
                code,
                redirect_uri: resolvedRedirectUri,
            },
        });
        const tokenData = tokenRes.data || {};
        const accessToken = String(tokenData.access_token || '').trim();
        const refreshToken = String(tokenData.refresh_token || '').trim();
        const mpUserId = String(tokenData.user_id || '').trim();
        const publicKey = String(tokenData.public_key || '').trim();
        const expiresIn = Number(tokenData.expires_in) || 15552000; // ~180 días por defecto en MP
        if (tokenRes.statusCode < 200 || tokenRes.statusCode >= 300 || !accessToken) {
            console.error('[mercadoPagoOAuthCallback] Error intercambiando code en MP:', tokenRes.statusCode, tokenData);
            res
                .status(502)
                .set('Content-Type', 'text/html; charset=utf-8')
                .send(renderOAuthResultHtml({
                success: false,
                title: 'No se pudo completar la vinculación',
                message: 'Mercado Pago rechazó el código de autorización o expiró. Volvé a Noon e intentá vincular tu cuenta nuevamente.',
            }));
            return;
        }
        // Consultar datos públicos de la cuenta MP vinculada (/users/me) para mostrar correo/alias limpio
        let publicMpEmail = '';
        let publicMpNickname = '';
        try {
            const meRes = await mpApiJsonRequest({
                method: 'GET',
                path: '/users/me',
                headers: {
                    Authorization: `Bearer ${accessToken}`,
                },
            });
            if (meRes.statusCode >= 200 && meRes.statusCode < 300 && meRes.data) {
                const rawEmail = String(meRes.data.email || '').trim();
                const lowerEmail = rawEmail.toLowerCase();
                if (rawEmail &&
                    !lowerEmail.includes('@testuser.com') &&
                    !lowerEmail.includes('test_user_')) {
                    publicMpEmail = rawEmail;
                }
                publicMpNickname = String(meRes.data.nickname || '').trim();
            }
        }
        catch (meErr) {
            console.warn('[mercadoPagoOAuthCallback] No se pudo consultar /users/me:', meErr);
        }
        const tokenExpiresAt = admin.firestore.Timestamp.fromMillis(Date.now() + expiresIn * 1000);
        // 1) Guardar credenciales sensibles EXCLUSIVAMENTE en subcolección privada bloqueada a clientes
        await db
            .collection('users')
            .doc(resolvedUid)
            .collection('private')
            .doc('mercadopago')
            .set({
            accessToken,
            access_token: accessToken,
            refreshToken,
            refresh_token: refreshToken,
            publicKey,
            mpUserId,
            user_id: mpUserId,
            tokenType: String(tokenData.token_type || 'Bearer'),
            scope: String(tokenData.scope || ''),
            expiresIn,
            expiresAt: tokenExpiresAt,
            liveMode: Boolean(tokenData.live_mode),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        }, { merge: true });
        // 2) Actualizar únicamente el estado público en users/{uid} (nunca guardar access_token en el doc público)
        const publicUserUpdate = {
            mpConnected: true,
            mpUserId,
            mpLiveMode: Boolean(tokenData.live_mode),
            mpConnectedAt: admin.firestore.FieldValue.serverTimestamp(),
            mpTokenExpiresAt: tokenExpiresAt,
            mpAccessToken: admin.firestore.FieldValue.delete(),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        };
        if (publicMpEmail) {
            publicUserUpdate.mpAccountEmail = publicMpEmail;
            publicUserUpdate.mpEmail = publicMpEmail;
        }
        if (publicMpNickname) {
            publicUserUpdate.mpNickname = publicMpNickname;
        }
        await db.collection('users').doc(resolvedUid).set(publicUserUpdate, { merge: true });
        res
            .status(200)
            .set('Content-Type', 'text/html; charset=utf-8')
            .send(renderOAuthResultHtml({
            success: true,
            title: 'Cuenta de Mercado Pago vinculada correctamente',
            message: 'Cuenta de Mercado Pago vinculada correctamente. Ya podés volver a Noon.',
            accountHint: publicMpEmail
                ? `Cuenta vinculada: ${publicMpEmail}`
                : mpUserId
                    ? `ID de cuenta Mercado Pago: ${mpUserId}`
                    : undefined,
        }));
    }
    catch (error) {
        console.error('[mercadoPagoOAuthCallback] Error procesando callback OAuth:', error);
        const code = String(error?.message || '');
        const friendlyMsg = code === 'STATE_EXPIRED'
            ? 'El enlace de vinculación venció. Volvé a tocar "Vincular con Mercado Pago" desde Noon.'
            : code === 'STATE_USED'
                ? 'Este enlace de vinculación ya fue utilizado. Volvé a Noon para verificar el estado de tu cuenta.'
                : 'Ocurrió un error al validar la respuesta de Mercado Pago. Intentá vincular nuevamente desde Noon.';
        res
            .status(400)
            .set('Content-Type', 'text/html; charset=utf-8')
            .send(renderOAuthResultHtml({
            success: false,
            title: 'No pudimos completar la vinculación',
            message: friendlyMsg,
        }));
    }
});
/* ==================================================================== */
/* HELPER: Envío de Push Remoto vía Expo + Guardado en `notifications`   */
/* ==================================================================== */
const postToExpoPushApi = (payload) => {
    return new Promise((resolve) => {
        try {
            const bodyString = JSON.stringify(payload);
            const req = https.request({
                hostname: 'exp.host',
                port: 443,
                path: '/--/api/v2/push/send',
                method: 'POST',
                headers: {
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                    'Content-Length': Buffer.byteLength(bodyString),
                },
            }, (res) => {
                res.on('data', () => { });
                res.on('end', () => resolve());
            });
            req.on('error', (err) => {
                console.warn('Error al enviar push a exp.host:', err);
                resolve();
            });
            req.write(bodyString);
            req.end();
        }
        catch (err) {
            console.warn('Excepción en postToExpoPushApi:', err);
            resolve();
        }
    });
};
const sendPushAndCreateInAppNotification = async (params) => {
    const { notificationId, userId, senderId, title, body, type, referenceId, bookingId, clientId, clientName, sellerId, sellerName, serviceTitle, amount, suggestedActions, } = params;
    const cleanUserId = String(userId || '').trim();
    if (!cleanUserId ||
        cleanUserId === 'guest_client' ||
        cleanUserId === 'guest_buyer' ||
        cleanUserId === 'pro_default') {
        console.warn('[sendPushAndCreateInAppNotification] Destinatario omitido (inválido o genérico):', {
            notificationId,
            userId: cleanUserId,
            type,
            bookingId: bookingId || referenceId,
        });
        return;
    }
    // 1. Crear/asegurar documento en colección `notifications` (con logging explícito de errores)
    try {
        await db
            .collection('notifications')
            .doc(notificationId)
            .set({
            recipientId: cleanUserId,
            userId: cleanUserId,
            ...(senderId ? { senderId } : {}),
            title,
            body,
            type,
            referenceId,
            ...(bookingId ? { bookingId } : {}),
            ...(clientId ? { clientId } : {}),
            ...(clientName ? { clientName } : {}),
            ...(sellerId ? { sellerId } : {}),
            ...(sellerName ? { sellerName } : {}),
            ...(serviceTitle ? { serviceTitle } : {}),
            ...(typeof amount === 'number' ? { amount } : {}),
            ...(Array.isArray(suggestedActions) && suggestedActions.length > 0
                ? { suggestedActions }
                : {}),
            read: false,
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
        }, { merge: true });
        console.log('[sendPushAndCreateInAppNotification] Notificación guardada en Firestore:', {
            notificationId,
            userId: cleanUserId,
            type,
            bookingId: bookingId || referenceId,
        });
    }
    catch (firestoreError) {
        console.error('[sendPushAndCreateInAppNotification] Error escribiendo en Firestore notifications:', {
            notificationId,
            userId: cleanUserId,
            type,
            message: firestoreError?.message || String(firestoreError),
            stack: firestoreError?.stack,
        });
        return;
    }
    // 2. Enviar push remoto vía Expo Push API en bloque separado para no afectar el guardado en Firestore
    try {
        const userDoc = await db.collection('users').doc(cleanUserId).get();
        const expoPushToken = userDoc.exists ? userDoc.data()?.expoPushToken : null;
        if (expoPushToken &&
            typeof expoPushToken === 'string' &&
            (expoPushToken.startsWith('ExponentPushToken[') ||
                expoPushToken.startsWith('ExpoPushToken['))) {
            await postToExpoPushApi({
                to: expoPushToken,
                sound: 'default',
                title,
                body,
                data: {
                    type,
                    referenceId,
                    ...(bookingId ? { bookingId } : {}),
                },
            });
        }
    }
    catch (pushError) {
        console.error('[sendPushAndCreateInAppNotification] Error enviando push remoto:', {
            notificationId,
            userId: cleanUserId,
            message: pushError?.message || String(pushError),
            stack: pushError?.stack,
        });
    }
};
/* ==================================================================== */
/* HELPERS: Disponibilidad horaria pública sanitizada (sin PII)         */
/* ==================================================================== */
// Solo turnos con pago aprobado / confirmados ocupan horario en `availability/{proId}/slots`
// Nunca incluir `PENDING` ni `PENDING_PAYMENT` ni `PAYMENT_FAILED`
const BLOCKING_BOOKING_STATUSES = new Set([
    'CONFIRMED',
    'RESCHEDULED',
    'PAID',
    'RESERVED',
    'TIME_SUGGESTED',
    'PROPOSED_RESCHEDULE',
]);
const normalizeTimeHHMMServer = (rawTime) => {
    const match = String(rawTime || '')
        .replace(/hs/gi, '')
        .trim()
        .match(/(\d{1,2}):(\d{2})/);
    if (!match)
        return '';
    const hh = String(Math.min(23, Math.max(0, parseInt(match[1], 10)))).padStart(2, '0');
    const mm = String(Math.min(59, Math.max(0, parseInt(match[2], 10)))).padStart(2, '0');
    return `${hh}:${mm}`;
};
const addMinutesToHHMMServer = (startTime, durationMinutes) => {
    const [hStr, mStr] = startTime.split(':');
    const total = Math.min(23 * 60 + 59, Math.max(0, (parseInt(hStr, 10) || 0) * 60 + (parseInt(mStr, 10) || 0) + Math.max(15, durationMinutes)));
    const hh = String(Math.floor(total / 60)).padStart(2, '0');
    const mm = String(total % 60).padStart(2, '0');
    return `${hh}:${mm}`;
};
const resolveBookingLocalDateIsoServer = (bookingData) => {
    const rawDate = String(bookingData.date || '').trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(rawDate)) {
        return rawDate.slice(0, 10);
    }
    const dmy = rawDate.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (dmy) {
        return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
    }
    const appt = bookingData.appointmentDate;
    let ms = null;
    if (typeof appt?.toMillis === 'function') {
        ms = appt.toMillis();
    }
    else if (typeof appt?.seconds === 'number') {
        ms = appt.seconds * 1000;
    }
    else if (typeof appt === 'number' && Number.isFinite(appt)) {
        ms = appt;
    }
    else if (typeof appt === 'string' && appt.trim()) {
        const parsed = new Date(appt.trim()).getTime();
        if (!Number.isNaN(parsed))
            ms = parsed;
    }
    if (ms !== null) {
        // Convertir a fecha calendario local de Argentina (UTC-3)
        const ar = new Date(ms - 3 * 3600 * 1000);
        const y = ar.getUTCFullYear();
        const m = String(ar.getUTCMonth() + 1).padStart(2, '0');
        const d = String(ar.getUTCDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    }
    return '';
};
const buildSanitizedAvailabilitySlot = (bookingId, bookingData) => {
    const status = String(bookingData?.status || '').toUpperCase().trim();
    if (!BLOCKING_BOOKING_STATUSES.has(status))
        return null;
    const paymentStatus = String(bookingData?.paymentStatus || '').toUpperCase().trim();
    if (paymentStatus &&
        paymentStatus !== 'APPROVED' &&
        paymentStatus !== 'PAID') {
        return null;
    }
    const date = resolveBookingLocalDateIsoServer(bookingData);
    const startTime = normalizeTimeHHMMServer(bookingData?.time || bookingData?.startTime);
    if (!date || !startTime)
        return null;
    const duration = Math.max(15, Math.min(480, Math.round(Number(bookingData?.duration || bookingData?.totalDuration || 60) || 60)));
    const endTime = addMinutesToHHMMServer(startTime, duration);
    return {
        id: bookingId,
        bookingId,
        date,
        startTime,
        endTime,
        duration,
        status,
    };
};
const syncBookingAvailabilitySlot = async (bookingId, beforeData, afterData) => {
    const prevProId = String(beforeData?.sellerId || beforeData?.professionalId || beforeData?.proId || '').trim();
    const nextProId = String(afterData?.sellerId || afterData?.professionalId || afterData?.proId || '').trim();
    // Si cambió de profesional o se eliminó el turno, limpiar el slot anterior
    if (prevProId && prevProId !== nextProId) {
        await db
            .collection('availability')
            .doc(prevProId)
            .collection('slots')
            .doc(bookingId)
            .delete()
            .catch(() => { });
    }
    if (!nextProId)
        return;
    const slotRef = db
        .collection('availability')
        .doc(nextProId)
        .collection('slots')
        .doc(bookingId);
    const sanitizedSlot = afterData ? buildSanitizedAvailabilitySlot(bookingId, afterData) : null;
    if (!sanitizedSlot) {
        await slotRef.delete().catch(() => { });
        return;
    }
    await slotRef
        .set({
        bookingId: sanitizedSlot.bookingId,
        date: sanitizedSlot.date,
        startTime: sanitizedSlot.startTime,
        endTime: sanitizedSlot.endTime,
        duration: sanitizedSlot.duration,
        status: sanitizedSlot.status,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true })
        .catch((err) => {
        console.warn('[AvailabilitySync] Error actualizando slot:', err);
    });
};
/* ==================================================================== */
/* 5E. CLOUD FUNCTION: getProfessionalBusySlots                         */
/* Devuelve ÚNICAMENTE { id, date, startTime, endTime, duration, status } */
/* de los turnos ocupados de un profesional (cero PII) e hidrata        */
/* `availability/{proId}/slots` para clientes en tiempo real.           */
/* ==================================================================== */
exports.getProfessionalBusySlots = functions
    .region('southamerica-east1')
    .https.onCall(async (data, _context) => {
    try {
        const proId = String(data?.proId || data?.sellerId || '').trim();
        if (!proId || proId === 'pro_default' || proId === '1') {
            return { success: true, proId: proId || '', slots: [] };
        }
        const [bySellerSnap, byProSnap] = await Promise.all([
            db.collection('bookings').where('sellerId', '==', proId).get(),
            db.collection('bookings').where('professionalId', '==', proId).get(),
        ]);
        const merged = new Map();
        bySellerSnap.forEach((docSnap) => merged.set(docSnap.id, docSnap.data() || {}));
        byProSnap.forEach((docSnap) => {
            if (!merged.has(docSnap.id)) {
                merged.set(docSnap.id, docSnap.data() || {});
            }
        });
        const slots = [];
        const batch = db.batch();
        let batchOps = 0;
        merged.forEach((bookingData, bookingId) => {
            const slot = buildSanitizedAvailabilitySlot(bookingId, bookingData);
            if (slot) {
                slots.push(slot);
                if (batchOps < 400) {
                    const slotRef = db
                        .collection('availability')
                        .doc(proId)
                        .collection('slots')
                        .doc(bookingId);
                    batch.set(slotRef, {
                        bookingId: slot.bookingId,
                        date: slot.date,
                        startTime: slot.startTime,
                        endTime: slot.endTime,
                        duration: slot.duration,
                        status: slot.status,
                        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                    }, { merge: true });
                    batchOps += 1;
                }
            }
        });
        if (batchOps > 0) {
            await batch.commit().catch(() => { });
        }
        return {
            success: true,
            proId,
            slots,
        };
    }
    catch (error) {
        console.error('[getProfessionalBusySlots] Error:', error);
        throw new functions.https.HttpsError('internal', error?.message || 'No se pudo consultar la disponibilidad horaria del profesional.');
    }
});
/* ==================================================================== */
/* 6. TRIGGER: Nuevo Turno / Cambio de Estado (bookings/{bookingId})    */
/* Notifica al Profesional al confirmarse (PAID/CONFIRMED) y al Cliente */
/* si el turno es reprogramado o cancelado, y sincroniza `availability`.*/
/* ==================================================================== */
exports.onBookingStatusWrite = functions
    .region('southamerica-east1')
    .firestore.document('bookings/{bookingId}')
    .onWrite(async (change, context) => {
    const bookingId = String(context.params.bookingId || '');
    try {
        const beforeExists = change.before.exists;
        const afterExists = change.after.exists;
        const before = beforeExists ? change.before.data() || {} : null;
        const after = afterExists ? change.after.data() || {} : null;
        const beforeStatus = String(before?.status || '').toUpperCase().trim();
        const afterStatus = String(after?.status || '').toUpperCase().trim();
        const proId = String(after?.sellerId || after?.professionalId || after?.proId || after?.providerId || '').trim();
        const clientId = String(after?.clientId || after?.buyerId || after?.userId || '').trim();
        // Log de diagnóstico inmediato en cada escritura de `bookings/{bookingId}`
        console.log('[onBookingStatusWrite] Evento recibido:', {
            bookingId,
            beforeExists,
            afterExists,
            beforeStatus: beforeStatus || null,
            afterStatus: afterStatus || null,
            rawBeforeStatus: before?.status ?? null,
            rawAfterStatus: after?.status ?? null,
            proId: proId || null,
            clientId: clientId || null,
        });
        // Sincronizar disponibilidad pública sin PII (`availability/{proId}/slots/{bookingId}`)
        // Aislado en try/catch propio para que nunca bloquee la creación de notificaciones
        try {
            await syncBookingAvailabilitySlot(bookingId, before, after);
        }
        catch (availErr) {
            console.error('[onBookingStatusWrite] Error sincronizando availability (no bloqueante):', {
                bookingId,
                message: availErr?.message || String(availErr),
            });
        }
        if (!after)
            return null;
        const prevStatus = beforeStatus;
        const nextStatus = afterStatus;
        const serviceName = String(after.serviceTitle ||
            after.serviceName ||
            after.services?.[0]?.title ||
            'Servicio Noon').trim();
        const clientName = String(after.clientName || 'Cliente Noon').trim();
        const rawProCandidates = [
            after.businessName,
            after.nick,
            after.nickname,
            after.sellerName,
            after.professionalName,
            after.proName,
        ].filter((v) => {
            const s = String(v || '').trim().toLowerCase();
            return (s &&
                !s.includes('@') &&
                s !== 'vendedor noon' &&
                s !== 'vendedor' &&
                s !== 'profesional' &&
                s !== 'profesional noon');
        });
        const proName = String(rawProCandidates[0] || 'Profesional').trim();
        const dateTimeLabel = [after.date, after.time ? `${after.time} hs` : '']
            .filter(Boolean)
            .join(' • ');
        // A) Reserva confirmada -> Notificar al PROFESIONAL y al CLIENTE en `notifications`
        // Dispara siempre que afterStatus pase a CONFIRMED (desde cualquier estado distinto de CONFIRMED)
        // o cuando pase a PAID / RESERVED desde un estado no confirmado.
        const isConfirmedTransition = (nextStatus === 'CONFIRMED' && prevStatus !== 'CONFIRMED') ||
            ((nextStatus === 'PAID' || nextStatus === 'RESERVED') &&
                prevStatus !== 'CONFIRMED' &&
                prevStatus !== 'PAID' &&
                prevStatus !== 'RESERVED');
        if (isConfirmedTransition) {
            const depositAmt = Number(after.depositAmount ?? after.depositHold ?? 0) || 0;
            const depositLabel = depositAmt > 0 ? `$${Math.round(depositAmt).toLocaleString('es-AR')} ARS` : 'tu seña';
            console.log('[onBookingStatusWrite] Transición a confirmación detectada, creando notificaciones:', {
                bookingId,
                beforeStatus: prevStatus || null,
                afterStatus: nextStatus || null,
                proId: proId || null,
                clientId: clientId || null,
            });
            const notifPromises = [];
            // 1. Notificación para el PROFESIONAL (nuevo turno confirmado)
            if (proId) {
                notifPromises.push(sendPushAndCreateInAppNotification({
                    notificationId: `notif_booking_${bookingId}_paid_${proId}`,
                    userId: proId,
                    senderId: clientId || undefined,
                    title: '✨ Nuevo turno confirmado',
                    body: `${clientName} reservó ${serviceName}${dateTimeLabel ? ` (${dateTimeLabel})` : ''}. Seña acreditada: ${depositLabel}.`,
                    type: 'NEW_BOOKING',
                    bookingId,
                    referenceId: bookingId,
                    clientId,
                    clientName,
                    sellerId: proId,
                    sellerName: proName,
                    serviceTitle: serviceName,
                    amount: depositAmt,
                    suggestedActions: [
                        { id: 'view_agenda', label: 'Ver en agenda' },
                        { id: 'offer_slot', label: 'Recomendar horario' },
                        { id: 'contact_client', label: 'Contactar cliente' },
                    ],
                }));
            }
            else {
                console.warn('[onBookingStatusWrite] Reserva confirmada sin proId/sellerId:', { bookingId });
            }
            // 2. Notificación para el CLIENTE (confirmación de reserva y seña abonada)
            if (clientId) {
                notifPromises.push(sendPushAndCreateInAppNotification({
                    notificationId: `notif_booking_${bookingId}_confirmed_client_${clientId}`,
                    userId: clientId,
                    senderId: proId || undefined,
                    title: '✅ ¡Reserva confirmada!',
                    body: `Se acreditó ${depositLabel} por ${serviceName} con ${proName}${dateTimeLabel ? ` (${dateTimeLabel})` : ''}. Ya tenés disponible tu código QR en Mis Turnos.`,
                    type: 'BOOKING_CONFIRMED',
                    bookingId,
                    referenceId: bookingId,
                    clientId,
                    clientName,
                    sellerId: proId,
                    sellerName: proName,
                    serviceTitle: serviceName,
                    amount: depositAmt,
                    suggestedActions: [
                        { id: 'view_bookings', label: 'Ver Mis Turnos' },
                    ],
                }));
            }
            else {
                console.warn('[onBookingStatusWrite] Reserva confirmada sin clientId/userId:', { bookingId });
            }
            await Promise.all(notifPromises);
        }
        else {
            console.log('[onBookingStatusWrite] Sin transición a CONFIRMED, omitiendo notificación de confirmación:', {
                bookingId,
                beforeStatus: prevStatus || null,
                afterStatus: nextStatus || null,
            });
        }
        // B) Turno Reprogramado -> Notificar al Vendedor
        const prevRescheduleCount = Number(before?.rescheduleCount || 0);
        const nextRescheduleCount = Number(after?.rescheduleCount || 0);
        const dateOrTimeChanged = Boolean(before) &&
            ((before?.date && after?.date && before.date !== after.date) ||
                (before?.time && after?.time && before.time !== after.time));
        const isRescheduled = (nextStatus === 'RESCHEDULED' && prevStatus !== 'RESCHEDULED') ||
            nextRescheduleCount > prevRescheduleCount ||
            dateOrTimeChanged;
        if (isRescheduled && proId) {
            const previousLabel = [
                after.previousDate || before?.date,
                after.previousTime || before?.time
                    ? `${after.previousTime || before?.time} hs`
                    : '',
            ]
                .filter(Boolean)
                .join(' • ');
            await sendPushAndCreateInAppNotification({
                notificationId: `notif_booking_${bookingId}_rescheduled_${nextRescheduleCount || 1}_${proId}`,
                userId: proId,
                senderId: clientId || undefined,
                title: '🔄 Turno reprogramado',
                body: `${clientName} cambió ${serviceName}${previousLabel ? ` (antes: ${previousLabel})` : ''}${dateTimeLabel ? ` al ${dateTimeLabel}` : ''}. El horario anterior ya quedó libre.`,
                type: 'BOOKING_RESCHEDULED',
                bookingId,
                referenceId: bookingId,
                clientId,
                clientName,
                sellerId: proId,
                sellerName: proName,
                serviceTitle: serviceName,
                suggestedActions: [
                    { id: 'view_agenda', label: 'Ver en agenda' },
                    { id: 'offer_slot', label: 'Recomendar horario' },
                    { id: 'contact_client', label: 'Contactar cliente' },
                ],
            });
        }
        // C) Cancelación fuera de término (<24hs -> CANCELLED_LATE): respaldo idempotente de acreditación al vendedor + notificación
        if (nextStatus === 'CANCELLED_LATE' && prevStatus !== 'CANCELLED_LATE' && proId) {
            const depositAmt = Math.max(0, Number(after.retainedDepositAmount ?? after.depositAmount ?? after.depositHold ?? 0) || 0);
            if (depositAmt > 0 && after.lateFeeCredited !== true) {
                const movementId = `mov_late_cancel_${bookingId}`;
                await db.runTransaction(async (tx) => {
                    const bkRef = db.collection('bookings').doc(bookingId);
                    const freshBk = await tx.get(bkRef);
                    if (freshBk.data()?.lateFeeCredited === true)
                        return;
                    const sellerRef = db.collection('users').doc(proId);
                    const sellerSnap = await tx.get(sellerRef);
                    if (sellerSnap.exists) {
                        tx.update(sellerRef, {
                            balance: admin.firestore.FieldValue.increment(depositAmt),
                            walletBalance: admin.firestore.FieldValue.increment(depositAmt),
                            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                        });
                    }
                    tx.set(db.collection('wallet_movements').doc(movementId), {
                        id: movementId,
                        sellerId: proId,
                        userId: proId,
                        clientId,
                        clientName,
                        bookingId,
                        serviceTitle: serviceName,
                        type: 'RETENTION_LATE_CANCELLATION',
                        amount: depositAmt,
                        currency: after.currency || 'ARS',
                        description: 'Seña retenida por cancelación fuera de término (<24hs)',
                        status: 'CREDITED',
                        createdAt: admin.firestore.FieldValue.serverTimestamp(),
                    }, { merge: true });
                    tx.update(bkRef, {
                        lateFeeCredited: true,
                        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                    });
                });
            }
            await sendPushAndCreateInAppNotification({
                notificationId: `notif_booking_${bookingId}_cancelled_late_${proId}`,
                userId: proId,
                senderId: clientId || undefined,
                title: '💰 Cancelación <24hs • Seña acreditada',
                body: `${clientName} canceló ${serviceName} con menos de 24 hs. Se acreditaron $${depositAmt.toLocaleString('es-AR')} ARS en tu billetera.`,
                type: 'BOOKING_CANCELLED_LATE',
                bookingId,
                referenceId: bookingId,
                clientId,
                clientName,
                sellerId: proId,
                sellerName: proName,
                serviceTitle: serviceName,
                amount: depositAmt,
                suggestedActions: [
                    { id: 'view_wallet', label: 'Ver billetera' },
                    { id: 'offer_slot', label: 'Recomendar horario' },
                    { id: 'contact_client', label: 'Contactar cliente' },
                ],
            });
        }
        // D) Cancelación en término (>=24hs -> CANCELLED_ON_TIME)
        if (nextStatus === 'CANCELLED_ON_TIME' && prevStatus !== 'CANCELLED_ON_TIME' && proId) {
            const depositAmt = Math.max(0, Number(after.refundAmountToClient ?? after.depositAmount ?? after.depositHold ?? 0) || 0);
            await sendPushAndCreateInAppNotification({
                notificationId: `notif_booking_${bookingId}_cancelled_ontime_${proId}`,
                userId: proId,
                senderId: clientId || undefined,
                title: '📅 Turno cancelado en término',
                body: `${clientName} canceló ${serviceName}${dateTimeLabel ? ` (${dateTimeLabel})` : ''} con más de 24 hs de anticipación. El horario volvió a quedar libre.`,
                type: 'BOOKING_CANCELLED_ON_TIME',
                bookingId,
                referenceId: bookingId,
                clientId,
                clientName,
                sellerId: proId,
                sellerName: proName,
                serviceTitle: serviceName,
                amount: depositAmt,
                suggestedActions: [
                    { id: 'view_agenda', label: 'Ver en agenda' },
                    { id: 'offer_slot', label: 'Recomendar horario' },
                    { id: 'contact_client', label: 'Contactar cliente' },
                ],
            });
        }
        // E) Cancelaciones heredadas -> Notificar al Cliente
        const isNowCancelled = nextStatus === 'CANCELLED' ||
            nextStatus === 'CANCELLED_BY_CLIENT' ||
            nextStatus === 'CANCELLED_BY_PRO';
        const wasAlreadyCancelled = prevStatus === 'CANCELLED' ||
            prevStatus === 'CANCELLED_BY_CLIENT' ||
            prevStatus === 'CANCELLED_BY_PRO';
        if (isNowCancelled && !wasAlreadyCancelled && clientId) {
            await sendPushAndCreateInAppNotification({
                notificationId: `notif_booking_${bookingId}_cancelled_${clientId}`,
                userId: clientId,
                title: '⚠️ Turno Cancelado',
                body: `Tu turno de ${serviceName} con ${proName} ha sido cancelado.`,
                type: 'booking',
                bookingId,
                referenceId: bookingId,
            });
        }
        return null;
    }
    catch (error) {
        console.error('[onBookingStatusWrite] Error procesando cambio de estado de reserva:', {
            bookingId,
            message: error?.message || String(error),
            stack: error?.stack || null,
        });
        return null;
    }
});
/* ==================================================================== */
/* 7. TRIGGER: Nueva Venta / Envío (orders/{orderId})                   */
/* Notifica al Vendedor cuando pasa a PAID y al Comprador cuando el     */
/* vendedor carga el código de envío (SHIPPED).                         */
/* ==================================================================== */
exports.onOrderStatusWrite = functions
    .region('southamerica-east1')
    .firestore.document('orders/{orderId}')
    .onWrite(async (change, context) => {
    if (!change.after.exists)
        return null;
    const orderId = String(context.params.orderId || '');
    const before = change.before.exists ? change.before.data() || {} : null;
    const after = change.after.data() || {};
    const prevStatus = String(before?.status || '').toUpperCase();
    const nextStatus = String(after?.status || '').toUpperCase();
    const sellerId = String(after.sellerId || '').trim();
    const buyerId = String(after.buyerId || '').trim();
    const buyerName = String(after.buyerName || 'Cliente Noon').trim();
    const storeName = String(after.storeName || after.sellerName || 'Tienda Noon Market').trim();
    const itemTitle = String(after.itemTitle || 'Compra Noon Market').trim();
    const shortId = orderId.slice(0, 6).toUpperCase();
    // A) Orden pasa a PAID -> Notificar al Vendedor
    if (nextStatus === 'PAID' && prevStatus !== 'PAID' && sellerId) {
        await sendPushAndCreateInAppNotification({
            notificationId: `notif_order_${orderId}_paid_${sellerId}`,
            userId: sellerId,
            title: '🛍️ ¡Nueva Venta Confirmada!',
            body: `${buyerName} abonó la Orden #${shortId} (${itemTitle}). Lista para preparar y despachar.`,
            type: 'order',
            referenceId: orderId,
        });
    }
    // B) Vendedor carga código de envío (SHIPPED) -> Notificar al Comprador
    if (nextStatus === 'SHIPPED' && prevStatus !== 'SHIPPED' && buyerId) {
        const carrier = String(after.shippingCarrier || after.carrier || 'Envío').trim();
        const trackingCode = String(after.shippingCode || after.trackingCode || 'Listo para retirar').trim();
        await sendPushAndCreateInAppNotification({
            notificationId: `notif_order_${orderId}_shipped_${buyerId}`,
            userId: buyerId,
            title: '🚚 ¡Tu compra está en camino!',
            body: `${storeName} despachó tu Orden #${shortId} (${carrier}: ${trackingCode}).`,
            type: 'order',
            referenceId: orderId,
        });
    }
    return null;
});
/* ==================================================================== */
/* HELPERS: Regla 24 hs en servidor, permisos admin y API Refunds MP    */
/* ==================================================================== */
const EXPIRED_24H_REFUND_ERROR = 'El plazo de 24 horas para solicitar el reembolso ya venció.';
const parseFirestoreDateToMillis = (value) => {
    if (!value)
        return null;
    if (typeof value?.toMillis === 'function') {
        const ms = value.toMillis();
        return Number.isFinite(ms) ? ms : null;
    }
    if (typeof value?.seconds === 'number') {
        return value.seconds * 1000;
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value;
    }
    if (typeof value === 'string' && value.trim()) {
        const parsed = new Date(value.trim()).getTime();
        return Number.isNaN(parsed) ? null : parsed;
    }
    return null;
};
/**
 * Calcula horas restantes hasta el inicio del turno usando exclusivamente la hora del servidor.
 * Parsea fechas locales sin zona horaria asumiendo Argentina (-03:00) para evitar desfase UTC.
 */
const computeHoursUntilBookingServer = (bookingData) => {
    const nowMs = admin.firestore.Timestamp.now().toMillis();
    const scheduledMs = parseFirestoreDateToMillis(bookingData.scheduledAt);
    if (scheduledMs !== null) {
        return (scheduledMs - nowMs) / (1000 * 60 * 60);
    }
    const apptMs = parseFirestoreDateToMillis(bookingData.appointmentDate);
    if (apptMs !== null) {
        return (apptMs - nowMs) / (1000 * 60 * 60);
    }
    const rawDate = String(bookingData.date || '').trim();
    const rawTimeMatch = String(bookingData.time || '14:00')
        .trim()
        .match(/(\d{1,2}):(\d{2})/);
    const hh = rawTimeMatch ? rawTimeMatch[1].padStart(2, '0') : '14';
    const mm = rawTimeMatch ? rawTimeMatch[2] : '00';
    if (/^\d{4}-\d{2}-\d{2}/.test(rawDate)) {
        const isoDatePart = rawDate.slice(0, 10);
        const parsedMs = new Date(`${isoDatePart}T${hh}:${mm}:00-03:00`).getTime();
        if (!Number.isNaN(parsedMs)) {
            return (parsedMs - nowMs) / (1000 * 60 * 60);
        }
    }
    const dmyMatch = rawDate.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (dmyMatch) {
        const dd = dmyMatch[1].padStart(2, '0');
        const mo = dmyMatch[2].padStart(2, '0');
        const yyyy = dmyMatch[3];
        const parsedMs = new Date(`${yyyy}-${mo}-${dd}T${hh}:${mm}:00-03:00`).getTime();
        if (!Number.isNaN(parsedMs)) {
            return (parsedMs - nowMs) / (1000 * 60 * 60);
        }
    }
    if (rawDate.toLowerCase().includes('hoy')) {
        const nowAr = new Date(nowMs - 3 * 3600 * 1000);
        const y = nowAr.getUTCFullYear();
        const m = String(nowAr.getUTCMonth() + 1).padStart(2, '0');
        const d = String(nowAr.getUTCDate()).padStart(2, '0');
        const todayTarget = new Date(`${y}-${m}-${d}T${hh}:${mm}:00-03:00`).getTime();
        return (todayTarget - nowMs) / (1000 * 60 * 60);
    }
    // Si no se puede determinar una fecha de turno válida, fallar cerrado (< 24h)
    return -1;
};
/**
 * Calcula horas transcurridas desde el pago o creación de una orden de Market usando la hora del servidor.
 */
const computeHoursSinceOrderServer = (orderData) => {
    const nowMs = admin.firestore.Timestamp.now().toMillis();
    const refMs = parseFirestoreDateToMillis(orderData.paidAt) ??
        parseFirestoreDateToMillis(orderData.createdAt);
    if (refMs === null) {
        return Number.POSITIVE_INFINITY;
    }
    return (nowMs - refMs) / (1000 * 60 * 60);
};
const isCallerAdminServer = async (callerUid, context) => {
    const token = context?.auth?.token;
    if (token?.admin === true || String(token?.role || '').toLowerCase() === 'admin') {
        return true;
    }
    try {
        const callerDoc = await db.collection('users').doc(callerUid).get();
        const cData = callerDoc.data() || {};
        return (cData.isAdmin === true ||
            String(cData.role || '').toLowerCase() === 'admin');
    }
    catch {
        return false;
    }
};
/**
 * Llama a POST https://api.mercadopago.com/v1/payments/{mpPaymentId}/refunds
 * - Para reembolso total (`amount` omitido): envía POST SIN CUERPO.
 * - Para reembolso parcial (`amount > 0`): envía `{ amount }`.
 */
const callMercadoPagoRefundApi = (params) => {
    return new Promise((resolve, reject) => {
        const { mpPaymentId, accessToken, amount, idempotencyKey } = params;
        const isPartial = typeof amount === 'number' && amount > 0;
        const bodyString = isPartial ? JSON.stringify({ amount: Number(amount) }) : '';
        const headers = {
            Authorization: `Bearer ${accessToken}`,
            Accept: 'application/json',
            'X-Idempotency-Key': idempotencyKey,
        };
        if (isPartial) {
            headers['Content-Type'] = 'application/json';
            headers['Content-Length'] = Buffer.byteLength(bodyString);
        }
        const req = https.request({
            hostname: 'api.mercadopago.com',
            port: 443,
            path: `/v1/payments/${encodeURIComponent(mpPaymentId)}/refunds`,
            method: 'POST',
            headers,
        }, (res) => {
            let raw = '';
            res.on('data', (chunk) => {
                raw += chunk;
            });
            res.on('end', () => {
                let parsed = {};
                try {
                    parsed = raw ? JSON.parse(raw) : {};
                }
                catch {
                    parsed = { raw };
                }
                resolve({ statusCode: res.statusCode || 500, data: parsed });
            });
        });
        req.on('error', (err) => reject(err));
        if (isPartial) {
            req.write(bodyString);
        }
        req.end();
    });
};
const executeMercadoPagoRefundCore = async (params) => {
    const { data, context, strictMerchantOrAdminOnly, requireOAuthPaymentAndToken, forceFullRefund, } = params;
    // 1. Validar identidad estrictamente desde Firebase Auth token verificado
    const callerUid = String(context?.auth?.uid || '').trim();
    if (!callerUid) {
        throw new functions.https.HttpsError('unauthenticated', 'Debes iniciar sesión para procesar un reembolso.');
    }
    const rawOrderId = String(data?.orderId || '').trim();
    const rawBookingId = String(data?.bookingId || '').trim();
    const rawRecordId = String(data?.recordId || rawOrderId || rawBookingId || '').trim();
    const explicitType = String(data?.type || '').toLowerCase().trim();
    const requestedAmount = !forceFullRefund && data?.amount !== undefined && data?.amount !== null
        ? Number(data.amount)
        : undefined;
    const cleanReason = String(data?.reason || 'Cancelación con reembolso en Noon').trim();
    if (!rawRecordId) {
        throw new functions.https.HttpsError('invalid-argument', 'Se requiere el identificador de la orden o turno ("orderId", "bookingId" o "recordId").');
    }
    // Resolver colección (`orders` vs `bookings`)
    let type;
    let recordRef;
    let recordSnap;
    if (explicitType === 'order' || (!explicitType && rawOrderId && !rawBookingId)) {
        type = 'order';
        recordRef = db.collection('orders').doc(rawRecordId);
        recordSnap = await recordRef.get();
    }
    else if (explicitType === 'booking' || (!explicitType && rawBookingId && !rawOrderId)) {
        type = 'booking';
        recordRef = db.collection('bookings').doc(rawRecordId);
        recordSnap = await recordRef.get();
    }
    else {
        // Si solo llegó recordId sin type, buscar primero en `orders` y luego en `bookings`
        const orderTryRef = db.collection('orders').doc(rawRecordId);
        const orderTrySnap = await orderTryRef.get();
        if (orderTrySnap.exists) {
            type = 'order';
            recordRef = orderTryRef;
            recordSnap = orderTrySnap;
        }
        else {
            type = 'booking';
            recordRef = db.collection('bookings').doc(rawRecordId);
            recordSnap = await recordRef.get();
        }
    }
    const collectionName = type === 'order' ? 'orders' : 'bookings';
    const recordId = rawRecordId;
    if (!recordSnap.exists) {
        throw new functions.https.HttpsError('not-found', `No se encontró el registro ${collectionName}/${recordId}.`);
    }
    const recordData = recordSnap.data() || {};
    const currentStatus = String(recordData.status || '').toUpperCase();
    if (currentStatus === 'REFUNDED') {
        throw new functions.https.HttpsError('already-exists', 'Este pago ya fue reembolsado anteriormente.');
    }
    const merchantId = type === 'order'
        ? String(recordData.sellerId || recordData.vendorId || '').trim()
        : String(recordData.sellerId || recordData.professionalId || recordData.proId || '').trim();
    const clientOrBuyerId = type === 'order'
        ? String(recordData.buyerId || recordData.clientId || '').trim()
        : String(recordData.clientId || '').trim();
    const isMerchantCaller = Boolean(merchantId && callerUid === merchantId);
    const isClientCaller = Boolean(clientOrBuyerId && callerUid === clientOrBuyerId);
    const isAdminCaller = await isCallerAdminServer(callerUid, context);
    // 2. Validar permisos del usuario autenticado
    if (strictMerchantOrAdminOnly) {
        if (!isMerchantCaller && !isAdminCaller) {
            throw new functions.https.HttpsError('permission-denied', 'Solo el vendedor/profesional titular o un administrador puede emitir este reembolso.');
        }
    }
    else if (type === 'order') {
        if (!isMerchantCaller && !isAdminCaller) {
            throw new functions.https.HttpsError('permission-denied', 'Solo el Vendedor titular de la tienda o un administrador puede cancelar y reembolsar una orden.');
        }
    }
    else if (!isMerchantCaller && !isClientCaller && !isAdminCaller) {
        throw new functions.https.HttpsError('permission-denied', 'No tienes permisos para cancelar o reembolsar este turno.');
    }
    if (type === 'order' &&
        (currentStatus === 'SHIPPED' || currentStatus === 'DELIVERED' || currentStatus === 'COMPLETED')) {
        throw new functions.https.HttpsError('failed-precondition', 'Solo se pueden reembolsar órdenes antes de ser despachadas o entregadas.');
    }
    // 3. VALIDACIÓN OBLIGATORIA DE 24 HORAS EN BACKEND (siempre con reloj/timestamp del servidor)
    if (type === 'booking') {
        const hoursUntilBooking = computeHoursUntilBookingServer(recordData);
        if (hoursUntilBooking < 24) {
            throw new functions.https.HttpsError('failed-precondition', EXPIRED_24H_REFUND_ERROR);
        }
    }
    else {
        const hoursSinceOrder = computeHoursSinceOrderServer(recordData);
        if (hoursSinceOrder > 24) {
            throw new functions.https.HttpsError('failed-precondition', EXPIRED_24H_REFUND_ERROR);
        }
    }
    // 4. Determinar monto original y monto a reembolsar
    const orderItemsArray = Array.isArray(recordData.items) ? recordData.items : [];
    const computedItemsSum = orderItemsArray.reduce((acc, it) => acc +
        (Number(it?.subtotal) ||
            (Number(it?.price) || 0) * Math.max(1, Number(it?.quantity) || 1)), 0);
    const originalPaidAmount = type === 'order'
        ? Number(recordData.totalAmount || recordData.amount || computedItemsSum || 0)
        : Number(recordData.depositAmount ||
            recordData.depositHold ||
            recordData.totalPaid ||
            0);
    const isPartialRefund = forceFullRefund || type === 'order'
        ? false
        : typeof requestedAmount === 'number' &&
            requestedAmount > 0 &&
            requestedAmount < originalPaidAmount;
    const finalRefundAmount = isPartialRefund
        ? Math.round(requestedAmount)
        : Math.max(1, Math.round(originalPaidAmount));
    // 5. Leer paymentId y access_token OAuth del vendedor/profesional
    const mpPaymentId = String(recordData.mpPaymentId ||
        recordData.paymentId ||
        recordData.collectionId ||
        '').trim();
    const oauthSellerToken = merchantId ? await getMerchantMpAccessToken(merchantId) : '';
    let fallbackPlatformToken = '';
    if (!requireOAuthPaymentAndToken && !oauthSellerToken) {
        try {
            fallbackPlatformToken = getPlatformMpAccessToken();
        }
        catch { }
    }
    const sellerAccessToken = requireOAuthPaymentAndToken
        ? oauthSellerToken
        : oauthSellerToken || fallbackPlatformToken;
    if (requireOAuthPaymentAndToken) {
        if (!mpPaymentId || !/^\d+$/.test(mpPaymentId)) {
            throw new functions.https.HttpsError('failed-precondition', 'La orden no tiene un paymentId válido de Mercado Pago registrado para reembolsar.');
        }
        if (!sellerAccessToken) {
            throw new functions.https.HttpsError('failed-precondition', 'El vendedor/profesional no tiene un access_token de Mercado Pago vinculado por OAuth.');
        }
    }
    let refundId = `ref_${type}_${recordId}_${Date.now()}`;
    let mpApiStatus = 'approved';
    // 6. Llamar a POST https://api.mercadopago.com/v1/payments/{paymentId}/refunds (sin cuerpo para reembolso total)
    if (mpPaymentId && /^\d+$/.test(mpPaymentId) && sellerAccessToken) {
        const mpResult = await callMercadoPagoRefundApi({
            mpPaymentId,
            accessToken: sellerAccessToken,
            amount: isPartialRefund ? finalRefundAmount : undefined,
            idempotencyKey: `noon_refund_${type}_${recordId}_${Date.now()}`,
        });
        if (mpResult.statusCode >= 200 && mpResult.statusCode < 300) {
            refundId = String(mpResult.data?.id || refundId);
            mpApiStatus = String(mpResult.data?.status || 'approved');
        }
        else {
            const mpErrorMsg = mpResult.data?.message ||
                mpResult.data?.error ||
                `Error ${mpResult.statusCode} en API de Mercado Pago`;
            throw new functions.https.HttpsError('failed-precondition', `Mercado Pago rechazó el reembolso del pago #${mpPaymentId}: ${mpErrorMsg}`);
        }
    }
    const refundedByRole = isAdminCaller && !isMerchantCaller
        ? 'admin'
        : isMerchantCaller
            ? type === 'order'
                ? 'seller'
                : 'professional'
            : 'client';
    // 7. Actualizar documento en Firestore con estado REFUNDED, refundId y timestamp
    const updatePayload = {
        status: 'REFUNDED',
        paymentStatus: 'REFUNDED',
        refundId,
        mpRefundId: refundId,
        refundedAmount: finalRefundAmount,
        refundReason: cleanReason,
        refundedBy: refundedByRole,
        mpRefundStatus: mpApiStatus,
        refundedAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    };
    if (type === 'booking') {
        updatePayload.escrowStatus = 'REFUNDED';
    }
    else {
        updatePayload.refundPercentage = 100;
        updatePayload.stockRestored = true;
    }
    await recordRef.update(updatePayload);
    // Reponer stock automáticamente si es orden de Market (sin duplicar)
    if (type === 'order' && !recordData.stockRestored && orderItemsArray.length > 0) {
        for (const item of orderItemsArray) {
            const pid = String(item?.productId || item?.id || '').trim();
            const qty = Math.max(1, Number(item?.quantity) || 1);
            if (pid && pid !== 'prod_cart') {
                await db
                    .collection('products')
                    .doc(pid)
                    .update({
                    stock: admin.firestore.FieldValue.increment(qty),
                    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                })
                    .catch(() => { });
            }
        }
    }
    // 8. Registrar documento en `refunds` y enviar notificaciones en tiempo real
    const shortId = recordId.slice(0, 6).toUpperCase();
    if (type === 'order') {
        const itemTitle = orderItemsArray.length > 0
            ? orderItemsArray
                .map((it) => `${Math.max(1, Number(it?.quantity) || 1)}x ${it?.title || it?.name || 'Producto'}`)
                .join(', ')
            : String(recordData.itemTitle || 'Compra Noon Market').trim();
        const storeName = String(recordData.storeName || recordData.sellerName || 'Tienda Noon Market').trim();
        const buyerName = String(recordData.buyerName || 'Cliente Noon').trim();
        if (clientOrBuyerId) {
            await db
                .collection('refunds')
                .doc(`refund_order_${recordId}`)
                .set({
                id: `refund_order_${recordId}`,
                type: 'MARKET_REFUND',
                sourceType: 'order',
                orderId: recordId,
                orderShortId: shortId,
                clientId: clientOrBuyerId,
                buyerId: clientOrBuyerId,
                sellerId: merchantId,
                storeName,
                sellerName: storeName,
                productTitle: itemTitle,
                items: orderItemsArray.map((it) => ({
                    id: String(it?.productId || it?.id || ''),
                    title: String(it?.title || it?.name || 'Producto'),
                    quantity: Math.max(1, Number(it?.quantity) || 1),
                    price: Number(it?.price || 0),
                })),
                amount: finalRefundAmount,
                totalAmount: finalRefundAmount,
                refundPercentage: 100,
                currency: String(recordData.currency || 'ARS'),
                status: 'APPROVED',
                mpRefundStatus: mpApiStatus || 'approved',
                mpRefundId: refundId,
                mpPaymentId: mpPaymentId || null,
                reason: cleanReason,
                refundedBy: refundedByRole,
                createdAt: admin.firestore.FieldValue.serverTimestamp(),
                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            }, { merge: true })
                .catch(() => { });
            await sendPushAndCreateInAppNotification({
                notificationId: `notif_order_${recordId}_refunded_buyer_${clientOrBuyerId}`,
                userId: clientOrBuyerId,
                title: '💸 Reembolso del 100% Acreditado',
                body: `${storeName} canceló tu Orden #${shortId} (${itemTitle}) y procesó la devolución del 100% ($${finalRefundAmount.toLocaleString('es-AR')} ARS) en tu cuenta de Mercado Pago. Motivo: ${cleanReason}.`,
                type: 'order',
                referenceId: recordId,
            });
        }
        if (merchantId) {
            await sendPushAndCreateInAppNotification({
                notificationId: `notif_order_${recordId}_refunded_seller_${merchantId}`,
                userId: merchantId,
                title: '↺ Reembolso Total (100%) Procesado',
                body: `Se reembolsó el 100% ($${finalRefundAmount.toLocaleString('es-AR')} ARS) a ${buyerName} por la Orden #${shortId} (${itemTitle}) y se restituyó el stock.`,
                type: 'order',
                referenceId: recordId,
            });
        }
    }
    else {
        const serviceName = String(recordData.serviceTitle ||
            recordData.serviceName ||
            recordData.services?.[0]?.title ||
            'Servicio Noon').trim();
        const rawRefundProCandidates = [
            recordData.businessName,
            recordData.nick,
            recordData.nickname,
            recordData.sellerName,
            recordData.professionalName,
            recordData.proName,
        ].filter((v) => {
            const s = String(v || '').trim().toLowerCase();
            return (s &&
                !s.includes('@') &&
                s !== 'vendedor noon' &&
                s !== 'vendedor' &&
                s !== 'profesional' &&
                s !== 'profesional noon');
        });
        const proName = String(rawRefundProCandidates[0] || 'Profesional').trim();
        const clientName = String(recordData.clientName || 'Cliente Noon').trim();
        if (clientOrBuyerId) {
            await sendPushAndCreateInAppNotification({
                notificationId: `notif_booking_${recordId}_refunded_client_${clientOrBuyerId}`,
                userId: clientOrBuyerId,
                title: '💸 Turno Cancelado y Seña Reembolsada',
                body: `Se procesó el reembolso de $${finalRefundAmount.toLocaleString('es-AR')} ARS por tu turno de ${serviceName} con ${proName}. Motivo: ${cleanReason}.`,
                type: 'booking',
                referenceId: recordId,
            });
        }
        if (merchantId) {
            await sendPushAndCreateInAppNotification({
                notificationId: `notif_booking_${recordId}_refunded_pro_${merchantId}`,
                userId: merchantId,
                title: '↺ Turno Cancelado con Reembolso de Seña',
                body: `El turno de ${serviceName} (${clientName}) fue cancelado con reembolso de $${finalRefundAmount.toLocaleString('es-AR')} ARS. Motivo: ${cleanReason}.`,
                type: 'booking',
                referenceId: recordId,
            });
        }
    }
    return {
        success: true,
        type,
        recordId,
        refundId,
        refundedAmount: finalRefundAmount,
        refundReason: cleanReason,
        status: 'REFUNDED',
        message: `Reembolso de $${finalRefundAmount.toLocaleString('es-AR')} ARS procesado con éxito.`,
    };
};
/* ==================================================================== */
/* 8A. CLOUD FUNCTION: refundMercadoPagoPayment                         */
/* Emite reembolso total en Mercado Pago (OAuth split) respetando       */
/* obligatoriamente la regla de 24 horas en servidor.                   */
/* ==================================================================== */
exports.refundMercadoPagoPayment = functions
    .region('southamerica-east1')
    .https.onCall(async (data, context) => {
    try {
        return await executeMercadoPagoRefundCore({
            data,
            context,
            strictMerchantOrAdminOnly: true,
            requireOAuthPaymentAndToken: true,
            forceFullRefund: true,
        });
    }
    catch (error) {
        console.error('Error en refundMercadoPagoPayment:', error);
        if (error instanceof functions.https.HttpsError) {
            throw error;
        }
        throw new functions.https.HttpsError('internal', error?.message || 'No se pudo procesar el reembolso en Mercado Pago.');
    }
});
/* ==================================================================== */
/* 8B. CLOUD FUNCTION: processMercadoPagoRefund                         */
/* Compatibilidad con el flujo de reembolsos desde la app (aplica la    */
/* misma validación obligatoria de 24 horas y token OAuth del comercio) */
/* ==================================================================== */
exports.processMercadoPagoRefund = functions
    .region('southamerica-east1')
    .https.onCall(async (data, context) => {
    try {
        return await executeMercadoPagoRefundCore({
            data,
            context,
            strictMerchantOrAdminOnly: false,
            requireOAuthPaymentAndToken: false,
            forceFullRefund: false,
        });
    }
    catch (error) {
        console.error('Error en processMercadoPagoRefund:', error);
        if (error instanceof functions.https.HttpsError) {
            throw error;
        }
        throw new functions.https.HttpsError('internal', error?.message || 'No se pudo procesar el reembolso con Mercado Pago.');
    }
});
/* ==================================================================== */
/* 9. CLOUD FUNCTION: verifyPaymentByExternalReference                  */
/* Verifica en Mercado Pago si existe un pago aprobado para un          */
/* external_reference (bookingId u orderId) al regresar del navegador   */
/* y sincroniza el estado 'PAID' en Firestore.                          */
/* ==================================================================== */
const searchMercadoPagoPaymentByExternalRef = (params) => {
    return new Promise((resolve) => {
        const { externalReference, accessToken } = params;
        const req = https.request({
            hostname: 'api.mercadopago.com',
            port: 443,
            path: `/v1/payments/search?external_reference=${encodeURIComponent(externalReference)}&sort=date_created&criteria=desc`,
            method: 'GET',
            headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
            },
        }, (res) => {
            let raw = '';
            res.on('data', (chunk) => {
                raw += chunk;
            });
            res.on('end', () => {
                let parsed = {};
                try {
                    parsed = raw ? JSON.parse(raw) : {};
                }
                catch {
                    parsed = {};
                }
                resolve({
                    statusCode: res.statusCode || 500,
                    results: Array.isArray(parsed?.results) ? parsed.results : [],
                });
            });
        });
        req.on('error', () => resolve({ statusCode: 500, results: [] }));
        req.end();
    });
};
exports.verifyPaymentByExternalReference = functions
    .region('southamerica-east1')
    .https.onCall(async (data, context) => {
    try {
        const authenticatedUid = String(context?.auth?.uid || '').trim();
        if (!authenticatedUid) {
            throw new functions.https.HttpsError('unauthenticated', 'Debes iniciar sesión para verificar el estado de un pago.');
        }
        const type = data?.type === 'order' ? 'order' : 'booking';
        const recordId = String(data?.recordId || data?.externalReference || data?.bookingId || data?.orderId || '').trim();
        if (!recordId) {
            throw new functions.https.HttpsError('invalid-argument', 'Se requiere "recordId" o "externalReference" para verificar el pago.');
        }
        const collectionName = type === 'order' ? 'orders' : 'bookings';
        const recordRef = db.collection(collectionName).doc(recordId);
        const recordSnap = await recordRef.get();
        if (!recordSnap.exists) {
            return {
                success: false,
                isPaid: false,
                status: 'NOT_FOUND',
                recordId,
            };
        }
        const recordData = recordSnap.data() || {};
        const allowedParticipants = [
            recordData.clientId,
            recordData.buyerId,
            recordData.sellerId,
            recordData.vendorId,
            recordData.professionalId,
            recordData.proId,
        ]
            .filter(Boolean)
            .map((v) => String(v).trim());
        if (allowedParticipants.length > 0 &&
            !allowedParticipants.includes(authenticatedUid)) {
            throw new functions.https.HttpsError('permission-denied', 'No tenés permisos para consultar el estado de este pago.');
        }
        const currentStatus = String(recordData.status || '').toUpperCase();
        if (currentStatus === 'PAID' ||
            currentStatus === 'CONFIRMED' ||
            currentStatus === 'RESERVED' ||
            currentStatus === 'SHIPPED' ||
            currentStatus === 'DELIVERED' ||
            currentStatus === 'COMPLETED') {
            return {
                success: true,
                isPaid: true,
                status: currentStatus,
                recordId,
                paymentId: recordData.mpPaymentId || recordData.paymentId || null,
            };
        }
        // Resolver token de Mercado Pago del comercio
        const merchantId = String(recordData.professionalId ||
            recordData.proId ||
            recordData.sellerId ||
            recordData.vendorId ||
            '').trim();
        const candidateTokens = [];
        if (merchantId && merchantId !== 'pro_default' && merchantId !== 'v1') {
            const merchantToken = await getMerchantMpAccessToken(merchantId);
            if (merchantToken) {
                candidateTokens.push(merchantToken);
            }
        }
        let platformToken = '';
        try {
            platformToken = getPlatformMpAccessToken();
        }
        catch { }
        if (platformToken && !candidateTokens.includes(platformToken)) {
            candidateTokens.push(platformToken);
        }
        let approvedPayment = null;
        let rejectedOrCancelledPayment = null;
        for (const token of candidateTokens) {
            const searchRes = await searchMercadoPagoPaymentByExternalRef({
                externalReference: recordId,
                accessToken: token,
            });
            const matchApproved = searchRes.results.find((p) => String(p?.status || '').toLowerCase() === 'approved' ||
                String(p?.status_detail || '').toLowerCase() === 'accredited');
            if (matchApproved) {
                approvedPayment = matchApproved;
                break;
            }
            const matchFailed = searchRes.results.find((p) => {
                const st = String(p?.status || '').toLowerCase();
                return st === 'rejected' || st === 'cancelled';
            });
            if (matchFailed && !rejectedOrCancelledPayment) {
                rejectedOrCancelledPayment = matchFailed;
            }
        }
        if (approvedPayment) {
            const paymentId = String(approvedPayment.id || '');
            if (type === 'order') {
                await recordRef.update({
                    status: 'PAID',
                    paymentStatus: 'APPROVED',
                    paymentId,
                    mpPaymentId: paymentId,
                    paidAt: admin.firestore.FieldValue.serverTimestamp(),
                    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                });
                return {
                    success: true,
                    isPaid: true,
                    status: 'PAID',
                    recordId,
                    paymentId,
                };
            }
            // Para reservas (`bookings`), la confirmación definitiva, generación de QR y bloqueo
            // de horario ocurren EXCLUSIVAMENTE en `mercadoPagoWebhook`.
            // Reportar que el pago figura aprobado en MP a la espera del webhook.
            return {
                success: true,
                isPaid: false,
                awaitingWebhook: true,
                status: currentStatus || 'PENDING_PAYMENT',
                recordId,
                paymentId,
            };
        }
        if (rejectedOrCancelledPayment && type === 'booking') {
            const failedMpStatus = String(rejectedOrCancelledPayment.status || 'rejected').toLowerCase();
            await recordRef.update({
                status: 'PAYMENT_FAILED',
                paymentStatus: failedMpStatus === 'cancelled' ? 'CANCELLED' : 'REJECTED',
                mpPaymentStatus: failedMpStatus,
                qrCodeId: admin.firestore.FieldValue.delete(),
                qrToken: admin.firestore.FieldValue.delete(),
                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            });
            await syncBookingAvailabilitySlot(recordId, recordData, null);
            return {
                success: true,
                isPaid: false,
                failed: true,
                status: 'PAYMENT_FAILED',
                recordId,
            };
        }
        return {
            success: true,
            isPaid: false,
            status: currentStatus || 'PENDING_PAYMENT',
            recordId,
        };
    }
    catch (error) {
        console.error('Error en verifyPaymentByExternalReference:', error);
        return {
            success: false,
            isPaid: false,
            status: 'PENDING_PAYMENT',
            errorMessage: error?.message || 'Error al verificar pago',
        };
    }
});
/* ==================================================================== */
/* 10. TRIGGER AUTH: onAuthUserCreate                                   */
/* Garantiza desde el servidor que CADA usuario creado en Firebase Auth */
/* tenga siempre su documento `users/{user.uid}` en Firestore sin       */
/* sobrescribir datos que el cliente ya haya guardado.                  */
/* ==================================================================== */
exports.onAuthUserCreate = functions
    .region('southamerica-east1')
    .auth.user()
    .onCreate(async (user) => {
    const uid = String(user?.uid || '').trim();
    if (!uid)
        return null;
    const userRef = db.collection('users').doc(uid);
    try {
        await db.runTransaction(async (tx) => {
            const snap = await tx.get(userRef);
            if (snap.exists) {
                // El cliente ya creó el perfil completo (con nombre/rol elegidos): asegurar solo campos mínimos faltantes
                const existing = snap.data() || {};
                const patch = {};
                if (!existing.uid)
                    patch.uid = uid;
                if (!existing.plan)
                    patch.plan = 'base';
                if (!existing.proPlan)
                    patch.proPlan = 'base';
                if (!existing.marketPlan)
                    patch.marketPlan = 'base';
                if (Object.keys(patch).length > 0) {
                    tx.set(userRef, patch, { merge: true });
                }
                return;
            }
            const email = String(user.email || '').trim();
            const fallbackName = String(user.displayName || '').trim() ||
                (email ? email.split('@')[0] : 'Usuario');
            tx.set(userRef, {
                uid,
                name: fallbackName,
                fullName: fallbackName,
                email,
                phone: String(user.phoneNumber || ''),
                photoURL: String(user.photoURL || ''),
                role: 'CLIENTE',
                isClient: true,
                isProfessional: false,
                isSeller: false,
                plan: 'base',
                proPlan: 'base',
                marketPlan: 'base',
                isPro: false,
                balance: 0,
                walletBalance: 0,
                country: 'AR',
                createdAt: new Date().toISOString(),
                serverCreatedAt: admin.firestore.FieldValue.serverTimestamp(),
            });
        });
    }
    catch (err) {
        console.error('[onAuthUserCreate] Error creando documento users/' + uid + ':', err);
    }
    return null;
});
//# sourceMappingURL=index.js.map