import * as Location from 'expo-location';
import { Platform } from 'react-native';

/**
 * Utilidades de geolocalización hiperlocal (expo-location + fórmula de Haversine)
 * para detección en tiempo real desde 100 metros en Explorar y captura GPS en perfiles.
 */

export interface GeoCoordinates {
  latitude: number;
  longitude: number;
}

export interface FirestoreGeoLocation {
  lat: number;
  lng: number;
}

export interface CapturedGpsLocationResult {
  lat: number;
  lng: number;
  street: string;
  neighborhood: string;
  city: string;
  province: string;
  addressText: string;
}

export type ExploreRadiusMeters = 100 | 500 | 2000 | 10000 | null;

// Coordenadas de referencia por ciudad / barrio para estudios sin GPS exacto todavía
const CITY_NEIGHBORHOOD_COORDS: Record<string, GeoCoordinates> = {
  balvanera: { latitude: -34.6095, longitude: -58.4015 },
  palermo: { latitude: -34.5889, longitude: -58.4305 },
  recoleta: { latitude: -34.5895, longitude: -58.3974 },
  belgrano: { latitude: -34.5627, longitude: -58.4583 },
  caballito: { latitude: -34.6186, longitude: -58.4426 },
  caba: { latitude: -34.6037, longitude: -58.3816 },
  'buenos aires': { latitude: -34.6037, longitude: -58.3816 },
  resistencia: { latitude: -27.4514, longitude: -58.9867 },
  centro: { latitude: -27.4514, longitude: -58.9867 },
  corrientes: { latitude: -27.4692, longitude: -58.8306 },
  córdoba: { latitude: -31.4201, longitude: -64.1888 },
  cordoba: { latitude: -31.4201, longitude: -64.1888 },
  rosario: { latitude: -32.9442, longitude: -60.6505 },
};

/**
 * Fórmula de Haversine exacta en METROS entre dos coordenadas (lat/lng).
 */
export const calculateHaversineDistanceMeters = (
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number => {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6_371_000; // Radio medio de la Tierra en metros
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
};

/**
 * Fórmula de Haversine para calcular la distancia en kilómetros entre dos puntos (lat/lng).
 */
export const calculateHaversineDistanceKm = (
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number => {
  return calculateHaversineDistanceMeters(lat1, lon1, lat2, lon2) / 1000;
};

/**
 * Formatea la distancia hiperlocal:
 * - Menor a 1000 m: "A XX m" (ej. "A 20 m", "A 85 m")
 * - Mayor o igual a 1000 m: "A X.X km" (ej. "A 1.4 km")
 */
export const formatHyperlocalDistance = (
  distanceMeters?: number | null
): string | null => {
  if (
    typeof distanceMeters !== 'number' ||
    !Number.isFinite(distanceMeters) ||
    distanceMeters < 0
  ) {
    return null;
  }
  if (distanceMeters < 1000) {
    const roundedMeters = Math.max(5, Math.round(distanceMeters));
    return `A ${roundedMeters} m`;
  }
  const km = Math.round((distanceMeters / 1000) * 10) / 10;
  return `A ${km.toFixed(1)} km`;
};

/**
 * Compatibilidad: formatea distancia en km (usa metros si < 1 km).
 */
export const formatDistanceKm = (distanceKm?: number | null): string | null => {
  if (typeof distanceKm !== 'number' || !Number.isFinite(distanceKm) || distanceKm < 0) {
    return null;
  }
  if (distanceKm < 1) {
    const meters = Math.max(5, Math.round(distanceKm * 1000));
    return `${meters} m`;
  }
  const rounded = Math.round(distanceKm * 10) / 10;
  return `${rounded.toFixed(1)} km`;
};

/**
 * Extrae únicamente coordenadas GPS reales guardadas (`location: { lat, lng }` o `latitude/longitude`),
 * sin inventar coordenadas estimadas.
 */
export const extractExactGpsCoordinates = (itemOrUser: any): GeoCoordinates | null => {
  if (!itemOrUser) return null;

  const directLat = Number(
    itemOrUser.location?.lat ??
      itemOrUser.location?.latitude ??
      itemOrUser.latitude ??
      itemOrUser.lat ??
      itemOrUser.coordinates?.lat ??
      itemOrUser.coordinates?.latitude ??
      itemOrUser.address?.lat ??
      itemOrUser.address?.latitude ??
      itemOrUser.salonAddress?.lat ??
      itemOrUser.salonAddress?.latitude
  );
  const directLng = Number(
    itemOrUser.location?.lng ??
      itemOrUser.location?.longitude ??
      itemOrUser.longitude ??
      itemOrUser.lng ??
      itemOrUser.coordinates?.lng ??
      itemOrUser.coordinates?.longitude ??
      itemOrUser.address?.lng ??
      itemOrUser.address?.longitude ??
      itemOrUser.salonAddress?.lng ??
      itemOrUser.salonAddress?.longitude
  );

  if (
    Number.isFinite(directLat) &&
    Number.isFinite(directLng) &&
    directLat !== 0 &&
    directLng !== 0 &&
    Math.abs(directLat) <= 90 &&
    Math.abs(directLng) <= 180
  ) {
    return { latitude: directLat, longitude: directLng };
  }
  return null;
};

/**
 * Extrae coordenadas exactas si existen, o estima por barrio/ciudad para compatibilidad con perfiles antiguos.
 */
export const resolveSalonCoordinates = (
  itemOrUser: any,
  fallbackSeed = ''
): GeoCoordinates | null => {
  const exact = extractExactGpsCoordinates(itemOrUser);
  if (exact) return exact;
  if (!itemOrUser) return null;

  const neighborhood = String(
    itemOrUser.neighborhood ||
      itemOrUser.address?.neighborhood ||
      itemOrUser.salonAddress?.neighborhood ||
      ''
  )
    .trim()
    .toLowerCase();
  const city = String(
    itemOrUser.city ||
      itemOrUser.address?.city ||
      itemOrUser.salonAddress?.city ||
      ''
  )
    .trim()
    .toLowerCase();

  const base =
    CITY_NEIGHBORHOOD_COORDS[neighborhood] ||
    CITY_NEIGHBORHOOD_COORDS[city] ||
    null;

  if (!base) return null;

  const seedStr = String(itemOrUser.id || itemOrUser.professionalId || fallbackSeed || '1');
  let hash = 0;
  for (let i = 0; i < seedStr.length; i++) {
    hash = (hash * 31 + seedStr.charCodeAt(i)) % 1000;
  }
  const latOffset = ((hash % 15) - 7) * 0.0008;
  const lngOffset = (((hash >> 3) % 15) - 7) * 0.0008;

  return {
    latitude: base.latitude + latOffset,
    longitude: base.longitude + lngOffset,
  };
};

/**
 * Construye una dirección pública segura para Explorar:
 * - Si el profesional trabaja en departamento particular (`hideExactDept === true`),
 *   oculta el piso/depto y la altura exacta, mostrando distancia aproximada y barrio/ciudad
 *   hasta que el turno quede confirmado.
 */
export const formatPublicExploreAddress = (params: {
  street?: string;
  neighborhood?: string;
  city?: string;
  province?: string;
  addressText?: string;
  hideExactDept?: boolean;
  distanceMeters?: number | null;
}): string => {
  const {
    street = '',
    neighborhood = '',
    city = '',
    province = '',
    addressText = '',
    hideExactDept = false,
    distanceMeters = null,
  } = params;

  const cityProv = [
    city.trim(),
    province.trim() && province.trim().toLowerCase() !== city.trim().toLowerCase()
      ? province.trim()
      : '',
  ]
    .filter(Boolean)
    .join(', ');

  if (hideExactDept) {
    const approxDist =
      typeof distanceMeters === 'number' && Number.isFinite(distanceMeters)
        ? `${formatHyperlocalDistance(distanceMeters)} de vos`
        : '';
    const zone = [neighborhood.trim(), cityProv].filter(Boolean).join(', ');
    if (approxDist && zone) {
      return `${approxDist} • Zona ${zone} (depto exacto al confirmar)`;
    }
    if (zone) {
      return `Zona ${zone} (dirección exacta al confirmar)`;
    }
    if (approxDist) {
      return `${approxDist} (dirección exacta al confirmar)`;
    }
    return 'Ubicación exacta al confirmar turno';
  }

  // Nunca exponer texto de Piso / Depto / Timbre en listados públicos de Explorar
  const sanitizedStreet = street
    .replace(/\(.*?(piso|depto|dpto|of\.|timbre|torre).*?\)/gi, '')
    .replace(/\b(piso|depto|dpto|departamento|timbre|oficina)\s*[a-z0-9°.-]*/gi, '')
    .trim();

  if (addressText.trim() && !sanitizedStreet) {
    return addressText
      .replace(/\(.*?(piso|depto|dpto|of\.|timbre|torre).*?\)/gi, '')
      .replace(/\b(piso|depto|dpto|departamento|timbre|oficina)\s*[a-z0-9°.-]*/gi, '')
      .trim();
  }

  const primaryPlace = [sanitizedStreet, neighborhood.trim()].filter(Boolean).join(', ');
  if (primaryPlace && cityProv) return `${primaryPlace} (${cityProv})`;
  return cityProv || primaryPlace || addressText.trim() || 'Argentina';
};

/**
 * Solicita permiso en primer plano (`Location.requestForegroundPermissionsAsync`)
 * y devuelve las coordenadas actuales reales mediante `expo-location` (con respaldo Web).
 */
export const requestCurrentClientLocation = async (options?: {
  highAccuracy?: boolean;
}): Promise<GeoCoordinates | null> => {
  try {
    if (Platform.OS !== 'web') {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        return null;
      }

      try {
        const position = await Location.getCurrentPositionAsync({
          accuracy: options?.highAccuracy
            ? Location.Accuracy.High
            : Location.Accuracy.Balanced,
        });
        if (
          position?.coords &&
          Number.isFinite(position.coords.latitude) &&
          Number.isFinite(position.coords.longitude)
        ) {
          return {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
          };
        }
      } catch {
        const lastKnown = await Location.getLastKnownPositionAsync({});
        if (
          lastKnown?.coords &&
          Number.isFinite(lastKnown.coords.latitude) &&
          Number.isFinite(lastKnown.coords.longitude)
        ) {
          return {
            latitude: lastKnown.coords.latitude,
            longitude: lastKnown.coords.longitude,
          };
        }
      }
    }

    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: Boolean(options?.highAccuracy),
          timeout: 8000,
          maximumAge: 30000,
        });
      });
      if (
        pos?.coords &&
        Number.isFinite(pos.coords.latitude) &&
        Number.isFinite(pos.coords.longitude)
      ) {
        return {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
        };
      }
    }
  } catch {
    // El usuario rechazó el permiso o el GPS no está disponible
  }
  return null;
};

/**
 * Captura la ubicación GPS actual con alta precisión y realiza reverse-geocoding
 * para autocompletar calle, barrio, ciudad, provincia y `addressText`.
 */
export const captureCurrentGpsLocationWithAddress =
  async (): Promise<CapturedGpsLocationResult | null> => {
    const coords = await requestCurrentClientLocation({ highAccuracy: true });
    if (!coords) {
      return null;
    }

    let street = '';
    let neighborhood = '';
    let city = '';
    let province = '';

    // 1. Reverse geocoding nativo con expo-location (Android / iOS)
    if (Platform.OS !== 'web') {
      try {
        const results = await Location.reverseGeocodeAsync({
          latitude: coords.latitude,
          longitude: coords.longitude,
        });
        const first = results?.[0];
        if (first) {
          street = [first.street, first.streetNumber].filter(Boolean).join(' ').trim();
          neighborhood = String(first.district || first.subregion || '').trim();
          city = String(first.city || first.subregion || '').trim();
          province = String(first.region || '').trim();
        }
      } catch {}
    }

    // 2. Fallback / enriquecimiento con OpenStreetMap Nominatim si falta calle/barrio
    if (!street || !city) {
      try {
        const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${coords.latitude}&lon=${coords.longitude}&accept-language=es`;
        const response = await fetch(url);
        if (response.ok) {
          const data = await response.json();
          const addr = data?.address || {};
          const road = addr.road || addr.pedestrian || addr.street || '';
          const houseNumber = addr.house_number || '';
          if (!street) {
            street = [road, houseNumber].filter(Boolean).join(' ').trim();
          }
          if (!neighborhood) {
            neighborhood = String(
              addr.suburb || addr.neighbourhood || addr.quarter || addr.city_district || ''
            ).trim();
          }
          if (!city) {
            city = String(addr.city || addr.town || addr.village || addr.municipality || '').trim();
          }
          if (!province) {
            province = String(addr.state || '').trim();
          }
        }
      } catch {}
    }

    const addressText = [
      street,
      neighborhood,
      city,
      province && province.toLowerCase() !== city.toLowerCase() ? province : '',
    ]
      .filter(Boolean)
      .join(', ');

    return {
      lat: coords.latitude,
      lng: coords.longitude,
      street,
      neighborhood,
      city,
      province,
      addressText: addressText || `${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)}`,
    };
  };

/**
 * Autocompleta Calle/Número y Barrio/Localidad a partir de la ubicación actual.
 */
export const reverseGeocodeCurrentLocation = async (): Promise<{
  streetAndNumber: string;
  neighborhood: string;
} | null> => {
  const captured = await captureCurrentGpsLocationWithAddress();
  if (!captured) return null;
  return {
    streetAndNumber: captured.street || captured.addressText,
    neighborhood: [captured.neighborhood, captured.city].filter(Boolean).join(', '),
  };
};
