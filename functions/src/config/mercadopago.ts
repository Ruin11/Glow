import MercadoPagoConfig from 'mercadopago';

export interface CountryPaymentConfig {
  currencyId: string;
  accessTokenEnv: string;
}

export const MP_COUNTRY_CONFIG: Record<string, CountryPaymentConfig> = {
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
export const getCountryPaymentConfig = (countryCode?: string): CountryPaymentConfig => {
  const code = (countryCode || 'AR').toUpperCase().trim();
  return MP_COUNTRY_CONFIG[code] || MP_COUNTRY_CONFIG['AR'];
};

/**
 * Resuelve el Access Token privado de PRODUCCIÓN estrictamente desde Secret Manager / variables de entorno.
 * Nunca utiliza credenciales hardcodeadas ni tokens de prueba (`TEST-...`).
 */
export const getCountryAccessToken = (countryCode?: string): string => {
  const config = getCountryPaymentConfig(countryCode);
  const token = String(
    process.env[config.accessTokenEnv] || process.env.MP_ACCESS_TOKEN || ''
  ).trim();

  if (!token) {
    throw new Error(
      `Falta configurar la variable de entorno segura ${config.accessTokenEnv} o MP_ACCESS_TOKEN en Firebase Cloud Functions.`
    );
  }
  if (token.startsWith('TEST-')) {
    throw new Error(
      'Se detectó un Access Token de prueba (TEST-). Configurá credenciales de producción (APP_USR-...) en Firebase.'
    );
  }
  return token;
};

/**
 * Instancia el cliente de Mercado Pago con el token del país respectivo en el backend.
 */
export const getMercadoPagoClient = (countryCode?: string): MercadoPagoConfig => {
  const accessToken = getCountryAccessToken(countryCode);
  return new MercadoPagoConfig({ accessToken });
};
