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
exports.createPaymentPreference = exports.createBookingPreference = exports.validateQRAndReleaseEscrow = exports.mercadoPagoWebhook = exports.createBookingPayment = void 0;
const functions = __importStar(require("firebase-functions"));
const admin = __importStar(require("firebase-admin"));
const mercadopago_1 = __importStar(require("mercadopago"));
// Inicializar Firebase Admin SDK
admin.initializeApp();
const db = admin.firestore();
// Configuración de Mercado Pago Access Token
const MP_ACCESS_TOKEN = process.env.MP_ACCESS_TOKEN || 'TEST-1234567890-GLOW-ACCESS-TOKEN-MERCADOPAGO';
const client = new mercadopago_1.default({ accessToken: MP_ACCESS_TOKEN });
/* ==================================================================== */
/* 1. CLOUD FUNCTION: createBookingPayment                             */
/* Recibe serviceId y clientId, calcula la seña y genera preferencia MP */
/* ==================================================================== */
exports.createBookingPayment = functions.region('southamerica-east1').https.onCall(async (data, context) => {
    try {
        const { serviceId, clientId, clientName, date, time } = data || {};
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
                title: 'Kapping Gel',
                price: 12000,
                proId: 'pro_sofia_101',
                proName: 'Sofia Martinez',
                depositType: 'percentage',
                depositValue: 20,
            };
        }
        const totalAmount = Number(serviceData.price) || 12000;
        const depositType = serviceData.depositType || 'percentage';
        const depositValue = Number(serviceData.depositValue) || 20;
        // 2. Calcular seña configurada por el profesional
        let depositAmount = 0;
        if (depositType === 'percentage') {
            depositAmount = Math.round((totalAmount * depositValue) / 100);
        }
        else {
            depositAmount = Math.min(depositValue, totalAmount);
        }
        const remainingAmount = Math.max(0, totalAmount - depositAmount);
        // 3. Crear documento de Reserva en estado PENDING
        const bookingRef = db.collection('bookings').doc();
        const bookingId = bookingRef.id;
        const newBooking = {
            id: bookingId,
            clientId,
            clientName: clientName || 'Cliente Glow',
            proId: serviceData.proId || 'pro_sofia_101',
            proName: serviceData.proName || 'Sofia Martinez',
            serviceId,
            serviceName: serviceData.title,
            date: date || 'Hoy',
            time: time || '14:00',
            status: 'PENDING',
            totalAmount,
            depositAmount,
            remainingAmount,
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        };
        await bookingRef.set(newBooking);
        // 4. Crear preferencia de pago con Mercado Pago SDK
        const preference = new mercadopago_1.Preference(client);
        const mpResponse = await preference.create({
            body: {
                items: [
                    {
                        id: bookingId,
                        title: `Seña Reserva Glow: ${serviceData.title}`,
                        unit_price: depositAmount,
                        quantity: 1,
                        currency_id: 'ARS',
                    },
                ],
                external_reference: bookingId,
                notification_url: 'https://southamerica-east1-glow-app.cloudfunctions.net/mercadoPagoWebhook',
                back_urls: {
                    success: 'glowapp://booking/success',
                    failure: 'glowapp://booking/failure',
                    pending: 'glowapp://booking/pending',
                },
                auto_return: 'approved',
            },
        });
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
            preferenceId: mpResponse.id,
            initPoint: mpResponse.init_point || mpResponse.sandbox_init_point,
        };
    }
    catch (error) {
        console.error('Error en createBookingPayment:', error);
        throw new functions.https.HttpsError('internal', error.message || 'Error al procesar la seña de reserva.');
    }
});
/* ==================================================================== */
/* 2. CLOUD FUNCTION: mercadoPagoWebhook                              */
/* Escucha eventos de pago de Mercado Pago y actualiza reserva a RESERVED*/
/* ==================================================================== */
exports.mercadoPagoWebhook = functions.region('southamerica-east1').https.onRequest(async (req, res) => {
    try {
        const query = req.query;
        const body = req.body || {};
        const topic = query.topic || query.type || body.type;
        const paymentId = query.id || body.data?.id;
        if (topic === 'payment' && paymentId) {
            // Consultar estado real del pago en Mercado Pago
            const payment = new mercadopago_1.Payment(client);
            const paymentData = await payment.get({ id: paymentId });
            if (paymentData.status === 'approved') {
                const bookingId = paymentData.external_reference;
                if (bookingId) {
                    const bookingRef = db.collection('bookings').doc(bookingId);
                    const bookingDoc = await bookingRef.get();
                    if (bookingDoc.exists) {
                        // Actualizar estado a RESERVED y generar ID de Código QR
                        const qrCodeId = `QR_${bookingId}`;
                        await bookingRef.update({
                            status: 'RESERVED',
                            qrCodeId,
                            mpPaymentId: String(paymentId),
                            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                        });
                        console.log(`✨ Reserva ${bookingId} actualizada a RESERVED con QR ${qrCodeId}`);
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
        const { bookingId, proId } = data || {};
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
            if (bookingData.status === 'COMPLETED') {
                throw new Error(`La reserva ${cleanId} ya fue completada y su seña liberada previamente.`);
            }
            if (bookingData.status !== 'RESERVED' && bookingData.status !== 'CONFIRMED') {
                throw new Error(`La reserva ${cleanId} no está confirmada (Estado actual: ${bookingData.status}).`);
            }
            const targetProId = proId || bookingData.proId || 'pro_sofia_101';
            const depositAmount = Number(bookingData.depositAmount) || 2400;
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
                    name: bookingData.proName || 'Sofía Martinez',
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
                message: `¡Turno ${cleanId} validado con éxito! Se han acreditado $${depositAmount.toLocaleString('es-AR')} a la billetera de ${bookingData.proName || 'Sofía Martinez'}.`,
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
/* Calcula el monto de la seña y crea la orden de pago segura          */
/* ==================================================================== */
exports.createBookingPreference = functions.region('southamerica-east1').https.onCall(async (data, context) => {
    // 1. Validar autenticación
    if (!context.auth) {
        throw new functions.https.HttpsError('unauthenticated', 'El usuario debe estar autenticado.');
    }
    const { bookingId, serviceTitle, depositAmount, clientEmail } = data || {};
    try {
        const preference = new mercadopago_1.Preference(client);
        const response = await preference.create({
            body: {
                items: [
                    {
                        id: bookingId,
                        title: `Seña Reserva: ${serviceTitle}`,
                        quantity: 1,
                        unit_price: Number(depositAmount),
                        currency_id: 'ARS',
                    },
                ],
                payer: {
                    email: clientEmail || context.auth.token.email || '',
                },
                back_urls: {
                    success: 'glow://booking/success',
                    failure: 'glow://booking/failure',
                    pending: 'glow://booking/pending',
                },
                auto_return: 'approved',
                external_reference: bookingId,
            },
        });
        return {
            preferenceId: response.id,
            initPoint: response.init_point, // URL para abrir el checkout en navegador o webview
            sandboxInitPoint: response.sandbox_init_point,
        };
    }
    catch (error) {
        console.error('Error al crear preferencia de Mercado Pago:', error);
        throw new functions.https.HttpsError('internal', error?.message || 'No se pudo generar la orden de pago.');
    }
});
/* ==================================================================== */
/* 5. CLOUD FUNCTION: createPaymentPreference                          */
/* Genera la preferencia de pago en Mercado Pago con title y price      */
/* ==================================================================== */
exports.createPaymentPreference = functions.region('southamerica-east1').https.onCall(async (data, context) => {
    // Verificamos que el usuario esté autenticado con Firebase Auth
    if (!context.auth) {
        throw new functions.https.HttpsError('unauthenticated', 'Debes iniciar sesión para procesar un pago.');
    }
    const { title, price, bookingId, clientEmail } = data || {};
    try {
        const preference = new mercadopago_1.Preference(client);
        const result = await preference.create({
            body: {
                items: [
                    {
                        id: bookingId || 'servicio-glow',
                        title: title || 'Reserva Glow',
                        quantity: 1,
                        unit_price: Number(price),
                        currency_id: 'ARS',
                    },
                ],
                payer: {
                    email: clientEmail || context.auth.token.email || '',
                },
                back_urls: {
                    success: 'glow://booking/success',
                    failure: 'glow://booking/failure',
                    pending: 'glow://booking/pending',
                },
                auto_return: 'approved',
                external_reference: bookingId,
            },
        });
        return {
            preferenceId: result.id,
            initPoint: result.init_point, // Producción
            sandboxInitPoint: result.sandbox_init_point, // Pruebas / Sandbox
        };
    }
    catch (error) {
        console.error('Error al generar la preferencia en Mercado Pago:', error);
        throw new functions.https.HttpsError('internal', error?.message || 'No se pudo generar la orden de pago con Mercado Pago.');
    }
});
//# sourceMappingURL=index.js.map