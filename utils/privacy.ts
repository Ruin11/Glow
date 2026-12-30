/**
 * Utilidades de privacidad para ocultar correos electrónicos y prefijos de email (antes del @)
 * en tarjetas públicas, órdenes, turnos, vidrieras y reseñas.
 */

export const isEmailOrHandleLike = (value?: string | null): boolean => {
  if (!value || typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.includes('@')) return true;
  // Detectar prefijos típicos de correo con guiones bajos y números (ej: emilio_007_005, user_123)
  if (/^[a-zA-Z0-9._-]+_[0-9]+$/i.test(trimmed)) return true;
  if (/^[a-zA-Z0-9._-]+_[a-zA-Z0-9._-]+_[0-9]+$/i.test(trimmed)) return true;
  if (!trimmed.includes(' ') && /_[0-9]{2,}/.test(trimmed)) return true;
  return false;
};

const GENERIC_PLACEHOLDER_NAMES = new Set([
  'profesional',
  'profesional noon',
  'vendedor',
  'vendedor noon',
  'proveedor',
  'proveedor noon',
  'especialista',
  'cliente',
  'cliente noon',
  'usuario',
]);

const isValidPublicNameCandidate = (candidate?: unknown): candidate is string => {
  if (!candidate || typeof candidate !== 'string') return false;
  const trimmed = candidate.trim();
  if (!trimmed) return false;
  if (trimmed.includes('@')) return false;
  if (isEmailOrHandleLike(trimmed)) return false;
  if (GENERIC_PLACEHOLDER_NAMES.has(trimmed.toLowerCase())) return false;
  return true;
};

/**
 * Resuelve el nombre público de un usuario, profesional o tienda siguiendo la prioridad estricta:
 * 1. Nombre comercial / nick (`businessName`, `nick`, `nickname`, `commercialName`, `salonName`, `studioName`, `storeName`)
 * 2. Nombre visible / personal (`displayName`, `fullName`, `name`, `username`) o `sellerName`/`professionalName` siempre que no sean genéricos ni emails
 * 3. Si no tiene ninguno cargado, devuelve el fallback (`'Profesional'` o `'Cliente Noon'`) — jamás expone el correo ni email.split('@')[0].
 */
export const getPublicDisplayName = (
  userData?: any,
  defaultFallback?: 'Profesional' | 'Profesional Noon' | 'Cliente Noon' | string
): string => {
  const isProOrSeller =
    defaultFallback === 'Profesional' ||
    defaultFallback === 'Profesional Noon' ||
    defaultFallback === 'Tienda Oficial Noon' ||
    userData?.role === 'pro' ||
    userData?.role === 'Profesional' ||
    userData?.role === 'seller' ||
    userData?.role === 'Proveedor' ||
    userData?.role === 'MARKET' ||
    userData?.isPro === true ||
    userData?.isSeller === true;

  const resolvedFallback =
    defaultFallback !== undefined
      ? defaultFallback
      : isProOrSeller
        ? 'Profesional'
        : 'Cliente Noon';

  if (!userData) return resolvedFallback;

  // Si se pasa directamente un string en lugar de un objeto
  if (typeof userData === 'string') {
    return isValidPublicNameCandidate(userData) ? userData.trim() : resolvedFallback;
  }

  // 1. Nombre comercial / nick configurado en el perfil
  const commercialAndNickCandidates = [
    userData.businessName,
    userData.fiscalSettings?.businessName,
    userData.nick,
    userData.nickname,
    userData.commercialName,
    userData.salonName,
    userData.studioName,
    userData.storeName,
  ];

  for (const candidate of commercialAndNickCandidates) {
    if (isValidPublicNameCandidate(candidate)) {
      return candidate.trim();
    }
  }

  // 2. Nombre visible / personal o nombre de profesional explícito (sin placeholders genéricos ni emails)
  const personalAndExplicitCandidates = [
    userData.displayName,
    userData.fullName,
    userData.name,
    userData.sellerName,
    userData.professionalName,
    userData.proName,
    userData.username,
    userData.authorName,
    userData.buyerName,
    userData.clientName,
  ];

  for (const candidate of personalAndExplicitCandidates) {
    if (isValidPublicNameCandidate(candidate)) {
      return candidate.trim();
    }
  }

  // 3. Fallback estricto: jamás usar email ni email.split('@')[0]
  return resolvedFallback;
};

/**
 * Devuelve un nombre público limpio sin exponer direcciones de correo ni prefijos técnicos de email (nunca usa email.split('@')[0]).
 */
export const formatPublicUserName = (
  rawName?: any,
  fallback = 'Cliente Noon'
): string => {
  return getPublicDisplayName(rawName, fallback);
};

/**
 * Normaliza un texto a minúsculas y elimina tildes / diacríticos para búsquedas insensibles a acentos y mayúsculas.
 */
export const normalizeText = (str?: string | null): string => {
  if (!str || typeof str !== 'string') return '';
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
};

/**
 * Limpia títulos de servicios que tengan concatenado un correo o prefijo de email
 * (por ejemplo: "Acrílicas - emilio_007_005" -> "Acrílicas").
 */
export const cleanServiceTitle = (
  rawTitle?: string | null,
  fallback = 'Servicio Noon'
): string => {
  if (!rawTitle || typeof rawTitle !== 'string') return fallback;
  let cleaned = rawTitle.trim();
  if (!cleaned) return fallback;

  const dashParts = cleaned.split(/\s+-\s+/);
  if (dashParts.length > 1) {
    const lastPart = dashParts[dashParts.length - 1].trim();
    if (isEmailOrHandleLike(lastPart)) {
      cleaned = dashParts.slice(0, -1).join(' - ').trim();
    }
  }

  const porParts = cleaned.split(/\s+por\s+/i);
  if (porParts.length > 1) {
    const lastPart = porParts[porParts.length - 1].trim();
    if (isEmailOrHandleLike(lastPart)) {
      cleaned = porParts.slice(0, -1).join(' ').trim();
    }
  }

  return cleaned || fallback;
};

/**
 * Normaliza un usuario o URL de Instagram para guardar únicamente el usuario limpio (sin '@', sin espacios ni URLs rotas).
 * Ejemplo: "https://www.instagram.com/estudio.jazmin/?igsh=123" o "@estudio.jazmin" -> "estudio.jazmin"
 */
export const normalizeInstagramHandle = (raw?: string | null): string => {
  if (!raw || typeof raw !== 'string') return '';
  let clean = raw.trim();
  if (!clean) return '';

  // Eliminar protocolo y dominio de instagram si pegaron un link completo
  clean = clean.replace(/^(https?:\/\/)?(www\.)?instagram\.com\//i, '');
  // Quitar parámetros de query o fragmentos y barras finales
  clean = clean.split('?')[0].split('#')[0].split('/')[0];
  // Quitar '@' iniciales y espacios o caracteres no válidos en usuarios de Instagram
  clean = clean.replace(/^@+/, '').replace(/\s+/g, '');
  clean = clean.replace(/[^a-zA-Z0-9._]/g, '');

  return clean.trim();
};

