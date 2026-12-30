/**
 * Utilidades de seguridad, validación estricta y sanitización de entradas para Noon.
 */

export const MAX_TITLE_LENGTH = 100;
export const MAX_DESCRIPTION_LENGTH = 1000;
export const MAX_REVIEW_LENGTH = 600;
export const MAX_BIO_LENGTH = 400;
export const MAX_PRICE_ARS = 10_000_000;
export const MAX_STOCK_UNITS = 100_000;

/**
 * Formatea un identificador técnico de operación/comprobante (ej. `ref_order_ord_...`)
 * mostrando únicamente los últimos 6 caracteres en formato corto y amigable (`#...A1B2C3`).
 * Evita exponer IDs crudos de documentos de Firestore en la interfaz.
 */
export const formatShortReceiptCode = (
  rawId?: string | null,
  fallback?: string | null
): string => {
  const primary = String(rawId || '').trim();
  const candidate = primary || String(fallback || '').trim();
  if (!candidate) return '#------';

  const cleaned = candidate.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (!cleaned) return '#------';

  if (cleaned.length <= 6) {
    return `#${cleaned}`;
  }
  return `#...${cleaned.slice(-6)}`;
};

/**
 * Sanitiza texto ingresado por el usuario:
 * - Remueve etiquetas HTML/scripts (`<...>`) y caracteres de control invisibles.
 * - Normaliza espacios repetidos y aplica un límite máximo de longitud.
 */
export const sanitizeText = (
  value?: string | null,
  maxLength: number = MAX_DESCRIPTION_LENGTH
): string => {
  if (typeof value !== 'string') return '';
  const stripped = value
    .replace(/<[^>]*>/g, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

  if (maxLength > 0 && stripped.length > maxLength) {
    return stripped.slice(0, maxLength).trim();
  }
  return stripped;
};

/**
 * Parsea y valida un precio numérico en ARS (> 0 y <= MAX_PRICE_ARS).
 */
export const parseAndValidatePrice = (
  rawValue: string | number | null | undefined,
  options?: { min?: number; max?: number; label?: string }
): { valid: boolean; value: number; error?: string } => {
  const min = options?.min ?? 1;
  const max = options?.max ?? MAX_PRICE_ARS;
  const label = options?.label || 'precio';

  let parsed: number;
  if (typeof rawValue === 'number') {
    parsed = rawValue;
  } else {
    const normalized = String(rawValue ?? '')
      .trim()
      .replace(/\$/g, '')
      .replace(/\s+/g, '')
      .replace(/\./g, '')
      .replace(',', '.');
    parsed = Number(normalized);
  }

  if (!Number.isFinite(parsed) || parsed < min) {
    return {
      valid: false,
      value: 0,
      error: `Ingresá un ${label} válido mayor a ${min === 1 ? '0' : min}.`,
    };
  }
  if (parsed > max) {
    return {
      valid: false,
      value: 0,
      error: `El ${label} supera el límite permitido ($${max.toLocaleString('es-AR')}).`,
    };
  }
  return { valid: true, value: Math.round(parsed * 100) / 100 };
};

/**
 * Valida stock de producto: entero >= 0 y <= MAX_STOCK_UNITS.
 */
export const parseAndValidateStock = (
  rawValue: string | number | null | undefined
): { valid: boolean; value: number; error?: string } => {
  const rawStr = String(rawValue ?? '').trim();
  if (!rawStr) {
    return { valid: false, value: 0, error: 'Ingresá una cantidad de stock válida (entero mayor o igual a 0).' };
  }
  if (!/^\d+$/.test(rawStr)) {
    return {
      valid: false,
      value: 0,
      error: 'El stock debe ser un número entero mayor o igual a 0 (sin decimales ni signos).',
    };
  }
  const parsed = parseInt(rawStr, 10);
  if (!Number.isInteger(parsed) || parsed < 0) {
    return { valid: false, value: 0, error: 'El stock no puede ser negativo.' };
  }
  if (parsed > MAX_STOCK_UNITS) {
    return {
      valid: false,
      value: 0,
      error: `El stock supera el máximo permitido (${MAX_STOCK_UNITS.toLocaleString('es-AR')} unidades).`,
    };
  }
  return { valid: true, value: parsed };
};

/**
 * Valida URLs de imágenes:
 * - Solo permite `https://` para URLs remotas (bloquea `javascript:`, `http://`, etc.).
 * - Opcionalmente permite URIs locales de cámara/galería (`file://`, `content://`, `ph://`, `blob:`, `data:image/`)
 *   antes de subir a Firebase Storage.
 */
export const isValidSafeImageUrl = (
  uri?: string | null,
  options?: { allowLocalUri?: boolean; allowEmpty?: boolean }
): boolean => {
  const clean = String(uri || '').trim();
  if (!clean) return Boolean(options?.allowEmpty);
  if (clean.length > 2048) return false;

  const lower = clean.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('data:text/')
  ) {
    return false;
  }

  if (lower.startsWith('https://')) {
    try {
      const parsed = new URL(clean);
      return parsed.protocol === 'https:' && Boolean(parsed.hostname);
    } catch {
      return false;
    }
  }

  if (options?.allowLocalUri) {
    return (
      lower.startsWith('file://') ||
      lower.startsWith('content://') ||
      lower.startsWith('ph://') ||
      lower.startsWith('assets-library://') ||
      lower.startsWith('blob:') ||
      lower.startsWith('data:image/')
    );
  }

  return false;
};

/**
 * Valida una calificación y texto de reseña antes de guardar en Firestore `reviews`.
 */
export const validateReviewInput = (params: {
  rating: number;
  comment?: string | null;
  photoUrl?: string | null;
}): {
  valid: boolean;
  rating: number;
  comment: string;
  photoUrl: string | null;
  error?: string;
} => {
  const numericRating = Math.round(Number(params.rating));
  if (!Number.isFinite(numericRating) || numericRating < 1 || numericRating > 5) {
    return {
      valid: false,
      rating: 0,
      comment: '',
      photoUrl: null,
      error: 'La calificación debe ser un número entre 1 y 5 estrellas.',
    };
  }

  const rawComment = typeof params.comment === 'string' ? params.comment.trim() : '';
  if (rawComment.length > MAX_REVIEW_LENGTH) {
    return {
      valid: false,
      rating: numericRating,
      comment: '',
      photoUrl: null,
      error: `El comentario no puede superar los ${MAX_REVIEW_LENGTH} caracteres.`,
    };
  }

  const cleanComment = sanitizeText(rawComment, MAX_REVIEW_LENGTH);
  const rawPhoto = String(params.photoUrl || '').trim();
  if (rawPhoto && !isValidSafeImageUrl(rawPhoto, { allowLocalUri: true })) {
    return {
      valid: false,
      rating: numericRating,
      comment: cleanComment,
      photoUrl: null,
      error: 'La URL o imagen adjunta no es válida.',
    };
  }

  return {
    valid: true,
    rating: numericRating,
    comment: cleanComment,
    photoUrl: rawPhoto || null,
  };
};

/**
 * Filtra cualquier correo de prueba de Mercado Pago (`@testuser.com`, `test_user_`)
 * o string que parezca un token para evitar mostrar datos de desarrollo en la interfaz.
 */
export const sanitizePublicMpEmail = (rawEmail?: string | null): string => {
  const clean = String(rawEmail || '').trim();
  if (!clean) return '';
  const lower = clean.toLowerCase();
  if (
    lower.includes('@testuser.com') ||
    lower.includes('test_user_') ||
    clean.startsWith('TEST-') ||
    clean.startsWith('APP_USR-')
  ) {
    return '';
  }
  return clean;
};

