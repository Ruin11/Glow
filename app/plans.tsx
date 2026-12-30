import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Platform,
  Linking,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { httpsCallable } from 'firebase/functions';
import { auth, functions } from '../config/firebase';
import { useAuth } from '../context/AuthContext';
import { useRole } from '../context/RoleContext';
import { useTheme } from '../context/ThemeContext';
import { GlobalHeader } from '../components/GlobalHeader';
import { handleSafeClose } from '../utils/navigation';
import { LEGAL_URLS, openExternalUrl } from '../constants/legal';
import {
  ORDERED_UNIFIED_PLANS,
  CLIENT_PLAN_INFO,
  PLANS_LEGAL_DISCLAIMER,
  normalizeUnifiedPlanId,
  UnifiedPlanId,
  UnifiedPlanConfig,
} from '../constants/plans';

export default function PlansScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { user, userData } = useAuth();
  const { setIsPro } = useRole();

  const [processingPlanId, setProcessingPlanId] = useState<string | null>(null);

  const currentPlanId: UnifiedPlanId = normalizeUnifiedPlanId(userData);

  const handleGoBack = () => {
    handleSafeClose(router, '/(tabs)/profile');
  };

  const activatePlanInFirestore = async (plan: UnifiedPlanConfig) => {
    const uid = auth.currentUser?.uid || user?.uid;
    if (!uid) {
      if (Platform.OS === 'web') {
        window.alert('Debes iniciar sesión para activar un plan.');
      } else {
        Alert.alert('Sesión Requerida', 'Debes iniciar sesión para activar un plan.');
      }
      return;
    }

    try {
      setProcessingPlanId(plan.id);

      const createSubscriptionCall = httpsCallable<any, any>(
        functions,
        'createSubscriptionPreference'
      );
      const baseUrl =
        Platform.OS === 'web' && typeof window !== 'undefined'
          ? window.location.origin
          : 'noon://';
      const normalizedBase = baseUrl.endsWith('://')
        ? baseUrl
        : `${baseUrl.replace(/\/$/, '')}/`;

      const subResult = await createSubscriptionCall({
        planId: plan.id,
        countryCode: userData?.country || 'AR',
        returnBaseUrl: normalizedBase,
      });

      const subData = subResult?.data || {};
      const checkoutUrl: string | null = subData.checkoutUrl || subData.initPoint || null;

      if (plan.priceArs === 0) {
        setIsPro(false);
        const freeMsg = `Tu cuenta cambió al "${plan.name}" ($0 ARS / mes).`;
        if (Platform.OS === 'web') {
          window.alert(`✨ ¡Plan Actualizado!\n\n${freeMsg}`);
        } else {
          Alert.alert('✨ ¡Plan Actualizado!', freeMsg);
        }
        return;
      }

      if (checkoutUrl && plan.priceArs > 0) {
        if (Platform.OS === 'web' && typeof window !== 'undefined') {
          window.location.href = checkoutUrl;
          return;
        } else {
          try {
            await WebBrowser.openBrowserAsync(checkoutUrl);
          } catch {
            await Linking.openURL(checkoutUrl);
          }
        }
      } else {
        throw new Error(
          'No se pudo iniciar el checkout seguro de Mercado Pago. Intentalo nuevamente.'
        );
      }

      const successMsg = `Completá el pago en Mercado Pago para activar "${plan.name}" (${plan.priceFormatted}). Incluye Servicios y Noon Market con ${plan.commissionLabel} de comisión.`;

      if (Platform.OS === 'web') {
        window.alert(`🔒 Checkout Seguro Iniciado\n\n${successMsg}`);
      } else {
        Alert.alert('🔒 Checkout Seguro Iniciado', successMsg);
      }
    } catch (error: any) {
      if (Platform.OS === 'web') {
        window.alert(error?.message || 'No se pudo actualizar el plan.');
      } else {
        Alert.alert('Error', error?.message || 'No se pudo actualizar el plan.');
      }
    } finally {
      setProcessingPlanId(null);
    }
  };

  const handleSelectPlan = (plan: UnifiedPlanConfig) => {
    if (currentPlanId === plan.id) return;

    const confirmText =
      plan.priceArs > 0
        ? `¿Deseás activar el "${plan.name}" por ${plan.priceFormatted}?\n\nAplica para Servicios y Noon Market (${plan.commissionLabel} de comisión). Se abrirá Mercado Pago para procesar tu suscripción mensual.`
        : `¿Deseás cambiar al "${plan.name}" ($0 ARS / mes)?`;

    if (Platform.OS === 'web') {
      if (window.confirm(confirmText)) {
        activatePlanInFirestore(plan);
      }
    } else {
      Alert.alert(`Activar ${plan.name}`, confirmText, [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: plan.priceArs > 0 ? 'Suscribirme con Mercado Pago' : 'Activar Plan Base',
          onPress: () => activatePlanInFirestore(plan),
        },
      ]);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <GlobalHeader
        title="Planes y Suscripciones"
        showBack
        onBackPress={handleGoBack}
      />

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {/* Banner Unificado Servicios + Noon Market */}
        <View
          style={[
            styles.unifiedHeroCard,
            { backgroundColor: colors.primarySoft, borderColor: colors.primary },
          ]}
        >
          <View style={styles.unifiedHeroTitleRow}>
            <MaterialIcons name="workspace-premium" size={20} color={colors.primary} />
            <Text style={[styles.unifiedHeroTitle, { color: colors.textPrimary }]}>
              Un solo plan para Servicios + Noon Market
            </Text>
          </View>
          <Text style={[styles.unifiedHeroSub, { color: colors.textSecondary }]}>
            Elegí entre nuestros 3 planes unificados. La misma suscripción cubre tu agenda de turnos y tu tienda en Noon Market, sin abonos separados.
          </Text>
        </View>

        {/* Listado de los 3 Planes Unificados */}
        <View style={{ gap: 16 }}>
          {ORDERED_UNIFIED_PLANS.map((plan) => {
            const isCurrent = currentPlanId === plan.id;
            const isHighlighted = plan.id === 'integral';
            const isProTier = plan.id === 'pro';

            return (
              <View
                key={plan.id}
                style={[
                  styles.planCard,
                  {
                    backgroundColor: colors.cardBackground,
                    borderColor: isCurrent
                      ? colors.success
                      : isHighlighted
                        ? colors.primary
                        : colors.border,
                    borderWidth: isCurrent || isHighlighted ? 2 : 1,
                  },
                ]}
              >
                {/* Cabecera del Plan */}
                <View style={styles.planHeaderRow}>
                  <View style={{ flex: 1, marginRight: 8 }}>
                    <View style={styles.planTitleBadgesRow}>
                      <Text style={[styles.planName, { color: colors.textPrimary }]}>
                        {plan.name}
                      </Text>
                      {plan.badgeLabel && (
                        <View
                          style={[
                            styles.planBadge,
                            {
                              backgroundColor: isHighlighted
                                ? colors.primary
                                : colors.primarySoft,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.planBadgeText,
                              { color: isHighlighted ? '#FFFFFF' : colors.primary },
                            ]}
                          >
                            {plan.badgeLabel}
                          </Text>
                        </View>
                      )}
                      {isHighlighted && plan.marketBadgeLabel && (
                        <View
                          style={[
                            styles.planBadge,
                            { backgroundColor: colors.successSoft },
                          ]}
                        >
                          <Text style={[styles.planBadgeText, { color: colors.success }]}>
                            {plan.marketBadgeLabel}
                          </Text>
                        </View>
                      )}
                    </View>
                    <Text style={[styles.planSub, { color: colors.textSecondary }]}>
                      {plan.subtitle}
                    </Text>
                  </View>

                  {isCurrent && (
                    <View
                      style={[
                        styles.currentPill,
                        { backgroundColor: colors.successSoft, borderColor: colors.success },
                      ]}
                    >
                      <MaterialIcons
                        name="check-circle"
                        size={14}
                        color={colors.success}
                        style={{ marginRight: 4 }}
                      />
                      <Text style={[styles.currentPillText, { color: colors.success }]}>
                        PLAN ACTUAL
                      </Text>
                    </View>
                  )}
                </View>

                {/* Precio */}
                <View style={styles.priceBox}>
                  <Text
                    style={[
                      styles.priceText,
                      {
                        color: isHighlighted
                          ? colors.primary
                          : isProTier
                            ? colors.textPrimary
                            : colors.textSecondary,
                      },
                    ]}
                  >
                    {plan.priceFormatted}
                  </Text>
                </View>

                {/* Métricas Clave Unificadas */}
                <View
                  style={[
                    styles.metricsGrid,
                    { backgroundColor: colors.background, borderColor: colors.border },
                  ]}
                >
                  <View style={styles.metricCol}>
                    <Text style={[styles.metricLabel, { color: colors.textSecondary }]}>
                      Comisión Servicios y Market
                    </Text>
                    <Text
                      style={[
                        styles.metricValue,
                        { color: isHighlighted ? colors.success : colors.textPrimary },
                      ]}
                    >
                      {plan.commissionLabel}
                    </Text>
                  </View>
                  <View style={[styles.metricDivider, { backgroundColor: colors.border }]} />
                  <View style={styles.metricCol}>
                    <Text style={[styles.metricLabel, { color: colors.textSecondary }]}>
                      Servicios / SKUs
                    </Text>
                    <Text style={[styles.metricValue, { color: colors.textPrimary }]}>
                      {plan.maxServices === null
                        ? 'Ilimitados'
                        : `${plan.maxServices} / ${plan.maxProducts}`}
                    </Text>
                  </View>
                  <View style={[styles.metricDivider, { backgroundColor: colors.border }]} />
                  <View style={styles.metricCol}>
                    <Text style={[styles.metricLabel, { color: colors.textSecondary }]}>
                      Equipo / Venta
                    </Text>
                    <Text style={[styles.metricValue, { color: colors.textPrimary }]}>
                      {plan.maxStaff === 1 ? '1 titular' : `Hasta ${plan.maxStaff}`}
                    </Text>
                  </View>
                </View>

                {/* Lista de Prestaciones */}
                <View style={styles.featuresList}>
                  {plan.features.map((feat, idx) => (
                    <View key={idx} style={styles.featureRow}>
                      <MaterialIcons
                        name="check-circle"
                        size={17}
                        color={isHighlighted ? colors.primary : colors.success}
                        style={{ marginRight: 8, marginTop: 1 }}
                      />
                      <Text style={[styles.featureText, { color: colors.textPrimary }]}>
                        {feat}
                      </Text>
                    </View>
                  ))}
                </View>

                {/* Botón de Activación */}
                <TouchableOpacity
                  style={[
                    styles.activateBtn,
                    {
                      backgroundColor: isCurrent
                        ? colors.successSoft
                        : isHighlighted
                          ? colors.primary
                          : isProTier
                            ? '#009EE3'
                            : colors.background,
                      borderColor: isCurrent
                        ? colors.success
                        : isHighlighted
                          ? colors.primary
                          : isProTier
                            ? '#009EE3'
                            : colors.border,
                      borderWidth: 1,
                    },
                    processingPlanId === plan.id && { opacity: 0.6 },
                  ]}
                  onPress={() => handleSelectPlan(plan)}
                  disabled={isCurrent || processingPlanId !== null}
                  activeOpacity={0.85}
                >
                  {processingPlanId === plan.id ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text
                      style={[
                        styles.activateBtnText,
                        {
                          color: isCurrent
                            ? colors.success
                            : plan.priceArs > 0
                              ? '#FFFFFF'
                              : colors.textPrimary,
                        },
                      ]}
                    >
                      {isCurrent
                        ? '✓ Plan Activo en tu Cuenta'
                        : plan.priceArs > 0
                          ? `Activar ${plan.name} (${plan.priceFormatted})`
                          : 'Usar Plan Base ($0)'}
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            );
          })}
        </View>

        {/* Tarjeta Informativa: Clientes Consumidores Siempre $0 */}
        <View
          style={[
            styles.clientFreeCard,
            { backgroundColor: colors.cardBackground, borderColor: colors.border },
          ]}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 4,
              gap: 8,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
              <MaterialIcons name="person-outline" size={20} color={colors.success} />
              <Text style={{ fontSize: 15, fontWeight: 'bold', color: colors.textPrimary }}>
                {CLIENT_PLAN_INFO.name}
              </Text>
            </View>
            <Text style={{ fontSize: 14, fontWeight: '900', color: colors.success, flexShrink: 0 }}>
              {CLIENT_PLAN_INFO.priceFormatted}
            </Text>
          </View>
          <Text style={{ fontSize: 12, color: colors.textSecondary, lineHeight: 17 }}>
            {CLIENT_PLAN_INFO.description}
          </Text>
        </View>

        {/* Nota Legal Transparente al Pie */}
        <View
          style={[
            styles.legalBox,
            { backgroundColor: colors.cardBackground, borderColor: colors.border },
          ]}
        >
          <Text style={[styles.legalText, { color: colors.textSecondary }]}>
            {PLANS_LEGAL_DISCLAIMER}
          </Text>
          <TouchableOpacity
            style={{ marginTop: 10, alignSelf: 'flex-start' }}
            onPress={() => openExternalUrl(LEGAL_URLS.terms)}
          >
            <Text style={{ fontSize: 12, fontWeight: '700', color: colors.primary }}>
              Ver Términos y Condiciones completos →
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: {
    padding: 16,
    paddingBottom: 100,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
  },
  unifiedHeroCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    marginBottom: 16,
  },
  unifiedHeroTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 4,
  },
  unifiedHeroTitle: {
    fontSize: 15,
    fontWeight: '800',
    flex: 1,
  },
  unifiedHeroSub: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  planCard: {
    borderRadius: 18,
    padding: 18,
    overflow: 'hidden',
  },
  planHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  planTitleBadgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  planName: {
    fontSize: 19,
    fontWeight: '900',
  },
  planBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  planBadgeText: {
    fontSize: 10.5,
    fontWeight: '800',
  },
  planSub: {
    fontSize: 12.5,
    marginTop: 4,
    lineHeight: 17,
  },
  currentPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    flexShrink: 0,
  },
  currentPillText: {
    fontSize: 10,
    fontWeight: '900',
  },
  priceBox: {
    marginTop: 12,
    marginBottom: 12,
  },
  priceText: {
    fontSize: 22,
    fontWeight: '900',
  },
  metricsGrid: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 8,
    marginBottom: 14,
  },
  metricCol: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  metricDivider: {
    width: 1,
    height: 30,
  },
  metricLabel: {
    fontSize: 10,
    textAlign: 'center',
    marginBottom: 3,
  },
  metricValue: {
    fontSize: 13,
    fontWeight: '900',
    textAlign: 'center',
  },
  featuresList: {
    gap: 8,
    marginBottom: 16,
  },
  featureRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  featureText: {
    fontSize: 13,
    lineHeight: 18,
    flex: 1,
  },
  activateBtn: {
    minHeight: 46,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  activateBtnText: {
    fontSize: 14,
    fontWeight: '800',
    textAlign: 'center',
  },
  clientFreeCard: {
    marginTop: 18,
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
  },
  legalBox: {
    marginTop: 14,
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
  },
  legalText: {
    fontSize: 11.5,
    lineHeight: 17,
  },
});
