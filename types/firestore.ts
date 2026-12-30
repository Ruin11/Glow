export type UserRole = 'client' | 'pro' | 'supplier';

export interface BankDetails {
  cbu?: string;
  cvu?: string;
  alias?: string;
  holderName?: string;
  bankName?: string;
}

export interface SalonAddress {
  street: string; // Calle y Número
  floorDept?: string; // Piso / Depto / Referencias (Opcional)
  neighborhood: string; // Barrio / Localidad
  city: string; // Ciudad
  province?: string; // Provincia
}

export interface UserDocument {
  uid: string;
  role: UserRole;
  name: string;
  email: string;
  phone?: string;
  walletBalance: number; // Saldo liberado disponible para retiro
  bankDetails?: BankDetails;
  isProMember?: boolean; // Membresía GlowPro
  createdAt: string;
  updatedAt: string;
}

export interface ServiceDocument {
  id: string;
  sellerId?: string;
  sellerName?: string;
  proId: string;
  professionalId?: string;
  professionalName?: string;
  category: string; // Ej: 'Uñas', 'Pelo', 'Pestañas', 'Piel'
  title: string;
  price: number; // Precio total en ARS
  depositPercentage?: number; // Porcentaje de seña (base mínima 25%)
  depositType: 'percentage' | 'fixed';
  depositValue: number; // Monto o porcentaje configurado
  duration: number | string; // Ej: 60 (minutos) o '1.5h'
  imageUrls: string[];
  isActive: boolean;
  createdAt: string;
}

export type BookingStatus =
  | 'PENDING'
  | 'PENDING_PAYMENT'
  | 'RESERVED'
  | 'CONFIRMED'
  | 'PAID'
  | 'RESCHEDULED'
  | 'TIME_SUGGESTED'
  | 'PROPOSED_RESCHEDULE'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'CANCELLED_ON_TIME'
  | 'CANCELLED_LATE'
  | 'CANCELLED_BY_CLIENT'
  | 'CANCELLED_BY_PRO'
  | 'CANCELLED_BY_PRO_PROPOSAL'
  | 'REFUNDED'
  | 'NO_SHOW';
export type EscrowStatus =
  | 'HELD'
  | 'RELEASED'
  | 'NO_SHOW_SETTLED'
  | 'CANCELLED_SETTLED'
  | 'REFUND_PENDING'
  | 'REFUNDED';

export interface BookingDocument {
  id: string;
  clientId: string;
  clientName: string;
  sellerId: string;
  sellerName: string;
  proId: string;
  professionalId?: string;
  proName: string;
  professionalName?: string;
  serviceId: string;
  serviceTitle: string;
  serviceName: string;
  duration: number;
  totalDuration?: number;
  date: string; // Fecha exacta seleccionada en hora local (YYYY-MM-DD)
  time: string; // Hora seleccionada (HH:mm)
  status: BookingStatus;
  totalAmount: number;
  depositAmount: number;
  remainingAmount: number;

  // Estructura Financiera Escrow
  basePrice: number;
  serviceTotalPrice?: number;
  clientFee: number;
  totalPaid: number;
  proFee: number;
  proPayout: number;
  depositHold: number;
  escrowStatus: EscrowStatus;
  rescheduleCount: number;
  appointmentDate: any; // Firestore Timestamp sin desfase UTC

  // Inasistencia / No-Show fields
  proCompensationNet?: number;
  refundAmountToClient?: number;
  settledAt?: any;
  completedAt?: any;

  // Propuesta de nuevo horario recomendada por el profesional
  proposedDate?: string;
  proposedTime?: string;
  proposedAppointmentDate?: any;
  proposalMessage?: string;
  proposalCreatedAt?: any;

  // Políticas de reprogramación y cancelación 24hs
  previousDate?: string;
  previousTime?: string;
  depositRefunded?: boolean;
  depositRetainedBySeller?: boolean;
  retainedDepositAmount?: number;
  lateFeeCredited?: boolean;
  refundStatus?: 'NONE' | 'PENDING_REFUND' | 'REFUNDED' | 'CLIENT_CREDIT';
  cancellationPolicyApplied?:
    | 'UNDER_24H_NO_REFUND'
    | 'OVER_24H_CLIENT_REFUND'
    | 'PRO_PROPOSAL_REJECTED_FULL_REFUND';
  cancelledBy?: 'client' | 'seller';
  cancelledAt?: any;

  // Campos de pago y seguimiento
  qrCodeId?: string;
  mpPreferenceId?: string;
  mpPaymentId?: string;
  createdAt: any;
  updatedAt: any;
}

export interface WalletMovementDocument {
  id: string;
  sellerId: string;
  userId: string;
  clientId?: string;
  clientName?: string;
  bookingId?: string;
  serviceTitle?: string;
  type:
    | 'RETENTION_LATE_CANCELLATION'
    | 'LATE_CANCEL_DEPOSIT'
    | 'SERVICE_COMPLETED'
    | 'BOOKING_DEPOSIT'
    | 'BOOKING_COMPLETED'
    | 'WITHDRAWAL';
  amount: number;
  currency: string;
  description: string;
  status: 'CREDITED' | 'PENDING' | 'REVERSED';
  createdAt: any;
}

export interface NotificationActionItem {
  id: 'view_agenda' | 'offer_slot' | 'view_wallet' | 'contact_client' | 'view_bookings' | 'rate_booking';
  label: string;
}

export interface NotificationDocument {
  id: string;
  recipientId: string;
  senderId?: string;
  userId: string;
  title: string;
  body: string;
  type:
    | 'NEW_BOOKING'
    | 'BOOKING_RESCHEDULED'
    | 'BOOKING_CANCELLED_LATE'
    | 'BOOKING_CANCELLED_ON_TIME'
    | 'BOOKING_COMPLETED_REVIEW'
    | 'SELLER_SLOT_PROPOSAL'
    | 'booking'
    | 'order'
    | 'review';
  bookingId?: string;
  referenceId: string;
  clientId?: string;
  clientName?: string;
  sellerId?: string;
  sellerName?: string;
  serviceTitle?: string;
  amount?: number;
  suggestedActions?: NotificationActionItem[];
  read: boolean;
  readAt?: any;
  createdAt: any;
}

export type ProductType = 'Minorista' | 'Mayorista';
export type ShippingType = 'Andreani' | 'Correo Argentino' | 'LocalPickup' | 'Custom';

export interface ProductDocument {
  id: string;
  supplierId: string;
  title: string;
  price: number; // En ARS
  type: ProductType;
  stock: number;
  imageUrl: string;
  imageUrls?: string[];
  category: string;
  description?: string;
  shippingType: ShippingType;
  createdAt: string;
}
