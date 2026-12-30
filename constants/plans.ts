export type UnifiedPlanId = 'base' | 'pro' | 'integral';

// Alias de compatibilidad para tipado existente en la app
export type ProPlanId = UnifiedPlanId;
export type MarketPlanId = UnifiedPlanId;

export interface UnifiedPlanConfig {
  id: UnifiedPlanId;
  name: string;
  shortName: string;
  subtitle: string;
  priceArs: number;
  priceFormatted: string;
  commissionRate: number; // 0.15 | 0.08 | 0.05 (Servicios y Noon Market)
  commissionLabel: string;
  maxServices: number | null; // 3 | null (ilimitados)
  maxProducts: number | null; // 10 | null (ilimitados)
  maxStaff: number; // 1 | 10
  allowWholesale: boolean; // false | false | true
  badgeLabel: string | null; // Insignia principal Servicios
  marketBadgeLabel: string | null; // Insignia principal Market
  explorePriority: number; // 3 = integral (máxima), 2 = pro (intermedia), 1 = base
  features: string[];
}

export type ProPlanConfig = UnifiedPlanConfig;
export type MarketPlanConfig = UnifiedPlanConfig;

export const UNIFIED_SUBSCRIPTION_HIGHLIGHT =
  'Un único plan para Servicios y Noon Market: 5% de comisión, servicios y SKUs ilimitados, hasta 10 especialistas y venta minorista y mayorista.';

export const UNIFIED_PLANS: Record<UnifiedPlanId, UnifiedPlanConfig> = {
  base: {
    id: 'base',
    name: 'Plan Base',
    shortName: 'Base',
    subtitle: 'Ideal para comenzar a recibir turnos con seña y vender en Noon Market',
    priceArs: 0,
    priceFormatted: '$0 ARS / mes',
    commissionRate: 0.15,
    commissionLabel: '15%',
    maxServices: 3,
    maxProducts: 10,
    maxStaff: 1,
    allowWholesale: false,
    badgeLabel: null,
    marketBadgeLabel: null,
    explorePriority: 1,
    features: [
      'Comisión variable del 15% en Servicios (sobre valor bruto) y en Noon Market',
      'Hasta 3 servicios activos y hasta 10 productos/SKUs en catálogo',
      '1 titular en el perfil profesional / tienda',
      'Cobro de señas con Mercado Pago, validación QR y reembolso protegido de 24 hs',
    ],
  },
  pro: {
    id: 'pro',
    name: 'Plan Pro',
    shortName: 'Pro',
    subtitle: 'Para profesionales y vendedores independientes en crecimiento',
    priceArs: 19900,
    priceFormatted: '$19.900 ARS / mes',
    commissionRate: 0.08,
    commissionLabel: '8%',
    maxServices: null,
    maxProducts: null,
    maxStaff: 1,
    allowWholesale: false,
    badgeLabel: 'Profesional Verificado ✓',
    marketBadgeLabel: 'Profesional Verificado ✓',
    explorePriority: 2,
    features: [
      'Comisión variable reducida al 8% en Servicios y en Noon Market',
      'Servicios y productos (SKUs) ilimitados',
      '1 titular con insignia "Profesional Verificado"',
      'Prioridad intermedia de posicionamiento en Explorar y Noon Market',
    ],
  },
  integral: {
    id: 'integral',
    name: 'Plan Integral',
    shortName: 'Integral',
    subtitle: 'Estudio + Tienda Oficial Pro en una sola suscripción',
    priceArs: 34900,
    priceFormatted: '$34.900 ARS / mes',
    commissionRate: 0.05,
    commissionLabel: '5%',
    maxServices: null,
    maxProducts: null,
    maxStaff: 10,
    allowWholesale: true,
    badgeLabel: 'Estudio Oficial ★',
    marketBadgeLabel: 'Tienda Oficial Verificada ✓',
    explorePriority: 3,
    features: [
      'Comisión variable preferencial del 5% en Servicios y en Noon Market',
      'Servicios y productos (SKUs) ilimitados',
      'Hasta 10 especialistas en tu equipo (staff)',
      'Venta minorista y mayorista habilitada en Noon Market',
      'Insignias "Estudio Oficial" y "Tienda Oficial Verificada" con máxima prioridad',
    ],
  },
};

export const ORDERED_UNIFIED_PLANS: UnifiedPlanConfig[] = [
  UNIFIED_PLANS.base,
  UNIFIED_PLANS.pro,
  UNIFIED_PLANS.integral,
];

// Alias de compatibilidad hacia código existente
export const PRO_PLANS = UNIFIED_PLANS;
export const MARKET_PLANS = UNIFIED_PLANS;

export const CLIENT_PLAN_INFO = {
  name: 'Clientes Consumidores',
  priceFormatted: 'Siempre $0',
  description:
    'Uso 100% gratuito sin recargos adicionales de plataforma para reservar turnos y comprar en Noon Market.',
};

export const PLANS_LEGAL_DISCLAIMER =
  'Los 3 planes unificados cubren tanto Servicios como Noon Market bajo una sola suscripción. La comisión variable de Noon (15% Plan Base, 8% Plan Pro, 5% Plan Integral) se calcula sobre el valor bruto del servicio (deducida prioritariamente de la seña online) o del producto en Noon Market, y es independiente de la tasa de procesamiento financiero de Mercado Pago. Valores expresados en ARS sujetos a actualización conforme a los Términos y Condiciones vigentes en noonapp.com.ar/terminos.';

/**
 * Normaliza cualquier plan (actual o legacy en Firestore) hacia los 3 planes unificados:
 * - 'integral' | 'studio' | 'market_pro' -> 'integral' (5%)
 * - 'pro' -> 'pro' (8%)
 * - 'base' | 'free' | 'market_free' | vacío -> 'base' (15%)
 */
export const normalizeUnifiedPlanId = (
  planOrUser?: any,
  secondaryPlanId?: string | null
): UnifiedPlanId => {
  const candidates: string[] = [];

  if (typeof planOrUser === 'object' && planOrUser !== null) {
    if (planOrUser.plan) candidates.push(String(planOrUser.plan));
    if (planOrUser.proPlan) candidates.push(String(planOrUser.proPlan));
    if (planOrUser.marketPlan) candidates.push(String(planOrUser.marketPlan));
  } else if (planOrUser) {
    candidates.push(String(planOrUser));
  }

  if (secondaryPlanId) {
    candidates.push(String(secondaryPlanId));
  }

  const normalized = candidates.map((c) => c.toLowerCase().trim());

  if (
    normalized.some(
      (c) => c === 'integral' || c === 'studio' || c === 'market_pro'
    )
  ) {
    return 'integral';
  }
  if (normalized.some((c) => c === 'pro')) {
    return 'pro';
  }
  return 'base';
};

export const hasUnifiedIntegralPlan = (
  planOrUser?: any,
  secondaryPlanId?: string | null
): boolean => normalizeUnifiedPlanId(planOrUser, secondaryPlanId) === 'integral';

// Alias de compatibilidad
export const hasUnifiedStudioMarketPro = hasUnifiedIntegralPlan;

export const getUnifiedPlanConfig = (
  planOrUser?: any,
  secondaryPlanId?: string | null
): UnifiedPlanConfig => {
  const id = normalizeUnifiedPlanId(planOrUser, secondaryPlanId);
  return UNIFIED_PLANS[id];
};

export const getProPlanConfig = (
  planId?: string | null,
  secondaryMarketPlanId?: string | null
): UnifiedPlanConfig => getUnifiedPlanConfig(planId, secondaryMarketPlanId);

export const getMarketPlanConfig = (
  planId?: string | null,
  secondaryProPlanId?: string | null
): UnifiedPlanConfig => getUnifiedPlanConfig(planId, secondaryProPlanId);
