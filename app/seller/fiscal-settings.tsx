import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  Platform,
  Linking,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as WebBrowser from 'expo-web-browser';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { useRole } from '../../context/RoleContext';
import { GlobalHeader } from '../../components/GlobalHeader';
import { auth, db } from '../../config/firebase';
import { handleSafeClose } from '../../utils/navigation';
import { sanitizePublicMpEmail, sanitizeText } from '../../utils/security';
import { initiateMercadoPagoOAuth } from '../../services/paymentService';

export type TaxConditionType = 'Monotributista' | 'Responsable Inscripto' | 'Exento';

export default function SellerFiscalSettingsScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { user } = useAuth();
  const { activeRole } = useRole();

  const isMerchantRole = activeRole === 'professional' || activeRole === 'seller';

  const [razonSocial, setRazonSocial] = useState('');
  const [cuit, setCuit] = useState('');
  const [taxCondition, setTaxCondition] = useState<TaxConditionType>('Monotributista');
  const [cvu, setCvu] = useState('');
  const [mpEmail, setMpEmail] = useState('');
  const [mpConnected, setMpConnected] = useState(false);
  const [mpAccountId, setMpAccountId] = useState('');
  const [existingFiscalSettings, setExistingFiscalSettings] = useState<Record<string, any>>({});

  const [initialLoading, setInitialLoading] = useState(true);
  const [loading, setLoading] = useState(false);
  const [linkingOAuth, setLinkingOAuth] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;

    const loadSellerFiscalSettings = async () => {
      try {
        const uid = auth.currentUser?.uid || user?.uid;
        if (!uid) {
          if (isMounted) setInitialLoading(false);
          return;
        }
        const userRef = doc(db, 'users', uid);
        const snap = await getDoc(userRef);
        if (snap.exists() && isMounted) {
          const data = snap.data();
          const fiscalData = data.fiscalData || {};
          const fiscal = data.fiscalSettings || {};
          setExistingFiscalSettings(fiscal);

          setRazonSocial(
            fiscalData.razonSocial ||
              fiscal.businessName ||
              data.businessName ||
              data.salonName ||
              data.storeName ||
              data.fullName ||
              data.name ||
              ''
          );
          setCuit(fiscalData.cuit || fiscal.cuit || data.cuit || '');

          const savedCond = fiscal.taxCondition || data.taxCondition;
          if (
            savedCond === 'Monotributista' ||
            savedCond === 'Responsable Inscripto' ||
            savedCond === 'Exento'
          ) {
            setTaxCondition(savedCond);
          }

          setCvu(
            fiscalData.cvu ||
              fiscal.mpAliasCvu ||
              data.mpAliasCvu ||
              data.mpAliasOrCvu ||
              data.cbuAlias ||
              ''
          );

          const safeSavedEmail =
            sanitizePublicMpEmail(fiscal.mpEmail) ||
            sanitizePublicMpEmail(data.mpAccountEmail) ||
            sanitizePublicMpEmail(data.mpEmail) ||
            sanitizePublicMpEmail(data.email) ||
            sanitizePublicMpEmail(auth.currentUser?.email) ||
            '';
          setMpEmail(safeSavedEmail);

          setMpConnected(Boolean(data.mpConnected === true));
          setMpAccountId(String(data.mpUserId || data.mpAccountId || '').trim());
        }
      } catch (error: any) {
        console.error('Error al cargar configuración fiscal:', error);
      } finally {
        if (isMounted) setInitialLoading(false);
      }
    };

    loadSellerFiscalSettings();
    return () => {
      isMounted = false;
    };
  }, [user?.uid]);

  const handleStartMercadoPagoOAuth = async () => {
    setErrorMessage(null);
    let pendingAlertMessage: string | null = null;
    try {
      setLinkingOAuth(true);
      const { authUrl } = await initiateMercadoPagoOAuth();
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.open(authUrl, '_blank');
      } else {
        try {
          await WebBrowser.openBrowserAsync(authUrl);
        } catch {
          await Linking.openURL(authUrl);
        }
      }
    } catch (err: any) {
      pendingAlertMessage =
        err?.message ||
        'No se pudo iniciar la vinculación oficial con Mercado Pago. Intentá nuevamente en unos minutos.';
      setErrorMessage(pendingAlertMessage);
    } finally {
      setLinkingOAuth(false);
    }

    if (pendingAlertMessage) {
      const msg = pendingAlertMessage;
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        setTimeout(() => {
          window.alert(msg);
        }, 50);
      } else {
        Alert.alert('Vinculación Mercado Pago', msg);
      }
    }
  };

  const handleDisconnectMp = async () => {
    const uid = auth.currentUser?.uid || user?.uid;
    if (!uid) return;
    try {
      setLinkingOAuth(true);
      await setDoc(
        doc(db, 'users', uid),
        {
          mpConnected: false,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      setMpConnected(false);
      setSavedSuccess(false);
    } catch (err: any) {
      setErrorMessage(err?.message || 'No se pudo desvincular la cuenta.');
    } finally {
      setLinkingOAuth(false);
    }
  };

  const handleSave = async () => {
    setSavedSuccess(false);
    setErrorMessage(null);

    const uid = auth.currentUser?.uid || user?.uid;
    if (!uid) {
      const msg = 'No se detectó una sesión activa. Por favor iniciá sesión nuevamente.';
      setErrorMessage(msg);
      Alert.alert('Sesión requerida', msg);
      return;
    }

    const cleanRazonSocial = sanitizeText(razonSocial, 120);
    const cleanCuit = sanitizeText(cuit, 30);
    const cleanCvu = sanitizeText(cvu, 60);
    const cleanEmail = sanitizePublicMpEmail(mpEmail);

    if (!cleanRazonSocial && !cleanCuit && !cleanCvu && !cleanEmail) {
      const msg = 'Completá al menos un dato fiscal, CVU/Alias o correo de Mercado Pago para guardar.';
      setErrorMessage(msg);
      Alert.alert('Sin cambios para guardar', msg);
      return;
    }

    try {
      setLoading(true);

      const updatePayload: Record<string, any> = {
        fiscalData: {
          razonSocial: cleanRazonSocial,
          cuit: cleanCuit,
          cvu: cleanCvu,
        },
        fiscalSettings: {
          ...existingFiscalSettings,
          businessName: cleanRazonSocial || existingFiscalSettings.businessName || '',
          razonSocial: cleanRazonSocial,
          cuit: cleanCuit,
          taxCondition,
          mpAliasCvu: cleanCvu,
          cvu: cleanCvu,
          ...(cleanEmail ? { mpEmail: cleanEmail } : {}),
          updatedAt: new Date().toISOString(),
        },
        taxCondition,
        updatedAt: serverTimestamp(),
      };

      if (cleanRazonSocial) {
        updatePayload.businessName = cleanRazonSocial;
      }
      if (cleanCuit) {
        updatePayload.cuit = cleanCuit;
      }
      if (cleanCvu) {
        updatePayload.mpAliasCvu = cleanCvu;
        updatePayload.mpAliasOrCvu = cleanCvu;
        updatePayload.cbuAlias = cleanCvu;
      }
      if (cleanEmail) {
        updatePayload.mpEmail = cleanEmail;
        updatePayload.mpAccountEmail = cleanEmail;
      }

      await setDoc(doc(db, 'users', uid), updatePayload, { merge: true });

      setSavedSuccess(true);
      setErrorMessage(null);
      Alert.alert('Guardado', 'Tus datos de cobro y facturación fueron actualizados.');
    } catch (error: any) {
      console.error('Error al guardar configuración fiscal y Mercado Pago:', error);
      const exactMsg = error?.message || 'No se pudieron guardar tus datos en este momento.';
      setErrorMessage(exactMsg);
      Alert.alert('Error al guardar', exactMsg);
    } finally {
      setLoading(false);
    }
  };

  const handleCloseFiscalScreen = () => {
    setLoading(false);
    handleSafeClose(router, '/(tabs)/profile');
  };

  const publicAccountIdentifier =
    sanitizePublicMpEmail(mpEmail) ||
    (mpAccountId ? `Cuenta #${mpAccountId.slice(-6)}` : 'Cuenta verificada de Mercado Pago');

  return (
    <SafeAreaView
      edges={['bottom', 'left', 'right']}
      style={[styles.container, { backgroundColor: colors.background }]}
    >
      <GlobalHeader
        title="Cuenta AFIP y MP"
        showBack
        onBackPress={handleCloseFiscalScreen}
      />

      {initialLoading ? (
        <View style={styles.loaderBox}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[styles.loaderText, { color: colors.textSecondary }]}>
            Cargando configuración de cobros y datos fiscales...
          </Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          {/* Banner Informativo */}
          <View style={[styles.infoBanner, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}>
            <MaterialIcons name="account-balance-wallet" size={24} color={colors.primary} style={{ marginRight: 12, flexShrink: 0 }} />
            <View style={{ flex: 1, flexShrink: 1 }}>
              <Text style={[styles.infoBannerTitle, { color: colors.primary }]}>
                Cuenta AFIP y MP
              </Text>
              <Text style={[styles.infoBannerSub, { color: colors.textSecondary }]}>
                Vinculá tu cuenta de Mercado Pago para recibir cobros directos de forma segura y gestioná tus datos fiscales cuando lo desees.
              </Text>
            </View>
          </View>

          {/* BANNER VERDE DE ÉXITO EN PANTALLA */}
          {savedSuccess && (
            <View style={[styles.successBanner, { backgroundColor: colors.successSoft, borderColor: colors.success }]}>
              <MaterialIcons name="check-circle" size={22} color={colors.success} style={{ marginRight: 10 }} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.successTitle, { color: colors.success }]}>
                  ✓ Datos de cobro y configuración fiscal guardados correctamente
                </Text>
                <Text style={[styles.successSub, { color: colors.textSecondary }]}>
                  Tu información ya se encuentra sincronizada en tu perfil.
                </Text>
              </View>
            </View>
          )}

          {/* BANNER ROJO DE ERROR EN PANTALLA */}
          {Boolean(errorMessage) && (
            <View style={[styles.errorBanner, { backgroundColor: '#FEE2E2', borderColor: '#EF4444' }]}>
              <MaterialIcons name="error-outline" size={22} color="#DC2626" style={{ marginRight: 10 }} />
              <View style={{ flex: 1 }}>
                <Text style={styles.errorTitle}>No se pudo completar la operación</Text>
                <Text style={styles.errorSub}>{errorMessage}</Text>
              </View>
            </View>
          )}

          {/* Formulario */}
          <View style={[styles.formCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
            {/* SECCIÓN 1: Solo visible en modo Profesional y Vendedor (nunca en Cliente) */}
            {isMerchantRole && (
              <>
                <View style={styles.sectionHeaderRow}>
                  <Text
                    style={[
                      styles.formTitle,
                      { color: colors.textPrimary, marginBottom: 0, flex: 1, flexShrink: 1, marginRight: 8 },
                    ]}
                  >
                    1. Credenciales de Cobro Mercado Pago
                  </Text>
                  <View
                    style={{
                      backgroundColor: mpConnected ? colors.successSoft : '#FEF3C7',
                      paddingHorizontal: 8,
                      paddingVertical: 4,
                      borderRadius: 8,
                      flexShrink: 0,
                      alignSelf: 'flex-start',
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 10,
                        fontWeight: 'bold',
                        color: mpConnected ? colors.success : '#B45309',
                      }}
                    >
                      {mpConnected ? 'VINCULADO ✓' : 'PENDIENTE'}
                    </Text>
                  </View>
                </View>

                {mpConnected ? (
                  <View
                    style={[
                      styles.oauthConnectedCard,
                      { backgroundColor: colors.successSoft, borderColor: colors.success },
                    ]}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                      <MaterialIcons name="verified" size={22} color={colors.success} />
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontSize: 13, fontWeight: '800', color: colors.success }}>
                          VINCULADO ✓
                        </Text>
                        <Text style={{ fontSize: 12, color: colors.textPrimary, marginTop: 2 }}>
                          {publicAccountIdentifier}
                        </Text>
                      </View>
                    </View>
                    <TouchableOpacity
                      onPress={handleDisconnectMp}
                      disabled={linkingOAuth}
                      style={{ paddingVertical: 4, paddingHorizontal: 8 }}
                    >
                      <Text style={{ fontSize: 11, fontWeight: '700', color: '#DC2626' }}>
                        Desvincular
                      </Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <TouchableOpacity
                    style={[
                      styles.oauthPrimaryBtn,
                      { backgroundColor: '#009EE3' },
                      linkingOAuth && { opacity: 0.65 },
                    ]}
                    onPress={handleStartMercadoPagoOAuth}
                    disabled={linkingOAuth}
                    activeOpacity={0.85}
                  >
                    {linkingOAuth ? (
                      <ActivityIndicator color="#FFFFFF" size="small" style={{ marginRight: 8 }} />
                    ) : (
                      <MaterialIcons name="link" size={20} color="#FFFFFF" style={{ marginRight: 8 }} />
                    )}
                    <Text style={styles.oauthPrimaryBtnText}>
                      {linkingOAuth ? 'Conectando...' : 'Vincular con Mercado Pago'}
                    </Text>
                  </TouchableOpacity>
                )}

                {/* Alias o CVU / CBU (Informativo) */}
                <View style={styles.inputGroup}>
                  <Text style={[styles.label, { color: colors.textPrimary }]}>
                    Alias o CVU / CBU (Informativo)
                  </Text>
                  <TextInput
                    style={[styles.input, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                    value={cvu}
                    onChangeText={(t) => {
                      setCvu(t);
                      setSavedSuccess(false);
                    }}
                    placeholder="Ej: mi.tienda.mp o CVU de 22 dígitos"
                    placeholderTextColor={colors.textSecondary}
                    autoCapitalize="none"
                  />
                </View>

                {/* Email de Mercado Pago */}
                <View style={styles.inputGroup}>
                  <Text style={[styles.label, { color: colors.textPrimary }]}>
                    Email de Mercado Pago
                  </Text>
                  <TextInput
                    style={[styles.input, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                    value={mpEmail}
                    onChangeText={(t) => {
                      setMpEmail(t);
                      setSavedSuccess(false);
                    }}
                    placeholder="Ej: cobros@mitienda.com"
                    placeholderTextColor={colors.textSecondary}
                    keyboardType="email-address"
                    autoCapitalize="none"
                  />
                </View>

                <View style={[styles.divider, { backgroundColor: colors.border }]} />
              </>
            )}

            <Text style={[styles.formTitle, { color: colors.textPrimary }]}>
              {isMerchantRole ? '2. Datos Fiscales AFIP (Opcionales)' : 'Datos Fiscales (Opcionales)'}
            </Text>

            {/* Razón Social / Nombre Completo */}
            <View style={styles.inputGroup}>
              <Text style={[styles.label, { color: colors.textPrimary }]}>
                Razón Social / Nombre Completo
              </Text>
              <TextInput
                style={[styles.input, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                value={razonSocial}
                onChangeText={(t) => {
                  setRazonSocial(t);
                  setSavedSuccess(false);
                }}
                placeholder="Ej: Noon Market Supplies S.A.S. o Juan Pérez"
                placeholderTextColor={colors.textSecondary}
              />
            </View>

            {/* CUIT / CUIL */}
            <View style={styles.inputGroup}>
              <Text style={[styles.label, { color: colors.textPrimary }]}>
                CUIT / CUIL
              </Text>
              <TextInput
                style={[styles.input, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                value={cuit}
                onChangeText={(t) => {
                  setCuit(t);
                  setSavedSuccess(false);
                }}
                placeholder="Ej: 20-34567890-1"
                placeholderTextColor={colors.textSecondary}
                keyboardType="numeric"
              />
            </View>

            {/* Condición Fiscal */}
            <View style={styles.inputGroup}>
              <Text style={[styles.label, { color: colors.textPrimary }]}>
                Condición Fiscal
              </Text>
              <View style={styles.taxConditionRow}>
                {(['Monotributista', 'Responsable Inscripto', 'Exento'] as const).map((cond) => {
                  const isActive = taxCondition === cond;
                  return (
                    <TouchableOpacity
                      key={cond}
                      style={[
                        styles.condChip,
                        { backgroundColor: colors.background, borderColor: colors.border },
                        isActive && { backgroundColor: colors.primary, borderColor: colors.primary },
                      ]}
                      onPress={() => {
                        setTaxCondition(cond);
                        setSavedSuccess(false);
                      }}
                    >
                      <Text
                        style={[
                          styles.condChipText,
                          { color: colors.textSecondary },
                          isActive && { color: '#FFFFFF', fontWeight: 'bold' },
                        ]}
                      >
                        {cond}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* Botón Guardar */}
            <TouchableOpacity
              style={[styles.saveBtn, { backgroundColor: colors.primary }, loading && { opacity: 0.65 }]}
              onPress={handleSave}
              disabled={loading}
              activeOpacity={0.85}
            >
              {loading ? (
                <>
                  <ActivityIndicator color="#FFFFFF" size="small" style={{ marginRight: 8 }} />
                  <Text style={styles.saveBtnText}>Guardando...</Text>
                </>
              ) : (
                <>
                  <MaterialIcons name="save" size={20} color="#FFFFFF" style={{ marginRight: 8 }} />
                  <Text style={styles.saveBtnText}>Guardar Configuración</Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  loaderBox: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32,
  },
  loaderText: {
    marginTop: 12,
    fontSize: 13,
    fontWeight: '600',
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 100,
  },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 14,
    overflow: 'hidden',
  },
  infoBannerTitle: {
    fontSize: 14,
    fontWeight: 'bold',
    marginBottom: 2,
    flexShrink: 1,
  },
  infoBannerSub: {
    fontSize: 12,
    lineHeight: 17,
    flexShrink: 1,
  },
  successBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 14,
    borderWidth: 1.5,
    marginBottom: 14,
    overflow: 'hidden',
  },
  successTitle: {
    fontSize: 13,
    fontWeight: 'bold',
    marginBottom: 2,
    flexShrink: 1,
  },
  successSub: {
    fontSize: 11,
    flexShrink: 1,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 14,
    borderWidth: 1.5,
    marginBottom: 14,
    overflow: 'hidden',
  },
  errorTitle: {
    fontSize: 13,
    fontWeight: 'bold',
    color: '#B91C1C',
    marginBottom: 2,
    flexShrink: 1,
  },
  errorSub: {
    fontSize: 11,
    color: '#991B1B',
    flexShrink: 1,
  },
  formCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    overflow: 'hidden',
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 14,
  },
  formTitle: {
    fontSize: 15,
    fontWeight: 'bold',
    marginBottom: 14,
    flexShrink: 1,
  },
  oauthPrimaryBtn: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 13,
    paddingHorizontal: 16,
    borderRadius: 12,
    marginBottom: 16,
    overflow: 'hidden',
  },
  oauthPrimaryBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
    flexShrink: 1,
    textAlign: 'center',
  },
  oauthConnectedCard: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 16,
    gap: 8,
    overflow: 'hidden',
  },
  inputGroup: {
    marginBottom: 16,
  },
  label: {
    fontSize: 13,
    fontWeight: 'bold',
    marginBottom: 6,
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
  },
  divider: {
    height: 1,
    marginVertical: 16,
  },
  taxConditionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  condChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  condChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 15,
    borderRadius: 14,
    marginTop: 8,
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: 'bold',
  },
});
