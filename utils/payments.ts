export interface PayoutCalculation {
  totalAmount: number;
  reservationFee: number; // 25% Seña pagada por adelantado
  escrowRemaining: number; // 75% Saldo Escrow
  platformCommission: number; // Retención tecnológica de Glow (15% o 0%)
  professionalFinalPayout: number; // Ganancia final neta del vendedor
}

/**
 * Motor de Cálculo de Pagos B2C.
 * Si es GlowPro, la comisión es 0%.
 * Si es Plan Standard, se retiene el 15% del total del servicio.
 */
export const calculatePayout = (totalAmount: number, isPro: boolean): PayoutCalculation => {
  const reservationFee = Math.round(totalAmount * 0.25);
  const escrowRemaining = Math.max(0, totalAmount - reservationFee);
  
  // Lógica Funcional: 15% Comisión sobre Total para Cuentas Base.
  const commissionRate = isPro ? 0.0 : 0.15;
  const platformCommission = totalAmount * commissionRate;
  
  // Pago Neto a Manicura:
  const professionalFinalPayout = totalAmount - platformCommission;
  
  return {
    totalAmount,
    reservationFee,
    escrowRemaining,
    platformCommission,
    professionalFinalPayout
  };
};

/** LÓGICA E-COMMERCE MAYORISTA */
export const MARKET_FEE = 0.10; // 10% retenido por Mercado Glow

export interface MarketSaleCalculation {
  subtotal: number;
  platformCommission: number;
  providerPayout: number;
  escrowStatus: 'held' | 'released';
}

/**
 * Motor de Cálculo para proveedores de insumos.
 * Retiene fondos bajo Escrow hasta la entrega confirmada del producto.
 */
export const processMarketSale = (itemPrice: number, quantity: number): MarketSaleCalculation => {
  const subtotal = itemPrice * quantity;
  const platformCommission = subtotal * MARKET_FEE;
  const providerPayout = subtotal - platformCommission;

  return {
    subtotal,
    platformCommission,
    providerPayout,
    escrowStatus: 'held', // Fondos estrictamente retenidos hasta acuse de recibo de la manicura
  };
};
