import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  increment,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../config/firebase';
import { safeOnSnapshot } from '../utils/safeFirestore';
import {
  buildLocalAppointmentDate,
  CalendarDayOption,
  formatBookingDateTime,
  generateLocalCalendarDays,
  isConfirmedBookingStatus,
  parseBookingDateToLocalDate,
  resolveBookingAmounts,
  resolveSellerDisplayName,
  resolveSellerIdFromRecord,
  resolveServiceDurationMinutes,
  toLocalISODateString,
} from '../utils/bookingUtils';
import { cleanServiceTitle, formatPublicUserName } from '../utils/privacy';
import {
  notifyBookingCancelledLateInApp,
  notifyBookingCancelledOnTimeInApp,
  notifyBookingCompletedReviewInApp,
  notifyBookingRescheduledInApp,
  notifyClientSlotProposalInApp,
  notifyProProposalAcceptedInApp,
  notifyProProposalRejectedInApp,
} from './notificationService';
import {
  computeHoursUntilBookingRecord,
  processMercadoPagoRefund,
} from './paymentService';
import { calculatePlatformFee } from './checkoutService';

const DEFAULT_WORKING_DAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const DEFAULT_TIME_SLOTS = ['10:00', '11:45', '14:00', '15:30', '17:45'];

export interface SellerAvailabilityData {
  workingDays: string[];
  timeSlots: string[];
  blockedDates: string[]; // YYYY-MM-DD (días francos / bloqueados por el vendedor)
  openingTime?: string;
  closingTime?: string;
  days: CalendarDayOption[];
  occupiedSlotsByDate: Record<string, Set<string>>;
}

export const timeToMinutes = (timeStr: string): number => {
  const clean = String(timeStr || '')
    .replace(/hs/gi, '')
    .trim();
  const parts = clean.split(':');
  const h = parseInt(parts[0], 10) || 0;
  const m = parseInt(parts[1], 10) || 0;
  return h * 60 + m;
};

const minutesToTimeString = (totalMinutes: number): string => {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.floor(totalMinutes)));
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
};

const normalizeDayName = (raw: unknown): string | null => {
  if (typeof raw === 'number' && raw >= 0 && raw <= 6) {
    const map = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
    return map[raw];
  }
  const s = String(raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (!s) return null;
  if (s.startsWith('lun')) return 'Lun';
  if (s.startsWith('mar')) return 'Mar';
  if (s.startsWith('mie')) return 'Mié';
  if (s.startsWith('jue')) return 'Jue';
  if (s.startsWith('vie')) return 'Vie';
  if (s.startsWith('sab')) return 'Sáb';
  if (s.startsWith('dom')) return 'Dom';
  return null;
};

/**
 * Genera slots HH:mm dentro de un rango de apertura/cierre usando la duración del servicio como paso.
 */
export const generateSlotsFromRange = (
  openingTime: string,
  closingTime: string,
  stepMinutes: number = 60
): string[] => {
  const startMin = timeToMinutes(openingTime);
  const endMin = timeToMinutes(closingTime);
  const step = Math.max(15, Math.min(180, Math.round(stepMinutes || 60)));
  if (endMin <= startMin) return [];

  const result: string[] = [];
  for (let current = startMin; current + step <= endMin; current += step) {
    result.push(minutesToTimeString(current));
  }
  return result;
};

/**
 * Estados de reserva confirmados que ocupan un slot en la agenda real del profesional.
 * Excluye `PENDING`, `PENDING_PAYMENT` y `PAYMENT_FAILED` para no bloquear horarios sin pago aprobado.
 */
export const isBlockingBookingStatus = (status: unknown): boolean => {
  const normalized = String(status || '').toUpperCase().trim();
  return isConfirmedBookingStatus(normalized);
};

/**
 * Si la fecha seleccionada corresponde al día de hoy (hora local),
 * oculta automáticamente los horarios que ya pasaron respecto a la hora actual.
 */
export const filterPastSlotsForDate = (
  dateIso: string,
  slots: string[],
  now: Date = new Date()
): string[] => {
  if (!Array.isArray(slots) || slots.length === 0) return [];
  const todayIso = toLocalISODateString(now);
  if (String(dateIso || '').trim() !== todayIso) {
    return slots;
  }
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  return slots.filter((slot) => timeToMinutes(slot) > currentMinutes);
};

const normalizeBlockedDatesList = (...sources: unknown[]): string[] => {
  const out = new Set<string>();
  for (const src of sources) {
    if (!Array.isArray(src)) continue;
    for (const item of src) {
      if (typeof item === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.trim())) {
        out.add(item.trim());
        continue;
      }
      const parsed = parseBookingDateToLocalDate(item, undefined);
      if (parsed) {
        out.add(toLocalISODateString(parsed));
      }
    }
  }
  return Array.from(out).sort();
};

/**
 * Construye el modelo unificado de disponibilidad y slots ocupados del vendedor
 * a partir del documento `users/{sellerId}`, subcolección opcional `schedule` y lista de `bookings`.
 */
export const buildSellerAvailabilityData = (params: {
  sellerDocData?: Record<string, any> | null;
  scheduleSubdocs?: Array<Record<string, any>>;
  bookings: Array<Record<string, any>>;
  excludeBookingId?: string;
  serviceDurationMinutes?: number;
  daysCount?: number;
}): SellerAvailabilityData => {
  const {
    sellerDocData,
    scheduleSubdocs = [],
    bookings,
    excludeBookingId,
    serviceDurationMinutes = 60,
    daysCount = 14,
  } = params;

  const days = generateLocalCalendarDays(daysCount);
  let workingDays = [...DEFAULT_WORKING_DAYS];
  let timeSlots = [...DEFAULT_TIME_SLOTS];
  let openingTime: string | undefined;
  let closingTime: string | undefined;

  const avail = sellerDocData?.availability || {};
  const subDocConfig = scheduleSubdocs.find((d) => d && (d.workingDays || d.activeSlots || d.openingTime || d.startTime)) || {};

  const rawWorkingDays =
    (Array.isArray(avail.workingDays) && avail.workingDays.length > 0 && avail.workingDays) ||
    (Array.isArray(subDocConfig.workingDays) && subDocConfig.workingDays.length > 0 && subDocConfig.workingDays) ||
    (Array.isArray(sellerDocData?.workingDays) && sellerDocData.workingDays.length > 0 && sellerDocData.workingDays) ||
    null;

  if (rawWorkingDays) {
    const normalized = rawWorkingDays
      .map(normalizeDayName)
      .filter((d: string | null): d is string => Boolean(d));
    if (normalized.length > 0) {
      workingDays = Array.from(new Set(normalized));
    }
  }

  openingTime = String(
    avail.openingTime || avail.startTime || subDocConfig.openingTime || subDocConfig.startTime || ''
  ).trim() || undefined;
  closingTime = String(
    avail.closingTime || avail.endTime || subDocConfig.closingTime || subDocConfig.endTime || ''
  ).trim() || undefined;

  const explicitSlots =
    (Array.isArray(avail.activeSlots) && avail.activeSlots.length > 0 && avail.activeSlots) ||
    (Array.isArray(avail.availableTimeSlots) && avail.availableTimeSlots.length > 0 && avail.availableTimeSlots) ||
    (Array.isArray(subDocConfig.activeSlots) && subDocConfig.activeSlots.length > 0 && subDocConfig.activeSlots) ||
    (Array.isArray(subDocConfig.availableTimeSlots) && subDocConfig.availableTimeSlots.length > 0 && subDocConfig.availableTimeSlots) ||
    null;

  if (explicitSlots) {
    const cleanSlots: string[] = Array.from(
      new Set<string>(
        explicitSlots
          .map((s: any) => String(s || '').replace(/hs/gi, '').trim())
          .filter((s: string) => /^\d{1,2}:\d{2}$/.test(s))
      )
    ).sort((a: string, b: string) => timeToMinutes(a) - timeToMinutes(b));
    if (cleanSlots.length > 0) {
      timeSlots = cleanSlots;
    }
  } else if (openingTime && closingTime) {
    const generated = generateSlotsFromRange(openingTime, closingTime, serviceDurationMinutes);
    if (generated.length > 0) {
      timeSlots = generated;
    }
  }

  const subBlockedDates = scheduleSubdocs.flatMap((d) =>
    d?.blocked === true && d?.date ? [d.date] : Array.isArray(d?.blockedDates) ? d.blockedDates : []
  );

  const blockedDates = normalizeBlockedDatesList(
    avail.blockedDates,
    avail.daysOff,
    avail.francos,
    sellerDocData?.blockedDates,
    sellerDocData?.daysOff,
    subBlockedDates
  );

  const occupiedSlotsByDate: Record<string, Set<string>> = {};

  bookings.forEach((bk) => {
    const bkId = String(bk.bookingId || bk.id || '');
    if (excludeBookingId && bkId === excludeBookingId) return;
    if (!isBlockingBookingStatus(bk.status)) return;

    const bkStartStr = String(bk.startTime || bk.time || '').replace(/hs/gi, '').trim();
    const parsedDate = parseBookingDateToLocalDate(
      bk.date,
      bk.appointmentDate,
      bkStartStr || undefined,
      bk.createdAt
    );
    if (!parsedDate) return;

    const dateIso = toLocalISODateString(parsedDate);
    const bkStart = timeToMinutes(bkStartStr || '12:00');
    const bkDuration = resolveServiceDurationMinutes(bk, 60);
    const bkEnd =
      bk.endTime && /^\d{1,2}:\d{2}$/.test(String(bk.endTime).trim())
        ? timeToMinutes(String(bk.endTime).trim())
        : bkStart + bkDuration;

    if (!occupiedSlotsByDate[dateIso]) {
      occupiedSlotsByDate[dateIso] = new Set<string>();
    }

    // Bloquear todos los slots del vendedor que se superponen según la duración del servicio
    timeSlots.forEach((slot) => {
      const slotStart = timeToMinutes(slot);
      const slotEnd = slotStart + serviceDurationMinutes;
      if (slotStart < bkEnd && slotEnd > bkStart) {
        occupiedSlotsByDate[dateIso].add(slot);
      }
    });

    if (bkStartStr) {
      occupiedSlotsByDate[dateIso].add(bkStartStr);
    }
  });

  return {
    workingDays,
    timeSlots,
    blockedDates,
    openingTime,
    closingTime,
    days,
    occupiedSlotsByDate,
  };
};

/**
 * Suscripción en tiempo real (`onSnapshot`) a la disponibilidad laboral del profesional (`users/{sellerId}`)
 * y a sus bloques horarios ocupados SIN datos personales desde `availability/{sellerId}/slots`,
 * hidratado además con la Cloud Function `getProfessionalBusySlots` (evita leer `bookings` de terceros).
 */
export const subscribeSellerAvailabilityAndBusySlots = (
  sellerId: string,
  excludeBookingId: string | undefined,
  serviceDurationMinutes: number = 60,
  onUpdate: (data: SellerAvailabilityData) => void
): (() => void) => {
  const cleanSellerId = String(sellerId || '').trim();
  if (!cleanSellerId || cleanSellerId === 'pro_default' || cleanSellerId === '1') {
    onUpdate(
      buildSellerAvailabilityData({
        sellerDocData: null,
        bookings: [],
        excludeBookingId,
        serviceDurationMinutes,
      })
    );
    return () => {};
  }

  let sellerDocData: Record<string, any> | null = null;
  let scheduleSubdocs: Array<Record<string, any>> = [];
  let availabilitySlotsMap: Record<string, any> = {};
  let cloudFunctionSlotsMap: Record<string, any> = {};
  let isActive = true;

  const emit = () => {
    if (!isActive) return;
    // Priorizar el snapshot en tiempo real de `availability/{proId}/slots` con respaldo inicial de la Cloud Function
    const mergedSlots = Object.values({
      ...cloudFunctionSlotsMap,
      ...availabilitySlotsMap,
    });
    onUpdate(
      buildSellerAvailabilityData({
        sellerDocData,
        scheduleSubdocs,
        bookings: mergedSlots,
        excludeBookingId,
        serviceDurationMinutes,
      })
    );
  };

  // 1. Subcolección opcional `users/{sellerId}/schedule` (horarios laborales)
  getDocs(collection(db, 'users', cleanSellerId, 'schedule'))
    .then((snap) => {
      if (!isActive || snap.empty) return;
      scheduleSubdocs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      emit();
    })
    .catch(() => {});

  // 2. Configuración laboral en `users/{sellerId}` (lectura pública)
  const unsubSellerDoc = safeOnSnapshot(
    doc(db, 'users', cleanSellerId),
    (snap: any) => {
      sellerDocData = snap.exists() ? snap.data() || {} : null;
      emit();
    },
    'BookingLifecycle:sellerDoc'
  );

  // 3. Subcolección pública sanitizada `availability/{sellerId}/slots` (tiempo real, cero PII, sin permission-denied)
  const unsubAvailabilitySlots = safeOnSnapshot(
    collection(db, 'availability', cleanSellerId, 'slots'),
    (snap: any) => {
      const next: Record<string, any> = {};
      snap.forEach((d: any) => {
        next[d.id] = { id: d.id, ...d.data() };
      });
      availabilitySlotsMap = next;
      // Si el snapshot público ya devolvió los bloques actuales, evitar duplicar con hidratación vieja
      if (Object.keys(next).length > 0) {
        cloudFunctionSlotsMap = {};
      }
      emit();
    },
    'BookingLifecycle:availabilitySlots'
  );

  // 4. Hidratación inicial vía Cloud Function `getProfessionalBusySlots` (cubre turnos previos al trigger y devuelve solo { date, startTime, endTime, duration, status })
  const fetchBusySlotsFn = httpsCallable<{ proId: string }, { success?: boolean; slots?: Array<Record<string, any>> }>(
    functions,
    'getProfessionalBusySlots'
  );
  fetchBusySlotsFn({ proId: cleanSellerId })
    .then((res) => {
      if (!isActive) return;
      const slots = Array.isArray(res?.data?.slots) ? res.data.slots : [];
      const next: Record<string, any> = {};
      slots.forEach((s: any) => {
        const sid = String(s?.bookingId || s?.id || '').trim();
        if (sid) next[sid] = { id: sid, ...s };
      });
      cloudFunctionSlotsMap = next;
      emit();
    })
    .catch((err) => {
      console.warn('[BookingLifecycle:getProfessionalBusySlots]', err?.code || err?.message || err);
    });

  return () => {
    isActive = false;
    unsubSellerDoc();
    unsubAvailabilitySlots();
  };
};

/**
 * Consulta puntual (one-shot) de disponibilidad real del profesional y bloques horarios ocupados sin PII.
 */
export const fetchSellerAvailabilityAndBusySlots = async (
  sellerId: string,
  excludeBookingId?: string,
  serviceDurationMinutes: number = 60
): Promise<SellerAvailabilityData> => {
  const cleanSellerId = String(sellerId || '').trim();
  if (!cleanSellerId || cleanSellerId === 'pro_default' || cleanSellerId === '1') {
    return buildSellerAvailabilityData({
      sellerDocData: null,
      bookings: [],
      excludeBookingId,
      serviceDurationMinutes,
    });
  }

  let sellerDocData: Record<string, any> | null = null;
  let scheduleSubdocs: Array<Record<string, any>> = [];
  const slotsList: Array<Record<string, any>> = [];

  try {
    const [sellerSnap, subSnap] = await Promise.all([
      getDoc(doc(db, 'users', cleanSellerId)).catch(() => null),
      getDocs(collection(db, 'users', cleanSellerId, 'schedule')).catch(() => null),
    ]);
    if (sellerSnap?.exists()) {
      sellerDocData = sellerSnap.data() || {};
    }
    if (subSnap && !subSnap.empty) {
      scheduleSubdocs = subSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    }
  } catch (err) {
    console.warn('[BookingLifecycle] Error cargando disponibilidad del profesional:', err);
  }

  try {
    const fetchBusySlotsFn = httpsCallable<
      { proId: string },
      { success?: boolean; slots?: Array<Record<string, any>> }
    >(functions, 'getProfessionalBusySlots');

    const [availSnap, cfRes] = await Promise.all([
      getDocs(collection(db, 'availability', cleanSellerId, 'slots')).catch(() => null),
      fetchBusySlotsFn({ proId: cleanSellerId }).catch(() => null),
    ]);

    const seen = new Map<string, any>();
    const cfSlots = Array.isArray(cfRes?.data?.slots) ? cfRes.data.slots : [];
    cfSlots.forEach((s: any) => {
      const sid = String(s?.bookingId || s?.id || '').trim();
      if (sid) seen.set(sid, { id: sid, ...s });
    });
    availSnap?.forEach((d) => seen.set(d.id, { id: d.id, ...d.data() }));
    seen.forEach((v) => slotsList.push(v));
  } catch (err) {
    console.warn('[BookingLifecycle] Error consultando disponibilidad ocupada:', err);
  }

  return buildSellerAvailabilityData({
    sellerDocData,
    scheduleSubdocs,
    bookings: slotsList,
    excludeBookingId,
    serviceDurationMinutes,
  });
};

export interface RescheduleBookingParams {
  bookingId: string;
  newDateIso: string; // YYYY-MM-DD local
  newTime: string; // HH:mm
  actorRole?: 'client' | 'seller';
}

export interface RescheduleBookingResult {
  success: boolean;
  bookingId: string;
  newDateIso: string;
  newTime: string;
  formattedDateTime: string;
  message: string;
}

/**
 * Reprograma un turno en Firestore:
 * - Guarda fecha/hora anterior (`previousDate`, `previousTime`) liberando el slot previo
 * - Actualiza `date`, `time`, `appointmentDate` (Timestamp local) y `status: "RESCHEDULED"`
 * - Dispara notificación en tiempo real al vendedor (o al cliente si la acción proviene del vendedor)
 */
export const rescheduleBookingInFirestore = async (
  params: RescheduleBookingParams
): Promise<RescheduleBookingResult> => {
  const { bookingId, newDateIso, newTime, actorRole = 'client' } = params;
  const cleanId = String(bookingId || '').trim();
  if (!cleanId) {
    throw new Error('Identificador de reserva inválido.');
  }

  const bookingRef = doc(db, 'bookings', cleanId);
  const snap = await getDoc(bookingRef);
  if (!snap.exists()) {
    throw new Error('No se encontró la reserva en Firestore.');
  }

  const currentData = snap.data() || {};
  const previousDateTimeLabel = formatBookingDateTime(
    currentData.date,
    currentData.time,
    currentData.appointmentDate,
    currentData.createdAt
  );

  const localTargetDate = buildLocalAppointmentDate(newDateIso, newTime);
  const newDateTimeLabel = formatBookingDateTime(newDateIso, newTime);

  await updateDoc(bookingRef, {
    previousDate: currentData.date || '',
    previousTime: currentData.time || '',
    date: newDateIso,
    time: newTime,
    appointmentDate: Timestamp.fromDate(localTargetDate),
    status: 'RESCHEDULED',
    rescheduleCount: increment(1),
    lastRescheduledBy: actorRole,
    lastRescheduledAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await notifyBookingRescheduledInApp({
    bookingId: cleanId,
    newDateTimeLabel,
    previousDateTimeLabel,
    actorRole,
  });

  return {
    success: true,
    bookingId: cleanId,
    newDateIso,
    newTime,
    formattedDateTime: newDateTimeLabel,
    message: `¡Turno reprogramado para ${newDateTimeLabel}! El horario anterior quedó liberado y notificamos al profesional.`,
  };
};

export interface CancelBookingWithPolicyParams {
  bookingId: string;
  reason?: string;
  actorRole?: 'client' | 'seller';
}

export interface CancelBookingWithPolicyResult {
  success: boolean;
  bookingId: string;
  status: 'CANCELLED_LATE' | 'CANCELLED_ON_TIME';
  isLate: boolean;
  hoursRemaining: number;
  depositAmount: number;
  creditedToSeller: boolean;
  refundMarkedForClient: boolean;
  message: string;
}

/**
 * Ejecuta la cancelación de un turno aplicando estrictamente la política de 24 horas:
 * - Si faltan < 24 horas (cliente):
 *   * `status: "CANCELLED_LATE"`, la seña NO se reembolsa al cliente
 *   * Acredita automáticamente `depositAmount` en `users/{sellerId}.balance` (y `walletBalance`)
 *     y registra el movimiento en `wallet_movements` vía `runTransaction`
 *   * Notifica en tiempo real al vendedor (`booking_cancelled_late`)
 * - Si faltan >= 24 horas (o cancela el vendedor):
 *   * `status: "CANCELLED_ON_TIME"`, la seña queda marcada para reembolso/saldo a favor del cliente
 *   * NO se acredita como penalidad al vendedor
 *   * Notifica en tiempo real al vendedor (`booking_cancelled_on_time`)
 */
export const cancelBookingWith24hPolicy = async (
  params: CancelBookingWithPolicyParams
): Promise<CancelBookingWithPolicyResult> => {
  const { bookingId, reason = '', actorRole = 'client' } = params;
  const cleanId = String(bookingId || '').trim();
  if (!cleanId) {
    throw new Error('Identificador de reserva inválido.');
  }

  const bookingRef = doc(db, 'bookings', cleanId);
  const initialSnap = await getDoc(bookingRef);
  if (!initialSnap.exists()) {
    throw new Error('No se encontró la reserva solicitada.');
  }

  const bookingData = initialSnap.data() || {};
  const currentStatus = String(bookingData.status || '').toUpperCase().trim();
  if (
    currentStatus === 'CANCELLED_LATE' ||
    currentStatus === 'CANCELLED_ON_TIME' ||
    currentStatus === 'CANCELLED' ||
    currentStatus === 'REFUNDED' ||
    currentStatus === 'COMPLETED'
  ) {
    throw new Error('Este turno ya fue cancelado o completado previamente.');
  }

  const hoursRemaining = computeHoursUntilBookingRecord(bookingData);
  const amounts = resolveBookingAmounts(bookingData);
  const depositAmount = Math.max(0, amounts.depositAmount);
  const sellerId = resolveSellerIdFromRecord(bookingData);
  const serviceTitle = cleanServiceTitle(
    bookingData.serviceTitle || bookingData.serviceName || bookingData.services?.[0]?.title,
    'Servicio Noon'
  );
  const clientName = formatPublicUserName(bookingData.clientName, 'Cliente Noon');
  const sellerName = resolveSellerDisplayName(bookingData, undefined, 'Profesional');

  const isLate = actorRole === 'client' && hoursRemaining < 24;

  if (isLate) {
    const movementId = `mov_late_cancel_${cleanId}`;
    const movementRef = doc(db, 'wallet_movements', movementId);
    const movementPayload = {
      id: movementId,
      sellerId: sellerId || 'pro_default',
      userId: sellerId || 'pro_default',
      clientId: bookingData.clientId || '',
      clientName,
      sellerName,
      bookingId: cleanId,
      serviceTitle,
      type: 'RETENTION_LATE_CANCELLATION' as const,
      amount: depositAmount,
      currency: bookingData.currency || 'ARS',
      description: 'Seña retenida por cancelación fuera de término (<24hs)',
      status: 'CREDITED' as const,
      createdAt: serverTimestamp(),
    };

    const bookingUpdatePayload = {
      status: 'CANCELLED_LATE',
      escrowStatus: 'CANCELLED_SETTLED',
      depositRefunded: false,
      depositRetainedBySeller: true,
      retainedDepositAmount: depositAmount,
      proCompensationNet: depositAmount,
      refundAmountToClient: 0,
      refundStatus: 'NONE',
      lateFeeCredited: true,
      cancellationPolicyApplied: 'UNDER_24H_NO_REFUND',
      cancellationReason: reason.trim() || 'Cancelación fuera de término (<24hs)',
      cancelledBy: actorRole,
      cancelledAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    let transactionCreditedSeller = false;

    if (sellerId && sellerId !== 'pro_default' && depositAmount > 0) {
      const sellerRef = doc(db, 'users', sellerId);
      try {
        await runTransaction(db, async (tx) => {
          const freshBookingSnap = await tx.get(bookingRef);
          if (!freshBookingSnap.exists()) {
            throw new Error('La reserva no existe.');
          }
          const freshData = freshBookingSnap.data() || {};
          if (freshData.lateFeeCredited === true) {
            return;
          }

          const sellerSnap = await tx.get(sellerRef);

          tx.update(bookingRef, bookingUpdatePayload);
          if (sellerSnap.exists()) {
            tx.update(sellerRef, {
              balance: increment(depositAmount),
              walletBalance: increment(depositAmount),
              updatedAt: serverTimestamp(),
            });
          }
          tx.set(movementRef, movementPayload, { merge: true });
        });
        transactionCreditedSeller = true;
      } catch (txErr) {
        console.warn(
          '[BookingLifecycle] Fallback transacción cancelación tardía (verificar despliegue de firestore.rules):',
          txErr
        );
      }
    }

    if (!transactionCreditedSeller) {
      await updateDoc(bookingRef, {
        ...bookingUpdatePayload,
        lateFeeCredited: false,
      });
      await setDoc(movementRef, movementPayload, { merge: true }).catch(() => {});
      if (sellerId && sellerId !== 'pro_default' && depositAmount > 0) {
        await updateDoc(doc(db, 'users', sellerId), {
          balance: increment(depositAmount),
          walletBalance: increment(depositAmount),
          updatedAt: serverTimestamp(),
        })
          .then(async () => {
            transactionCreditedSeller = true;
            await updateDoc(bookingRef, { lateFeeCredited: true }).catch(() => {});
          })
          .catch(() => {});
      }
    }

    await notifyBookingCancelledLateInApp({
      bookingId: cleanId,
      creditedAmount: depositAmount,
      reason: reason.trim(),
    });

    return {
      success: true,
      bookingId: cleanId,
      status: 'CANCELLED_LATE',
      isLate: true,
      hoursRemaining,
      depositAmount,
      creditedToSeller: true,
      refundMarkedForClient: false,
      message: `Turno cancelado fuera de término (<24hs). La seña de $${depositAmount.toLocaleString('es-AR')} ARS no es reembolsable y fue acreditada automáticamente al profesional.`,
    };
  }

  // Cancelación en término (>= 24 hs) o cancelación iniciada por el vendedor
  let refundStatus: 'PENDING_REFUND' | 'REFUNDED' | 'CLIENT_CREDIT' = 'PENDING_REFUND';
  let refundId: string | undefined;

  // Si existe pago real en Mercado Pago, intentar reembolso automático sin bloquear la cancelación
  const mpPaymentId = String(
    bookingData.mpPaymentId || bookingData.paymentId || bookingData.collectionId || ''
  ).trim();
  if (mpPaymentId && /^\d+$/.test(mpPaymentId) && depositAmount > 0) {
    try {
      const mpRefund = await processMercadoPagoRefund({
        type: 'booking',
        recordId: cleanId,
        amount: depositAmount,
        reason:
          reason.trim() ||
          (actorRole === 'seller'
            ? 'Cancelación por el profesional con reembolso de seña'
            : 'Cancelación en término (>= 24hs)'),
      });
      if (mpRefund?.success) {
        refundStatus = 'REFUNDED';
        refundId = mpRefund.refundId;
      }
    } catch (mpErr) {
      console.warn('[BookingLifecycle] Reembolso MP quedó pendiente / saldo a favor:', mpErr);
      refundStatus = 'CLIENT_CREDIT';
    }
  } else {
    refundStatus = 'CLIENT_CREDIT';
  }

  await updateDoc(bookingRef, {
    status: 'CANCELLED_ON_TIME',
    escrowStatus: refundStatus === 'REFUNDED' ? 'REFUNDED' : 'REFUND_PENDING',
    depositRefunded: true,
    depositRetainedBySeller: false,
    retainedDepositAmount: 0,
    lateFeeCredited: false,
    refundAmountToClient: depositAmount,
    refundedAmount: depositAmount,
    refundStatus,
    ...(refundId ? { refundId } : {}),
    cancellationPolicyApplied: 'OVER_24H_CLIENT_REFUND',
    cancellationReason:
      reason.trim() ||
      (actorRole === 'seller'
        ? 'Cancelación iniciada por el profesional'
        : 'Cancelación en término (>= 24hs)'),
    cancelledBy: actorRole,
    cancelledAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await notifyBookingCancelledOnTimeInApp({
    bookingId: cleanId,
    refundAmount: depositAmount,
    actorRole,
    reason: reason.trim(),
  });

  return {
    success: true,
    bookingId: cleanId,
    status: 'CANCELLED_ON_TIME',
    isLate: false,
    hoursRemaining,
    depositAmount,
    creditedToSeller: false,
    refundMarkedForClient: true,
    message:
      refundStatus === 'REFUNDED'
        ? `Turno cancelado en término. Se reembolsó tu seña de $${depositAmount.toLocaleString('es-AR')} ARS en Mercado Pago y notificamos al profesional.`
        : `Turno cancelado en término. Tu seña de $${depositAmount.toLocaleString('es-AR')} ARS quedó marcada para reembolso / saldo a favor y notificamos al profesional.`,
  };
};

export interface CompleteBookingCheckInParams {
  rawQrCode: string;
  professionalUid: string;
  expectedBookingId?: string;
}

export interface CompleteBookingCheckInResult {
  success: boolean;
  bookingId: string;
  serviceTitle: string;
  clientName: string;
  professionalName: string;
  totalAmount: number;
  depositAmount: number;
  remainingBalance: number;
  proPayout: number;
  message: string;
}

/**
 * Valida un código QR escaneado por el profesional y completa el servicio en Firestore:
 * 1) Verifica que el turno exista, pertenezca al profesional (`sellerId === currentUser.uid`)
 *    y no esté ya completado ni cancelado.
 * 2) Ejecuta una transacción atómica (`runTransaction`) que actualiza el turno a `status: "COMPLETED"`,
 *    registra `checkedInAt: serverTimestamp()`, acredita el saldo neto en `users/{professionalUid}`
 *    y registra el movimiento en `wallet_movements`.
 * 3) Crea una notificación en `notifications` para `recipientId: booking.clientId` invitándolo a calificar la atención.
 */
export const completeBookingCheckInByQR = async (
  params: CompleteBookingCheckInParams
): Promise<CompleteBookingCheckInResult> => {
  const { rawQrCode, professionalUid, expectedBookingId } = params;
  const cleanProUid = String(professionalUid || '').trim();
  if (!cleanProUid) {
    throw new Error('Debés iniciar sesión con tu perfil profesional para validar códigos QR.');
  }

  let rawData = String(rawQrCode || '').trim();
  if (!rawData) {
    throw new Error('El código QR escaneado está vacío.');
  }

  let parsedBookingId = rawData;
  let parsedQrCodeId = rawData;

  if (rawData.startsWith('{') && rawData.endsWith('}')) {
    try {
      const parsed = JSON.parse(rawData);
      parsedBookingId = String(parsed.bookingId || parsed.id || rawData).trim();
      parsedQrCodeId = String(parsed.qrCodeId || parsed.qrId || rawData).trim();
    } catch {}
  }

  if (parsedBookingId.toUpperCase().startsWith('QR_')) {
    parsedBookingId = parsedBookingId.slice(3).trim();
  }

  // Resolver el documento real en `bookings`
  let resolvedDocId = '';
  let resolvedInitialData: Record<string, any> | null = null;

  // Intento 1: ID directo de documento
  if (parsedBookingId) {
    try {
      const directSnap = await getDoc(doc(db, 'bookings', parsedBookingId));
      if (directSnap.exists()) {
        resolvedDocId = directSnap.id;
        resolvedInitialData = directSnap.data() || {};
      }
    } catch {}
  }

  // Intento 2: coincidencia por `qrCodeId` exacto o con prefijo `QR_`
  if (!resolvedDocId && parsedQrCodeId) {
    try {
      const qExact = query(
        collection(db, 'bookings'),
        where('qrCodeId', '==', parsedQrCodeId)
      );
      const snapExact = await getDocs(qExact);
      if (!snapExact.empty) {
        resolvedDocId = snapExact.docs[0].id;
        resolvedInitialData = snapExact.docs[0].data() || {};
      }
    } catch {}
  }

  if (!resolvedDocId && parsedBookingId) {
    try {
      const qPref = query(
        collection(db, 'bookings'),
        where('qrCodeId', '==', `QR_${parsedBookingId}`)
      );
      const snapPref = await getDocs(qPref);
      if (!snapPref.empty) {
        resolvedDocId = snapPref.docs[0].id;
        resolvedInitialData = snapPref.docs[0].data() || {};
      }
    } catch {}
  }

  // Intento 3: si el profesional ingresó el código corto de referencia (#XXXX) del turno abierto
  if (!resolvedDocId && expectedBookingId) {
    const cleanRef = parsedBookingId.replace(/^#/, '').trim().toUpperCase();
    const expectedTail = String(expectedBookingId).slice(-4).toUpperCase();
    if (cleanRef === expectedTail || cleanRef === String(expectedBookingId).toUpperCase()) {
      const expSnap = await getDoc(doc(db, 'bookings', expectedBookingId)).catch(() => null);
      if (expSnap?.exists()) {
        resolvedDocId = expSnap.id;
        resolvedInitialData = expSnap.data() || {};
      }
    }
  }

  if (!resolvedDocId || !resolvedInitialData) {
    throw new Error(
      `No encontramos ningún turno válido para el código "${rawData}". Verificá que sea el QR de Check-in del cliente.`
    );
  }

  // Validar propiedad del profesional (`sellerId === currentUser.uid`, compatible con aliases legados)
  const ownerUid = resolveSellerIdFromRecord(resolvedInitialData);
  if (!ownerUid || ownerUid !== cleanProUid) {
    throw new Error(
      'Este código QR corresponde a otro profesional y no puede validarse desde tu cuenta.'
    );
  }

  const currentStatus = String(resolvedInitialData.status || '')
    .toUpperCase()
    .trim();
  if (currentStatus === 'COMPLETED' || resolvedInitialData.escrowStatus === 'RELEASED') {
    throw new Error('Este turno ya fue validado y completado anteriormente.');
  }
  if (
    currentStatus === 'CANCELLED' ||
    currentStatus === 'CANCELLED_LATE' ||
    currentStatus === 'CANCELLED_ON_TIME' ||
    currentStatus === 'CANCELLED_BY_CLIENT' ||
    currentStatus === 'CANCELLED_BY_PRO' ||
    currentStatus === 'REFUNDED' ||
    currentStatus === 'NO_SHOW'
  ) {
    throw new Error('Este turno fue cancelado y no admite Check-in.');
  }

  const amounts = resolveBookingAmounts(resolvedInitialData);
  const totalAmount = Math.max(0, amounts.totalAmount);
  const depositAmount = Math.max(0, amounts.depositAmount);
  const remainingBalance = Math.max(0, amounts.remainingAmount);
  const platformFee =
    typeof resolvedInitialData.platformFee === 'number'
      ? resolvedInitialData.platformFee
      : calculatePlatformFee({
          type: 'booking',
          plan: resolvedInitialData.proPlan || 'free',
          serviceTotalPrice: totalAmount,
          amountToCharge: depositAmount,
        });
  const proPayout = Math.max(0, totalAmount - platformFee);

  const serviceTitle = cleanServiceTitle(
    resolvedInitialData.serviceTitle ||
      resolvedInitialData.serviceName ||
      resolvedInitialData.services?.[0]?.title,
    'Servicio Noon'
  );
  const clientName = formatPublicUserName(resolvedInitialData.clientName, 'Cliente Noon');
  const professionalName = resolveSellerDisplayName(
    resolvedInitialData,
    undefined,
    'Profesional'
  );
  const clientId = String(
    resolvedInitialData.clientId || resolvedInitialData.buyerId || ''
  ).trim();

  const bookingRef = doc(db, 'bookings', resolvedDocId);
  const proUserRef = doc(db, 'users', cleanProUid);
  const movementId = `mov_checkin_${resolvedDocId}`;
  const movementRef = doc(db, 'wallet_movements', movementId);

  const completionPayload = {
    status: 'COMPLETED',
    escrowStatus: 'RELEASED',
    balanceCollected: true,
    checkedInBy: cleanProUid,
    checkedInAt: serverTimestamp(),
    completedAt: serverTimestamp(),
    serviceTotalPrice: totalAmount,
    totalAmount,
    depositAmount,
    remainingBalance,
    remainingAmount: remainingBalance,
    platformFee,
    proPayout,
    updatedAt: serverTimestamp(),
  };

  const movementPayload = {
    id: movementId,
    sellerId: cleanProUid,
    userId: cleanProUid,
    clientId,
    clientName,
    sellerName: professionalName,
    bookingId: resolvedDocId,
    serviceTitle,
    type: 'SERVICE_COMPLETED' as const,
    amount: proPayout,
    currency: resolvedInitialData.currency || 'ARS',
    description: `Servicio completado vía Check-in QR (${serviceTitle})`,
    status: 'CREDITED' as const,
    createdAt: serverTimestamp(),
  };

  let txSucceeded = false;
  try {
    await runTransaction(db, async (tx) => {
      const freshSnap = await tx.get(bookingRef);
      if (!freshSnap.exists()) {
        throw new Error('La reserva ya no existe en Firestore.');
      }
      const freshData = freshSnap.data() || {};
      const freshSt = String(freshData.status || '').toUpperCase().trim();
      if (freshSt === 'COMPLETED') {
        throw new Error('Este turno ya fue completado anteriormente.');
      }
      const proSnap = await tx.get(proUserRef);

      tx.update(bookingRef, completionPayload);
      if (proSnap.exists() && proPayout > 0) {
        tx.update(proUserRef, {
          balance: increment(proPayout),
          walletBalance: increment(proPayout),
          updatedAt: serverTimestamp(),
        });
      }
      if (proPayout > 0) {
        tx.set(movementRef, movementPayload, { merge: true });
      }
    });
    txSucceeded = true;
  } catch (txErr: any) {
    if (String(txErr?.message || '').includes('completado')) {
      throw txErr;
    }
    console.warn('[BookingLifecycle:checkInTxFallback]', txErr);
  }

  if (!txSucceeded) {
    await updateDoc(bookingRef, completionPayload);
    if (proPayout > 0) {
      await updateDoc(proUserRef, {
        balance: increment(proPayout),
        walletBalance: increment(proPayout),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
      await setDoc(movementRef, movementPayload, { merge: true }).catch(() => {});
    }
  }

  if (clientId) {
    await notifyBookingCompletedReviewInApp({
      bookingId: resolvedDocId,
      clientId,
      professionalId: cleanProUid,
      professionalName,
      serviceTitle,
    }).catch(() => {});
  }

  return {
    success: true,
    bookingId: resolvedDocId,
    serviceTitle,
    clientName,
    professionalName,
    totalAmount,
    depositAmount,
    remainingBalance,
    proPayout,
    message: `¡Check-in confirmado! ${serviceTitle} con ${clientName} pasó a Servicios Brindados y se acreditó $${proPayout.toLocaleString('es-AR')} ARS en tu panel.`,
  };
};

export interface ProposeNewBookingTimeParams {
  bookingId: string;
  proposedDateIso: string; // YYYY-MM-DD local
  proposedTime: string; // HH:mm
  proposalMessage?: string;
}

export interface ProposeNewBookingTimeResult {
  success: boolean;
  bookingId: string;
  proposedDateIso: string;
  proposedTime: string;
  formattedProposedDateTime: string;
  message: string;
}

/**
 * Desde el rol Profesional: recomienda un nuevo día y horario para un turno existente.
 * Actualiza el documento en `bookings` con `status: "TIME_SUGGESTED"`, `proposedDate`,
 * `proposedTime`, `proposalMessage` y `proposalCreatedAt: serverTimestamp()`,
 * y dispara una notificación en tiempo real al cliente (`recipientId: booking.clientId`).
 */
export const proposeNewBookingTimeInFirestore = async (
  params: ProposeNewBookingTimeParams
): Promise<ProposeNewBookingTimeResult> => {
  const { bookingId, proposedDateIso, proposedTime, proposalMessage = '' } = params;
  const cleanId = String(bookingId || '').trim();
  if (!cleanId) {
    throw new Error('Identificador de reserva inválido.');
  }

  const bookingRef = doc(db, 'bookings', cleanId);
  const snap = await getDoc(bookingRef);
  if (!snap.exists()) {
    throw new Error('No se encontró la reserva en Firestore.');
  }

  const data = snap.data() || {};
  const clientId = String(data.clientId || data.buyerId || '').trim();
  const sellerId = resolveSellerIdFromRecord(data);
  const professionalName = resolveSellerDisplayName(data, undefined, 'Profesional');
  const serviceTitle = cleanServiceTitle(
    data.serviceTitle || data.serviceName || data.services?.[0]?.title,
    'Servicio Noon'
  );

  const localProposedDate = buildLocalAppointmentDate(proposedDateIso, proposedTime);
  const formattedProposedDateTime = formatBookingDateTime(proposedDateIso, proposedTime);
  const cleanNote = proposalMessage.trim();

  await updateDoc(bookingRef, {
    status: 'TIME_SUGGESTED',
    proposedDate: proposedDateIso,
    proposedTime,
    proposedAppointmentDate: Timestamp.fromDate(localProposedDate),
    proposalMessage: cleanNote,
    proposalCreatedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  if (clientId) {
    await notifyClientSlotProposalInApp({
      bookingId: cleanId,
      clientId,
      sellerId: sellerId || '',
      sellerName: professionalName,
      serviceTitle,
      proposedDateLabel: formattedProposedDateTime,
      note: cleanNote,
    }).catch(() => {});
  }

  return {
    success: true,
    bookingId: cleanId,
    proposedDateIso,
    proposedTime,
    formattedProposedDateTime,
    message: `Recomendación enviada (${formattedProposedDateTime}). Queda a la espera de confirmación del cliente.`,
  };
};

export interface AcceptProposedTimeResult {
  success: boolean;
  bookingId: string;
  newDateIso: string;
  newTime: string;
  formattedDateTime: string;
  message: string;
}

/**
 * Desde el rol Cliente: acepta el horario recomendado por el profesional.
 * Actualiza `date = proposedDate`, `time = proposedTime`, `status = "RESCHEDULED"`,
 * limpia `proposedDate`/`proposedTime` y notifica en tiempo real al profesional.
 */
export const acceptProposedBookingTimeInFirestore = async (
  bookingId: string
): Promise<AcceptProposedTimeResult> => {
  const cleanId = String(bookingId || '').trim();
  if (!cleanId) {
    throw new Error('Identificador de reserva inválido.');
  }

  const bookingRef = doc(db, 'bookings', cleanId);
  const snap = await getDoc(bookingRef);
  if (!snap.exists()) {
    throw new Error('No se encontró la reserva en Firestore.');
  }

  const data = snap.data() || {};
  const proposedDate = String(data.proposedDate || '').trim();
  const proposedTime = String(data.proposedTime || '').trim();
  if (!proposedDate || !proposedTime) {
    throw new Error('Este turno no tiene un horario sugerido pendiente.');
  }

  const previousDateTimeLabel = formatBookingDateTime(
    data.date,
    data.time,
    data.appointmentDate,
    data.createdAt
  );
  const localNewDate = buildLocalAppointmentDate(proposedDate, proposedTime);
  const newDateTimeLabel = formatBookingDateTime(proposedDate, proposedTime);

  await updateDoc(bookingRef, {
    previousDate: data.date || '',
    previousTime: data.time || '',
    date: proposedDate,
    time: proposedTime,
    appointmentDate: Timestamp.fromDate(localNewDate),
    status: 'RESCHEDULED',
    proposedDate: deleteField(),
    proposedTime: deleteField(),
    proposedAppointmentDate: deleteField(),
    proposalMessage: deleteField(),
    proposalCreatedAt: deleteField(),
    rescheduleCount: increment(1),
    lastRescheduledBy: 'client',
    lastRescheduledAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await notifyProProposalAcceptedInApp({
    bookingId: cleanId,
    newDateTimeLabel,
    previousDateTimeLabel,
  }).catch(() => {});

  return {
    success: true,
    bookingId: cleanId,
    newDateIso: proposedDate,
    newTime: proposedTime,
    formattedDateTime: newDateTimeLabel,
    message: `¡Horario aceptado! Tu turno quedó reprogramado para ${newDateTimeLabel} y notificamos al profesional.`,
  };
};

export interface RejectProposedTimeResult {
  success: boolean;
  bookingId: string;
  depositAmount: number;
  refundStatus: 'REFUNDED' | 'CLIENT_CREDIT';
  message: string;
}

/**
 * Desde el rol Cliente: rechaza el horario recomendado por el profesional ("No puedo / Rechazar").
 * Como el cambio fue solicitado por el profesional, cancela el turno como `"CANCELLED_BY_PRO_PROPOSAL"`
 * con reembolso íntegro (100%) de la seña a favor del cliente sin penalidad de 24 hs,
 * libera el horario y notifica en tiempo real al profesional.
 */
export const rejectProposedBookingTimeInFirestore = async (
  bookingId: string,
  reason?: string
): Promise<RejectProposedTimeResult> => {
  const cleanId = String(bookingId || '').trim();
  if (!cleanId) {
    throw new Error('Identificador de reserva inválido.');
  }

  const bookingRef = doc(db, 'bookings', cleanId);
  const snap = await getDoc(bookingRef);
  if (!snap.exists()) {
    throw new Error('No se encontró la reserva en Firestore.');
  }

  const data = snap.data() || {};
  const amounts = resolveBookingAmounts(data);
  const depositAmount = Math.max(0, amounts.depositAmount);
  const cleanReason =
    (reason || '').trim() ||
    'El cliente no pudo asistir al nuevo horario recomendado por el profesional';

  let refundStatus: 'REFUNDED' | 'CLIENT_CREDIT' = 'CLIENT_CREDIT';
  let refundId: string | undefined;

  const mpPaymentId = String(
    data.mpPaymentId || data.paymentId || data.collectionId || ''
  ).trim();
  if (mpPaymentId && /^\d+$/.test(mpPaymentId) && depositAmount > 0) {
    try {
      const mpRefund = await processMercadoPagoRefund({
        type: 'booking',
        recordId: cleanId,
        amount: depositAmount,
        reason: cleanReason,
      });
      if (mpRefund?.success) {
        refundStatus = 'REFUNDED';
        refundId = mpRefund.refundId;
      }
    } catch (mpErr) {
      console.warn('[BookingLifecycle:rejectProposalRefund]', mpErr);
      refundStatus = 'CLIENT_CREDIT';
    }
  }

  await updateDoc(bookingRef, {
    status: 'CANCELLED_BY_PRO_PROPOSAL',
    escrowStatus: refundStatus === 'REFUNDED' ? 'REFUNDED' : 'REFUND_PENDING',
    depositRefunded: true,
    depositRetainedBySeller: false,
    retainedDepositAmount: 0,
    lateFeeCredited: false,
    refundAmountToClient: depositAmount,
    refundedAmount: depositAmount,
    refundStatus,
    ...(refundId ? { refundId } : {}),
    cancellationPolicyApplied: 'PRO_PROPOSAL_REJECTED_FULL_REFUND',
    cancellationReason: cleanReason,
    cancelledBy: 'client',
    cancelledAt: serverTimestamp(),
    proposedDate: deleteField(),
    proposedTime: deleteField(),
    proposedAppointmentDate: deleteField(),
    proposalMessage: deleteField(),
    proposalCreatedAt: deleteField(),
    updatedAt: serverTimestamp(),
  });

  await notifyProProposalRejectedInApp({
    bookingId: cleanId,
    refundAmount: depositAmount,
    reason: cleanReason,
  }).catch(() => {});

  return {
    success: true,
    bookingId: cleanId,
    depositAmount,
    refundStatus,
    message:
      refundStatus === 'REFUNDED'
        ? `Turno cancelado sin penalidad. Se reembolsó el 100% de tu seña ($${depositAmount.toLocaleString('es-AR')} ARS) en Mercado Pago y notificamos al profesional.`
        : `Turno cancelado sin penalidad. Tu seña de $${depositAmount.toLocaleString('es-AR')} ARS quedó marcada para reembolso íntegro (100%) a tu favor y notificamos al profesional.`,
  };
};
