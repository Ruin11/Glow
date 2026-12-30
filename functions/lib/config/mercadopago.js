"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getMercadoPagoClient = exports.getCountryAccessToken = exports.getCountryPaymentConfig = exports.MP_COUNTRY_CONFIG = void 0;
const mercadopago_1 = __importDefault(require("mercadopago"));
exports.MP_COUNTRY_CONFIG = {
    AR: { currencyId: 'ARS', accessTokenEnv: 'MP_ACCESS_TOKEN_AR' },
    BR: { currencyId: 'BRL', accessTokenEnv: 'MP_ACCESS_TOKEN_BR' },
    CL: { currencyId: 'CLP', accessTokenEnv: 'MP_ACCESS_TOKEN_CL' },
    UY: { currencyId: 'UYU', accessTokenEnv: 'MP_ACCESS_TOKEN_UY' },
    CO: { currencyId: 'COP', accessTokenEnv: 'MP_ACCESS_TOKEN_CO' },
    PE: { currencyId: 'PEN', accessTokenEnv: 'MP_ACCESS_TOKEN_PE' },
    MX: { currencyId: 'MXN', accessTokenEnv: 'MP_ACCESS_TOKEN_MX' },
};
/**
 * Helper para obtener la configuración de pago según el código de país (ISO Alpha-2).
 * Por defecto fallback en 'AR'.
 */
const getCountryPaymentConfig = (countryCode) => {
    const code = (countryCode || 'AR').toUpperCase().trim();
    return exports.MP_COUNTRY_CONFIG[code] || exports.MP_COUNTRY_CONFIG['AR'];
};
exports.getCountryPaymentConfig = getCountryPaymentConfig;
/**
 * Resuelve el Access Token privado de PRODUCCIÓN estrictamente desde Secret Manager / variables de entorno.
 * Nunca utiliza credenciales hardcodeadas ni tokens de prueba (`TEST-...`).
 */
const getCountryAccessToken = (countryCode) => {
    const config = (0, exports.getCountryPaymentConfig)(countryCode);
    const token = String(process.env[config.accessTokenEnv] || process.env.MP_ACCESS_TOKEN || '').trim();
    if (!token) {
        throw new Error(`Falta configurar la variable de entorno segura ${config.accessTokenEnv} o MP_ACCESS_TOKEN en Firebase Cloud Functions.`);
    }
    if (token.startsWith('TEST-')) {
        throw new Error('Se detectó un Access Token de prueba (TEST-). Configurá credenciales de producción (APP_USR-...) en Firebase.');
    }
    return token;
};
exports.getCountryAccessToken = getCountryAccessToken;
/**
 * Instancia el cliente de Mercado Pago con el token del país respectivo en el backend.
 */
const getMercadoPagoClient = (countryCode) => {
    const accessToken = (0, exports.getCountryAccessToken)(countryCode);
    return new mercadopago_1.default({ accessToken });
};
exports.getMercadoPagoClient = getMercadoPagoClient;
//# sourceMappingURL=mercadopago.js.map