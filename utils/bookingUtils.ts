import { Timestamp } from 'firebase/firestore';
import { getPublicDisplayName, isEmailOrHandleLike } from './privacy';

export const BASE_DEPOSIT_PERCENTAGE = 25;

export const CONFIRMED_BOOKING_STATUSES = [
  'CONFIRMED',
  'PAID',
  'RESERVED',
  'RESCHEDULED',
] as const;

export const UPCOMING_BOOKING_STATUSES = [
  'CONFIRMED',
  'RESCHEDULED',
  'TIME_SUGGESTED',
  'PROPOSED_RESCHEDULE',
  'PENDING',
  'PAID',
  'RESERVED',
] as const;

export const PAST_BOOKING_STATUSES = [
  'COMPLETED',
  'REFUNDED',
  'CANCELLED',
  'CANCELLED_ON_TIME',
  'CANCELLED_LATE',
  'CANCELLED_BY_CLIENT',
  'CANCELLED_BY_PRO',
  'CANCELLED_BY_PRO_PROPOSAL',
  'NO_SHOW',
] as const;

const WEEKDAY_NAMES_ES = [
  'Domingo',
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
] as const;

const WEEKDAY_SHORT_NAMES_ES = [
  'Dom',
  'Lun',
  'Mar',
  'Mié',
  'Jue',
  'Vie',
  'Sáb',
] as const;

const GENERIC_SELLER_PLACEHOLDERS = new Set([
  'profesional',
  'profesional noon',
  'vendedor',
  'vendedor noon',
  'proveedor',
  'proveedor noon',
  'especialista',
  'usuario',
  'sin nombre',
  'default',
  'pro_default',
]);

const pad2 = (n: number): string => String(n).padStart(2, '0');

export const normalizeBookingStatus = (status?: unknown): string =>
  String(status || '')
    .toUpperCase()
    .trim();

export const isConfirmedBookingStatus = (status?: unknown): boolean => {
  const st = normalizeBookingStatus(status);
  return (
    st === 'CONFIRMED' ||
    st === 'PAID' ||
    st === 'RESERVED' ||
    st === 'RESCHEDULED' ||
    st === 'REPROGRAMADO' ||
    st === 'TIME_SUGGESTED' ||
    st === 'PROPOSED_RESCHEDULE'
  );
};

/**
 * Estados activos confirmados visibles en la pestaña "Próximos" / "Confirmados" (insensible a mayúsculas/minúsculas).
 * EXCLUYE `PENDING`, `PENDING_PAYMENT` y `PAYMENT_FAILED` para no mostrar turnos sin pago aprobado.
 */
export const isUpcomingBookingStatus = (status?: unknown): boolean => {
  const st = normalizeBookingStatus(status);
  return (
    st === 'CONFIRMED' ||
    st === 'RESCHEDULED' ||
    st === 'REPROGRAMADO' ||
    st === 'TIME_SUGGESTED' ||
    st === 'PROPOSED_RESCHEDULE' ||
    st === 'PAID' ||
    st === 'RESERVED'
  );
};

/**
 * Determina si una reserva tiene pago aprobado y código QR válido generado por el webhook de Mercado Pago.
 * Oculta completamente cualquier sección o botón de QR si el turno no está confirmado o si el pago no fue aprobado.
 */
export const isBookingQrEligible = (booking?: any): boolean => {
  if (!booking) return false;
  const st = normalizeBookingStatus(booking.status);
  const isConfirmedState =
    st === 'CONFIRMED' ||
    st === 'RESCHEDULED' ||
    st === 'REPROGRAMADO' ||
    st === 'PAID' ||
    st === 'RESERVED';
  if (!isConfirmedState) return false;

  const paySt = normalizeBookingStatus(booking.paymentStatus);
  if (paySt && paySt !== 'APPROVED' && paySt !== 'PAID') {
    return false;
  }

  const hasQrCode =
    (typeof booking.qrCodeId === 'string' && booking.qrCodeId.trim().length > 0) ||
    (typeof booking.qrToken === 'string' && booking.qrToken.trim().length > 0);
  return hasQrCode;
};

export interface BookingStatusVisualStyle {
  key:
    | 'CONFIRMED'
    | 'RESCHEDULED'
    | 'TIME_SUGGESTED'
    | 'PENDING'
    | 'COMPLETED'
    | 'CANCELLED_LATE'
    | 'CANCELLED_ON_TIME'
    | 'CANCELLED_BY_PRO_PROPOSAL'
    | 'REFUNDED'
    | 'CANCELLED';
  label: string;
  badgeBg: string;
  badgeBorder: string;
  badgeText: string;
  iconName: 'check-circle' | 'cancel' | 'update' | 'schedule';
  iconBg: string;
  iconColor: string;
  cardBorderColor?: string;
  cardLeftAccentColor?: string;
  dateTextColor: string;
  isRescheduled: boolean;
  isTimeSuggested: boolean;
}

/**
 * Mapeo único de estilos visuales por estado de turno, compartido entre la vista Cliente y Profesional:
 * - `TIME_SUGGESTED` / `PROPOSED_RESCHEDULE`: Violeta / Azul Índigo (`#EEF2FF` / `#A5B4FC` / `#4338CA`)
 * - `RESCHEDULED` / `REPROGRAMADO`: Azul Índigo suave (`#EEF2FF` / `#C7D2FE` / `#4338CA`)
 * - `PENDING`: Ámbar (`#FEF3C7` / `#FCD34D` / `#B45309`)
 * - `COMPLETED`: Verde esmeralda (`#ECFDF5` / `#A7F3D0` / `#059669`)
 * - `CANCELLED_LATE` / `CANCELLED`: Rojo (`#FEE2E2` / `#FECACA` / `#DC2626`)
 * - `CANCELLED_BY_PRO_PROPOSAL`: Azul reembolso íntegro (`#EFF6FF` / `#BFDBFE` / `#1D4ED8`)
 * - `CANCELLED_ON_TIME` / `REFUNDED`: Gris neutro (`#F3F4F6` / `#D1D5DB` / `#4B5563`)
 * - `CONFIRMED` / `PAID` / `RESERVED`: Rosa primario del tema
 */
export const getBookingStatusStyle = (
  status?: unknown,
  themeColors?: { primary?: string; primarySoft?: string; success?: string; successSoft?: string }
): BookingStatusVisualStyle => {
  const st = normalizeBookingStatus(status);
  const primary = themeColors?.primary || '#E11D48';
  const primarySoft = themeColors?.primarySoft || '#FFF1F2';

  if (st === 'TIME_SUGGESTED' || st === 'PROPOSED_RESCHEDULE') {
    return {
      key: 'TIME_SUGGESTED',
      label: '🕒 HORARIO SUGERIDO',
      badgeBg: '#EEF2FF',
      badgeBorder: '#A5B4FC',
      badgeText: '#4338CA',
      iconName: 'update',
      iconBg: '#EEF2FF',
      iconColor: '#4338CA',
      cardBorderColor: '#A5B4FC',
      cardLeftAccentColor: '#4338CA',
      dateTextColor: '#4338CA',
      isRescheduled: false,
      isTimeSuggested: true,
    };
  }

  if (st === 'RESCHEDULED' || st === 'REPROGRAMADO') {
    return {
      key: 'RESCHEDULED',
      label: '🔄 REPROGRAMADO',
      badgeBg: '#EEF2FF',
      badgeBorder: '#C7D2FE',
      badgeText: '#4338CA',
      iconName: 'update',
      iconBg: '#EEF2FF',
      iconColor: '#4338CA',
      cardBorderColor: '#C7D2FE',
      cardLeftAccentColor: '#4338CA',
      dateTextColor: '#4338CA',
      isRescheduled: true,
      isTimeSuggested: false,
    };
  }

  if (st === 'PAYMENT_FAILED') {
    return {
      key: 'CANCELLED',
      label: 'PAGO FALLIDO',
      badgeBg: '#FEE2E2',
      badgeBorder: '#FECACA',
      badgeText: '#DC2626',
      iconName: 'cancel',
      iconBg: '#FEE2E2',
      iconColor: '#DC2626',
      dateTextColor: '#9CA3AF',
      isRescheduled: false,
      isTimeSuggested: false,
    };
  }

  if (st === 'PENDING' || st === 'PENDING_PAYMENT') {
    return {
      key: 'PENDING',
      label: '⏳ PAGO PENDIENTE',
      badgeBg: '#FEF3C7',
      badgeBorder: '#FCD34D',
      badgeText: '#B45309',
      iconName: 'schedule',
      iconBg: '#FEF3C7',
      iconColor: '#D97706',
      dateTextColor: primary,
      isRescheduled: false,
      isTimeSuggested: false,
    };
  }

  if (st === 'COMPLETED') {
    return {
      key: 'COMPLETED',
      label: 'COMPLETADO',
      badgeBg: '#ECFDF5',
      badgeBorder: '#A7F3D0',
      badgeText: '#059669',
      iconName: 'check-circle',
      iconBg: '#ECFDF5',
      iconColor: '#059669',
      dateTextColor: '#059669',
      isRescheduled: false,
      isTimeSuggested: false,
    };
  }

  if (st === 'CANCELLED_BY_PRO_PROPOSAL') {
    return {
      key: 'CANCELLED_BY_PRO_PROPOSAL',
      label: 'REEMBOLSO 100%',
      badgeBg: '#EFF6FF',
      badgeBorder: '#BFDBFE',
      badgeText: '#1D4ED8',
      iconName: 'cancel',
      iconBg: '#EFF6FF',
      iconColor: '#2563EB',
      dateTextColor: '#9CA3AF',
      isRescheduled: false,
      isTimeSuggested: false,
    };
  }

  if (st === 'CANCELLED_LATE') {
    return {
      key: 'CANCELLED_LATE',
      label: 'CANCELADO (<24HS)',
      badgeBg: '#FEE2E2',
      badgeBorder: '#FECACA',
      badgeText: '#DC2626',
      iconName: 'cancel',
      iconBg: '#FEE2E2',
      iconColor: '#DC2626',
      dateTextColor: '#9CA3AF',
      isRescheduled: false,
      isTimeSuggested: false,
    };
  }

  if (st === 'CANCELLED_ON_TIME') {
    return {
      key: 'CANCELLED_ON_TIME',
      label: 'CANCELADO EN TÉRMINO',
      badgeBg: '#F3F4F6',
      badgeBorder: '#D1D5DB',
      badgeText: '#4B5563',
      iconName: 'cancel',
      iconBg: '#F3F4F6',
      iconColor: '#6B7280',
      dateTextColor: '#9CA3AF',
      isRescheduled: false,
      isTimeSuggested: false,
    };
  }

  if (st === 'REFUNDED') {
    return {
      key: 'REFUNDED',
      label: '↺ REEMBOLSADO',
      badgeBg: '#F3F4F6',
      badgeBorder: '#D1D5DB',
      badgeText: '#4B5563',
      iconName: 'cancel',
      iconBg: '#F3F4F6',
      iconColor: '#6B7280',
      dateTextColor: '#9CA3AF',
      isRescheduled: false,
      isTimeSuggested: false,
    };
  }

  if (
    st === 'CANCELLED' ||
    st === 'CANCELLED_BY_CLIENT' ||
    st === 'CANCELLED_BY_PRO' ||
    st === 'NO_SHOW'
  ) {
    return {
      key: 'CANCELLED',
      label: 'CANCELADO',
      badgeBg: '#FEE2E2',
      badgeBorder: '#FECACA',
      badgeText: '#DC2626',
      iconName: 'cancel',
      iconBg: '#FEE2E2',
      iconColor: '#DC2626',
      dateTextColor: '#9CA3AF',
      isRescheduled: false,
      isTimeSuggested: false,
    };
  }

  return {
    key: 'CONFIRMED',
    label: 'CONFIRMADO',
    badgeBg: primarySoft,
    badgeBorder: 'transparent',
    badgeText: primary,
    iconName: 'schedule',
    iconBg: primarySoft,
    iconColor: primary,
    dateTextColor: primary,
    isRescheduled: false,
    isTimeSuggested: false,
  };
};

/**
 * Formatea `previousDate` / `previousTime` de un turno reprogramado como `"Antes: DD/MM HH:mm"`.
 */
export const formatPreviousBookingScheduleLabel = (
  previousDate?: any,
  previousTime?: string | null
): string | null => {
  const parsedDate = parseBookingDateToLocalDate(previousDate, undefined, previousTime);
  const parsedTime = parseTimeString(previousTime);

  if (parsedDate) {
    const dmy = `${pad2(parsedDate.getDate())}/${pad2(parsedDate.getMonth() + 1)}`;
    const hhmm = parsedTime?.formatted || '';
    return hhmm ? `Antes: ${dmy} ${hhmm}` : `Antes: ${dmy}`;
  }

  if (parsedTime?.formatted) {
    return `Antes: ${parsedTime.formatted} hs`;
  }

  return null;
};

export const isPastBookingStatus = (status?: unknown): boolean => {
  const st = normalizeBookingStatus(status);
  return (
    st === 'COMPLETED' ||
    st === 'REFUNDED' ||
    st === 'CANCELLED' ||
    st === 'CANCELLED_ON_TIME' ||
    st === 'CANCELLED_LATE' ||
    st === 'CANCELLED_BY_CLIENT' ||
    st === 'CANCELLED_BY_PRO' ||
    st === 'CANCELLED_BY_PRO_PROPOSAL' ||
    st === 'NO_SHOW'
  );
};

/**
 * Formatea en texto amigable cuántas horas faltan para un turno.
 */
export const formatHoursRemainingLabel = (hoursRemaining: number): string => {
  if (!Number.isFinite(hoursRemaining)) return 'Horario a confirmar';
  if (hoursRemaining <= 0) return 'El horario del turno ya comenzó o venció';
  if (hoursRemaining < 1) {
    const mins = Math.max(1, Math.round(hoursRemaining * 60));
    return `Faltan ${mins} min para el turno`;
  }
  const wholeHours = Math.floor(hoursRemaining);
  const remMins = Math.round((hoursRemaining - wholeHours) * 60);
  if (wholeHours >= 48) {
    const days = Math.floor(wholeHours / 24);
    const extraHours = wholeHours % 24;
    return extraHours > 0
      ? `Faltan ${days} días y ${extraHours} hs (${wholeHours} hs)`
      : `Faltan ${days} días (${wholeHours} hs)`;
  }
  return remMins > 0
    ? `Faltan ${wholeHours} hs y ${remMins} min`
    : `Faltan ${wholeHours} hs`;
};

export const isGenericSellerPlaceholder = (value?: unknown): boolean => {
  if (!value || typeof value !== 'string') return true;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return true;
  return GENERIC_SELLER_PLACEHOLDERS.has(normalized);
};

/**
 * Convierte un Date local a string ISO de fecha sin desfase UTC ("YYYY-MM-DD").
 */
export const toLocalISODateString = (date: Date): string => {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
};

/**
 * Parsea una hora en formato "HH:mm" o "HH:mm hs" y devuelve { hours, minutes }.
 */
export const parseTimeString = (
  rawTime?: unknown
): { hours: number; minutes: number; formatted: string } | null => {
  if (!rawTime || typeof rawTime !== 'string') return null;
  const cleaned = rawTime.replace(/hs/gi, '').trim();
  const match = cleaned.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const hours = Math.min(23, Math.max(0, parseInt(match[1], 10)));
  const minutes = Math.min(59, Math.max(0, parseInt(match[2], 10)));
  return {
    hours,
    minutes,
    formatted: `${pad2(hours)}:${pad2(minutes)}`,
  };
};

/**
 * Construye un Date en hora local del dispositivo (ej. America/Argentina/Buenos_Aires)
 * a partir de una fecha "YYYY-MM-DD" y hora "HH:mm", evitando desplazamientos UTC.
 */
export const buildLocalAppointmentDate = (
  dateIso: string,
  timeStr?: string | null
): Date => {
  const match = String(dateIso || '')
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})/);
  const parsedTime = parseTimeString(timeStr) || {
    hours: 12,
    minutes: 0,
    formatted: '12:00',
  };

  if (match) {
    const year = parseInt(match[1], 10);
    const monthIndex = parseInt(match[2], 10) - 1;
    const day = parseInt(match[3], 10);
    return new Date(year, monthIndex, day, parsedTime.hours, parsedTime.minutes, 0, 0);
  }

  const fallback = new Date();
  return new Date(
    fallback.getFullYear(),
    fallback.getMonth(),
    fallback.getDate(),
    parsedTime.hours,
    parsedTime.minutes,
    0,
    0
  );
};

/**
 * Genera los próximos N días calendario en hora local sin desfase UTC.
 */
export interface CalendarDayOption {
  id: number;
  number: number;
  name: string;
  weekdayFull: string;
  dateIso: string; // YYYY-MM-DD local
  fullDate: string; // YYYY-MM-DD local (compatibilidad)
  year: number;
  month: number; // 1-12
}

export const generateLocalCalendarDays = (count: number = 14): CalendarDayOption[] => {
  const days: CalendarDayOption[] = [];
  const now = new Date();
  const baseYear = now.getFullYear();
  const baseMonth = now.getMonth();
  const baseDay = now.getDate();

  for (let i = 0; i < count; i++) {
    const d = new Date(baseYear, baseMonth, baseDay + i, 12, 0, 0, 0);
    const dateIso = toLocalISODateString(d);
    days.push({
      id: i,
      number: d.getDate(),
      name: WEEKDAY_SHORT_NAMES_ES[d.getDay()],
      weekdayFull: WEEKDAY_NAMES_ES[d.getDay()],
      dateIso,
      fullDate: dateIso,
      year: d.getFullYear(),
      month: d.getMonth() + 1,
    });
  }

  return days;
};

/**
 * Convierte un valor de Firestore Timestamp, Date, epoch ms o string ISO a Date local.
 */
const toDateFromUnknown = (value: any): Date | null => {
  if (!value) return null;

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  if (typeof value?.toDate === 'function') {
    const d = value.toDate();
    return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
  }

  if (typeof value?.seconds === 'number') {
    const d = new Date(value.seconds * 1000);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;

    // Formato fecha pura YYYY-MM-DD -> interpretar en hora local (evitar UTC midnight)
    const isoDateOnly = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (isoDateOnly) {
      return new Date(
        parseInt(isoDateOnly[1], 10),
        parseInt(isoDateOnly[2], 10) - 1,
        parseInt(isoDateOnly[3], 10),
        12,
        0,
        0,
        0
      );
    }

    // Formato DD/MM/YYYY o DD/MM
    const dmy = trimmed.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
    if (dmy) {
      const now = new Date();
      const day = parseInt(dmy[1], 10);
      const month = parseInt(dmy[2], 10) - 1;
      const rawYear = dmy[3] ? parseInt(dmy[3], 10) : now.getFullYear();
      const year = rawYear < 100 ? 2000 + rawYear : rawYear;
      return new Date(year, month, day, 12, 0, 0, 0);
    }

    // ISO completo con hora (ej. 2026-12-07T15:00:00-03:00 o 2026-12-07T18:00:00.000Z)
    if (trimmed.includes('T') || /^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
      const parsed = new Date(trimmed);
      if (!Number.isNaN(parsed.getTime())) {
        return parsed;
      }
    }
  }

  return null;
};

/**
 * Resuelve la fecha local real de un turno a partir de `date`, `appointmentDate` y `time`.
 * Nunca inventa "Hoy" por defecto si no se puede resolver una fecha válida.
 */
export const parseBookingDateToLocalDate = (
  rawDate?: any,
  rawAppointmentDate?: any,
  rawTime?: string | null,
  rawCreatedAt?: any
): Date | null => {
  const parsedTime = parseTimeString(rawTime);

  const applyTime = (base: Date): Date => {
    if (parsedTime) {
      return new Date(
        base.getFullYear(),
        base.getMonth(),
        base.getDate(),
        parsedTime.hours,
        parsedTime.minutes,
        0,
        0
      );
    }
    return base;
  };

  // 1. Priorizar `date` si viene como YYYY-MM-DD, ISO, Date o Timestamp
  const fromDateField = toDateFromUnknown(rawDate);
  if (fromDateField) {
    return applyTime(fromDateField);
  }

  // 2. Priorizar `appointmentDate` (Timestamp de Firestore, Date o ISO)
  const fromApptField = toDateFromUnknown(rawAppointmentDate);
  if (fromApptField) {
    return applyTime(fromApptField);
  }

  // 3. Compatibilidad con documentos legados guardados como "Día 7"
  if (typeof rawDate === 'string') {
    const trimmed = rawDate.trim();
    const legacyDayMatch = trimmed.match(/^d[ií]a\s+(\d{1,2})$/i);
    if (legacyDayMatch) {
      const targetDay = parseInt(legacyDayMatch[1], 10);
      const refDate = toDateFromUnknown(rawCreatedAt) || new Date();
      let candidate = new Date(
        refDate.getFullYear(),
        refDate.getMonth(),
        targetDay,
        parsedTime?.hours ?? 12,
        parsedTime?.minutes ?? 0,
        0,
        0
      );
      // Si el día del mes ya pasó respecto a la fecha de creación, corresponde al mes siguiente
      const refMidnight = new Date(
        refDate.getFullYear(),
        refDate.getMonth(),
        refDate.getDate()
      );
      const candMidnight = new Date(
        candidate.getFullYear(),
        candidate.getMonth(),
        candidate.getDate()
      );
      if (candMidnight.getTime() < refMidnight.getTime()) {
        candidate = new Date(
          refDate.getFullYear(),
          refDate.getMonth() + 1,
          targetDay,
          parsedTime?.hours ?? 12,
          parsedTime?.minutes ?? 0,
          0,
          0
        );
      }
      return candidate;
    }

    // Compatibilidad con documentos legados guardados literalmente con texto relativo
    const lower = trimmed.toLowerCase();
    const refDate = toDateFromUnknown(rawCreatedAt) || new Date();
    if (lower === 'hoy') {
      return applyTime(
        new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate())
      );
    }
    if (lower.startsWith('mañana') || lower.startsWith('manana')) {
      return applyTime(
        new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate() + 1)
      );
    }
  }

  return null;
};

/**
 * Compara año, mes y día en hora local del dispositivo contra la fecha actual:
 * - Si es hoy -> "Hoy"
 * - Si es mañana -> "Mañana"
 * - Cualquier otro día -> "Lunes 07/12"
 */
export const formatBookingDateLabel = (
  rawDate?: any,
  rawAppointmentDate?: any,
  rawTime?: string | null,
  rawCreatedAt?: any,
  nowOverride?: Date
): string => {
  const target = parseBookingDateToLocalDate(
    rawDate,
    rawAppointmentDate,
    rawTime,
    rawCreatedAt
  );

  if (!target) {
    if (typeof rawDate === 'string' && rawDate.trim() && rawDate.trim().toLowerCase() !== 'hoy') {
      return rawDate.trim();
    }
    return 'Fecha a confirmar';
  }

  const now = nowOverride || new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tomorrowStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const targetStart = new Date(target.getFullYear(), target.getMonth(), target.getDate());

  if (
    targetStart.getFullYear() === todayStart.getFullYear() &&
    targetStart.getMonth() === todayStart.getMonth() &&
    targetStart.getDate() === todayStart.getDate()
  ) {
    return 'Hoy';
  }

  if (
    targetStart.getFullYear() === tomorrowStart.getFullYear() &&
    targetStart.getMonth() === tomorrowStart.getMonth() &&
    targetStart.getDate() === tomorrowStart.getDate()
  ) {
    return 'Mañana';
  }

  const weekday = WEEKDAY_NAMES_ES[target.getDay()];
  return `${weekday} ${pad2(target.getDate())}/${pad2(target.getMonth() + 1)}`;
};

/**
 * Formatea fecha y hora del turno en hora local:
 * - "Hoy a las 15:00 hs"
 * - "Mañana a las 15:00 hs"
 * - "Lunes 07/12 a las 15:00 hs"
 */
export const formatBookingDateTime = (
  rawDate?: any,
  rawTime?: string | null,
  rawAppointmentDate?: any,
  rawCreatedAt?: any,
  nowOverride?: Date
): string => {
  const target = parseBookingDateToLocalDate(
    rawDate,
    rawAppointmentDate,
    rawTime,
    rawCreatedAt
  );
  const dateLabel = formatBookingDateLabel(
    rawDate,
    rawAppointmentDate,
    rawTime,
    rawCreatedAt,
    nowOverride
  );

  const parsedTime = parseTimeString(rawTime);
  const timeFormatted =
    parsedTime?.formatted ||
    (target ? `${pad2(target.getHours())}:${pad2(target.getMinutes())}` : '');

  if (timeFormatted) {
    return `${dateLabel} a las ${timeFormatted} hs`;
  }
  return dateLabel;
};

/**
 * Devuelve un Timestamp de Firestore a partir de la fecha local seleccionada sin desfase UTC.
 */
export const buildAppointmentTimestamp = (
  rawAppointmentDate?: any,
  rawDate?: string | null,
  rawTime?: string | null
): Timestamp | null => {
  if (rawAppointmentDate instanceof Timestamp) {
    return rawAppointmentDate;
  }
  const parsed = parseBookingDateToLocalDate(rawDate, rawAppointmentDate, rawTime);
  if (parsed) {
    return Timestamp.fromDate(parsed);
  }
  return null;
};

/**
 * Timestamp en milisegundos para ordenar cronológicamente los turnos.
 */
export const getBookingSortTimestampMs = (booking: Record<string, any>): number => {
  const parsed = parseBookingDateToLocalDate(
    booking?.date,
    booking?.appointmentDate,
    booking?.time,
    booking?.createdAt
  );
  if (parsed) return parsed.getTime();
  const created = toDateFromUnknown(booking?.createdAt);
  return created ? created.getTime() : 0;
};

/**
 * Calcula de forma única y consistente el precio total, la seña (base mínima 25%) y el saldo restante.
 */
export const calculateBookingPricing = (params: {
  totalAmount: number;
  depositType?: 'percentage' | 'fixed' | string;
  depositValue?: number;
}): {
  totalAmount: number;
  depositAmount: number;
  remainingAmount: number;
  effectivePercentage: number;
} => {
  const safeTotal = Math.max(0, Math.round(Number(params.totalAmount) || 0));
  if (safeTotal <= 0) {
    return {
      totalAmount: 0,
      depositAmount: 0,
      remainingAmount: 0,
      effectivePercentage: BASE_DEPOSIT_PERCENTAGE,
    };
  }

  const minDeposit = Math.round((safeTotal * BASE_DEPOSIT_PERCENTAGE) / 100);
  const rawType = params.depositType === 'fixed' ? 'fixed' : 'percentage';
  const rawVal = Number(params.depositValue);

  let depositAmount = minDeposit;
  if (rawType === 'fixed') {
    const cleanFixed = Number.isFinite(rawVal) && rawVal > 0 ? Math.round(rawVal) : minDeposit;
    depositAmount = Math.max(minDeposit, Math.min(cleanFixed, safeTotal));
  } else {
    const safePct =
      Number.isFinite(rawVal) && rawVal > 0
        ? Math.max(BASE_DEPOSIT_PERCENTAGE, Math.min(rawVal, 100))
        : BASE_DEPOSIT_PERCENTAGE;
    depositAmount = Math.round((safeTotal * safePct) / 100);
  }

  const remainingAmount = Math.max(0, safeTotal - depositAmount);
  const effectivePercentage = Math.round((depositAmount / safeTotal) * 100);

  return {
    totalAmount: safeTotal,
    depositAmount,
    remainingAmount,
    effectivePercentage,
  };
};

/**
 * Resuelve de manera consistente `totalAmount`, `depositAmount` y `remainingAmount`
 * desde un documento de Firestore (`bookings`), evitando que `totalPaid` (la seña abonada online)
 * pise al monto total del servicio (`totalAmount` / `serviceTotalPrice` / `basePrice`).
 */
export const resolveBookingAmounts = (
  data: Record<string, any> | null | undefined
): {
  totalAmount: number;
  depositAmount: number;
  remainingAmount: number;
  depositPercentage: number;
} => {
  if (!data) {
    return {
      totalAmount: 0,
      depositAmount: 0,
      remainingAmount: 0,
      depositPercentage: BASE_DEPOSIT_PERCENTAGE,
    };
  }

  const servicesSum = Array.isArray(data.services)
    ? data.services.reduce((acc: number, s: any) => acc + (Number(s?.price) || 0), 0)
    : 0;

  const candidatesTotal = [
    Number(data.serviceTotalPrice),
    Number(data.totalAmount),
    Number(data.basePrice),
    servicesSum,
  ].filter((n) => Number.isFinite(n) && n > 0);

  const rawDepositCandidates = [
    Number(data.depositAmount),
    Number(data.depositHold),
    Number(data.totalPaid),
  ].filter((n) => Number.isFinite(n) && n > 0);

  let totalAmount =
    candidatesTotal.length > 0
      ? Math.round(candidatesTotal[0])
      : rawDepositCandidates.length > 0
        ? Math.round(rawDepositCandidates[0])
        : 0;

  let depositAmount =
    rawDepositCandidates.length > 0
      ? Math.round(rawDepositCandidates[0])
      : Math.round((totalAmount * BASE_DEPOSIT_PERCENTAGE) / 100);

  // Garantizar que totalAmount nunca sea menor que depositAmount
  if (totalAmount < depositAmount) {
    totalAmount = depositAmount;
  }

  const remainingAmount = Math.max(0, totalAmount - depositAmount);
  const depositPercentage =
    totalAmount > 0
      ? Math.round((depositAmount / totalAmount) * 100)
      : BASE_DEPOSIT_PERCENTAGE;

  return {
    totalAmount,
    depositAmount,
    remainingAmount,
    depositPercentage,
  };
};

/**
 * Resuelve el UID real del vendedor dueño del servicio o turno.
 */
export const resolveSellerIdFromRecord = (
  record: Record<string, any> | null | undefined
): string => {
  if (!record) return '';
  const candidates = [
    record.sellerId,
    record.professionalId,
    record.proId,
    record.vendorId,
    record.ownerId,
    record.userId,
  ];
  for (const c of candidates) {
    if (typeof c === 'string') {
      const clean = c.trim();
      if (clean && clean !== 'pro_default' && clean !== 'v1' && clean !== '1') {
        return clean;
      }
    }
  }
  return '';
};

/**
 * Resuelve el nick, nombre comercial o nombre real del profesional para mostrar en tarjetas y banners de turnos,
 * priorizando el perfil vivo en `users/{sellerId}` y evitando textos genéricos ("Vendedor Noon", "Profesional") o emails.
 * Si no cargó nick ni nombre propio, devuelve el fallback (`"Profesional"`).
 */
export const resolveSellerDisplayName = (
  record: Record<string, any> | null | undefined,
  sellerNamesByUid?: Record<string, string>,
  fallback: string = 'Profesional'
): string => {
  const sellerId = resolveSellerIdFromRecord(record);

  // 1. Priorizar nick / nombre comercial / displayName vivo desde users/{sellerId}
  if (sellerId && sellerNamesByUid && sellerNamesByUid[sellerId]) {
    const fromUsers = sellerNamesByUid[sellerId].trim();
    if (fromUsers && !isEmailOrHandleLike(fromUsers) && !isGenericSellerPlaceholder(fromUsers)) {
      return fromUsers;
    }
  }

  // 2. Campos de nick, nombre comercial o nombre visible en el documento de reserva o servicio
  const candidates = [
    record?.businessName,
    record?.nick,
    record?.nickname,
    record?.commercialName,
    record?.salonName,
    record?.studioName,
    record?.storeName,
    record?.displayName,
    record?.sellerName,
    record?.proName,
    record?.professionalName,
    record?.professional,
    record?.specialistName,
  ];

  for (const candidate of candidates) {
    if (
      typeof candidate === 'string' &&
      candidate.trim() &&
      !isEmailOrHandleLike(candidate) &&
      !isGenericSellerPlaceholder(candidate)
    ) {
      return candidate.trim();
    }
  }

  // 3. Fallback seguro usando utilidad de privacidad
  const resolved = getPublicDisplayName(record, fallback);
  if (!isGenericSellerPlaceholder(resolved)) {
    return resolved;
  }

  return fallback;
};

/**
 * Resuelve la duración numérica en minutos de un servicio o reserva.
 */
export const resolveServiceDurationMinutes = (
  record: Record<string, any> | null | undefined,
  fallbackMinutes: number = 60
): number => {
  if (!record) return fallbackMinutes;

  const direct = Number(record.duration ?? record.totalDuration ?? record.durationMinutes);
  if (Number.isFinite(direct) && direct > 0) {
    return Math.round(direct);
  }

  if (Array.isArray(record.services) && record.services.length > 0) {
    const sum = record.services.reduce(
      (acc: number, s: any) => acc + (Number(s?.duration) || 0),
      0
    );
    if (sum > 0) return Math.round(sum);
  }

  const rawTime = String(record.time || '').trim().toLowerCase();
  if (rawTime) {
    const hourMatch = rawTime.match(/(\d+(?:[.,]\d+)?)\s*h/);
    if (hourMatch) {
      const hours = parseFloat(hourMatch[1].replace(',', '.'));
      if (Number.isFinite(hours) && hours > 0) {
        return Math.round(hours * 60);
      }
    }
    const minMatch = rawTime.match(/(\d+)\s*min/);
    if (minMatch) {
      const mins = parseInt(minMatch[1], 10);
      if (Number.isFinite(mins) && mins > 0) {
        return mins;
      }
    }
  }

  return fallbackMinutes;
};
