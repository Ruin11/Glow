import { Alert, Linking } from 'react-native';

/**
 * Formatea un número de teléfono a formato internacional E.164.
 * Ej: "1155554321" -> "5491155554321" (agrega prefijo de Argentina 549 si es un número local de 10 dígitos)
 */
export const formatE164Phone = (rawPhone?: string): string => {
  if (!rawPhone) return '5491155554321'; // Fallback predeterminado válido
  let digits = rawPhone.replace(/\D/g, '');
  if (!digits) return '5491155554321';

  // Si arranca con 0 (ej: 01155554321), remover el 0 inicial
  if (digits.startsWith('0')) {
    digits = digits.slice(1);
  }

  // Si tiene 10 dígitos (ej: 1155554321 o 3511234567), anteponer código de Argentina 549
  if (digits.length === 10) {
    return `549${digits}`;
  }

  // Si arranca con 54 y tiene 12 dígitos pero le falta el 9 (ej: 541155554321), insertar el 9 tras 54
  if (digits.startsWith('54') && digits.length === 12 && !digits.startsWith('549')) {
    return `549${digits.slice(2)}`;
  }

  return digits;
};

interface OpenWhatsAppParams {
  phone?: string;
  professionalName: string;
  serviceTitle: string;
}

/**
 * Abre el chat directo de WhatsApp con el mensaje pre-armado y codificado.
 */
export const openWhatsAppContact = async ({
  phone,
  professionalName,
  serviceTitle,
}: OpenWhatsAppParams) => {
  const phoneClean = formatE164Phone(phone);
  const message = `¡Hola ${professionalName}! Acabo de reservar el servicio ${serviceTitle} a través de Noon. Te escribo para coordinar los detalles.`;
  const encodedText = encodeURIComponent(message);
  const url = `https://wa.me/${phoneClean}?text=${encodedText}`;

  try {
    const canOpen = await Linking.canOpenURL(url);
    if (canOpen) {
      await Linking.openURL(url);
    } else {
      // Intentar apertura directa
      await Linking.openURL(url);
    }
  } catch (error) {
    console.error('Error al abrir WhatsApp:', error);
    Alert.alert(
      'No se pudo abrir WhatsApp',
      'Asegurate de tener la aplicación de WhatsApp instalada en tu dispositivo o intentá más tarde.'
    );
  }
};
