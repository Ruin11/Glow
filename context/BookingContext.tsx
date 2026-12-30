import React, { createContext, useContext, useState, useEffect } from 'react';
import { collection, query, where } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { auth, db } from '../config/firebase';
import { safeOnSnapshot } from '../utils/safeFirestore';
import { calculatePlatformFee } from '../services/checkoutService';
import {
  parseBookingDateToLocalDate,
  resolveBookingAmounts,
  resolveSellerDisplayName,
  resolveSellerIdFromRecord,
  resolveServiceDurationMinutes,
  toLocalISODateString,
} from '../utils/bookingUtils';

export interface ServiceItem {
  id: string;
  name: string;
  price: number;
  time: string;
  category: string;
  professional: string;
  depositType: 'percentage' | 'fixed';
  depositValue: number; // Ej: 20 para 20% o 3000 para $3.000 ARS
}

export interface RatingReviewData {
  rating: number;
  comment?: string;
  praiseChips?: string[];
  photoUrl?: string | null;
  createdAt: string;
}

export interface Booking {
  id: string;
  serviceId: string;
  serviceTitle?: string;
  serviceName: string;
  sellerId?: string;
  sellerName?: string;
  professional: string;
  salonName?: string;
  clientId?: string;
  clientName: string;
  duration?: number;
  date: string;
  time: string;
  appointmentDate?: any;
  totalAmount: number;
  depositAmount: number;
  remainingAmount: number;
  status:
    | 'PENDING'
    | 'PENDING_PAYMENT'
    | 'PAYMENT_FAILED'
    | 'CONFIRMED'
    | 'RESCHEDULED'
    | 'TIME_SUGGESTED'
    | 'PAID'
    | 'RESERVED'
    | 'COMPLETED'
    | 'CANCELLED'
    | 'CANCELLED_LATE'
    | 'CANCELLED_ON_TIME'
    | 'REFUNDED';
  paymentStatus?: string;
  qrCodeId?: string;
  qrToken?: string;
  review?: RatingReviewData;
  createdAt: string;
  scheduledAt?: string;
}

interface BookingContextData {
  services: ServiceItem[];
  bookings: Booking[];
  walletBalance: number;
  addService: (service: Omit<ServiceItem, 'id'>) => void;
  createBooking: (bookingData: Omit<Booking, 'id' | 'status' | 'createdAt'>) => Booking;
  completeBooking: (bookingId: string) => { success: boolean; booking?: Booking; message: string };
  cancelBooking: (bookingId: string, forceLate?: boolean) => { success: boolean; isLate: boolean; message: string };
  rescheduleBooking: (bookingId: string, newDate: string, newTime: string) => { success: boolean; message: string };
  submitBookingReview: (bookingId: string, reviewData: RatingReviewData) => void;
  withdrawFunds: (amount: number) => { success: boolean; message: string };
  getBookingById: (id: string) => Booking | undefined;
  getHoursUntilBooking: (booking: Booking) => number;
}

const INITIAL_SERVICES: ServiceItem[] = [];

const INITIAL_BOOKINGS: Booking[] = [];

export const getHoursUntilBooking = (booking: Booking): number => {
  if (booking.scheduledAt) {
    const scheduled = new Date(booking.scheduledAt).getTime();
    const now = new Date().getTime();
    return (scheduled - now) / (1000 * 60 * 60);
  }

  const parsed = parseBookingDateToLocalDate(
    booking.date,
    booking.appointmentDate,
    booking.time,
    booking.createdAt
  );
  if (parsed) {
    return (parsed.getTime() - Date.now()) / (1000 * 60 * 60);
  }

  return 48;
};

const BookingContext = createContext<BookingContextData>({
  services: [],
  bookings: [],
  walletBalance: 35600,
  addService: () => {},
  createBooking: () => ({} as Booking),
  completeBooking: () => ({ success: false, message: '' }),
  cancelBooking: () => ({ success: false, isLate: false, message: '' }),
  rescheduleBooking: () => ({ success: false, message: '' }),
  submitBookingReview: () => {},
  withdrawFunds: () => ({ success: false, message: '' }),
  getBookingById: () => undefined,
  getHoursUntilBooking: () => 0,
});

export const BookingProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [services, setServices] = useState<ServiceItem[]>(INITIAL_SERVICES);
  const [bookings, setBookings] = useState<Booking[]>(INITIAL_BOOKINGS);
  const [walletBalance, setWalletBalance] = useState<number>(0);

  useEffect(() => {
    let unsubClient: (() => void) | null = null;
    let unsubSeller: (() => void) | null = null;
    let unsubPro: (() => void) | null = null;

    const parseBookingDoc = (docSnap: any): Booking | null => {
      const data = docSnap.data();
      const docId = docSnap.id;
      if (['bk_101', 'bk_100', 'bk_99'].includes(docId)) {
        return null;
      }

      const rawServiceName =
        data.serviceTitle || data.serviceName || data.services?.[0]?.title || 'Servicio Noon';
      const resolvedSellerId = resolveSellerIdFromRecord(data);
      const resolvedSellerName = resolveSellerDisplayName(data, undefined, 'Profesional');
      const amounts = resolveBookingAmounts(data);
      const resolvedDuration = resolveServiceDurationMinutes(data, 60);
      const parsedLocalDate = parseBookingDateToLocalDate(
        data.date,
        data.appointmentDate,
        data.time,
        data.createdAt
      );
      const resolvedDateIso = parsedLocalDate
        ? toLocalISODateString(parsedLocalDate)
        : typeof data.date === 'string'
          ? data.date
          : '';

      return {
        id: docId,
        serviceId: data.serviceId || 'service_default',
        serviceTitle: rawServiceName,
        serviceName: rawServiceName,
        sellerId: resolvedSellerId,
        sellerName: resolvedSellerName,
        professional: resolvedSellerName,
        salonName: data.salonName,
        clientId: data.clientId,
        clientName: data.clientName || 'Cliente',
        duration: resolvedDuration,
        date: resolvedDateIso,
        time: data.time || '',
        appointmentDate: data.appointmentDate,
        totalAmount: amounts.totalAmount,
        depositAmount: amounts.depositAmount,
        remainingAmount: amounts.remainingAmount,
        status: data.status || 'PENDING_PAYMENT',
        paymentStatus: data.paymentStatus || '',
        qrCodeId: data.qrCodeId || '',
        qrToken: data.qrToken || '',
        review: data.reviewed
          ? {
              rating: Number(data.reviewRating) || 5,
              comment: data.reviewComment || '',
              createdAt: new Date().toISOString(),
            }
          : data.review,
        createdAt: data.createdAt?.toDate
          ? data.createdAt.toDate().toISOString()
          : new Date().toISOString(),
      };
    };

    const unsubAuth = onAuthStateChanged(auth, (currentUser) => {
      if (unsubClient) {
        unsubClient();
        unsubClient = null;
      }
      if (unsubSeller) {
        unsubSeller();
        unsubSeller = null;
      }
      if (unsubPro) {
        unsubPro();
        unsubPro = null;
      }

      const uid = currentUser?.uid;
      if (!uid) {
        setBookings([]);
        return;
      }

      let clientMap: Record<string, Booking> = {};
      let sellerRawMap: Record<string, any> = {};
      let proRawMap: Record<string, any> = {};

      const mergeAndSetBookings = () => {
        const combinedSellerRaw: Record<string, any> = { ...proRawMap, ...sellerRawMap };
        const sellerBookingsMap: Record<string, Booking> = {};
        let totalProNetOnline = 0;

        Object.entries(combinedSellerRaw).forEach(([docId, rawData]) => {
          const st = String(rawData?.status || '').toUpperCase().trim();
          if (st === 'CANCELLED_LATE') {
            const amounts = resolveBookingAmounts(rawData);
            totalProNetOnline += Number(
              rawData?.retainedDepositAmount ?? amounts.depositAmount ?? 0
            ) || 0;
          } else if (
            st === 'PAID' ||
            st === 'COMPLETED' ||
            st === 'CONFIRMED' ||
            st === 'RESERVED' ||
            st === 'RESCHEDULED'
          ) {
            const amounts = resolveBookingAmounts(rawData);
            const onlineCharged = amounts.depositAmount;
            const serviceTotal = Math.max(onlineCharged, amounts.totalAmount);
            const fee =
              typeof rawData?.platformFee === 'number'
                ? Math.min(rawData.platformFee, Math.floor(onlineCharged * 0.9))
                : calculatePlatformFee({
                    type: 'booking',
                    plan: rawData?.proPlan || 'free',
                    serviceTotalPrice: serviceTotal,
                    amountToCharge: onlineCharged,
                  });
            const isFullCompleted =
              st === 'COMPLETED' || Boolean(rawData?.balanceCollected === true);
            const grossCounted = isFullCompleted ? serviceTotal : onlineCharged;
            totalProNetOnline += Math.max(0, grossCounted - fee);
          }

          const parsed = parseBookingDoc({ id: docId, data: () => rawData });
          if (parsed) sellerBookingsMap[parsed.id] = parsed;
        });

        setWalletBalance(Math.round(totalProNetOnline));
        const merged = Object.values({ ...clientMap, ...sellerBookingsMap });
        merged.sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
        setBookings(merged);
      };

      try {
        const qClient = query(collection(db, 'bookings'), where('clientId', '==', uid));
        unsubClient = safeOnSnapshot(
          qClient,
          (snapshot) => {
            const nextClient: Record<string, Booking> = {};
            snapshot.forEach((docSnap: any) => {
              const parsed = parseBookingDoc(docSnap);
              if (parsed) nextClient[parsed.id] = parsed;
            });
            clientMap = nextClient;
            mergeAndSetBookings();
          },
          'BookingContext:clientId'
        );

        const qSeller = query(collection(db, 'bookings'), where('sellerId', '==', uid));
        unsubSeller = safeOnSnapshot(
          qSeller,
          (snapshot) => {
            const nextSeller: Record<string, any> = {};
            snapshot.forEach((docSnap: any) => {
              nextSeller[docSnap.id] = docSnap.data();
            });
            sellerRawMap = nextSeller;
            mergeAndSetBookings();
          },
          'BookingContext:sellerId'
        );

        const qPro = query(collection(db, 'bookings'), where('professionalId', '==', uid));
        unsubPro = safeOnSnapshot(
          qPro,
          (snapshot) => {
            const nextPro: Record<string, any> = {};
            snapshot.forEach((docSnap: any) => {
              nextPro[docSnap.id] = docSnap.data();
            });
            proRawMap = nextPro;
            mergeAndSetBookings();
          },
          'BookingContext:professionalId'
        );
      } catch (err) {
        console.warn('Error inicializando listeners filtrados de bookings:', err);
      }
    });

    return () => {
      unsubAuth();
      if (unsubClient) unsubClient();
      if (unsubSeller) unsubSeller();
      if (unsubPro) unsubPro();
    };
  }, []);

  const addService = (newService: Omit<ServiceItem, 'id'>) => {
    const service: ServiceItem = {
      ...newService,
      id: 'srv_' + Math.random().toString(36).substring(2, 9),
    };
    setServices((prev) => [service, ...prev]);
  };

  const createBooking = (bookingData: Omit<Booking, 'id' | 'status' | 'createdAt'>): Booking => {
    const newBooking: Booking = {
      ...bookingData,
      id: 'bk_' + Math.random().toString(36).substring(2, 8).toUpperCase(),
      status: 'CONFIRMED',
      createdAt: new Date().toISOString(),
    };
    setBookings((prev) => [newBooking, ...prev]);
    return newBooking;
  };

  const completeBooking = (bookingId: string) => {
    const cleanId = bookingId.trim();
    const foundBooking = bookings.find((b) => b.id.toLowerCase() === cleanId.toLowerCase());

    if (!foundBooking) {
      return {
        success: false,
        message: `No se encontró la reserva con ID "${cleanId}". Verifique el código QR.`,
      };
    }

    if (foundBooking.status === 'COMPLETED') {
      return {
        success: false,
        booking: foundBooking,
        message: `La reserva ${foundBooking.id} ya fue completada previamente.`,
      };
    }

    const updatedBookings = bookings.map((b) =>
      b.id === foundBooking.id ? { ...b, status: 'COMPLETED' as const } : b
    );
    setBookings(updatedBookings);

    setWalletBalance((prev) => prev + foundBooking.totalAmount);

    const updatedBooking: Booking = { ...foundBooking, status: 'COMPLETED' };
    return {
      success: true,
      booking: updatedBooking,
      message: `¡Turno validado y pago liberado! Se transfirieron $${foundBooking.totalAmount.toLocaleString('es-AR')} a la billetera de ${foundBooking.professional}.`,
    };
  };

  const cancelBooking = (bookingId: string, forceLate: boolean = false) => {
    const targetBooking = bookings.find((b) => b.id === bookingId);
    if (!targetBooking) {
      return { success: false, isLate: false, message: 'Reserva no encontrada.' };
    }

    const hoursRemaining = getHoursUntilBooking(targetBooking);
    const isLate = forceLate || hoursRemaining < 24;

    const newStatus = isLate ? ('CANCELLED_LATE' as const) : ('CANCELLED' as const);

    setBookings((prev) =>
      prev.map((b) => (b.id === bookingId ? { ...b, status: newStatus } : b))
    );

    if (isLate) {
      // La seña retenida queda asignada al profesional
      setWalletBalance((prev) => prev + targetBooking.depositAmount);
      return {
        success: true,
        isLate: true,
        message: `Reserva cancelada fuera de término. Según las políticas de Noon, la seña de $${targetBooking.depositAmount.toLocaleString('es-AR')} no es reembolsada y queda asignada a ${targetBooking.professional}.`,
      };
    } else {
      // Reintegro / Crédito de seña para el cliente
      return {
        success: true,
        isLate: false,
        message: `Reserva cancelada con éxito. Se ha procesado la devolución de tu seña de $${targetBooking.depositAmount.toLocaleString('es-AR')}.`,
      };
    }
  };

  const rescheduleBooking = (bookingId: string, newDate: string, newTime: string) => {
    const targetBooking = bookings.find((b) => b.id === bookingId);
    if (!targetBooking) {
      return { success: false, message: 'Reserva no encontrada.' };
    }

    const hoursRemaining = getHoursUntilBooking(targetBooking);
    if (hoursRemaining < 24) {
      return {
        success: false,
        message: 'Las reprogramaciones deben realizarse con al menos 24 hs de anticipación.',
      };
    }

    setBookings((prev) =>
      prev.map((b) =>
        b.id === bookingId ? { ...b, date: newDate, time: newTime, status: 'CONFIRMED' } : b
      )
    );

    return {
      success: true,
      message: `¡Turno reprogramado con éxito para el ${newDate} a las ${newTime} hs! Tu seña ya abonada se mantiene válida.`,
    };
  };

  const submitBookingReview = (bookingId: string, reviewData: RatingReviewData) => {
    setBookings((prev) =>
      prev.map((b) => (b.id === bookingId ? { ...b, review: reviewData } : b))
    );
  };

  const withdrawFunds = (amount: number) => {
    if (amount <= 0 || amount > walletBalance) {
      return {
        success: false,
        message: `Monto de retiro inválido. Saldo disponible: $${walletBalance.toLocaleString('es-AR')}.`,
      };
    }

    setWalletBalance((prev) => prev - amount);
    return {
      success: true,
      message: `Solicitud de retiro procesada. Se descontaron $${amount.toLocaleString('es-AR')} de tu billetera virtual.`,
    };
  };

  const getBookingById = (id: string) => {
    return bookings.find((b) => b.id.toLowerCase() === id.toLowerCase());
  };

  return (
    <BookingContext.Provider
      value={{
        services,
        bookings,
        walletBalance,
        addService,
        createBooking,
        completeBooking,
        cancelBooking,
        rescheduleBooking,
        submitBookingReview,
        withdrawFunds,
        getBookingById,
        getHoursUntilBooking,
      }}
    >
      {children}
    </BookingContext.Provider>
  );
};

export const useBooking = () => useContext(BookingContext);
