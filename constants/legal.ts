import { Linking, Platform } from 'react-native';

export const LEGAL_URLS = {
  terms: 'https://noonapp.com.ar/terminos',
  privacy: 'https://noonapp.com.ar/privacidad',
  deleteAccount: 'https://noonapp.com.ar/eliminar-cuenta',
} as const;

export const OFFICIAL_EMAILS = {
  support: 'soporte@noonapp.com.ar',
  legal: 'legales@noonapp.com.ar',
} as const;

export const openExternalUrl = async (url: string): Promise<void> => {
  try {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }
    const supported = await Linking.canOpenURL(url);
    if (supported) {
      await Linking.openURL(url);
    } else {
      await Linking.openURL(url);
    }
  } catch (err) {
    console.warn('[Legal] No se pudo abrir la URL:', url, err);
  }
};

export const openOfficialMail = async (
  email: string,
  subject?: string
): Promise<void> => {
  const query = subject ? `?subject=${encodeURIComponent(subject)}` : '';
  const mailtoUrl = `mailto:${email}${query}`;
  await openExternalUrl(mailtoUrl);
};
