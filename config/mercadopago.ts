/**
 * Configuración pública de Mercado Pago para el frontend de Noon.
 *
 * SEGURIDAD:
 * - Este módulo se incluye en el bundle del cliente (Android/iOS/Web).
 * - NUNCA debe contener ni leer `MP_ACCESS_TOKEN`, `CLIENT_SECRET` ni credenciales privadas.
 * - Solo expone metadatos públicos de país/moneda y la `PUBLIC_KEY` pública (`EXPO_PUBLIC_MP_PUBLIC_KEY`).
 * - Todas las operaciones privadas (preferencias con `marketplace_fee`, webhooks y reembolsos)
 *   se ejecutan exclusivamente en Firebase Cloud Functions.
 */

export interface CountryPaymentConfig {
  currencyId: string;
  publicKeyEnv: string;
}

export const MP_COUNTRY_CONFIG: Record<string, CountryPaymentConfig> = {
  AR: { currencyId: 'ARS', publicKeyEnv: 'EXPO_PUBLIC_MP_PUBLIC_KEY_AR' },
  BR: { currencyId: 'BRL', publicKeyEnv: 'EXPO_PUBLIC_MP_PUBLIC_KEY_BR' },
  CL: { currencyId: 'CLP', publicKeyEnv: 'EXPO_PUBLIC_MP_PUBLIC_KEY_CL' },
  UY: { currencyId: 'UYU', publicKeyEnv: 'EXPO_PUBLIC_MP_PUBLIC_KEY_UY' },
  CO: { currencyId: 'COP', publicKeyEnv: 'EXPO_PUBLIC_MP_PUBLIC_KEY_CO' },
  PE: { currencyId: 'PEN', publicKeyEnv: 'EXPO_PUBLIC_MP_PUBLIC_KEY_PE' },
  MX: { currencyId: 'MXN', publicKeyEnv: 'EXPO_PUBLIC_MP_PUBLIC_KEY_MX' },
};

/**
 * Helper para obtener la configuración pública de moneda según el código de país (ISO Alpha-2).
 */
export const getCountryPaymentConfig = (countryCode?: string): CountryPaymentConfig => {
  const code = (countryCode || 'AR').toUpperCase().trim();
  return MP_COUNTRY_CONFIG[code] || MP_COUNTRY_CONFIG['AR'];
};

/**
 * Devuelve únicamente la Public Key pública de Mercado Pago configurada en variables de entorno.
 */
export const getMercadoPagoPublicKey = (countryCode?: string): string => {
  const config = getCountryPaymentConfig(countryCode);
  const env = typeof process !== 'undefined' && process.env ? (process.env as any) : {};
  return String(env[config.publicKeyEnv] || env.EXPO_PUBLIC_MP_PUBLIC_KEY || '').trim();
};
