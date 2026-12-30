import { z } from 'zod';

/**
 * Expresiones regulares de seguridad para Noon:
 * - Nombre/Apellido: Solo letras, espacios y tildes (2-50 chars). Permite espacios intermedios (ej: "Juan Carlos").
 * - Email: RFC 5322 simplificado
 * - Teléfono: Permite espacios informativos entre código de área/prefijos (ej: "+54 9 11 5555 4321")
 * - Contraseña: Sin espacios (^\S+$), mín 8 caracteres, 1 mayúscula, 1 número y 1 carácter especial
 */
export const NAME_REGEX = /^[a-zA-ZáéíóúÁÉÍÓÚñÑ\s]{2,50}$/;
export const FORBIDDEN_CHARS_REGEX = /[<>&"'/]/g;
export const HTML_TAGS_REGEX = /<[^>]*>?/gm;
export const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
export const PHONE_REGEX = /^\+?[1-9][0-9\s]{8,18}$/;
export const PASSWORD_REGEX = /^(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]).{8,}$/;

/**
 * Sanitiza un nombre/apellido eliminando tags HTML y caracteres prohibidos sin remover espacios intermedios.
 */
export const sanitizeName = (rawName: string): string => {
  if (!rawName) return '';
  return rawName
    .replace(HTML_TAGS_REGEX, '')
    .replace(FORBIDDEN_CHARS_REGEX, '');
};

/**
 * Sanitiza un email removiendo espacios extra y convirtiendo a minúsculas.
 */
export const sanitizeEmail = (rawEmail: string): string => {
  if (!rawEmail) return '';
  return rawEmail.trim().toLowerCase();
};

/**
 * Normaliza un teléfono removiendo espacios antes de enviar a Firebase.
 */
export const normalizePhone = (rawPhone: string): string => {
  if (!rawPhone) return '';
  const trimmed = rawPhone.trim();
  const hasPlus = trimmed.startsWith('+');
  const digitsOnly = trimmed.replace(/\D/g, '');
  return hasPlus ? `+${digitsOnly}` : digitsOnly;
};

// Zod Schemas
export const fullNameSchema = z
  .string()
  .transform(sanitizeName)
  .refine((val) => val.trim().length >= 2, {
    message: 'El nombre debe tener al menos 2 caracteres.',
  })
  .refine((val) => val.length <= 50, {
    message: 'El nombre no puede superar los 50 caracteres.',
  })
  .refine((val) => !FORBIDDEN_CHARS_REGEX.test(val) && !HTML_TAGS_REGEX.test(val), {
    message: 'No se permiten tags HTML ni caracteres especiales (<>&"\'/).',
  })
  .refine((val) => NAME_REGEX.test(val), {
    message: 'Solo se permiten letras, espacios y tildes (ej: Juan Carlos).',
  });

export const emailSchema = z
  .string()
  .transform(sanitizeEmail)
  .refine((val) => val.length > 0, {
    message: 'El correo electrónico es requerido.',
  })
  .refine((val) => EMAIL_REGEX.test(val), {
    message: 'Ingresá un correo electrónico válido (ej: usuario@ejemplo.com).',
  });

export const phoneSchema = z
  .string()
  .refine((val) => val.trim().length > 0, {
    message: 'El número de teléfono es requerido.',
  })
  .refine((val) => PHONE_REGEX.test(val), {
    message: 'Formato telefónico inválido (ej: +54 9 11 5555 4321 o 11 5555 4321).',
  });

export const passwordSchema = z
  .string()
  .refine((val) => !/\s/.test(val), {
    message: 'La contraseña no puede contener espacios.',
  })
  .refine((val) => val.length >= 8, {
    message: 'La contraseña debe tener al menos 8 caracteres.',
  })
  .refine((val) => PASSWORD_REGEX.test(val), {
    message: 'Debe contener al menos una mayúscula, un número y un carácter especial (ej: !@#$%).',
  });

// Funciones directas de validación de campos
export const validateFullName = (name: string): { isValid: boolean; error?: string; sanitized: string } => {
  const sanitized = sanitizeName(name);
  const result = fullNameSchema.safeParse(name);
  if (!result.success) {
    return { isValid: false, error: result.error.issues[0]?.message, sanitized };
  }
  return { isValid: true, sanitized };
};

export const validateEmailInput = (email: string): { isValid: boolean; error?: string; sanitized: string } => {
  const sanitized = sanitizeEmail(email);
  const result = emailSchema.safeParse(email);
  if (!result.success) {
    return { isValid: false, error: result.error.issues[0]?.message, sanitized };
  }
  return { isValid: true, sanitized };
};

export const validatePhoneInput = (phone: string): { isValid: boolean; error?: string; sanitized: string } => {
  const result = phoneSchema.safeParse(phone);
  if (!result.success) {
    return { isValid: false, error: result.error.issues[0]?.message, sanitized: phone };
  }
  return { isValid: true, sanitized: phone };
};

export const validatePasswordInput = (password: string): { isValid: boolean; error?: string } => {
  if (/\s/.test(password)) {
    return { isValid: false, error: 'La contraseña no puede contener espacios.' };
  }
  const result = passwordSchema.safeParse(password);
  if (!result.success) {
    return { isValid: false, error: result.error.issues[0]?.message };
  }
  return { isValid: true };
};
