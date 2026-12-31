import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Image,
  Switch,
  Modal,
  TextInput,
  Alert,
  Linking,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import QRCode from 'react-native-qrcode-svg';
import { useRole } from '../../context/RoleContext';
import { useBooking, Booking } from '../../context/BookingContext';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { GlobalHeader } from '../../components/GlobalHeader';
import { PremiumBenefitsModal } from '../../components/PremiumBenefitsModal';
import { RatingModal } from '../../components/RatingModal';
import { openWhatsAppContact } from '../../utils/whatsapp';
import { handleSafeClose } from '../../utils/navigation';
import {
  cleanServiceTitle,
  formatPublicUserName,
  normalizeInstagramHandle,
} from '../../utils/privacy';
import {
  formatBookingDateTime,
  formatPreviousBookingScheduleLabel,
  getBookingSortTimestampMs,
  getBookingStatusStyle,
  isBookingQrEligible,
  isUpcomingBookingStatus,
  resolveBookingAmounts,
  resolveServiceDurationMinutes,
} from '../../utils/bookingUtils';
import { submitReviewToFirestore } from '../../services/reviewService';
import { getProPlanConfig, getMarketPlanConfig } from '../../constants/plans';
import { LEGAL_URLS, OFFICIAL_EMAILS, openExternalUrl, openOfficialMail } from '../../constants/legal';
import { calculatePlatformFee } from '../../services/checkoutService';
import { safeOnSnapshot } from '../../utils/safeFirestore';
import { formatShortReceiptCode, sanitizePublicMpEmail } from '../../utils/security';
import { initiateMercadoPagoOAuth } from '../../services/paymentService';
import {
  getSystemNotificationPermissionStatus,
  markNotificationPromptDismissed,
  requestSystemNotificationPermissionAndSaveToken,
} from '../../services/notificationService';
import * as WebBrowser from 'expo-web-browser';
import { auth, db, storage } from '../../config/firebase';
import { updateProfile } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  onSnapshot,
  query,
  where,
  serverTimestamp,
} from 'firebase/firestore';
import {
  captureCurrentGpsLocationWithAddress,
  extractExactGpsCoordinates,
  FirestoreGeoLocation,
} from '../../utils/location';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { ProfessionalReviews } from '../../components/ProfessionalReviews';

const getInitials = (fullName: string): string => {
  const parts = (fullName || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'ES';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
};

const RoleSelectorBar = () => {
  const { activeMode, switchMode } = useRole();
  const { colors } = useTheme();

  const modes: { key: 'client' | 'professional' | 'seller'; label: string; icon: any }[] = [
    { key: 'client', label: 'Cliente', icon: 'person' },
    { key: 'professional', label: 'Profesional', icon: 'content-cut' },
    { key: 'seller', label: 'Vendedor', icon: 'storefront' },
  ];

  return (
    <View style={[styles.roleSelectorCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
      <Text style={[styles.roleSelectorLabel, { color: colors.textSecondary }]}>
        SELECTOR DE MODO (MISMA CUENTA)
      </Text>
      <View style={styles.roleTabsRow}>
        {modes.map((m) => {
          const isActive = activeMode === m.key;
          return (
            <TouchableOpacity
              key={m.key}
              style={[
                styles.roleTabBtn,
                { backgroundColor: colors.background, borderColor: colors.border },
                isActive && { backgroundColor: colors.primary, borderColor: colors.primary },
              ]}
              onPress={async () => {
                await switchMode(m.key);
              }}
              activeOpacity={0.8}
            >
              <MaterialIcons
                name={m.icon}
                size={16}
                color={isActive ? '#FFFFFF' : colors.textSecondary}
                style={{ marginRight: 4 }}
              />
              <Text style={[styles.roleTabText, { color: colors.textSecondary }, isActive && { color: '#FFFFFF', fontWeight: 'bold' }]}>
                {m.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
};

const AccountSettingsSection = () => {
  const router = useRouter();
  const { colors, isDark, toggleTheme } = useTheme();
  const { user, logout, deleteAccount } = useAuth();
  const { resetUserContext } = useRole();
  const [notifPermStatus, setNotifPermStatus] = useState<'granted' | 'denied' | 'undetermined'>('undetermined');
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [updatingNotifications, setUpdatingNotifications] = useState(false);

  useEffect(() => {
    let mounted = true;
    getSystemNotificationPermissionStatus()
      .then((status) => {
        if (!mounted) return;
        setNotifPermStatus(status);
        setNotificationsEnabled(status === 'granted');
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  const handleToggleNotifications = async (nextValue: boolean) => {
    if (updatingNotifications) return;
    const uid = auth.currentUser?.uid || user?.uid;

    if (!nextValue) {
      setNotificationsEnabled(false);
      await markNotificationPromptDismissed();
      if (uid) {
        await updateDoc(doc(db, 'users', uid), {
          notificationsEnabled: false,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
      return;
    }

    setUpdatingNotifications(true);
    try {
      const currentStatus = await getSystemNotificationPermissionStatus();
      if (currentStatus === 'denied') {
        setNotifPermStatus('denied');
        setNotificationsEnabled(false);
        const msg =
          Platform.OS === 'web'
            ? 'Las notificaciones están bloqueadas en tu navegador. Habilitas desde el ícono de candado/ajustes de la barra de direcciones.'
            : 'Las notificaciones están bloqueadas en tu dispositivo. Podés activarlas desde Ajustes del sistema.';
        if (Platform.OS === 'web' && typeof window !== 'undefined') {
          window.alert(msg);
        } else {
          Alert.alert('Notificaciones bloqueadas', msg, [
            { text: 'Cancelar', style: 'cancel' },
            { text: 'Abrir Ajustes', onPress: () => Linking.openSettings().catch(() => {}) },
          ]);
        }
        return;
      }

      await requestSystemNotificationPermissionAndSaveToken(uid);
      const updatedStatus = await getSystemNotificationPermissionStatus();
      setNotifPermStatus(updatedStatus);
      const granted = updatedStatus === 'granted';
      setNotificationsEnabled(granted);

      if (uid && granted) {
        await updateDoc(doc(db, 'users', uid), {
          notificationsEnabled: true,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      } else if (!granted) {
        const msg =
          'No se activaron las notificaciones. Podés intentarlo de nuevo o habilitarlas desde la configuración de tu dispositivo.';
        if (Platform.OS === 'web' && typeof window !== 'undefined') {
          window.alert(msg);
        } else {
          Alert.alert('Notificaciones no activadas', msg);
        }
      }
    } finally {
      setUpdatingNotifications(false);
    }
  };

  const handleLogout = async () => {
    const executeLogout = async () => {
      try {
        await logout();
        resetUserContext();
        router.replace('/login' as any);
      } catch (error: any) {
        console.error('Error al cerrar sesión:', error);
        if (Platform.OS === 'web') {
          window.alert('No se pudo cerrar la sesión. Intenta nuevamente.');
        } else {
          Alert.alert('Error', 'No se pudo cerrar la sesión. Intenta nuevamente.');
        }
      }
    };

    if (Platform.OS === 'web') {
      if (window.confirm('¿Deseas cerrar tu sesión en Noon?')) {
        await executeLogout();
      }
    } else {
      Alert.alert(
        'Cerrar Sesión',
        '¿Deseas cerrar tu sesión en Noon?',
        [
          { text: 'Cancelar', style: 'cancel' },
          { text: 'Cerrar Sesión', style: 'destructive', onPress: executeLogout },
        ]
      );
    }
  };

  const handleDeleteAccount = async () => {
    const executeDeleteAccount = async () => {
      try {
        await deleteAccount();
        resetUserContext();
        if (Platform.OS === 'web') {
          window.alert('Tu cuenta ha sido eliminada con éxito.');
        } else {
          Alert.alert('Cuenta Eliminada', 'Tu cuenta ha sido eliminada con éxito.');
        }
        router.replace('/login' as any);
      } catch (error: any) {
        console.error('Error al eliminar la cuenta:', error);
        if (error?.code === 'auth/requires-recent-login') {
          if (Platform.OS === 'web') {
            window.alert('Por motivos de seguridad, debes volver a iniciar sesión antes de eliminar tu cuenta.');
            await logout();
            resetUserContext();
            router.replace('/login' as any);
          } else {
            Alert.alert(
              'Reautenticación Requerida',
              'Por motivos de seguridad, debes volver a iniciar sesión antes de eliminar tu cuenta.',
              [
                {
                  text: 'Iniciar Sesión',
                  onPress: async () => {
                    await logout();
                    resetUserContext();
                    router.replace('/login' as any);
                  },
                },
              ]
            );
          }
        } else {
          if (Platform.OS === 'web') {
            window.alert('No se pudo eliminar la cuenta. Por favor vuelve a intentarlo.');
          } else {
            Alert.alert('Error', 'No se pudo eliminar la cuenta. Por favor vuelve a intentarlo.');
          }
        }
      }
    };

    if (Platform.OS === 'web') {
      if (
        window.confirm(
          '⚠️ ¿Estás seguro de que deseas eliminar tu cuenta de Noon?\n\nEsta acción es irreversible y borrará tus reservas, datos personales y configuraciones.'
        )
      ) {
        await executeDeleteAccount();
      }
    } else {
      Alert.alert(
        '⚠️ Eliminar Cuenta',
        '¿Estás seguro de que deseas eliminar tu cuenta de Noon?\n\nEsta acción es irreversible y borrará tus reservas, datos personales y configuraciones.',
        [
          { text: 'Cancelar', style: 'cancel' },
          {
            text: 'Sí, Eliminar Cuenta',
            style: 'destructive',
            onPress: executeDeleteAccount,
          },
        ]
      );
    }
  };

  const handleTermsPress = () => {
    const termsText =
      'En Noon cuidamos tu privacidad e información personal. Tus transacciones están protegidas y encriptadas.\n\nPara consultar las políticas de uso completas, visita nuestro sitio web oficial.';
    if (Platform.OS === 'web') {
      window.alert(`Términos y Privacidad - Noon\n\n${termsText}`);
    } else {
      Alert.alert('Términos y Privacidad - Noon', termsText);
    }
  };

  return (
    <View style={[styles.settingsCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
      <Text style={[styles.settingsHeaderTitle, { color: colors.textPrimary }]}>
        ⚙️ Configuración & Cuenta
      </Text>

      {/* Control de Notificaciones (único punto para activar notificaciones luego) */}
      <View style={[styles.settingItemRow, { borderBottomColor: colors.border }]}>
        <View style={styles.settingItemLeft}>
          <MaterialIcons name="notifications-active" size={22} color={colors.primary} />
          <View style={{ marginLeft: 12, flex: 1 }}>
            <Text style={[styles.settingItemTitle, { color: colors.textPrimary }]}>
              Notificaciones Push
            </Text>
            <Text style={[styles.settingItemSub, { color: colors.textSecondary }]}>
              {notifPermStatus === 'granted' && notificationsEnabled
                ? 'Activadas • Turnos, compras y avisos'
                : notifPermStatus === 'denied'
                  ? 'Bloqueadas en ajustes del dispositivo'
                  : 'Activá avisos de turnos, compras y envíos'}
            </Text>
          </View>
        </View>
        <Switch
          value={notificationsEnabled}
          disabled={updatingNotifications}
          onValueChange={handleToggleNotifications}
          trackColor={{ false: '#E4E4E7', true: colors.primarySoft }}
          thumbColor={notificationsEnabled ? colors.primary : '#FFFFFF'}
        />
      </View>

      {/* Modo de Apariencia (Claro / Oscuro) */}
      <View style={[styles.settingItemRow, { borderBottomColor: colors.border }]}>
        <View style={styles.settingItemLeft}>
          <MaterialIcons name={isDark ? 'dark-mode' : 'light-mode'} size={22} color={colors.primary} />
          <View style={{ marginLeft: 12, flex: 1 }}>
            <Text style={[styles.settingItemTitle, { color: colors.textPrimary }]}>Modo de Apariencia</Text>
            <Text style={[styles.settingItemSub, { color: colors.textSecondary }]}>
              {isDark ? 'Modo Oscuro (Dark)' : 'Modo Claro (Light)'}
            </Text>
          </View>
        </View>
        <Switch
          value={isDark}
          onValueChange={toggleTheme}
          trackColor={{ false: '#E4E4E7', true: colors.primarySoft }}
          thumbColor={isDark ? colors.primary : '#FFFFFF'}
        />
      </View>

      {/* Términos y Condiciones (https://noonapp.com.ar/terminos) */}
      <TouchableOpacity
        style={[styles.settingItemRow, { borderBottomColor: colors.border }]}
        onPress={() => openExternalUrl(LEGAL_URLS.terms)}
      >
        <View style={styles.settingItemLeft}>
          <MaterialIcons name="gavel" size={22} color={colors.primary} />
          <View style={{ marginLeft: 12, flex: 1 }}>
            <Text style={[styles.settingItemTitle, { color: colors.textPrimary }]}>
              Términos y Condiciones
            </Text>
            <Text style={[styles.settingItemSub, { color: colors.textSecondary }]}>
              Condiciones de uso y 3 planes unificados (noonapp.com.ar/terminos)
            </Text>
          </View>
        </View>
        <MaterialIcons name="open-in-new" size={20} color={colors.textSecondary} />
      </TouchableOpacity>

      {/* Política de Privacidad (https://noonapp.com.ar/privacidad) */}
      <TouchableOpacity
        style={[styles.settingItemRow, { borderBottomColor: colors.border }]}
        onPress={() => openExternalUrl(LEGAL_URLS.privacy)}
      >
        <View style={styles.settingItemLeft}>
          <MaterialIcons name="privacy-tip" size={22} color={colors.primary} />
          <View style={{ marginLeft: 12, flex: 1 }}>
            <Text style={[styles.settingItemTitle, { color: colors.textPrimary }]}>
              Política de Privacidad
            </Text>
            <Text style={[styles.settingItemSub, { color: colors.textSecondary }]}>
              Ley 25.326 (AR) y LGPD (BR) • noonapp.com.ar/privacidad
            </Text>
          </View>
        </View>
        <MaterialIcons name="open-in-new" size={20} color={colors.textSecondary} />
      </TouchableOpacity>

      {/* Soporte Técnico y Ayuda (soporte@noonapp.com.ar) */}
      <TouchableOpacity
        style={[styles.settingItemRow, { borderBottomColor: colors.border }]}
        onPress={() => openOfficialMail(OFFICIAL_EMAILS.support, 'Soporte Noon')}
      >
        <View style={styles.settingItemLeft}>
          <MaterialIcons name="support-agent" size={22} color={colors.primary} />
          <View style={{ marginLeft: 12, flex: 1 }}>
            <Text style={[styles.settingItemTitle, { color: colors.textPrimary }]}>
              Soporte y Ayuda
            </Text>
            <Text style={[styles.settingItemSub, { color: colors.textSecondary }]}>
              Turnos, QR, pedidos y reembolsos: {OFFICIAL_EMAILS.support}
            </Text>
          </View>
        </View>
        <MaterialIcons name="mail-outline" size={20} color={colors.textSecondary} />
      </TouchableOpacity>

      {/* Asuntos Legales y Privacidad / LGPD (legales@noonapp.com.ar) */}
      <TouchableOpacity
        style={[styles.settingItemRow, { borderBottomColor: colors.border }]}
        onPress={() => openOfficialMail(OFFICIAL_EMAILS.legal, 'Privacidad y Datos Personales / LGPD')}
      >
        <View style={styles.settingItemLeft}>
          <MaterialIcons name="verified-user" size={22} color={colors.primary} />
          <View style={{ marginLeft: 12, flex: 1 }}>
            <Text style={[styles.settingItemTitle, { color: colors.textPrimary }]}>
              Legales y Privacidad (LGPD)
            </Text>
            <Text style={[styles.settingItemSub, { color: colors.textSecondary }]}>
              Datos personales y solicitudes LGPD: {OFFICIAL_EMAILS.legal}
            </Text>
          </View>
        </View>
        <MaterialIcons name="mail-outline" size={20} color={colors.textSecondary} />
      </TouchableOpacity>

      {/* Portal Web de Eliminación de Cuenta (https://noonapp.com.ar/eliminar-cuenta) */}
      <TouchableOpacity
        style={[styles.settingItemRow, { borderBottomColor: colors.border }]}
        onPress={() => openExternalUrl(LEGAL_URLS.deleteAccount)}
      >
        <View style={styles.settingItemLeft}>
          <MaterialIcons name="no-accounts" size={22} color="#DC2626" />
          <View style={{ marginLeft: 12, flex: 1 }}>
            <Text style={[styles.settingItemTitle, { color: colors.textPrimary }]}>
              Solicitud Web de Eliminación de Cuenta
            </Text>
            <Text style={[styles.settingItemSub, { color: colors.textSecondary }]}>
              noonapp.com.ar/eliminar-cuenta
            </Text>
          </View>
        </View>
        <MaterialIcons name="open-in-new" size={20} color={colors.textSecondary} />
      </TouchableOpacity>

      {/* Botón Cerrar Sesión */}
      <TouchableOpacity style={[styles.actionBtnOutline, { borderColor: colors.border, marginTop: 14 }]} onPress={handleLogout}>
        <MaterialIcons name="logout" size={20} color={colors.textPrimary} style={{ marginRight: 8 }} />
        <Text style={[styles.actionBtnOutlineText, { color: colors.textPrimary }]}>Cerrar Sesión</Text>
      </TouchableOpacity>

      {/* Botón Eliminar Cuenta (Peligro / Destructivo) */}
      <TouchableOpacity
        style={[styles.deleteAccountBtn, { backgroundColor: '#FEE2E2', borderColor: '#EF4444' }]}
        onPress={handleDeleteAccount}
      >
        <MaterialIcons name="delete-forever" size={20} color="#DC2626" style={{ marginRight: 8 }} />
        <Text style={styles.deleteAccountBtnText}>Eliminar Cuenta</Text>
      </TouchableOpacity>
    </View>
  );
};

const ConsumerProfile = () => {
  const router = useRouter();
  const { bookings } = useBooking();
  const { colors } = useTheme();
  const { profileImage, setProfileImage, setRole, activateSellerMode } = useRole();
  const { user, userData } = useAuth();

  const searchParams = useLocalSearchParams<{
    payment_status?: string;
    status?: string;
    collection_status?: string;
    bookingId?: string;
    section?: string;
  }>();

  const clientScrollRef = React.useRef<any>(null);
  const [refundsSectionY, setRefundsSectionY] = useState<number>(0);
  const [clientRefunds, setClientRefunds] = useState<any[]>([]);
  const [loadingClientRefunds, setLoadingClientRefunds] = useState(true);

  React.useEffect(() => {
    const uid = auth.currentUser?.uid || user?.uid;
    if (!uid) {
      setClientRefunds([]);
      setLoadingClientRefunds(false);
      return;
    }

    let refundsById: Record<string, any> = {};
    let refundedOrdersById: Record<string, any> = {};

    const toTimestampMs = (ts: any): number => {
      if (!ts) return 0;
      if (typeof ts?.toMillis === 'function') return ts.toMillis();
      if (typeof ts?.seconds === 'number') return ts.seconds * 1000;
      if (typeof ts === 'number') return ts;
      const parsed = Date.parse(String(ts));
      return Number.isNaN(parsed) ? 0 : parsed;
    };

    const mergeAndSortRefunds = () => {
      const mergedByKey: Record<string, any> = {};

      Object.values(refundedOrdersById).forEach((ord: any) => {
        const key = ord.orderId || ord.id;
        mergedByKey[key] = ord;
      });
      // Los documentos dedicados de `refunds` tienen prioridad sobre el fallback de `orders`
      Object.values(refundsById).forEach((refItem: any) => {
        const key = refItem.orderId || refItem.id;
        mergedByKey[key] = refItem;
      });

      const list = Object.values(mergedByKey).sort(
        (a: any, b: any) => (b.createdAtMs || 0) - (a.createdAtMs || 0)
      );
      setClientRefunds(list);
      setLoadingClientRefunds(false);
    };

    const unsubRefunds = safeOnSnapshot(
      query(collection(db, 'refunds'), where('clientId', '==', uid)),
      (snap) => {
        const nextMap: Record<string, any> = {};
        snap.docs.forEach((docSnap: any) => {
          const d = docSnap.data() || {};
          const itemsArr = Array.isArray(d.items) ? d.items : [];
          const fallbackTitle =
            itemsArr.length > 0
              ? itemsArr
                  .map(
                    (it: any) =>
                      `${Math.max(1, Number(it?.quantity) || 1)}x ${it?.title || it?.name || 'Producto'}`
                  )
                  .join(', ')
              : 'Compra Noon Market';
          const orderId = String(d.orderId || d.referenceId || docSnap.id).trim();
          nextMap[docSnap.id] = {
            id: docSnap.id,
            orderId,
            orderShortId: String(d.orderShortId || orderId.slice(0, 6)).toUpperCase(),
            productTitle: String(d.productTitle || d.itemTitle || fallbackTitle).trim(),
            storeName: formatPublicUserName(
              d.storeName || d.sellerName,
              'Tienda Noon Market'
            ),
            amount: Math.max(
              0,
              Math.round(Number(d.amount || d.totalAmount || d.refundedAmount || 0))
            ),
            status: String(d.status || d.mpRefundStatus || 'APPROVED').toUpperCase(),
            mpRefundId: String(d.mpRefundId || d.refundId || '').trim(),
            mpPaymentId: String(d.mpPaymentId || d.paymentId || '').trim(),
            reason: String(d.reason || d.refundReason || '').trim(),
            createdAtMs: toTimestampMs(d.createdAt || d.updatedAt),
          };
        });
        refundsById = nextMap;
        mergeAndSortRefunds();
      },
      'ClientProfile:refunds',
      (err) => {
        console.warn('[ClientProfile:refunds] Error en listener:', err);
        setLoadingClientRefunds(false);
      }
    );

    const unsubOrders = safeOnSnapshot(
      query(collection(db, 'orders'), where('buyerId', '==', uid)),
      (snap) => {
        const nextMap: Record<string, any> = {};
        snap.docs.forEach((docSnap: any) => {
          const d = docSnap.data() || {};
          if (String(d.status || '').toUpperCase() !== 'REFUNDED') return;
          const itemsArr = Array.isArray(d.items) ? d.items : [];
          const productSummary =
            itemsArr.length > 0
              ? itemsArr
                  .map(
                    (it: any) =>
                      `${Math.max(1, Number(it?.quantity) || 1)}x ${it?.title || it?.name || 'Producto'}`
                  )
                  .join(', ')
              : String(d.itemTitle || 'Compra Noon Market').trim();
          nextMap[docSnap.id] = {
            id: `order_refund_${docSnap.id}`,
            orderId: docSnap.id,
            orderShortId: docSnap.id.slice(0, 6).toUpperCase(),
            productTitle: productSummary,
            storeName: formatPublicUserName(
              d.storeName || d.sellerName,
              'Tienda Noon Market'
            ),
            amount: Math.max(
              0,
              Math.round(Number(d.refundedAmount || d.totalAmount || 0))
            ),
            status: String(d.mpRefundStatus || 'APPROVED').toUpperCase(),
            mpRefundId: String(d.refundId || '').trim(),
            mpPaymentId: String(d.mpPaymentId || d.paymentId || '').trim(),
            reason: String(d.refundReason || '').trim(),
            createdAtMs: toTimestampMs(d.refundedAt || d.updatedAt || d.createdAt),
          };
        });
        refundedOrdersById = nextMap;
        mergeAndSortRefunds();
      },
      'ClientProfile:refundedOrders'
    );

    return () => {
      unsubRefunds();
      unsubOrders();
    };
  }, [user?.uid]);

  React.useEffect(() => {
    if (searchParams.section === 'refunds' && refundsSectionY > 0 && clientScrollRef.current) {
      setTimeout(() => {
        clientScrollRef.current?.scrollTo({
          y: Math.max(0, refundsSectionY - 16),
          animated: true,
        });
      }, 150);
    }
  }, [searchParams.section, refundsSectionY]);

  const formatRefundDateLabel = (ms: number): string => {
    if (!ms) return 'Reciente';
    const d = new Date(ms);
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${dd}/${mm}/${yyyy} • ${hh}:${min} hs`;
  };

  React.useEffect(() => {
    const paymentStatus =
      searchParams.payment_status || searchParams.status || searchParams.collection_status;
    if (paymentStatus === 'success' || paymentStatus === 'approved') {
      Alert.alert(
        '🎉 ¡Seña Abonada con Éxito!',
        'Mercado Pago confirmó tu pago de seña. Tu reserva se encuentra confirmada y podés ver tu código QR a continuación.'
      );
    }
  }, [searchParams.payment_status, searchParams.status, searchParams.collection_status]);

  const displayName =
    userData?.name?.trim() ||
    userData?.fullName?.trim() ||
    auth.currentUser?.displayName?.trim() ||
    user?.displayName?.trim() ||
    (user?.email || auth.currentUser?.email || '').split('@')[0] ||
    'Usuario';
  const displayEmail = user?.email || auth.currentUser?.email || userData?.email || '';

  const activeBooking = bookings.find((b) => isBookingQrEligible(b)) || null;

  // Estado Modal CBU/CVU de Reembolso / Pagos para Cliente
  const [isCbuModalVisible, setCbuModalVisible] = useState(false);
  const [cbuAlias, setCbuAlias] = useState(userData?.cbuAlias || '');
  const [holderName, setHolderName] = useState(displayName);
  const [bankName, setBankName] = useState(userData?.bankName || 'Mercado Pago');

  // Estado Modal Beneficios VIP
  const [isVipModalVisible, setVipModalVisible] = useState(false);

  const pickProfileImage = async () => {
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          'Permiso Requerido',
          'Concede permisos de acceso a la galería para cambiar tu foto de perfil.'
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        setProfileImage(result.assets[0].uri);
        Alert.alert('✨ ¡Foto Actualizada!', 'Tu foto de perfil se ha actualizado en tiempo real.');
      }
    } catch (err) {
      Alert.alert('Error', 'No se pudo seleccionar la imagen de perfil.');
    }
  };

  const handleSaveCbu = async () => {
    if (!cbuAlias.trim()) {
      Alert.alert('Campo Requerido', 'Por favor ingresa tu CBU, CVU o Alias.');
      return;
    }
    try {
      const uid = auth.currentUser?.uid || user?.uid;
      if (uid) {
        await setDoc(
          doc(db, 'users', uid),
          {
            cbuAlias: cbuAlias.trim(),
            mpAliasOrCvu: cbuAlias.trim(),
            holderName: holderName.trim(),
            bankName: bankName.trim(),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }
    } catch (e) {
      console.warn('Error al guardar CBU en Firestore:', e);
    }
    setCbuModalVisible(false);
    Alert.alert('✨ ¡Datos Guardados!', 'Tu Cuenta AFIP y MP fue registrada correctamente.');
  };

  const handleWhatsAppPress = (professionalName: string, serviceName: string, phone?: string) => {
    openWhatsAppContact({
      phone,
      professionalName,
      serviceTitle: serviceName,
    });
  };

  return (
    <ScrollView
      ref={clientScrollRef}
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={{ paddingBottom: 100 }}
      showsVerticalScrollIndicator={false}
    >
      <GlobalHeader title="Mi Perfil" />

      <RoleSelectorBar />

      <View style={[styles.headerCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
        <View style={styles.avatarRow}>
          <TouchableOpacity
            style={[styles.avatarPlaceholder, { borderColor: colors.primary }]}
            onPress={pickProfileImage}
            activeOpacity={0.8}
          >
            <Image
              source={{ uri: profileImage }}
              style={styles.avatarImg}
            />
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.editButton, { backgroundColor: colors.primary, borderColor: colors.cardBackground }]}
            onPress={pickProfileImage}
          >
            <MaterialIcons name="photo-camera" size={14} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
        <Text style={[styles.userName, { color: colors.textPrimary }]}>{displayName}</Text>
        <Text style={[styles.userEmail, { color: colors.textSecondary }]}>{displayEmail}</Text>

        <TouchableOpacity
          style={[
            styles.editFiscalBtnSmall,
            { backgroundColor: colors.primarySoft, borderColor: colors.primary, borderWidth: 1, marginTop: 10, paddingVertical: 6, paddingHorizontal: 14, borderRadius: 20 },
          ]}
          onPress={() => router.push('/edit-profile' as any)}
          activeOpacity={0.8}
        >
          <MaterialIcons name="edit" size={14} color={colors.primary} style={{ marginRight: 5 }} />
          <Text style={[styles.editFiscalBtnSmallText, { color: colors.primary, fontWeight: 'bold' }]}>
            Editar Perfil / Mis Datos
          </Text>
        </TouchableOpacity>

        <View style={[styles.statsContainer, { borderTopColor: colors.divider }]}>
          <View style={styles.statBox}>
            <Text style={[styles.statNumber, { color: colors.primary }]}>1.250</Text>
            <Text style={[styles.statLabel, { color: colors.textSecondary }]}>Noon Points</Text>
          </View>
          <View style={[styles.statDivider, { backgroundColor: colors.border }]} />
          <View style={styles.statBox}>
            <Text style={[styles.statNumber, { color: colors.primary }]}>{bookings.length}</Text>
            <Text style={[styles.statLabel, { color: colors.textSecondary }]}>Turnos</Text>
          </View>
        </View>
      </View>

      {/* Banner para publicar servicios de estética / cambiar a Perfil Profesional y Activar Modo Proveedor */}
      <View style={{ paddingHorizontal: 16, marginTop: 16, gap: 10 }}>
        <TouchableOpacity
          style={[styles.proBannerCard, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}
          onPress={() => {
            setRole('Profesional');
            router.push('/add-service');
          }}
          activeOpacity={0.85}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={[styles.proBannerIconBox, { backgroundColor: colors.primary }]}>
              <MaterialIcons name="add-circle" size={24} color="#FFFFFF" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.proBannerTitle, { color: colors.primary }]}>¿Sos Profesional de la Belleza?</Text>
              <Text style={[styles.proBannerSub, { color: colors.textSecondary }]}>
                Crea tus servicios con seña congelada y aparecé en el Feed principal de Noon.
              </Text>
            </View>
            <MaterialIcons name="chevron-right" size={24} color={colors.primary} />
          </View>
        </TouchableOpacity>

        {/* Tarjeta para Activar o Cambiar a Modo Vendedor desde Perfil Cliente */}
        <TouchableOpacity
          style={[styles.proBannerCard, { backgroundColor: colors.successSoft, borderColor: colors.success }]}
          onPress={async () => {
            await activateSellerMode();
            router.replace('/(tabs)' as any);
          }}
          activeOpacity={0.85}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={[styles.proBannerIconBox, { backgroundColor: colors.success }]}>
              <MaterialIcons name="storefront" size={24} color="#FFFFFF" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.proBannerTitle, { color: colors.success }]}>
                {userData?.isSeller ? 'Cambiar a Modo Vendedor' : 'Activar Modo Vendedor / Vender en Noon Market'}
              </Text>
              <Text style={[styles.proBannerSub, { color: colors.textSecondary }]}>
                {userData?.isSeller
                  ? 'Accede a Mi Tienda y Panel Vendedor para gestionar tus productos.'
                  : 'Habilita tu tienda para publicar insumos y vender en Noon Market con tu cuenta.'}
              </Text>
            </View>
            <MaterialIcons name="chevron-right" size={24} color={colors.success} />
          </View>
        </TouchableOpacity>
      </View>

      {/* Cuenta de Reembolso del Cliente */}
      <View style={{ paddingHorizontal: 16, marginTop: 16, gap: 10 }}>
        <TouchableOpacity
          style={[styles.cbuRow, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}
          onPress={() => setCbuModalVisible(true)}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, flexShrink: 1, marginRight: 8 }}>
            <MaterialIcons name="account-balance" size={22} color={colors.primary} style={{ flexShrink: 0 }} />
            <View style={{ marginLeft: 12, flex: 1, flexShrink: 1 }}>
              <Text style={[styles.themeRowTitle, { color: colors.textPrimary, flexShrink: 1 }]}>
                Cuenta AFIP y MP
              </Text>
              <Text style={[styles.themeRowSub, { color: colors.textSecondary, flexShrink: 1 }]}>
                {cbuAlias ? 'Datos de devolución configurados' : 'Configurá tus datos para devoluciones'}
              </Text>
            </View>
          </View>
          <MaterialIcons name="chevron-right" size={24} color={colors.textSecondary} style={{ flexShrink: 0 }} />
        </TouchableOpacity>
      </View>

      {/* Código QR Interactivo de Reserva (Solo si hay reserva confirmada con pago aprobado y QR generado por webhook) */}
      {activeBooking && isBookingQrEligible(activeBooking) ? (
        <View style={[styles.qrCodeContainer, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
          <View style={styles.qrHeaderRow}>
            <MaterialIcons name="qr-code" size={24} color={colors.primary} />
            <Text style={[styles.qrCodeTitle, { color: colors.textPrimary }]}>Tu Código QR de Reserva</Text>
          </View>

          <Text style={[styles.qrBookingInfo, { color: colors.textSecondary }]}>
            Servicio: <Text style={{ color: colors.textPrimary, fontWeight: 'bold' }}>{activeBooking.serviceName}</Text>
          </Text>
          <Text style={[styles.qrBookingId, { color: colors.primary }]}>
            {formatBookingDateTime(
              activeBooking.date,
              activeBooking.time,
              activeBooking.appointmentDate,
              activeBooking.createdAt
            )}{' '}
            • Ref: #{String(activeBooking.id || '').slice(-4).toUpperCase()}
          </Text>

          <View style={styles.qrCodeBox}>
            <QRCode
              value={String(activeBooking.qrCodeId || activeBooking.qrToken)}
              size={160}
              color="#18181B"
              backgroundColor="#FFFFFF"
            />
          </View>

          <View style={[styles.qrNotice, { backgroundColor: colors.successSoft, borderColor: colors.success }]}>
            <MaterialIcons name="verified-user" size={20} color={colors.success} style={{ marginRight: 8 }} />
            <Text style={[styles.qrCodeSub, { color: colors.success }]}>
              Mostrale este código QR a la profesional al terminar. Al escanearlo, se validará tu asistencia y el cumplimiento del servicio.
            </Text>
          </View>
        </View>
      ) : null}

      {/* Accesos Directos Compactos a Mis Turnos y Mis Compras */}
      <View style={{ paddingHorizontal: 16, marginTop: 16, gap: 10 }}>
        <TouchableOpacity
          style={[styles.cbuRow, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}
          onPress={() => router.push('/(tabs)/bookings' as any)}
          activeOpacity={0.85}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
            <MaterialIcons name="event-available" size={22} color={colors.primary} />
            <View style={{ marginLeft: 12, flex: 1 }}>
              <Text style={[styles.themeRowTitle, { color: colors.textPrimary }]}>
                Mis Turnos Reservados
              </Text>
              <Text style={[styles.themeRowSub, { color: colors.textSecondary }]}>
                Consultá tus próximas reservas, códigos QR y calificación de servicios
              </Text>
            </View>
          </View>
          <MaterialIcons name="chevron-right" size={24} color={colors.textSecondary} />
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.cbuRow, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}
          onPress={() =>
            router.push({
              pathname: '/(tabs)/market',
              params: { openPurchases: '1' },
            } as any)
          }
          activeOpacity={0.85}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
            <MaterialIcons name="shopping-bag" size={22} color={colors.primary} />
            <View style={{ marginLeft: 12, flex: 1 }}>
              <Text style={[styles.themeRowTitle, { color: colors.textPrimary }]}>
                Mis Compras en Noon Market
              </Text>
              <Text style={[styles.themeRowSub, { color: colors.textSecondary }]}>
                Seguimiento de órdenes, contacto por WhatsApp y calificación de tiendas
              </Text>
            </View>
          </View>
          <MaterialIcons name="chevron-right" size={24} color={colors.textSecondary} />
        </TouchableOpacity>
      </View>

      {/* SECCIÓN EN TIEMPO REAL: MIS REEMBOLSOS Y DEVOLUCIONES (NOON MARKET / MERCADO PAGO) */}
      <View
        onLayout={(e) => setRefundsSectionY(e.nativeEvent.layout.y)}
        style={{ paddingHorizontal: 16, marginTop: 16 }}
      >
        <View
          style={{
            borderRadius: 16,
            borderWidth: 1,
            padding: 16,
            backgroundColor: colors.cardBackground,
            borderColor: clientRefunds.length > 0 ? '#86EFAC' : colors.border,
          }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 8,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, marginRight: 8, gap: 8 }}>
              <MaterialIcons name="currency-exchange" size={22} color="#15803D" />
              <Text
                style={{ fontSize: 16, fontWeight: '800', color: colors.textPrimary, flex: 1 }}
                numberOfLines={2}
              >
                Mis Reembolsos
              </Text>
            </View>
            <View
              style={{
                backgroundColor: '#DCFCE7',
                borderColor: '#86EFAC',
                borderWidth: 1,
                paddingHorizontal: 9,
                paddingVertical: 4,
                borderRadius: 999,
                flexShrink: 0,
              }}
            >
              <Text style={{ fontSize: 10, fontWeight: '800', color: '#15803D' }}>
                {clientRefunds.length > 0 ? `${clientRefunds.length} acreditado${clientRefunds.length === 1 ? '' : 's'}` : 'Tiempo Real'}
              </Text>
            </View>
          </View>

          <Text style={{ fontSize: 12, color: colors.textSecondary, marginBottom: 12, lineHeight: 17 }}>
            Las cancelaciones de Noon Market devuelven el 100% de tu pago sincronizado con Mercado Pago.
          </Text>

          {loadingClientRefunds ? (
            <View style={{ paddingVertical: 16, alignItems: 'center' }}>
              <ActivityIndicator size="small" color="#15803D" />
              <Text style={{ fontSize: 12, color: colors.textSecondary, marginTop: 6 }}>
                Sincronizando tus reembolsos...
              </Text>
            </View>
          ) : clientRefunds.length === 0 ? (
            <View
              style={{
                padding: 14,
                borderRadius: 12,
                backgroundColor: colors.background,
                borderWidth: 1,
                borderColor: colors.border,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <MaterialIcons name="verified-user" size={22} color={colors.textSecondary} />
              <Text style={{ fontSize: 12, color: colors.textSecondary, flex: 1, lineHeight: 17 }}>
                No tenés devoluciones registradas. Si alguna compra se cancela, verás aquí el comprobante de Mercado Pago al instante.
              </Text>
            </View>
          ) : (
            <View style={{ gap: 10 }}>
              {clientRefunds.map((refItem) => {
                const isApproved =
                  refItem.status === 'APPROVED' ||
                  refItem.status === 'ACCREDITED' ||
                  refItem.status === 'COMPLETED';
                const mpOpCode = refItem.mpRefundId || refItem.mpPaymentId || refItem.orderShortId;
                return (
                  <View
                    key={refItem.id}
                    style={{
                      padding: 12,
                      borderRadius: 12,
                      backgroundColor: colors.background,
                      borderWidth: 1,
                      borderColor: '#BBF7D0',
                      gap: 6,
                    }}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                        gap: 8,
                      }}
                    >
                      <View style={{ flex: 1 }}>
                        <Text
                          style={{ fontSize: 13, fontWeight: '800', color: colors.textPrimary }}
                          numberOfLines={2}
                        >
                          {refItem.productTitle}
                        </Text>
                        <Text style={{ fontSize: 11, color: colors.textSecondary, marginTop: 2 }}>
                          Orden #{refItem.orderShortId} • {refItem.storeName}
                        </Text>
                        <Text style={{ fontSize: 11, color: colors.textSecondary, marginTop: 1 }}>
                          {formatRefundDateLabel(refItem.createdAtMs)}
                        </Text>
                      </View>

                      <View style={{ alignItems: 'flex-end', flexShrink: 0 }}>
                        <Text style={{ fontSize: 16, fontWeight: '900', color: '#15803D' }}>
                          +${Number(refItem.amount || 0).toLocaleString('es-AR')}
                        </Text>
                        <Text style={{ fontSize: 10, fontWeight: '700', color: '#166534' }}>
                          100% devuelto
                        </Text>
                      </View>
                    </View>

                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                        gap: 6,
                        paddingVertical: 6,
                        paddingHorizontal: 10,
                        borderRadius: 8,
                        backgroundColor: isApproved ? '#DCFCE7' : '#FEF3C7',
                        borderWidth: 1,
                        borderColor: isApproved ? '#86EFAC' : '#FDE68A',
                      }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 1 }}>
                        <MaterialIcons
                          name={isApproved ? 'verified' : 'schedule'}
                          size={15}
                          color={isApproved ? '#15803D' : '#B45309'}
                        />
                        <Text
                          style={{
                            fontSize: 11,
                            fontWeight: '800',
                            color: isApproved ? '#15803D' : '#B45309',
                          }}
                        >
                          {isApproved ? 'Acreditado en Mercado Pago' : 'En proceso en Mercado Pago'}
                        </Text>
                      </View>
                      <Text style={{ fontSize: 10, fontWeight: '700', color: colors.textSecondary }}>
                        Comprobante MP: {formatShortReceiptCode(mpOpCode, refItem.orderShortId)}
                      </Text>
                    </View>

                    {refItem.reason ? (
                      <Text style={{ fontSize: 11, color: colors.textSecondary }}>
                        Motivo: {refItem.reason}
                      </Text>
                    ) : null}
                  </View>
                );
              })}
            </View>
          )}
        </View>
      </View>

      {/* Modal Beneficios VIP */}
      <PremiumBenefitsModal
        visible={isVipModalVisible}
        onClose={() => setVipModalVisible(false)}
        onActivate={() => {
          setVipModalVisible(false);
          Alert.alert('✨ ¡Bienvenida a Noon VIP!', 'Disfrutas de beneficios exclusivos y 0% comisiones.');
        }}
        roleName="Cliente"
      />

      {/* MODAL CBU/CVU PARA CLIENTE */}
      <Modal visible={isCbuModalVisible} transparent={true} animationType="slide">
        <View style={[styles.modalBg, { backgroundColor: colors.overlay }]}>
          <View style={[styles.modalContent, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
            <View style={styles.modalTitleRow}>
              <MaterialIcons name="account-balance" size={24} color={colors.primary} />
              <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>Mi CBU / CVU de Reembolso</Text>
            </View>
            <Text style={[styles.modalSubTitle, { color: colors.textSecondary }]}>
              Guarda tu alias o CBU para recibir de forma inmediata eventuales devoluciones o reembolsos de seña.
            </Text>

            <View style={styles.inputGroupModal}>
              <Text style={[styles.modalInputLabel, { color: colors.textPrimary }]}>Nombre del Titular</Text>
              <TextInput
                style={[styles.modalInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                value={holderName}
                onChangeText={setHolderName}
                placeholder="Ej: María Cliente"
                placeholderTextColor={colors.textSecondary}
              />
            </View>

            <View style={styles.inputGroupModal}>
              <Text style={[styles.modalInputLabel, { color: colors.textPrimary }]}>Banco o Billetera Virtual</Text>
              <TextInput
                style={[styles.modalInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                value={bankName}
                onChangeText={setBankName}
                placeholder="Ej: Mercado Pago / Banco Naranja"
                placeholderTextColor={colors.textSecondary}
              />
            </View>

            <View style={styles.inputGroupModal}>
              <Text style={[styles.modalInputLabel, { color: colors.textPrimary }]}>CBU, CVU o Alias</Text>
              <TextInput
                style={[styles.modalInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                value={cbuAlias}
                onChangeText={setCbuAlias}
                placeholder="Ej: maria.cliente.mp"
                placeholderTextColor={colors.textSecondary}
                autoCapitalize="none"
              />
            </View>

            <TouchableOpacity style={[styles.confirmWithdrawBtn, { backgroundColor: colors.primary }]} onPress={handleSaveCbu}>
              <MaterialIcons name="check" size={20} color="#FFFFFF" style={{ marginRight: 6 }} />
              <Text style={styles.confirmWithdrawText}>Guardar Datos de Cobro</Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.modalCloseBtn} onPress={() => setCbuModalVisible(false)}>
              <Text style={[styles.modalCloseText, { color: colors.textSecondary }]}>Cancelar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <AccountSettingsSection />

      <View style={{ height: 40 }} />
    </ScrollView>
  );
};

const ProfessionalProfileView = () => {
  const router = useRouter();
  const { colors } = useTheme();
  const { isPro, setIsPro, profileImage, setProfileImage, salonAddress, setSalonAddress } = useRole();
  const { walletBalance } = useBooking();
  const { user, userData } = useAuth();

  const displayName =
    userData?.name?.trim() ||
    userData?.fullName?.trim() ||
    auth.currentUser?.displayName?.trim() ||
    user?.displayName?.trim() ||
    (user?.email || auth.currentUser?.email || '').split('@')[0] ||
    'Usuario';
  const displayEmail = user?.email || auth.currentUser?.email || userData?.email || '';

  // Estado para Modal de Configuración de Cuenta de Cobro Automático (CBU/CVU)
  const [isCbuModalVisible, setCbuModalVisible] = useState(false);
  const [cbuAlias, setCbuAlias] = useState(userData?.cbuAlias || '');
  const [holderName, setHolderName] = useState(displayName);
  const [bankName, setBankName] = useState(userData?.bankName || 'Mercado Pago');

  // Estado Modal Beneficios GlowPro
  const [isProModalVisible, setProModalVisible] = useState(false);

  // Estado Modal Dirección del Salón
  const [isAddressModalVisible, setAddressModalVisible] = useState(false);
  const [streetInput, setStreetInput] = useState(salonAddress.street);
  const [floorDeptInput, setFloorDeptInput] = useState(salonAddress.floorDept || '');
  const [neighborhoodInput, setNeighborhoodInput] = useState(
    (userData as any)?.neighborhood || (userData as any)?.salonAddress?.neighborhood || salonAddress.neighborhood
  );
  const [cityInput, setCityInput] = useState(
    (userData as any)?.city || (userData as any)?.salonAddress?.city || salonAddress.city
  );
  const [provinceInput, setProvinceInput] = useState(
    (userData as any)?.province || (userData as any)?.salonAddress?.province || salonAddress.province || ''
  );
  const [capturedGpsLoc, setCapturedGpsLoc] = useState<FirestoreGeoLocation | null>(() => {
    const exact = extractExactGpsCoordinates(userData);
    return exact ? { lat: exact.latitude, lng: exact.longitude } : null;
  });
  const [hideExactDept, setHideExactDept] = useState<boolean>(
    Boolean((userData as any)?.hideExactDept)
  );
  const [isCapturingGps, setIsCapturingGps] = useState(false);

  const handleCaptureSalonGps = async () => {
    try {
      setIsCapturingGps(true);
      const captured = await captureCurrentGpsLocationWithAddress();
      if (!captured) {
        Alert.alert(
          'Permiso de Ubicación',
          'No pudimos obtener tu ubicación GPS. Verificá que el GPS esté activado y otorgá permisos de ubicación a Noon.'
        );
        return;
      }
      setCapturedGpsLoc({ lat: captured.lat, lng: captured.lng });
      if (captured.street) setStreetInput(captured.street);
      if (captured.neighborhood) setNeighborhoodInput(captured.neighborhood);
      if (captured.city) setCityInput(captured.city);
      if (captured.province) setProvinceInput(captured.province);
      Alert.alert(
        '📍 Ubicación GPS Capturada',
        `Coordenadas detectadas (${captured.lat.toFixed(5)}, ${captured.lng.toFixed(5)}).\n${captured.addressText}\n\nTocá "Guardar Ubicación" para hacer visible tu estudio en búsquedas cercanas.`
      );
    } catch (e: any) {
      Alert.alert('Error GPS', e?.message || 'No se pudo obtener tu ubicación actual.');
    } finally {
      setIsCapturingGps(false);
    }
  };

  // Estado Modal "Editar Perfil del Estudio / Salón" (salonName, bio, address, staff)
  const [isStudioModalVisible, setStudioModalVisible] = useState(false);
  const [salonName, setSalonName] = useState<string>(
    (userData as any)?.salonName || (userData as any)?.studioName || `Estudio ${displayName}`
  );
  const [salonBio, setSalonBio] = useState<string>(
    (userData as any)?.bio || (userData as any)?.salonDescription || ''
  );
  const [studioInstagram, setStudioInstagram] = useState<string>(
    normalizeInstagramHandle(
      (userData as any)?.instagramHandle || (userData as any)?.instagram || ''
    )
  );
  const [salonFullAddress, setSalonFullAddress] = useState<string>(
    (userData as any)?.address ||
      `${salonAddress.street}, ${salonAddress.neighborhood}, ${salonAddress.city}`
  );
  const [staffMembers, setStaffMembers] = useState<
    { id: string; name: string; specialty: string; role?: string; photoURL: string; avatar?: string }[]
  >(
    Array.isArray((userData as any)?.staff) && (userData as any).staff.length > 0
      ? (userData as any).staff.map((m: any) => ({
          id: m.id || `st_${Date.now()}`,
          name: m.name || 'Especialista',
          specialty: m.specialty || m.role || 'Especialista del Estudio',
          role: m.specialty || m.role || 'Especialista del Estudio',
          photoURL: m.photoURL ?? m.avatar ?? '',
          avatar: m.photoURL ?? m.avatar ?? '',
        }))
      : [
          {
            id: 'st_1',
            name: displayName,
            specialty: 'Manicurista & Directora',
            role: 'Manicurista & Directora',
            photoURL: profileImage || '',
            avatar: profileImage || '',
          },
        ]
  );
  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffRole, setNewStaffRole] = useState('');
  const [newStaffPhotoURL, setNewStaffPhotoURL] = useState('');
  const [uploadingStaffId, setUploadingStaffId] = useState<string | null>(null);
  const [isSubmittingStudio, setIsSubmittingStudio] = useState(false);
  const [isStaffPlanLimitModalVisible, setStaffPlanLimitModalVisible] = useState(false);

  const currentProPlanConfig = getProPlanConfig(
    userData?.proPlan,
    userData?.marketPlan
  );

  // Calcular Ingresos Online Acreditados + Balance de Billetera + Movimientos + Turnos Reservados del Profesional en tiempo real
  const [creditedOnlineIncomeArs, setCreditedOnlineIncomeArs] = useState<number>(0);
  const [sellerLiveBalanceArs, setSellerLiveBalanceArs] = useState<number>(0);
  const [sellerWalletMovements, setSellerWalletMovements] = useState<any[]>([]);
  const [proReservedBookings, setProReservedBookings] = useState<any[]>([]);
  const [proLateCancelledBookings, setProLateCancelledBookings] = useState<any[]>([]);
  const [loadingProBookings, setLoadingProBookings] = useState<boolean>(true);

  React.useEffect(() => {
    const uid = auth.currentUser?.uid || user?.uid;
    if (!uid) {
      setCreditedOnlineIncomeArs(0);
      setSellerLiveBalanceArs(0);
      setSellerWalletMovements([]);
      setProReservedBookings([]);
      setProLateCancelledBookings([]);
      setLoadingProBookings(false);
      return;
    }

    let bySellerMap: Record<string, any> = {};
    let byProMap: Record<string, any> = {};
    let byProIdMap: Record<string, any> = {};
    let byProviderMap: Record<string, any> = {};

    const recalculateIncome = () => {
      const mergedDocs = Object.values({
        ...byProviderMap,
        ...byProIdMap,
        ...byProMap,
        ...bySellerMap,
      });
      let totalNetCredited = 0;
      const upcomingList: any[] = [];
      const lateList: any[] = [];

      mergedDocs.forEach((b: any) => {
        const st = String(b?.status || '').toUpperCase().trim();
        if (isUpcomingBookingStatus(st)) {
          upcomingList.push(b);
        }
        if (st === 'CANCELLED_LATE') {
          lateList.push(b);
          const amounts = resolveBookingAmounts(b);
          totalNetCredited +=
            Number(b?.retainedDepositAmount ?? amounts.depositAmount ?? 0) || 0;
        } else if (
          st === 'PAID' ||
          st === 'COMPLETED' ||
          st === 'CONFIRMED' ||
          st === 'RESERVED' ||
          st === 'RESCHEDULED' ||
          st === 'TIME_SUGGESTED'
        ) {
          const amounts = resolveBookingAmounts(b);
          const onlineCharged = amounts.depositAmount;
          const serviceTotal = Math.max(onlineCharged, amounts.totalAmount);
          const bookingPlan =
            b?.proPlan || currentProPlanConfig.id || 'free';
          const fee =
            typeof b?.platformFee === 'number'
              ? Math.min(b.platformFee, Math.floor(onlineCharged * 0.9))
              : calculatePlatformFee({
                  type: 'booking',
                  plan: bookingPlan,
                  serviceTotalPrice: serviceTotal,
                  amountToCharge: onlineCharged,
                });
          const isFullCompleted =
            st === 'COMPLETED' || Boolean(b?.balanceCollected === true);
          const grossCounted = isFullCompleted ? serviceTotal : onlineCharged;
          totalNetCredited += Math.max(0, grossCounted - fee);
        }
      });

      upcomingList.sort(
        (a, b) => getBookingSortTimestampMs(a) - getBookingSortTimestampMs(b)
      );
      setProReservedBookings(upcomingList);
      setProLateCancelledBookings(lateList);
      setLoadingProBookings(false);
      setCreditedOnlineIncomeArs(Math.round(totalNetCredited));
    };

    const qSellerBookings = query(
      collection(db, 'bookings'),
      where('sellerId', '==', uid)
    );
    const qProBookings = query(
      collection(db, 'bookings'),
      where('professionalId', '==', uid)
    );
    const qProIdBookings = query(
      collection(db, 'bookings'),
      where('proId', '==', uid)
    );
    const qProviderBookings = query(
      collection(db, 'bookings'),
      where('providerId', '==', uid)
    );
    const qWalletMovs = query(
      collection(db, 'wallet_movements'),
      where('sellerId', '==', uid)
    );

    const unsubUserWallet = safeOnSnapshot(
      doc(db, 'users', uid),
      (snap: any) => {
        if (snap.exists()) {
          const d = snap.data() || {};
          setSellerLiveBalanceArs(
            Math.max(0, Number(d.balance ?? d.walletBalance ?? 0) || 0)
          );
        }
      },
      'ProfessionalProfile:userWallet'
    );

    const unsubWalletMovs = safeOnSnapshot(
      qWalletMovs,
      (snap: any) => {
        const list: any[] = [];
        snap.forEach((docSnap: any) => {
          const d = docSnap.data() || {};
          const createdMs =
            d.createdAt?.toMillis?.() ||
            (typeof d.createdAt?.seconds === 'number' ? d.createdAt.seconds * 1000 : 0);
          list.push({ id: docSnap.id, ...d, createdMs });
        });
        list.sort((a, b) => b.createdMs - a.createdMs);
        setSellerWalletMovements(list);
      },
      'ProfessionalProfile:walletMovements'
    );

    const unsubSeller = safeOnSnapshot(
      qSellerBookings,
      (snap: any) => {
        const next: Record<string, any> = {};
        snap.forEach((docSnap: any) => {
          next[docSnap.id] = { id: docSnap.id, ...docSnap.data() };
        });
        bySellerMap = next;
        recalculateIncome();
      },
      'ProfessionalProfile:creditedIncome:sellerId',
      () => setLoadingProBookings(false)
    );

    const unsubPro = safeOnSnapshot(
      qProBookings,
      (snap: any) => {
        const next: Record<string, any> = {};
        snap.forEach((docSnap: any) => {
          next[docSnap.id] = { id: docSnap.id, ...docSnap.data() };
        });
        byProMap = next;
        recalculateIncome();
      },
      'ProfessionalProfile:creditedIncome:professionalId',
      () => setLoadingProBookings(false)
    );

    const unsubProId = safeOnSnapshot(
      qProIdBookings,
      (snap: any) => {
        const next: Record<string, any> = {};
        snap.forEach((docSnap: any) => {
          next[docSnap.id] = { id: docSnap.id, ...docSnap.data() };
        });
        byProIdMap = next;
        recalculateIncome();
      },
      'ProfessionalProfile:creditedIncome:proId',
      () => setLoadingProBookings(false)
    );

    const unsubProvider = safeOnSnapshot(
      qProviderBookings,
      (snap: any) => {
        const next: Record<string, any> = {};
        snap.forEach((docSnap: any) => {
          next[docSnap.id] = { id: docSnap.id, ...docSnap.data() };
        });
        byProviderMap = next;
        recalculateIncome();
      },
      'ProfessionalProfile:creditedIncome:providerId',
      () => setLoadingProBookings(false)
    );

    return () => {
      unsubUserWallet();
      unsubWalletMovs();
      unsubSeller();
      unsubPro();
      unsubProId();
      unsubProvider();
    };
  }, [user?.uid, currentProPlanConfig.id]);

  React.useEffect(() => {
    if (userData) {
      if ((userData as any).salonName || (userData as any).studioName) {
        setSalonName((userData as any).salonName || (userData as any).studioName);
      }
      if ((userData as any).bio !== undefined || (userData as any).salonDescription !== undefined) {
        setSalonBio((userData as any).bio ?? (userData as any).salonDescription ?? '');
      }
      if ((userData as any).address) {
        setSalonFullAddress((userData as any).address);
      }
      if ((userData as any).instagramHandle !== undefined || (userData as any).instagram !== undefined) {
        setStudioInstagram(
          normalizeInstagramHandle(
            (userData as any).instagramHandle || (userData as any).instagram || ''
          )
        );
      }
      if ((userData as any).city || (userData as any).salonAddress?.city) {
        setCityInput((userData as any).city || (userData as any).salonAddress?.city);
      }
      if ((userData as any).province || (userData as any).salonAddress?.province) {
        setProvinceInput((userData as any).province || (userData as any).salonAddress?.province);
      }
      if ((userData as any).neighborhood || (userData as any).salonAddress?.neighborhood) {
        setNeighborhoodInput(
          (userData as any).neighborhood || (userData as any).salonAddress?.neighborhood
        );
      }
      if (Array.isArray((userData as any).staff) && (userData as any).staff.length > 0) {
        setStaffMembers(
          (userData as any).staff.map((m: any) => ({
            id: m.id || `st_${Date.now()}`,
            name: m.name || 'Especialista',
            specialty: m.specialty || m.role || 'Especialista del Estudio',
            role: m.specialty || m.role || 'Especialista del Estudio',
            photoURL: m.photoURL ?? m.avatar ?? '',
            avatar: m.photoURL ?? m.avatar ?? '',
          }))
        );
      }
    }
  }, [userData]);

  const uploadStaffImageToStorage = async (localUri: string, staffMemberId: string): Promise<string> => {
    try {
      const uid = auth.currentUser?.uid || user?.uid || 'pro_default';
      const response = await fetch(localUri);
      const blob = await response.blob();
      const storageRef = ref(storage, `staff/${uid}/${staffMemberId}.jpg`);
      await uploadBytes(storageRef, blob);
      const downloadURL = await getDownloadURL(storageRef);
      return downloadURL;
    } catch (err) {
      console.warn('Fallback a URI local al subir imagen de staff a Firebase Storage:', err);
      return localUri;
    }
  };

  const handlePickStaffPhoto = async (targetStaffId: string | 'NEW') => {
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          'Permiso Requerido',
          'Concede permisos de acceso a la galería para seleccionar la foto del especialista.'
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.7,
      });

      if (result.canceled || !result.assets || result.assets.length === 0) {
        return;
      }

      const localUri = result.assets[0].uri;
      const tempId = targetStaffId === 'NEW' ? `st_new_${Date.now()}` : targetStaffId;
      setUploadingStaffId(targetStaffId);

      const finalPhotoUrl = await uploadStaffImageToStorage(localUri, tempId);

      if (targetStaffId === 'NEW') {
        setNewStaffPhotoURL(finalPhotoUrl);
      } else {
        setStaffMembers((prev) =>
          prev.map((m) =>
            m.id === targetStaffId
              ? { ...m, photoURL: finalPhotoUrl, avatar: finalPhotoUrl }
              : m
          )
        );
      }
    } catch (err) {
      Alert.alert('Error', 'No se pudo cargar la foto del especialista.');
    } finally {
      setUploadingStaffId(null);
    }
  };

  const handleClearStaffPhoto = (targetStaffId: string | 'NEW') => {
    if (targetStaffId === 'NEW') {
      setNewStaffPhotoURL('');
    } else {
      setStaffMembers((prev) =>
        prev.map((m) =>
          m.id === targetStaffId ? { ...m, photoURL: '', avatar: '' } : m
        )
      );
    }
  };

  const handleUpdateStaffMemberField = (
    staffId: string,
    field: 'name' | 'specialty',
    value: string
  ) => {
    setStaffMembers((prev) =>
      prev.map((m) =>
        m.id === staffId
          ? {
              ...m,
              [field]: value,
              ...(field === 'specialty' ? { role: value } : {}),
            }
          : m
      )
    );
  };

  const handleAddStaffMember = () => {
    // Validar límite real de especialistas según el plan del profesional (free / pro = máx. 1; studio = hasta 10)
    if (currentProPlanConfig.maxStaff <= 1 && staffMembers.length >= 1) {
      setStaffPlanLimitModalVisible(true);
      return;
    }
    if (staffMembers.length >= currentProPlanConfig.maxStaff) {
      Alert.alert(
        'Límite de Equipo Alcanzado',
        `Tu plan ${currentProPlanConfig.name} permite hasta ${currentProPlanConfig.maxStaff} especialistas en el equipo.`
      );
      return;
    }
    if (!newStaffName.trim()) {
      Alert.alert('Nombre Requerido', 'Ingresa el nombre del especialista para sumarlo al equipo.');
      return;
    }
    const specText = newStaffRole.trim() || 'Especialista del Estudio';
    const member = {
      id: `st_${Date.now()}`,
      name: newStaffName.trim(),
      specialty: specText,
      role: specText,
      photoURL: newStaffPhotoURL || '',
      avatar: newStaffPhotoURL || '',
    };
    setStaffMembers((prev) => [...prev, member]);
    setNewStaffName('');
    setNewStaffRole('');
    setNewStaffPhotoURL('');
  };

  const handleRemoveStaffMember = (staffId: string) => {
    if (staffMembers.length <= 1) {
      Alert.alert('Equipo Mínimo', 'El estudio debe contar con al menos 1 especialista.');
      return;
    }
    setStaffMembers((prev) => prev.filter((m) => m.id !== staffId));
  };

  const handleSaveStudioProfile = async () => {
    if (!salonName.trim()) {
      if (Platform.OS === 'web') {
        window.alert('Por favor ingresa el Nombre del Estudio o Profesional.');
      } else {
        Alert.alert('Campo Requerido', 'Por favor ingresa el Nombre del Estudio o Profesional.');
      }
      return;
    }

    try {
      setIsSubmittingStudio(true);
      const uid = auth.currentUser?.uid || user?.uid;
      const cleanBio = salonBio.trim().slice(0, 300);
      const cleanAddress = salonFullAddress.trim();

      let resolvedStreet = salonAddress.street;
      let resolvedNeighborhood = neighborhoodInput.trim() || salonAddress.neighborhood;
      let resolvedCity = cityInput.trim() || salonAddress.city;
      let resolvedProvince =
        provinceInput.trim() || salonAddress.province || resolvedCity || 'Buenos Aires';

      if (cleanAddress) {
        const parts = cleanAddress.split(',').map((p) => p.trim()).filter(Boolean);
        resolvedStreet = parts[0] || resolvedStreet;
        if (parts.length >= 2) resolvedNeighborhood = parts[1];
        if (parts.length >= 3) resolvedCity = parts[2];
        if (parts.length >= 4) resolvedProvince = parts[3];
        setSalonAddress({
          street: resolvedStreet,
          neighborhood: resolvedNeighborhood,
          city: resolvedCity,
          province: resolvedProvince,
        });
      }

      if (uid) {
        const normalizedStaff = staffMembers.map((m) => ({
          id: m.id,
          name: (m.name || 'Especialista').trim(),
          specialty: (m.specialty || m.role || 'Especialista').trim(),
          role: (m.specialty || m.role || 'Especialista').trim(),
          photoURL: m.photoURL || '',
          avatar: m.photoURL || '',
        }));

        const leadMember = normalizedStaff[0];
        const leadName = leadMember?.name?.trim() || displayName;
        const leadPhoto = leadMember?.photoURL?.trim() || '';

        const cleanInstagram = normalizeInstagramHandle(studioInstagram);

        const firestorePayload: Record<string, any> = {
          salonName: salonName.trim(),
          studioName: salonName.trim(),
          businessName: salonName.trim(),
          bio: cleanBio,
          salonDescription: cleanBio,
          address: cleanAddress,
          city: resolvedCity,
          province: resolvedProvince,
          neighborhood: resolvedNeighborhood,
          instagramHandle: cleanInstagram,
          salonAddress: {
            street: resolvedStreet,
            floorDept: floorDeptInput.trim() || '',
            neighborhood: resolvedNeighborhood,
            city: resolvedCity,
            province: resolvedProvince,
          },
          staff: normalizedStaff,
          updatedAt: serverTimestamp(),
        };

        // Si se modificó el nombre o la foto del profesional principal (primer integrante), sincronizar con name / fullName / displayName
        if (leadName) {
          firestorePayload.name = leadName;
          firestorePayload.fullName = leadName;
        }
        if (leadPhoto) {
          firestorePayload.photoURL = leadPhoto;
          setProfileImage(leadPhoto);
        }

        await setDoc(doc(db, 'users', uid), firestorePayload, { merge: true });

        if (auth.currentUser && leadName) {
          await updateProfile(auth.currentUser, {
            displayName: leadName,
            ...(leadPhoto ? { photoURL: leadPhoto } : {}),
          }).catch(() => {});
        }
      }

      setStudioModalVisible(false);
      if (Platform.OS === 'web') {
        window.alert('✨ ¡Perfil del Estudio Actualizado! Los cambios ya están visibles en tu vidriera pública.');
      } else {
        Alert.alert(
          '✨ ¡Perfil del Estudio Actualizado!',
          'El nombre, la presentación ("Sobre mí / Nuestro Estudio"), la dirección y el equipo de especialistas fueron guardados en Firestore.'
        );
      }
    } catch (error: any) {
      console.error('Error al guardar perfil del estudio:', error);
      if (Platform.OS === 'web') {
        window.alert(error?.message || 'No se pudo guardar el perfil del estudio.');
      } else {
        Alert.alert('Error', error?.message || 'No se pudo guardar el perfil del estudio.');
      }
    } finally {
      setIsSubmittingStudio(false);
    }
  };

  const handleSaveAddress = async () => {
    if (!streetInput.trim() && !neighborhoodInput.trim() && !cityInput.trim() && !capturedGpsLoc) {
      Alert.alert(
        'Ubicación Incompleta',
        'Por favor completá la calle/barrio/ciudad o usá el botón "Usar mi ubicación actual (GPS)".'
      );
      return;
    }
    const cleanStreet = streetInput.trim();
    const cleanFloorDept = floorDeptInput.trim();
    const cleanNeighborhood = neighborhoodInput.trim();
    const cleanCity = cityInput.trim() || 'CABA';
    const resolvedProvince =
      provinceInput.trim() ||
      (cleanCity.toLowerCase().includes('caba') ? 'Buenos Aires' : cleanCity);

    const updatedAddressObj = {
      street: cleanStreet,
      floorDept: cleanFloorDept || undefined,
      neighborhood: cleanNeighborhood,
      city: cleanCity,
      province: resolvedProvince,
    };
    setSalonAddress(updatedAddressObj);
    try {
      const uid = auth.currentUser?.uid || user?.uid;
      if (uid) {
        const publicAddressText = [
          hideExactDept ? '' : cleanStreet,
          cleanNeighborhood,
          cleanCity,
          resolvedProvince && resolvedProvince !== cleanCity ? resolvedProvince : '',
        ]
          .filter(Boolean)
          .join(', ');
        const formattedAddress = `${cleanStreet}${cleanFloorDept ? ` (${cleanFloorDept})` : ''}, ${cleanNeighborhood}, ${cleanCity}${resolvedProvince && resolvedProvince !== cleanCity ? `, ${resolvedProvince}` : ''}`
          .replace(/^,\s*/, '')
          .trim();

        const locationPayload = capturedGpsLoc
          ? {
              location: { lat: capturedGpsLoc.lat, lng: capturedGpsLoc.lng },
              latitude: capturedGpsLoc.lat,
              longitude: capturedGpsLoc.lng,
            }
          : {};

        await setDoc(
          doc(db, 'users', uid),
          {
            ...locationPayload,
            addressText: publicAddressText || formattedAddress,
            isVisibleInExplore: true,
            hideExactDept,
            address: formattedAddress,
            city: cleanCity,
            province: resolvedProvince,
            neighborhood: cleanNeighborhood,
            salonAddress: {
              street: cleanStreet,
              floorDept: cleanFloorDept || '',
              neighborhood: cleanNeighborhood,
              city: cleanCity,
              province: resolvedProvince,
              ...(capturedGpsLoc ? { lat: capturedGpsLoc.lat, lng: capturedGpsLoc.lng } : {}),
            },
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );

        // Replicar ubicación GPS, addressText, privacidad y visibilidad a todos los servicios activos del profesional
        try {
          const servicesSnap = await getDocs(
            query(collection(db, 'services'), where('professionalId', '==', uid))
          );
          servicesSnap.forEach((sDoc) => {
            updateDoc(doc(db, 'services', sDoc.id), {
              ...locationPayload,
              addressText: publicAddressText || formattedAddress,
              isVisibleInExplore: true,
              hideExactDept,
              city: cleanCity,
              province: resolvedProvince,
              neighborhood: cleanNeighborhood,
              address: {
                street: cleanStreet,
                floorDept: cleanFloorDept || '',
                neighborhood: cleanNeighborhood,
                city: cleanCity,
                province: resolvedProvince,
                ...(capturedGpsLoc ? { lat: capturedGpsLoc.lat, lng: capturedGpsLoc.lng } : {}),
              },
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          });
        } catch {}
      }
    } catch (e) {
      console.warn('Error al guardar dirección del salón en Firestore:', e);
    }
    setAddressModalVisible(false);
    Alert.alert(
      '✨ ¡Ubicación Actualizada!',
      capturedGpsLoc
        ? 'Tu ubicación GPS exacta quedó guardada. Los clientes cercanos te verán automáticamente en Explorar según distancia real.'
        : 'Los clientes verán la ciudad, barrio y zona de tu salón en Explorar.'
    );
  };

  const pickProfileImage = async () => {
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          'Permiso Requerido',
          'Concede permisos de acceso a la galería para cambiar tu foto de perfil.'
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        setProfileImage(result.assets[0].uri);
        Alert.alert('✨ ¡Foto Actualizada!', 'Tu foto de perfil profesional se ha actualizado en tiempo real.');
      }
    } catch (err) {
      Alert.alert('Error', 'No se pudo seleccionar la imagen de perfil.');
    }
  };

  const handleSaveProCbu = async () => {
    if (!cbuAlias.trim()) {
      Alert.alert('CBU/CVU Requerido', 'Por favor ingresa tu CBU, CVU o Alias de cobro.');
      return;
    }

    try {
      if (user?.uid) {
        await setDoc(
          doc(db, 'users', user.uid),
          {
            cbuAlias: cbuAlias.trim(),
            holderName: holderName.trim(),
            bankName: bankName.trim(),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }
    } catch (e) {
      console.warn('Advertencia al guardar CBU profesional en Firestore:', e);
    }

    setCbuModalVisible(false);
    Alert.alert(
      '✨ ¡Cuenta Guardada!',
      'Datos de tu Cuenta AFIP y MP actualizados correctamente. Recordá escanear el código QR del cliente al finalizar el turno para validar la asistencia.',
      [{ text: 'Entendido' }]
    );
  };

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={{ paddingBottom: 100 }}
      showsVerticalScrollIndicator={false}
    >
      <GlobalHeader title="Perfil Profesional" />

      <RoleSelectorBar />

      <View style={[styles.headerCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
        <View style={styles.avatarRow}>
          <TouchableOpacity
            style={[styles.avatarPlaceholder, { borderColor: colors.primary }]}
            onPress={pickProfileImage}
            activeOpacity={0.8}
          >
            <Image
              source={{ uri: profileImage }}
              style={styles.avatarImg}
            />
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.editButton, { backgroundColor: colors.primary, borderColor: colors.cardBackground }]}
            onPress={pickProfileImage}
          >
            <MaterialIcons name="photo-camera" size={14} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
          <Text style={[styles.userName, { color: colors.textPrimary }]}>{displayName}</Text>
          {isPro && <MaterialIcons name="diamond" size={20} color={colors.primary} style={{ marginLeft: 6 }} />}
        </View>
        <Text style={[styles.userEmail, { color: colors.textSecondary }]}>{displayEmail}</Text>

        <TouchableOpacity
          style={[
            styles.editFiscalBtnSmall,
            { backgroundColor: colors.primarySoft, borderColor: colors.primary, borderWidth: 1, marginTop: 10, paddingVertical: 6, paddingHorizontal: 14, borderRadius: 20 },
          ]}
          onPress={() => router.push('/edit-profile' as any)}
          activeOpacity={0.8}
        >
          <MaterialIcons name="edit" size={14} color={colors.primary} style={{ marginRight: 5 }} />
          <Text style={[styles.editFiscalBtnSmallText, { color: colors.primary, fontWeight: 'bold' }]}>
            Editar Perfil / Mis Datos
          </Text>
        </TouchableOpacity>
      </View>

      {/* TARJETA MI PLAN ACTUAL (PROFESIONAL / ESTUDIO) */}
      <View style={{ paddingHorizontal: 16, marginTop: 16 }}>
        <View
          style={[
            styles.serviceCatalogCard,
            {
              backgroundColor: colors.cardBackground,
              borderColor:
                currentProPlanConfig.id === 'integral'
                  ? colors.primary
                  : currentProPlanConfig.id === 'pro'
                    ? '#009EE3'
                    : colors.border,
            },
          ]}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <MaterialIcons name="workspace-premium" size={22} color={colors.primary} />
              <Text style={[styles.serviceCatalogTitle, { color: colors.textPrimary }]}>
                Mi Plan Actual: {currentProPlanConfig.name}
              </Text>
            </View>
            <View
              style={{
                backgroundColor: colors.primarySoft,
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 8,
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: 'bold', color: colors.primary }}>
                {currentProPlanConfig.priceFormatted}
              </Text>
            </View>
          </View>

          <Text style={[styles.serviceCatalogSub, { color: colors.textSecondary, marginBottom: 12 }]}>
            Comisión Noon (Servicios y Market): {currentProPlanConfig.commissionLabel} • Servicios:{' '}
            {currentProPlanConfig.maxServices === null
              ? 'Ilimitados'
              : `Máx. ${currentProPlanConfig.maxServices}`}{' '}
            • Equipo:{' '}
            {currentProPlanConfig.maxStaff === 1
              ? '1 titular'
              : `Hasta ${currentProPlanConfig.maxStaff} especialistas`}
          </Text>

          <TouchableOpacity
            style={[
              styles.addServicePrimaryBtn,
              {
                backgroundColor: colors.primarySoft,
                borderColor: colors.primary,
                borderWidth: 1,
                paddingVertical: 11,
              },
            ]}
            onPress={() => router.push('/plans' as any)}
            activeOpacity={0.85}
          >
            <MaterialIcons name="stars" size={18} color={colors.primary} style={{ marginRight: 6 }} />
            <Text style={[styles.addServicePrimaryBtnText, { color: colors.primary }]}>
              Ver Planes y Beneficios
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* CARD DESTACADA: MIS SERVICIOS Y CATÁLOGO */}
      <View style={{ paddingHorizontal: 16, marginTop: 16 }}>
        <View style={[styles.serviceCatalogCard, { backgroundColor: colors.cardBackground, borderColor: colors.primary }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 }}>
            <View style={[styles.serviceIconBadge, { backgroundColor: colors.primarySoft }]}>
              <MaterialIcons name="auto-awesome" size={24} color={colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.serviceCatalogTitle, { color: colors.textPrimary }]}>
                Mis Servicios & Catálogo
              </Text>
              <Text style={[styles.serviceCatalogSub, { color: colors.textSecondary }]}>
                Publicá tus servicios con seña congelada para recibir turnos en el Feed principal
              </Text>
            </View>
          </View>

          <TouchableOpacity
            style={[styles.addServicePrimaryBtn, { backgroundColor: colors.primary }]}
            onPress={() => router.push('/add-service')}
            activeOpacity={0.85}
          >
            <MaterialIcons name="add-circle" size={22} color="#FFFFFF" style={{ marginRight: 8 }} />
            <Text style={styles.addServicePrimaryBtnText}>+ Crear Servicio con Seña Personalizada</Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={{ paddingHorizontal: 16, paddingTop: 16, gap: 12 }}>
        {/* TARJETA EXCLUSIVA PROFESIONAL: BILLETERA & SEÑAS ACREDITADAS EN TIEMPO REAL */}
        {(() => {
          const retainedFromBookings = proLateCancelledBookings.reduce((sum, bk) => {
            const amt =
              Number(bk?.retainedDepositAmount) ||
              resolveBookingAmounts(bk).depositAmount ||
              0;
            return sum + amt;
          }, 0);
          const movementsTotal = sellerWalletMovements.reduce(
            (sum, mv) => sum + (Number(mv?.amount) || 0),
            0
          );
          const effectiveWalletBalance = Math.max(
            creditedOnlineIncomeArs,
            sellerLiveBalanceArs,
            movementsTotal,
            retainedFromBookings
          );
          const displayMovements =
            sellerWalletMovements.length > 0
              ? sellerWalletMovements
              : proLateCancelledBookings.map((bk) => ({
                  id: `late_${bk.id}`,
                  amount:
                    Number(bk?.retainedDepositAmount) ||
                    resolveBookingAmounts(bk).depositAmount ||
                    0,
                  description:
                    'Seña retenida por cancelación fuera de término (<24hs)',
                  clientName: formatPublicUserName(bk.clientName, 'Cliente Noon'),
                  serviceTitle: cleanServiceTitle(
                    bk.serviceTitle || bk.serviceName,
                    'Servicio Noon'
                  ),
                  createdMs:
                    bk.cancelledAt?.toMillis?.() ||
                    (typeof bk.cancelledAt?.seconds === 'number'
                      ? bk.cancelledAt.seconds * 1000
                      : 0),
                }));

          return (
            <View
              style={[
                styles.walletBox,
                {
                  backgroundColor: colors.cardBackground,
                  borderColor: colors.success,
                  alignItems: 'stretch',
                },
              ]}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: 12,
                }}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    flex: 1,
                    marginRight: 8,
                  }}
                >
                  <MaterialIcons
                    name="account-balance-wallet"
                    size={22}
                    color={colors.success}
                    style={{ flexShrink: 0 }}
                  />
                  <Text
                    style={{
                      fontSize: 15,
                      fontWeight: 'bold',
                      color: colors.textPrimary,
                      flex: 1,
                    }}
                    numberOfLines={2}
                  >
                    Billetera & Señas Acreditadas
                  </Text>
                </View>
                <View
                  style={{
                    flexShrink: 0,
                    backgroundColor: colors.successSoft,
                    paddingHorizontal: 8,
                    paddingVertical: 4,
                    borderRadius: 8,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 10,
                      fontWeight: '800',
                      color: colors.success,
                    }}
                  >
                    Tiempo Real
                  </Text>
                </View>
              </View>

              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                  borderWidth: 1,
                  borderRadius: 12,
                  paddingVertical: 12,
                  paddingHorizontal: 8,
                  marginBottom: 12,
                }}
              >
                <View style={{ flex: 1, alignItems: 'center' }}>
                  <Text
                    style={{
                      fontSize: 11,
                      color: colors.textSecondary,
                      textAlign: 'center',
                      marginBottom: 2,
                    }}
                  >
                    Balance Disponible
                  </Text>
                  <Text
                    style={{
                      fontSize: 18,
                      fontWeight: 'bold',
                      color: colors.success,
                    }}
                  >
                    ${effectiveWalletBalance.toLocaleString('es-AR')}
                  </Text>
                </View>
                <View
                  style={{
                    width: 1,
                    height: 30,
                    backgroundColor: colors.border,
                  }}
                />
                <View style={{ flex: 1, alignItems: 'center' }}>
                  <Text
                    style={{
                      fontSize: 11,
                      color: colors.textSecondary,
                      textAlign: 'center',
                      marginBottom: 2,
                    }}
                  >
                    Señas Retenidas (&lt;24hs)
                  </Text>
                  <Text
                    style={{
                      fontSize: 16,
                      fontWeight: 'bold',
                      color: colors.primary,
                    }}
                  >
                    ${Math.max(retainedFromBookings, movementsTotal).toLocaleString('es-AR')}
                  </Text>
                </View>
              </View>

              <Text
                style={{
                  fontSize: 12,
                  fontWeight: 'bold',
                  color: colors.textPrimary,
                  marginBottom: 6,
                }}
              >
                Detalle de Movimientos ({displayMovements.length})
              </Text>

              {displayMovements.length === 0 ? (
                <Text
                  style={{
                    fontSize: 12,
                    color: colors.textSecondary,
                    lineHeight: 17,
                    marginBottom: 10,
                  }}
                >
                  Los pagos online, servicios completados por QR y señas retenidas por cancelación fuera de término (&lt;24hs) se acreditan aquí al instante.
                </Text>
              ) : (
                <View style={{ width: '100%', gap: 6, marginBottom: 12 }}>
                  {displayMovements.slice(0, 4).map((mv) => (
                    <View
                      key={mv.id}
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: 9,
                        borderRadius: 10,
                        backgroundColor: colors.background,
                        borderColor: colors.border,
                        borderWidth: 1,
                        gap: 8,
                      }}
                    >
                      <View style={{ flex: 1 }}>
                        <Text
                          style={{
                            fontSize: 11.5,
                            fontWeight: 'bold',
                            color: colors.textPrimary,
                          }}
                        >
                          {mv.description ||
                            'Seña retenida por cancelación fuera de término (<24hs)'}
                        </Text>
                        <Text style={{ fontSize: 10.5, color: colors.textSecondary, marginTop: 2 }}>
                          {mv.serviceTitle || 'Turno Noon'}
                          {mv.clientName ? ` • ${mv.clientName}` : ''}
                        </Text>
                      </View>
                      <Text
                        style={{
                          fontSize: 13,
                          fontWeight: '900',
                          color: colors.success,
                        }}
                      >
                        +${Number(mv.amount || 0).toLocaleString('es-AR')}
                      </Text>
                    </View>
                  ))}
                </View>
              )}

              <View style={styles.walletActionRow}>
                <TouchableOpacity
                  style={[
                    styles.cbuCardBtn,
                    {
                      backgroundColor: colors.background,
                      borderColor: colors.border,
                    },
                  ]}
                  onPress={() => router.push('/seller/fiscal-settings' as any)}
                >
                  <MaterialIcons
                    name="receipt-long"
                    size={18}
                    color={colors.textPrimary}
                    style={{ flexShrink: 0 }}
                  />
                  <Text
                    style={[styles.cbuCardBtnText, { color: colors.textPrimary }]}
                  >
                    Cuenta AFIP y MP
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          );
        })()}

        {/* TARJETA EXCLUSIVA PROFESIONAL: TURNOS RESERVADOS EN TIEMPO REAL */}
        <View
          style={[
            styles.walletBox,
            {
              backgroundColor: colors.cardBackground,
              borderColor: colors.border,
              alignItems: 'stretch',
            },
          ]}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 12,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                flex: 1,
                marginRight: 8,
              }}
            >
              <MaterialIcons
                name="event-available"
                size={22}
                color={colors.primary}
                style={{ flexShrink: 0 }}
              />
              <Text
                style={{
                  fontSize: 15,
                  fontWeight: 'bold',
                  color: colors.textPrimary,
                  flex: 1,
                }}
                numberOfLines={1}
              >
                Turnos Reservados ({proReservedBookings.length})
              </Text>
            </View>
            <TouchableOpacity
              style={{
                flexShrink: 0,
                backgroundColor: colors.primarySoft,
                paddingHorizontal: 10,
                paddingVertical: 5,
                borderRadius: 8,
              }}
              onPress={() => router.push('/(tabs)/bookings' as any)}
            >
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: '800',
                  color: colors.primary,
                }}
              >
                Ver Agenda
              </Text>
            </TouchableOpacity>
          </View>

          {loadingProBookings ? (
            <View style={{ paddingVertical: 16, alignItems: 'center' }}>
              <ActivityIndicator size="small" color={colors.primary} />
            </View>
          ) : proReservedBookings.length === 0 ? (
            <View style={{ paddingVertical: 12, alignItems: 'center' }}>
              <MaterialIcons
                name="event-note"
                size={30}
                color={colors.textSecondary}
              />
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: 'bold',
                  color: colors.textPrimary,
                  marginTop: 6,
                }}
              >
                Aún no tenés turnos confirmados
              </Text>
              <Text
                style={{
                  fontSize: 12,
                  color: colors.textSecondary,
                  textAlign: 'center',
                  marginTop: 3,
                }}
              >
                Cuando un cliente reserve uno de tus servicios, aparecerá aquí en tiempo real.
              </Text>
            </View>
          ) : (
            <View style={{ gap: 10 }}>
              {proReservedBookings.slice(0, 3).map((bk) => {
                const bkTitle = cleanServiceTitle(
                  bk.serviceTitle || bk.serviceName || bk.services?.[0]?.title,
                  'Servicio Noon'
                );
                const bkClient = formatPublicUserName(
                  bk.clientName,
                  'Cliente Noon'
                );
                const bkDateTime = formatBookingDateTime(
                  bk.date,
                  bk.time,
                  bk.appointmentDate,
                  bk.createdAt
                );
                const bkDuration = resolveServiceDurationMinutes(bk, 60);
                const bkAmounts = resolveBookingAmounts(bk);
                const bkStatusStyle = getBookingStatusStyle(bk.status, colors);
                const bkPrevLabel = bkStatusStyle.isRescheduled
                  ? formatPreviousBookingScheduleLabel(
                      bk.previousDate,
                      bk.previousTime
                    )
                  : null;
                return (
                  <View
                    key={bk.id}
                    style={{
                      backgroundColor: colors.background,
                      borderColor: bkStatusStyle.cardBorderColor || colors.border,
                      borderWidth: 1,
                      ...(bkStatusStyle.cardLeftAccentColor
                        ? {
                            borderLeftWidth: 4,
                            borderLeftColor: bkStatusStyle.cardLeftAccentColor,
                          }
                        : {}),
                      borderRadius: 12,
                      padding: 12,
                      gap: 3,
                    }}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 13.5,
                          fontWeight: 'bold',
                          color: colors.textPrimary,
                          flex: 1,
                        }}
                        numberOfLines={1}
                      >
                        {bkTitle}
                      </Text>
                      <View
                        style={{
                          flexShrink: 0,
                          backgroundColor: bkStatusStyle.badgeBg,
                          borderColor: bkStatusStyle.badgeBorder,
                          borderWidth:
                            bkStatusStyle.badgeBorder !== 'transparent' ? 1 : 0,
                          paddingHorizontal: 7,
                          paddingVertical: 3,
                          borderRadius: 6,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 10,
                            fontWeight: '800',
                            color: bkStatusStyle.badgeText,
                          }}
                        >
                          {bkStatusStyle.label}
                        </Text>
                      </View>
                    </View>
                    <Text style={{ fontSize: 12, color: colors.textSecondary }}>
                      Cliente:{' '}
                      <Text
                        style={{
                          fontWeight: 'bold',
                          color: colors.textPrimary,
                        }}
                      >
                        {bkClient}
                      </Text>
                    </Text>
                    <Text
                      style={{
                        fontSize: 12,
                        color: bkStatusStyle.dateTextColor,
                        fontWeight: '700',
                      }}
                    >
                      🗓️ {bkDateTime} ({bkDuration} min)
                    </Text>
                    {bkStatusStyle.isRescheduled && (
                      <Text
                        style={{
                          fontSize: 11,
                          color: '#4338CA',
                          fontWeight: '700',
                        }}
                      >
                        Horario actualizado
                        {bkPrevLabel ? (
                          <Text
                            style={{
                              color: colors.textSecondary,
                              fontWeight: 'normal',
                            }}
                          >
                            {` • ${bkPrevLabel}`}
                          </Text>
                        ) : null}
                      </Text>
                    )}
                    {bkStatusStyle.isTimeSuggested &&
                      (bk.proposedDate || bk.proposedTime) && (
                        <Text
                          style={{
                            fontSize: 11,
                            color: '#4338CA',
                            fontWeight: '700',
                          }}
                        >
                          ⏳ Sugerido:{' '}
                          {formatBookingDateTime(
                            bk.proposedDate,
                            bk.proposedTime,
                            bk.proposedAppointmentDate
                          )}
                        </Text>
                      )}
                    <Text style={{ fontSize: 11.5, color: colors.textSecondary }}>
                      Total:{' '}
                      <Text
                        style={{
                          fontWeight: 'bold',
                          color: colors.textPrimary,
                        }}
                      >
                        ${bkAmounts.totalAmount.toLocaleString('es-AR')}
                      </Text>
                      {'  |  '}
                      Seña ({bkAmounts.depositPercentage}%):{' '}
                      <Text
                        style={{ fontWeight: 'bold', color: colors.success }}
                      >
                        ${bkAmounts.depositAmount.toLocaleString('es-AR')}
                      </Text>
                    </Text>
                  </View>
                );
              })}

              {proReservedBookings.length > 3 && (
                <TouchableOpacity
                  style={{
                    marginTop: 2,
                    paddingVertical: 10,
                    borderRadius: 10,
                    backgroundColor: colors.primarySoft,
                    borderWidth: 1,
                    borderColor: colors.primary,
                    alignItems: 'center',
                  }}
                  onPress={() => router.push('/(tabs)/bookings' as any)}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: 'bold',
                      color: colors.primary,
                    }}
                  >
                    Ver todos los turnos ({proReservedBookings.length})
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          )}
        </View>

        {/* Card Centralizada: Editar Perfil del Estudio / Salón (salonName, bio, address, staff) */}
        <View style={[styles.walletBox, { backgroundColor: colors.cardBackground, borderColor: colors.primary, marginTop: 12 }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 10 }}>
            <MaterialIcons name="auto-awesome" size={20} color={colors.primary} style={{ marginRight: 6 }} />
            <Text style={[styles.walletTitle, { color: colors.textPrimary, fontWeight: 'bold', fontSize: 15, textAlign: 'center' }]}>
              ✨ PERFIL DEL ESTUDIO / SALÓN
            </Text>
          </View>

          <Text style={[styles.historyTitle, { color: colors.textPrimary, fontSize: 15, marginBottom: 4 }]}>
            {salonName}
          </Text>

          {salonBio.trim().length > 0 ? (
            <Text style={[styles.historySubtitle, { color: colors.textSecondary, marginBottom: 8, lineHeight: 18 }]}>
              "{salonBio.trim()}"
            </Text>
          ) : (
            <Text style={[styles.historySubtitle, { color: colors.textSecondary, fontStyle: 'italic', marginBottom: 8 }]}>
              Sin presentación cargada aún. Toca 'Editar Perfil del Estudio / Salón' para agregar tu bio ('Sobre mí / Nuestro Estudio').
            </Text>
          )}

          <Text style={[styles.historySubtitle, { color: colors.textSecondary, marginBottom: 4 }]}>
            📍 {salonFullAddress}
          </Text>
          {Boolean(normalizeInstagramHandle(studioInstagram)) && (
            <Text style={[styles.historySubtitle, { color: colors.primary, fontWeight: '600', marginBottom: 4 }]}>
              📸 Instagram: @{normalizeInstagramHandle(studioInstagram)}
            </Text>
          )}
          <Text style={[styles.historySubtitle, { color: colors.primary, fontWeight: 'bold', marginBottom: 10 }]}>
            👥 Equipo: {staffMembers.length} {staffMembers.length === 1 ? 'Especialista' : 'Especialistas'} ({staffMembers.map((s) => s.name.split(' ')[0]).join(', ')})
          </Text>

          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity
              style={[
                styles.cbuRow,
                { flex: 1, backgroundColor: colors.primary, borderColor: colors.primary, paddingVertical: 10, paddingHorizontal: 12, borderRadius: 10, justifyContent: 'center' },
              ]}
              onPress={() => setStudioModalVisible(true)}
            >
              <MaterialIcons name="edit" size={16} color="#FFFFFF" style={{ marginRight: 6 }} />
              <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#FFFFFF' }}>
                Editar Perfil del Estudio / Salón
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.cbuRow,
                { backgroundColor: colors.primarySoft, borderColor: colors.primary, paddingVertical: 10, paddingHorizontal: 12, borderRadius: 10, justifyContent: 'center' },
              ]}
              onPress={() => router.push(`/salon/${auth.currentUser?.uid || user?.uid || '1'}` as any)}
            >
              <MaterialIcons name="visibility" size={16} color={colors.primary} style={{ marginRight: 4 }} />
              <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.primary }}>
                Ver Vidriera
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Card Ubicación Física del Salón */}
        <View style={[styles.walletBox, { backgroundColor: colors.cardBackground, borderColor: colors.border, marginTop: 12, overflow: 'hidden' }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, marginRight: 8 }}>
              <MaterialIcons name="location-on" size={24} color={colors.primary} />
              <Text style={[styles.walletTitle, { color: colors.textPrimary, fontWeight: 'bold', fontSize: 15, flex: 1, flexShrink: 1 }]}>
                Ubicación del Salón / Local
              </Text>
            </View>
            <TouchableOpacity
              style={[styles.editFiscalBtnSmall, { backgroundColor: colors.primary, flexShrink: 0, alignSelf: 'flex-start' }]}
              onPress={() => {
                setStreetInput(salonAddress.street);
                setFloorDeptInput(salonAddress.floorDept || '');
                setNeighborhoodInput(salonAddress.neighborhood);
                setCityInput(salonAddress.city);
                setAddressModalVisible(true);
              }}
            >
              <MaterialIcons name="edit" size={14} color="#FFFFFF" style={{ marginRight: 4 }} />
              <Text style={styles.editFiscalBtnSmallText}>Editar</Text>
            </TouchableOpacity>
          </View>

          <Text style={[styles.historyTitle, { color: colors.textPrimary, fontSize: 14, marginBottom: 2 }]}>
            📍 {salonAddress.street} {salonAddress.floorDept ? `(${salonAddress.floorDept})` : ''}
          </Text>
          <Text style={[styles.historySubtitle, { color: colors.textSecondary, marginBottom: 8 }]}>
            {salonAddress.neighborhood}, {salonAddress.city}
          </Text>

          <TouchableOpacity
            style={[styles.cbuRow, { backgroundColor: colors.primarySoft, borderColor: colors.primary, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10 }]}
            onPress={() => {
              const query = encodeURIComponent(`${salonAddress.street}, ${salonAddress.neighborhood}, ${salonAddress.city}`);
              Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${query}`);
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <MaterialIcons name="map" size={18} color={colors.primary} style={{ marginRight: 6 }} />
              <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.primary }}>
                Abrir en Google Maps / Apple Maps
              </Text>
            </View>
            <MaterialIcons name="open-in-new" size={16} color={colors.primary} />
          </TouchableOpacity>
        </View>

        {/* Módulo de Opiniones & Reseñas en Tiempo Real */}
        <View style={{ marginTop: 12 }}>
          <ProfessionalReviews proId={user?.uid || 'pro_default'} showHeader={true} />
        </View>

        {/* Botón Escáner QR */}
        <TouchableOpacity style={[styles.actionBtnPrimary, { backgroundColor: colors.primary }]} onPress={() => router.push('/scan')}>
          <MaterialIcons name="qr-code-scanner" size={22} color="#FFFFFF" style={styles.btnIcon} />
          <Text style={styles.actionBtnText}>Escanear QR (Validar Asistencia & Habilitar Reseña)</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.actionBtnOutline, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}
          onPress={() => router.push('/professional-schedule')}
        >
          <MaterialIcons name="event-available" size={22} color={colors.textPrimary} style={styles.btnIcon} />
          <Text style={[styles.actionBtnOutlineText, { color: colors.textPrimary }]}>Mi Agenda & Disponibilidad</Text>
        </TouchableOpacity>
      </View>

      {/* Modal Beneficios GlowPro */}
      <PremiumBenefitsModal
        visible={isProModalVisible}
        onClose={() => setProModalVisible(false)}
        onActivate={() => {
          setIsPro(true);
          setProModalVisible(false);
          Alert.alert('🌟 ¡Bienvenida a NoonPro!', 'Tu plan de 0% comisión e insignia Diamante está activo.');
        }}
        roleName="Profesional"
      />

      {/* MODAL CONFIGURACIÓN DE CUENTA DE COBRO AUTOMÁTICO (CBU/CVU) */}
      <Modal visible={isCbuModalVisible} transparent={true} animationType="slide">
        <View style={[styles.modalBg, { backgroundColor: colors.overlay }]}>
          <View style={[styles.modalContent, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
            <View style={styles.modalTitleRow}>
              <MaterialIcons name="account-balance" size={24} color={colors.success} />
              <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>Cuenta de Cobro Automático (CBU / CVU)</Text>
            </View>
            <Text style={[styles.modalSubTitle, { color: colors.textSecondary }]}>
              Configurá tu CBU, CVU o Alias como dato informativo. Los cobros de señas se acreditan directamente en tu cuenta de Mercado Pago vinculada y el código QR valida la asistencia al turno.
            </Text>

            {/* Input Nombre del Titular */}
            <View style={styles.inputGroupModal}>
              <Text style={[styles.modalInputLabel, { color: colors.textPrimary }]}>Nombre y Apellido del Titular</Text>
              <TextInput
                style={[styles.modalInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                value={holderName}
                onChangeText={setHolderName}
                placeholder="Tu nombre y apellido"
                placeholderTextColor={colors.textSecondary}
              />
            </View>

            {/* Input Banco / Entidad */}
            <View style={styles.inputGroupModal}>
              <Text style={[styles.modalInputLabel, { color: colors.textPrimary }]}>Banco o Billetera Virtual</Text>
              <TextInput
                style={[styles.modalInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                value={bankName}
                onChangeText={setBankName}
                placeholder="Ej: Mercado Pago / Lemon / Banco Galicia"
                placeholderTextColor={colors.textSecondary}
              />
            </View>

            {/* Input CBU/CVU/Alias */}
            <View style={styles.inputGroupModal}>
              <Text style={[styles.modalInputLabel, { color: colors.textPrimary }]}>CBU, CVU o Alias de Cobro</Text>
              <TextInput
                style={[styles.modalInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                value={cbuAlias}
                onChangeText={setCbuAlias}
                placeholder="Ej: sofia.noon.mp o 0000003100012345678901"
                placeholderTextColor={colors.textSecondary}
                autoCapitalize="none"
              />
            </View>

            <TouchableOpacity style={[styles.confirmWithdrawBtn, { backgroundColor: colors.success }]} onPress={handleSaveProCbu}>
              <MaterialIcons name="check-circle" size={20} color="#FFFFFF" style={{ marginRight: 6 }} />
              <Text style={styles.confirmWithdrawText}>Guardar Cuenta de Cobro</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.modalCloseBtn}
              onPress={() => setCbuModalVisible(false)}
            >
              <Text style={[styles.modalCloseText, { color: colors.textSecondary }]}>Cancelar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* MODAL CONFIGURACIÓN DE DIRECCIÓN / UBICACIÓN DE SALÓN */}
      <Modal visible={isAddressModalVisible} transparent={true} animationType="slide">
        <View style={[styles.modalBg, { backgroundColor: colors.overlay }]}>
          <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}>
            <View style={[styles.modalContent, { backgroundColor: colors.cardBackground, borderColor: colors.border, marginVertical: 20 }]}>
              <View style={styles.modalTitleRow}>
                <MaterialIcons name="add-location-alt" size={24} color={colors.primary} />
                <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>Ubicación Física del Salón</Text>
              </View>
              <Text style={[styles.modalSubTitle, { color: colors.textSecondary }]}>
                Capturá tu ubicación GPS o editá la dirección de tu local/estudio para aparecer en búsquedas cercanas desde 100 metros.
              </Text>

              {/* Botón Captura GPS Real (expo-location) */}
              <TouchableOpacity
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  paddingVertical: 12,
                  paddingHorizontal: 14,
                  borderRadius: 12,
                  backgroundColor: colors.primarySoft,
                  borderWidth: 1.5,
                  borderColor: colors.primary,
                  marginBottom: 10,
                }}
                onPress={handleCaptureSalonGps}
                disabled={isCapturingGps}
                activeOpacity={0.85}
              >
                {isCapturingGps ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <MaterialIcons name="my-location" size={18} color={colors.primary} />
                )}
                <Text style={{ fontSize: 13, fontWeight: '800', color: colors.primary }}>
                  {isCapturingGps ? 'Obteniendo señal GPS...' : 'Usar mi ubicación actual (GPS)'}
                </Text>
              </TouchableOpacity>

              {capturedGpsLoc && (
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    paddingVertical: 7,
                    paddingHorizontal: 10,
                    borderRadius: 10,
                    backgroundColor: '#DCFCE7',
                    borderWidth: 1,
                    borderColor: '#86EFAC',
                    marginBottom: 12,
                  }}
                >
                  <MaterialIcons name="gps-fixed" size={15} color="#15803D" />
                  <Text style={{ fontSize: 11, fontWeight: '700', color: '#15803D', flex: 1 }}>
                    GPS activo ✓ ({capturedGpsLoc.lat.toFixed(5)}, {capturedGpsLoc.lng.toFixed(5)}) — Visible en Explorar
                  </Text>
                </View>
              )}

              {/* Privacidad para departamento particular */}
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: 10,
                  borderRadius: 12,
                  backgroundColor: colors.background,
                  borderWidth: 1,
                  borderColor: colors.border,
                  marginBottom: 14,
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 12, fontWeight: '700', color: colors.textPrimary }}>
                    🔒 Privacidad de departamento particular
                  </Text>
                  <Text style={{ fontSize: 11, color: colors.textSecondary, marginTop: 2, lineHeight: 15 }}>
                    Muestra distancia aproximada (ej. &quot;A 50 m de vos&quot;) sin exponer el número de departamento hasta confirmar el turno.
                  </Text>
                </View>
                <Switch
                  value={hideExactDept}
                  onValueChange={setHideExactDept}
                  trackColor={{ false: colors.border, true: colors.primarySoft }}
                  thumbColor={hideExactDept ? colors.primary : '#F4F4F5'}
                />
              </View>

              {/* 1. Calle y Número */}
              <View style={styles.inputGroupModal}>
                <Text style={[styles.modalInputLabel, { color: colors.textPrimary }]}>Calle y Número *</Text>
                <TextInput
                  style={[styles.modalInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                  value={streetInput}
                  onChangeText={setStreetInput}
                  placeholder="Calle y número de tu salón"
                  placeholderTextColor={colors.textSecondary}
                />
              </View>

              {/* 2. Piso / Depto / Referencias */}
              <View style={styles.inputGroupModal}>
                <Text style={[styles.modalInputLabel, { color: colors.textPrimary }]}>Piso / Depto / Referencias (Opcional)</Text>
                <TextInput
                  style={[styles.modalInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                  value={floorDeptInput}
                  onChangeText={setFloorDeptInput}
                  placeholder="Ej: Piso 4, Of. 402 / Timbre B"
                  placeholderTextColor={colors.textSecondary}
                />
              </View>

              {/* 3. Barrio / Localidad */}
              <View style={styles.inputGroupModal}>
                <Text style={[styles.modalInputLabel, { color: colors.textPrimary }]}>Barrio / Localidad *</Text>
                <TextInput
                  style={[styles.modalInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                  value={neighborhoodInput}
                  onChangeText={setNeighborhoodInput}
                  placeholder="Ej: Centro / Palermo / Recoleta"
                  placeholderTextColor={colors.textSecondary}
                />
              </View>

              {/* 4. Ciudad / Localidad y 5. Provincia */}
              <View style={styles.inputGroupModal}>
                <Text style={[styles.modalInputLabel, { color: colors.textPrimary }]}>Ciudad / Localidad *</Text>
                <TextInput
                  style={[styles.modalInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                  value={cityInput}
                  onChangeText={setCityInput}
                  placeholder="Ej: Resistencia / Córdoba / Rosario / CABA"
                  placeholderTextColor={colors.textSecondary}
                />
              </View>

              <View style={styles.inputGroupModal}>
                <Text style={[styles.modalInputLabel, { color: colors.textPrimary }]}>Provincia *</Text>
                <TextInput
                  style={[styles.modalInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                  value={provinceInput}
                  onChangeText={setProvinceInput}
                  placeholder="Ej: Chaco / Córdoba / Santa Fe / Buenos Aires"
                  placeholderTextColor={colors.textSecondary}
                />
              </View>

              <TouchableOpacity style={[styles.confirmWithdrawBtn, { backgroundColor: colors.primary }]} onPress={handleSaveAddress}>
                <MaterialIcons name="check-circle" size={20} color="#FFFFFF" style={{ marginRight: 6 }} />
                <Text style={styles.confirmWithdrawText}>Guardar Ubicación</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.modalCloseBtn}
                onPress={() => setAddressModalVisible(false)}
              >
                <Text style={[styles.modalCloseText, { color: colors.textSecondary }]}>Cancelar</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </Modal>

      {/* MODAL CENTRALIZADO: EDITAR PERFIL DEL ESTUDIO / SALÓN */}
      <Modal
        visible={isStudioModalVisible}
        transparent={true}
        animationType="slide"
        onRequestClose={() =>
          handleSafeClose(router, '/(tabs)/profile', () => {
            setIsSubmittingStudio(false);
            setUploadingStaffId(null);
            setNewStaffName('');
            setNewStaffRole('');
            setNewStaffPhotoURL('');
            setStudioModalVisible(false);
          })
        }
      >
        <View style={[styles.modalBg, { backgroundColor: colors.overlay }]}>
          <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }}>
            <View style={[styles.modalContent, { backgroundColor: colors.cardBackground, borderColor: colors.border, marginVertical: 20 }]}>
              <View style={[styles.modalTitleRow, { justifyContent: 'space-between' }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                  <MaterialIcons name="auto-awesome" size={24} color={colors.primary} />
                  <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
                    Editar Perfil del Estudio / Salón
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() =>
                    handleSafeClose(router, '/(tabs)/profile', () => {
                      setIsSubmittingStudio(false);
                      setUploadingStaffId(null);
                      setNewStaffName('');
                      setNewStaffRole('');
                      setNewStaffPhotoURL('');
                      setStudioModalVisible(false);
                    })
                  }
                >
                  <MaterialIcons name="close" size={24} color={colors.textSecondary} />
                </TouchableOpacity>
              </View>
              <Text style={[styles.modalSubTitle, { color: colors.textSecondary }]}>
                Configura el nombre de tu estudio, tu presentación personal ("Sobre mí / Nuestro Estudio"), dirección y equipo de especialistas.
              </Text>

              {/* 1. Nombre Comercial del Estudio / Salón (salonName) */}
              <View style={styles.inputGroupModal}>
                <Text style={[styles.modalInputLabel, { color: colors.textPrimary }]}>
                  Nombre Comercial del Estudio / Salón *
                </Text>
                <TextInput
                  style={[styles.modalInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                  value={salonName}
                  onChangeText={setSalonName}
                  placeholder="Ej: Estudio Jazmín"
                  placeholderTextColor={colors.textSecondary}
                />
              </View>

              {/* 2. Presentación / Sobre el Estudio (bio) con contador de 280 caracteres */}
              <View style={styles.inputGroupModal}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <Text style={[styles.modalInputLabel, { color: colors.textPrimary, marginBottom: 0 }]}>
                    Presentación / Sobre mí o Nuestro Estudio
                  </Text>
                  <Text style={{ fontSize: 11, color: salonBio.length >= 260 ? colors.primary : colors.textSecondary, fontWeight: '600' }}>
                    {salonBio.length}/280
                  </Text>
                </View>
                <TextInput
                  style={[
                    styles.modalInput,
                    {
                      backgroundColor: colors.background,
                      borderColor: colors.border,
                      color: colors.textPrimary,
                      minHeight: 84,
                      textAlignVertical: 'top',
                    },
                  ]}
                  value={salonBio}
                  onChangeText={(txt) => setSalonBio(txt.slice(0, 280))}
                  maxLength={280}
                  multiline
                  placeholder="Cuenta brevemente tu especialidad, años de experiencia o el estilo de tu estudio (se oculta si queda vacío)..."
                  placeholderTextColor={colors.textSecondary}
                />
              </View>

              {/* 3. Dirección del Local / Zona de Atención (address) */}
              <View style={styles.inputGroupModal}>
                <Text style={[styles.modalInputLabel, { color: colors.textPrimary }]}>
                  Dirección del Local / Zona de Atención *
                </Text>
                <TextInput
                  style={[styles.modalInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                  value={salonFullAddress}
                  onChangeText={setSalonFullAddress}
                  placeholder="Dirección de tu salón o zona de atención"
                  placeholderTextColor={colors.textSecondary}
                />
              </View>

              {/* 3B. Instagram Comercial (instagramHandle) */}
              <View style={styles.inputGroupModal}>
                <Text style={[styles.modalInputLabel, { color: colors.textPrimary }]}>
                  Instagram comercial (opcional)
                </Text>
                <TextInput
                  style={[styles.modalInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                  value={studioInstagram}
                  onChangeText={setStudioInstagram}
                  autoCapitalize="none"
                  placeholder="Ej: @estudio.jazmin"
                  placeholderTextColor={colors.textSecondary}
                />
              </View>

              {/* 4. Gestión de Equipo / Especialistas (staff con edición directa del Profesional Principal y del equipo) */}
              <View style={styles.inputGroupModal}>
                <Text style={[styles.modalInputLabel, { color: colors.textPrimary }]}>
                  Equipo / Especialistas ({staffMembers.length})
                </Text>
                <Text style={{ fontSize: 11, color: colors.textSecondary, marginBottom: 8 }}>
                  Edita tu nombre visible, especialidad y foto como Profesional Principal, o administra a los demás especialistas de tu estudio:
                </Text>
                <View style={{ gap: 10, marginBottom: 12 }}>
                  {staffMembers.map((member, index) => {
                    const memberPhoto = member.photoURL || member.avatar || '';
                    const isUploadingThis = uploadingStaffId === member.id;
                    const isLeadPro = index === 0;

                    return (
                      <View
                        key={member.id}
                        style={{
                          backgroundColor: colors.background,
                          borderColor: isLeadPro ? colors.primary : colors.border,
                          borderWidth: isLeadPro ? 1.5 : 1,
                          borderRadius: 12,
                          padding: 10,
                          gap: 8,
                        }}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                          <View
                            style={{
                              backgroundColor: isLeadPro ? colors.primarySoft : colors.cardBackground,
                              paddingHorizontal: 8,
                              paddingVertical: 2,
                              borderRadius: 6,
                              borderWidth: 1,
                              borderColor: isLeadPro ? colors.primary : colors.border,
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 10,
                                fontWeight: 'bold',
                                color: isLeadPro ? colors.primary : colors.textSecondary,
                              }}
                            >
                              {isLeadPro ? '★ PROFESIONAL PRINCIPAL (TITULAR)' : `ESPECIALISTA #${index + 1}`}
                            </Text>
                          </View>

                          {!isLeadPro && staffMembers.length > 1 && (
                            <TouchableOpacity
                              onPress={() => handleRemoveStaffMember(member.id)}
                              style={{ flexDirection: 'row', alignItems: 'center', padding: 2 }}
                            >
                              <MaterialIcons name="delete-outline" size={18} color="#EF4444" />
                              <Text style={{ fontSize: 11, color: '#EF4444', fontWeight: '600', marginLeft: 2 }}>
                                Quitar
                              </Text>
                            </TouchableOpacity>
                          )}
                        </View>

                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                          {/* Vista previa circular + botón para subir/cambiar foto */}
                          <View style={{ alignItems: 'center' }}>
                            <View style={{ position: 'relative' }}>
                              <TouchableOpacity
                                onPress={() => handlePickStaffPhoto(member.id)}
                                activeOpacity={0.8}
                                style={{
                                  width: 52,
                                  height: 52,
                                  borderRadius: 26,
                                  borderWidth: 1.5,
                                  borderColor: colors.primary,
                                  backgroundColor: colors.primarySoft,
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  overflow: 'hidden',
                                }}
                              >
                                {isUploadingThis ? (
                                  <ActivityIndicator size="small" color={colors.primary} />
                                ) : memberPhoto ? (
                                  <Image
                                    source={{ uri: memberPhoto }}
                                    style={{ width: '100%', height: '100%' }}
                                  />
                                ) : (
                                  <Text style={{ fontSize: 15, fontWeight: 'bold', color: colors.primary }}>
                                    {getInitials(member.name)}
                                  </Text>
                                )}
                              </TouchableOpacity>
                              <TouchableOpacity
                                onPress={() => handlePickStaffPhoto(member.id)}
                                style={{
                                  position: 'absolute',
                                  bottom: -2,
                                  right: -2,
                                  width: 20,
                                  height: 20,
                                  borderRadius: 10,
                                  backgroundColor: colors.primary,
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                }}
                              >
                                <MaterialIcons name="photo-camera" size={11} color="#FFFFFF" />
                              </TouchableOpacity>
                            </View>

                            <View style={{ flexDirection: 'row', gap: 6, marginTop: 4 }}>
                              <TouchableOpacity onPress={() => handlePickStaffPhoto(member.id)}>
                                <Text style={{ fontSize: 10, color: colors.primary, fontWeight: 'bold' }}>
                                  {memberPhoto ? 'Cambiar' : 'Subir'}
                                </Text>
                              </TouchableOpacity>
                              {Boolean(memberPhoto) && (
                                <TouchableOpacity onPress={() => handleClearStaffPhoto(member.id)}>
                                  <Text style={{ fontSize: 10, color: '#EF4444', fontWeight: 'bold' }}>
                                    Quitar
                                  </Text>
                                </TouchableOpacity>
                              )}
                            </View>
                          </View>

                          {/* Campos editables de Nombre visible y Especialidad */}
                          <View style={{ flex: 1, gap: 6 }}>
                            <TextInput
                              style={[
                                styles.modalInput,
                                {
                                  backgroundColor: colors.cardBackground,
                                  borderColor: colors.border,
                                  color: colors.textPrimary,
                                  paddingVertical: 7,
                                  fontSize: 13,
                                  fontWeight: 'bold',
                                },
                              ]}
                              value={member.name}
                              onChangeText={(txt) => handleUpdateStaffMemberField(member.id, 'name', txt)}
                              placeholder="Nombre visible (Ej: Jazmín)"
                              placeholderTextColor={colors.textSecondary}
                            />
                            <TextInput
                              style={[
                                styles.modalInput,
                                {
                                  backgroundColor: colors.cardBackground,
                                  borderColor: colors.border,
                                  color: colors.textPrimary,
                                  paddingVertical: 7,
                                  fontSize: 12,
                                },
                              ]}
                              value={member.specialty ?? member.role ?? ''}
                              onChangeText={(txt) => handleUpdateStaffMemberField(member.id, 'specialty', txt)}
                              placeholder="Especialidad (Ej: Manicurista & Directora)"
                              placeholderTextColor={colors.textSecondary}
                            />
                          </View>
                        </View>
                      </View>
                    );
                  })}
                </View>

                {/* Agregar nuevo especialista con selector de foto opcional */}
                <View
                  style={{
                    backgroundColor: colors.background,
                    borderColor: colors.border,
                    borderWidth: 1,
                    borderRadius: 12,
                    padding: 12,
                    gap: 10,
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.primary }}>
                    + Sumar Especialista al Equipo
                  </Text>

                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    <TouchableOpacity
                      onPress={() => handlePickStaffPhoto('NEW')}
                      activeOpacity={0.8}
                      style={{
                        width: 50,
                        height: 50,
                        borderRadius: 25,
                        borderWidth: 1.5,
                        borderColor: colors.primary,
                        backgroundColor: colors.primarySoft,
                        alignItems: 'center',
                        justifyContent: 'center',
                        overflow: 'hidden',
                      }}
                    >
                      {uploadingStaffId === 'NEW' ? (
                        <ActivityIndicator size="small" color={colors.primary} />
                      ) : newStaffPhotoURL ? (
                        <Image source={{ uri: newStaffPhotoURL }} style={{ width: '100%', height: '100%' }} />
                      ) : (
                        <MaterialIcons name="add-a-photo" size={20} color={colors.primary} />
                      )}
                    </TouchableOpacity>

                    <View style={{ flex: 1 }}>
                      <TouchableOpacity onPress={() => handlePickStaffPhoto('NEW')}>
                        <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.primary }}>
                          {newStaffPhotoURL ? 'Cambiar foto seleccionada' : 'Seleccionar foto de perfil (opcional)'}
                        </Text>
                      </TouchableOpacity>
                      {Boolean(newStaffPhotoURL) && (
                        <TouchableOpacity onPress={() => handleClearStaffPhoto('NEW')} style={{ marginTop: 2 }}>
                          <Text style={{ fontSize: 11, color: '#EF4444', fontWeight: '600' }}>
                            Eliminar foto
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>

                  <TextInput
                    style={[styles.modalInput, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary, paddingVertical: 8 }]}
                    value={newStaffName}
                    onChangeText={setNewStaffName}
                    placeholder="Nombre del especialista"
                    placeholderTextColor={colors.textSecondary}
                  />
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TextInput
                      style={[styles.modalInput, { flex: 1, backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary, paddingVertical: 8 }]}
                      value={newStaffRole}
                      onChangeText={setNewStaffRole}
                      placeholder="Especialidad (Ej: Manicurista / Colorista)"
                      placeholderTextColor={colors.textSecondary}
                    />
                    <TouchableOpacity
                      style={{
                        backgroundColor: colors.primarySoft,
                        borderColor: colors.primary,
                        borderWidth: 1,
                        borderRadius: 10,
                        paddingHorizontal: 14,
                        justifyContent: 'center',
                        alignItems: 'center',
                      }}
                      onPress={handleAddStaffMember}
                    >
                      <Text style={{ color: colors.primary, fontWeight: 'bold', fontSize: 12 }}>
                        Agregar
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>

              <TouchableOpacity
                style={[
                  styles.confirmWithdrawBtn,
                  { backgroundColor: colors.primary },
                  isSubmittingStudio && { opacity: 0.6 },
                ]}
                onPress={handleSaveStudioProfile}
                disabled={isSubmittingStudio}
              >
                {isSubmittingStudio ? (
                  <>
                    <ActivityIndicator color="#FFFFFF" size="small" style={{ marginRight: 8 }} />
                    <Text style={styles.confirmWithdrawText}>Guardando...</Text>
                  </>
                ) : (
                  <>
                    <MaterialIcons name="check-circle" size={20} color="#FFFFFF" style={{ marginRight: 6 }} />
                    <Text style={styles.confirmWithdrawText}>Guardar Perfil del Estudio</Text>
                  </>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.modalCloseBtn}
                onPress={() =>
                  handleSafeClose(router, '/(tabs)/profile', () => {
                    setIsSubmittingStudio(false);
                    setUploadingStaffId(null);
                    setNewStaffName('');
                    setNewStaffRole('');
                    setNewStaffPhotoURL('');
                    setStudioModalVisible(false);
                  })
                }
              >
                <Text style={[styles.modalCloseText, { color: colors.textSecondary }]}>Cancelar</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </Modal>

      {/* MODAL LÍMITE DE EQUIPO MULTI-STAFF (EXCLUSIVO NOON ESTUDIO) */}
      <Modal
        visible={isStaffPlanLimitModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setStaffPlanLimitModalVisible(false)}
      >
        <View style={[styles.modalBg, { backgroundColor: colors.overlay, justifyContent: 'center', padding: 20 }]}>
          <View
            style={[
              styles.modalContent,
              {
                backgroundColor: colors.cardBackground,
                borderColor: colors.primary,
                borderWidth: 1.5,
                borderRadius: 20,
              },
            ]}
          >
            <View style={{ alignItems: 'center', marginBottom: 12 }}>
              <View
                style={{
                  width: 56,
                  height: 56,
                  borderRadius: 28,
                  backgroundColor: colors.primarySoft,
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginBottom: 10,
                }}
              >
                <MaterialIcons name="groups" size={30} color={colors.primary} />
              </View>
              <Text style={[styles.modalTitle, { color: colors.textPrimary, textAlign: 'center' }]}>
                Gestión Multi-Staff Exclusiva del Plan Integral
              </Text>
            </View>

            <Text style={[styles.modalSubTitle, { color: colors.textSecondary, textAlign: 'center' }]}>
              Tu plan actual ({currentProPlanConfig.name}) permite 1 titular en el equipo.{'\n\n'}
              Con el <Text style={{ fontWeight: 'bold', color: colors.textPrimary }}>Plan Integral ($34.900 ARS / mes)</Text> podés sumar hasta 10 especialistas en tu equipo, reducir la comisión al 5% en Servicios y Noon Market, habilitar venta minorista y mayorista, y obtener las insignias <Text style={{ fontWeight: 'bold', color: colors.textPrimary }}>Estudio Oficial</Text> y <Text style={{ fontWeight: 'bold', color: colors.textPrimary }}>Tienda Oficial Verificada</Text>.
            </Text>

            <TouchableOpacity
              style={[styles.confirmWithdrawBtn, { backgroundColor: colors.primary }]}
              onPress={() => {
                setStaffPlanLimitModalVisible(false);
                setStudioModalVisible(false);
                router.push('/plans' as any);
              }}
            >
              <MaterialIcons name="workspace-premium" size={20} color="#FFFFFF" style={{ marginRight: 6 }} />
              <Text style={styles.confirmWithdrawText}>
                Pasar a Plan Integral ($34.900/mes)
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.modalCloseBtn}
              onPress={() => setStaffPlanLimitModalVisible(false)}
            >
              <Text style={[styles.modalCloseText, { color: colors.textSecondary }]}>Ahora no</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <AccountSettingsSection />

      <View style={{ height: 40 }} />
    </ScrollView>
  );
};

const ProviderProfile = () => {
  const router = useRouter();
  const { colors } = useTheme();
  const { profileImage, setProfileImage } = useRole();
  const { user, userData } = useAuth();

  const displayName =
    userData?.name?.trim() ||
    userData?.fullName?.trim() ||
    auth.currentUser?.displayName?.trim() ||
    user?.displayName?.trim() ||
    (user?.email || auth.currentUser?.email || '').split('@')[0] ||
    'Usuario';
  const displayEmail = user?.email || auth.currentUser?.email || userData?.email || '';

  // Estados del Formulario Fiscal AFIP del Vendedor (sincronizados con users/{uid})
  const [isFiscalModalVisible, setFiscalModalVisible] = useState(false);
  const [businessName, setBusinessName] = useState(
    userData?.fiscalSettings?.businessName || userData?.businessName || displayName
  );
  const [cuit, setCuit] = useState(
    userData?.fiscalSettings?.cuit || userData?.cuit || 'Sin configurar'
  );
  const [taxCondition, setTaxCondition] = useState<'Monotributo' | 'Responsable Inscripto' | 'Exento'>(
    (userData?.fiscalSettings?.taxCondition as any) ||
      (userData?.taxCondition as any) ||
      'Monotributo'
  );
  const [address, setAddress] = useState(
    userData?.fiscalSettings?.address || userData?.address || 'Sin configurar'
  );

  // Estados de la Vidriera Comercial de Tienda Oficial (storeName, pickupAddress, storeHours, storeDescription)
  const [isStoreConfigModalVisible, setStoreConfigModalVisible] = useState(false);
  const [storeName, setStoreName] = useState(
    (userData as any)?.storeName ||
      userData?.fiscalSettings?.businessName ||
      userData?.businessName ||
      displayName
  );
  const [pickupAddress, setPickupAddress] = useState(
    (userData as any)?.pickupAddress ||
      userData?.fiscalSettings?.address ||
      userData?.address ||
      'Av. Cabildo 2400, CABA'
  );
  const [storeHours, setStoreHours] = useState(
    (userData as any)?.storeHours ||
      'Lunes a Viernes de 09:00 a 18:00 hs • Sábados 09:00 a 13:00 hs'
  );
  const [storeDescription, setStoreDescription] = useState(
    (userData as any)?.storeDescription ||
      'Distribuidora oficial de insumos profesionales para estética, manicuría, peluquería y equipamiento.'
  );
  const [storeInstagram, setStoreInstagram] = useState(
    normalizeInstagramHandle(
      (userData as any)?.instagramHandle || (userData as any)?.instagram || ''
    )
  );
  const [isSavingStoreConfig, setIsSavingStoreConfig] = useState(false);

  // Estados de Vinculación Oficial con Mercado Pago (OAuth de producción, sin tokens manuales)
  const [isMpConfigModalVisible, setMpConfigModalVisible] = useState(false);
  const [mpConnected, setMpConnected] = useState<boolean>(
    Boolean((userData as any)?.mpConnected)
  );
  const [mpAccountEmail, setMpAccountEmail] = useState<string>(
    sanitizePublicMpEmail((userData as any)?.mpAccountEmail || (userData as any)?.mpEmail || displayEmail)
  );
  const [isSavingMpConfig, setIsSavingMpConfig] = useState(false);

  React.useEffect(() => {
    if (userData) {
      setBusinessName(userData.fiscalSettings?.businessName || userData.businessName || displayName);
      if (userData.fiscalSettings?.cuit || userData.cuit) {
        setCuit(userData.fiscalSettings?.cuit || userData.cuit);
      }
      if (userData.fiscalSettings?.taxCondition || userData.taxCondition) {
        setTaxCondition((userData.fiscalSettings?.taxCondition || userData.taxCondition) as any);
      }
      if ((userData as any).storeName) setStoreName((userData as any).storeName);
      if ((userData as any).pickupAddress) setPickupAddress((userData as any).pickupAddress);
      if ((userData as any).storeHours) setStoreHours((userData as any).storeHours);
      if ((userData as any).storeDescription) setStoreDescription((userData as any).storeDescription);
      if ((userData as any).instagramHandle !== undefined || (userData as any).instagram !== undefined) {
        setStoreInstagram(
          normalizeInstagramHandle(
            (userData as any).instagramHandle || (userData as any).instagram || ''
          )
        );
      }
      if ((userData as any).mpConnected !== undefined) {
        setMpConnected(Boolean((userData as any).mpConnected));
      }
      const cleanSavedMpEmail =
        sanitizePublicMpEmail((userData as any).mpAccountEmail) ||
        sanitizePublicMpEmail((userData as any).mpEmail) ||
        sanitizePublicMpEmail((userData as any).fiscalSettings?.mpEmail);
      if (cleanSavedMpEmail) {
        setMpAccountEmail(cleanSavedMpEmail);
      }
    }
  }, [userData, displayName]);

  const handleStartOAuthMpLink = async () => {
    let pendingAlertMessage: string | null = null;
    try {
      setIsSavingMpConfig(true);
      const { authUrl } = await initiateMercadoPagoOAuth();
      setMpConfigModalVisible(false);
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.open(authUrl, '_blank');
      } else {
        try {
          await WebBrowser.openBrowserAsync(authUrl);
        } catch {
          await Linking.openURL(authUrl);
        }
      }
    } catch (e: any) {
      pendingAlertMessage =
        e?.message || 'No se pudo iniciar la vinculación oficial con Mercado Pago.';
    } finally {
      setIsSavingMpConfig(false);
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

  const handleSaveMpEmail = async () => {
    const cleanEmail = sanitizePublicMpEmail(mpAccountEmail);
    if (!cleanEmail) {
      Alert.alert('Email Inválido', 'Ingresá un correo electrónico real de tu cuenta de Mercado Pago.');
      return;
    }
    try {
      setIsSavingMpConfig(true);
      const uid = auth.currentUser?.uid || user?.uid;
      if (uid) {
        await setDoc(
          doc(db, 'users', uid),
          {
            mpAccountEmail: cleanEmail,
            mpEmail: cleanEmail,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }
      setMpAccountEmail(cleanEmail);
      setMpConfigModalVisible(false);
      Alert.alert('Guardado', 'Tu email de Mercado Pago fue actualizado.');
    } catch (e: any) {
      Alert.alert('Error', e?.message || 'No se pudo actualizar el email de Mercado Pago.');
    } finally {
      setIsSavingMpConfig(false);
    }
  };

  const handleDisconnectMp = async () => {
    try {
      setIsSavingMpConfig(true);
      const uid = auth.currentUser?.uid || user?.uid;
      if (uid) {
        await setDoc(
          doc(db, 'users', uid),
          {
            mpConnected: false,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }
      setMpConnected(false);
      setMpConfigModalVisible(false);
    } catch {} finally {
      setIsSavingMpConfig(false);
    }
  };

  const handleSaveStoreConfig = async () => {
    if (!storeName.trim() || !pickupAddress.trim()) {
      if (Platform.OS === 'web') {
        window.alert('Completa el Nombre Comercial de la tienda y la Dirección de Retiro.');
      } else {
        Alert.alert('Campos Requeridos', 'Completa el Nombre Comercial de la tienda y la Dirección de Retiro.');
      }
      return;
    }
    try {
      setIsSavingStoreConfig(true);
      const uid = auth.currentUser?.uid || user?.uid;
      const cleanStoreIg = normalizeInstagramHandle(storeInstagram);
      if (uid) {
        await setDoc(
          doc(db, 'users', uid),
          {
            storeName: storeName.trim(),
            pickupAddress: pickupAddress.trim(),
            storeHours: storeHours.trim(),
            storeDescription: storeDescription.trim(),
            instagramHandle: cleanStoreIg,
            address: pickupAddress.trim(),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }
      setStoreInstagram(cleanStoreIg);
      setStoreConfigModalVisible(false);
      if (Platform.OS === 'web') {
        window.alert(`✨ ¡Vidriera de Tienda Actualizada! Los datos públicos de "${storeName.trim()}" ya están visibles en Noon Market.`);
      } else {
        Alert.alert(
          '✨ ¡Vidriera de Tienda Actualizada!',
          `Los datos públicos de "${storeName.trim()}" ya están visibles en Noon Market.`
        );
      }
    } catch (e: any) {
      if (Platform.OS === 'web') {
        window.alert(e?.message || 'No se pudieron guardar los datos de la tienda.');
      } else {
        Alert.alert('Error', e?.message || 'No se pudieron guardar los datos de la tienda.');
      }
    } finally {
      setIsSavingStoreConfig(false);
    }
  };

  const pickProfileImage = async () => {
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          'Permiso Requerido',
          'Concede permisos de acceso a la galería para cambiar tu logo/foto de perfil.'
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        setProfileImage(result.assets[0].uri);
        Alert.alert('✨ ¡Logo Actualizado!', 'El logo de tu tienda mayorista se ha actualizado.');
      }
    } catch (err) {
      Alert.alert('Error', 'No se pudo seleccionar la imagen.');
    }
  };

  const handleSaveFiscal = async () => {
    if (!businessName.trim() || !cuit.trim() || !address.trim()) {
      Alert.alert('Campos Incompletos', 'Por favor completa todos los datos fiscales obligatorios.');
      return;
    }
    try {
      const uid = auth.currentUser?.uid || user?.uid;
      if (uid) {
        // Actualizar solo datos fiscales sin enviar mpAccessToken: '' ni sobrescribir credenciales de Mercado Pago
        const fiscalPayload: Record<string, any> = {
          businessName: businessName.trim(),
          cuit: cuit.trim(),
          taxCondition,
          address: address.trim(),
          fiscalSettings: {
            ...(userData?.fiscalSettings || {}),
            businessName: businessName.trim(),
            cuit: cuit.trim(),
            taxCondition,
            address: address.trim(),
            updatedAt: new Date().toISOString(),
          },
          updatedAt: serverTimestamp(),
        };
        try {
          await updateDoc(doc(db, 'users', uid), fiscalPayload);
        } catch {
          await setDoc(doc(db, 'users', uid), fiscalPayload, { merge: true });
        }
      }
    } catch (e) {
      console.warn('Error al guardar datos fiscales en Firestore:', e);
    }
    setFiscalModalVisible(false);
    Alert.alert(
      '✨ ¡Ficha Fiscal Verificada!',
      `Tus datos fiscales han sido guardados correctamente.\n\nRazón Social: ${businessName.trim()}\nCUIT: ${cuit.trim()}\nCondición IVA: ${taxCondition}\nPunto de Despacho: ${address.trim()}`
    );
  };

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={{ paddingBottom: 100 }}
      showsVerticalScrollIndicator={false}
    >
      <GlobalHeader title="Perfil Vendedor" />

      <RoleSelectorBar />

      <View style={[styles.headerCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
        <View style={styles.avatarRow}>
          <TouchableOpacity
            style={[styles.avatarPlaceholder, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}
            onPress={pickProfileImage}
            activeOpacity={0.8}
          >
            <Image
              source={{ uri: profileImage }}
              style={styles.avatarImg}
            />
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.editButton, { backgroundColor: colors.primary, borderColor: colors.cardBackground }]}
            onPress={pickProfileImage}
          >
            <MaterialIcons name="photo-camera" size={14} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
        <Text style={[styles.userName, { color: colors.textPrimary }]}>{displayName}</Text>
        <Text style={[styles.userEmail, { color: colors.textSecondary }]}>{displayEmail}</Text>
        <View style={[styles.officialBadge, { backgroundColor: colors.successSoft, borderColor: colors.success, marginTop: 6 }]}>
          <MaterialIcons name="verified" size={14} color={colors.success} style={{ marginRight: 4 }} />
          <Text style={[styles.officialBadgeText, { color: colors.success }]}>Modo Vendedor Activo ✓</Text>
        </View>
        <TouchableOpacity
          style={[
            styles.editFiscalBtnSmall,
            { backgroundColor: colors.primarySoft, borderColor: colors.primary, borderWidth: 1, marginTop: 10, paddingVertical: 6, paddingHorizontal: 14, borderRadius: 20 },
          ]}
          onPress={() => router.push('/edit-profile' as any)}
          activeOpacity={0.8}
        >
          <MaterialIcons name="edit" size={14} color={colors.primary} style={{ marginRight: 5 }} />
          <Text style={[styles.editFiscalBtnSmallText, { color: colors.primary, fontWeight: 'bold' }]}>
            Editar Perfil / Mis Datos
          </Text>
        </TouchableOpacity>
      </View>

      {/* Configuración de Vidriera Pública de Tienda Oficial (Exclusivo Noon Market) */}
      <View style={{ paddingHorizontal: 16, marginTop: 16 }}>
        <View style={[styles.fiscalBoxCard, { backgroundColor: colors.cardBackground, borderColor: colors.primary }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, marginRight: 8 }}>
              <MaterialIcons name="storefront" size={22} color={colors.primary} />
              <Text style={[styles.fiscalBoxTitle, { color: colors.textPrimary, flex: 1, flexShrink: 1 }]}>
                Configurar Mi Tienda Oficial
              </Text>
            </View>
            <TouchableOpacity
              style={[styles.editFiscalBtnSmall, { backgroundColor: colors.primary, flexShrink: 0, alignSelf: 'flex-start' }]}
              onPress={() => setStoreConfigModalVisible(true)}
            >
              <MaterialIcons name="edit" size={14} color="#FFFFFF" style={{ marginRight: 4 }} />
              <Text style={styles.editFiscalBtnSmallText}>Configurar</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.fiscalInfoGrid}>
            <View style={styles.fiscalInfoRow}>
              <Text style={[styles.fiscalInfoLabel, { color: colors.textSecondary }]}>Nombre Comercial:</Text>
              <Text style={[styles.fiscalInfoValue, { color: colors.textPrimary }]}>{storeName}</Text>
            </View>

            <View style={styles.fiscalInfoRow}>
              <Text style={[styles.fiscalInfoLabel, { color: colors.textSecondary }]}>Retiro / Despacho:</Text>
              <Text style={[styles.fiscalInfoValue, { color: colors.textPrimary }]}>
                {pickupAddress}
              </Text>
            </View>

            <View style={styles.fiscalInfoRow}>
              <Text style={[styles.fiscalInfoLabel, { color: colors.textSecondary }]}>Horarios:</Text>
              <Text style={[styles.fiscalInfoValue, { color: colors.textPrimary }]}>
                {storeHours}
              </Text>
            </View>

            {Boolean(normalizeInstagramHandle(storeInstagram)) && (
              <View style={styles.fiscalInfoRow}>
                <Text style={[styles.fiscalInfoLabel, { color: colors.textSecondary }]}>Instagram:</Text>
                <Text style={[styles.fiscalInfoValue, { color: colors.primary, fontWeight: 'bold' }]}>
                  @{normalizeInstagramHandle(storeInstagram)}
                </Text>
              </View>
            )}
          </View>

          <TouchableOpacity
            style={[
              styles.actionBtnOutline,
              { borderColor: colors.primary, backgroundColor: colors.primarySoft, marginTop: 12, paddingVertical: 10 },
            ]}
            onPress={() => router.push(`/store/${auth.currentUser?.uid || user?.uid || 'v1'}` as any)}
          >
            <MaterialIcons name="visibility" size={18} color={colors.primary} style={{ marginRight: 6 }} />
            <Text style={[styles.actionBtnOutlineText, { color: colors.primary, fontSize: 13 }]}>
              Ver Vidriera Pública de Mi Tienda
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* TARJETA UNIFICADA: CUENTA AFIP Y MP */}
      <View style={{ paddingHorizontal: 16, marginTop: 16 }}>
        <View
          style={[
            styles.fiscalBoxCard,
            {
              backgroundColor: colors.cardBackground,
              borderColor: mpConnected ? colors.success : '#F59E0B',
              borderWidth: 1.5,
            },
          ]}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, flexShrink: 1, marginRight: 8 }}>
              <MaterialIcons name="receipt-long" size={22} color={colors.primary} style={{ flexShrink: 0 }} />
              <Text style={[styles.fiscalBoxTitle, { color: colors.textPrimary, flex: 1, flexShrink: 1 }]}>
                Cuenta AFIP y MP
              </Text>
            </View>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                backgroundColor: mpConnected ? colors.successSoft : '#FEF3C7',
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 8,
                flexShrink: 0,
                alignSelf: 'flex-start',
              }}
            >
              <MaterialIcons
                name={mpConnected ? 'verified' : 'warning-amber'}
                size={13}
                color={mpConnected ? colors.success : '#D97706'}
                style={{ marginRight: 3 }}
              />
              <Text
                style={{
                  fontSize: 10,
                  fontWeight: 'bold',
                  color: mpConnected ? colors.success : '#B45309',
                }}
              >
                {mpConnected ? 'VINCULADO ✓' : 'SIN VINCULAR'}
              </Text>
            </View>
          </View>

          <Text style={{ fontSize: 12, color: colors.textSecondary, lineHeight: 17, marginBottom: 10, width: '100%', flexShrink: 1 }}>
            {mpConnected
              ? 'Tu cuenta de Mercado Pago y datos fiscales están activos. El pago de tus compradores ingresa de forma directa y segura a tu cuenta.'
              : 'Vinculá tu Cuenta AFIP y MP para recibir cobros directos de forma segura.'}
          </Text>

          <View style={[styles.fiscalInfoGrid, { marginBottom: 12 }]}>
            <View style={styles.fiscalInfoRow}>
              <Text style={[styles.fiscalInfoLabel, { color: colors.textSecondary }]}>Razón Social:</Text>
              <Text style={[styles.fiscalInfoValue, { color: colors.textPrimary }]}>{businessName}</Text>
            </View>

            <View style={styles.fiscalInfoRow}>
              <Text style={[styles.fiscalInfoLabel, { color: colors.textSecondary }]}>CUIT / CUIL:</Text>
              <Text style={[styles.fiscalInfoValue, { color: colors.primary, fontWeight: 'bold' }]}>{cuit}</Text>
            </View>

            <View style={styles.fiscalInfoRow}>
              <Text style={[styles.fiscalInfoLabel, { color: colors.textSecondary }]}>Condición IVA:</Text>
              <Text style={[styles.fiscalInfoValue, { color: colors.textPrimary }]}>{taxCondition}</Text>
            </View>

            {mpConnected && (
              <View style={styles.fiscalInfoRow}>
                <Text style={[styles.fiscalInfoLabel, { color: colors.textSecondary }]}>Cuenta MP:</Text>
                <Text style={[styles.fiscalInfoValue, { color: colors.success, fontWeight: 'bold' }]}>
                  {sanitizePublicMpEmail(mpAccountEmail) ||
                    sanitizePublicMpEmail(displayEmail) ||
                    'Cuenta verificada'}
                </Text>
              </View>
            )}
          </View>

          <TouchableOpacity
            style={[
              styles.confirmWithdrawBtn,
              {
                backgroundColor: mpConnected ? '#009EE3' : colors.primary,
                marginTop: 4,
                marginBottom: 0,
                paddingVertical: 11,
                paddingHorizontal: 16,
              },
            ]}
            onPress={() => router.push('/seller/fiscal-settings' as any)}
          >
            <MaterialIcons
              name="receipt-long"
              size={18}
              color="#FFFFFF"
              style={{ flexShrink: 0 }}
            />
            <Text style={[styles.confirmWithdrawText, { fontSize: 13 }]}>
              Cuenta AFIP y MP
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* MODAL DE VINCULACIÓN DE MERCADO PAGO DEL VENDEDOR */}
      <Modal
        visible={isMpConfigModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setMpConfigModalVisible(false)}
      >
        <View style={[styles.modalBg, { backgroundColor: colors.overlay }]}>
          <View style={[styles.modalContent, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
            <View style={[styles.modalTitleRow, { justifyContent: 'space-between' }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                <MaterialIcons name="account-balance-wallet" size={24} color="#009EE3" />
                <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
                  Vincular Mercado Pago Vendedor
                </Text>
              </View>
              <TouchableOpacity onPress={() => setMpConfigModalVisible(false)}>
                <MaterialIcons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <Text style={[styles.modalSubTitle, { color: colors.textSecondary }]}>
              Vinculá tu cuenta de Mercado Pago mediante OAuth oficial para recibir cobros directos de forma segura.
            </Text>

            {mpConnected ? (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  padding: 12,
                  borderRadius: 12,
                  backgroundColor: colors.successSoft,
                  borderWidth: 1,
                  borderColor: colors.success,
                  marginBottom: 14,
                }}
              >
                <MaterialIcons name="verified" size={22} color={colors.success} />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 13, fontWeight: '800', color: colors.success }}>
                    VINCULADO ✓
                  </Text>
                  <Text style={{ fontSize: 12, color: colors.textPrimary, marginTop: 2 }}>
                    {sanitizePublicMpEmail(mpAccountEmail) ||
                      sanitizePublicMpEmail(displayEmail) ||
                      'Cuenta verificada de Mercado Pago'}
                  </Text>
                </View>
              </View>
            ) : (
              <TouchableOpacity
                style={[styles.confirmWithdrawBtn, { backgroundColor: '#009EE3' }, isSavingMpConfig && { opacity: 0.6 }]}
                onPress={handleStartOAuthMpLink}
                disabled={isSavingMpConfig}
              >
                {isSavingMpConfig ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <MaterialIcons name="link" size={20} color="#FFFFFF" style={{ marginRight: 6 }} />
                    <Text style={styles.confirmWithdrawText}>Vincular con Mercado Pago</Text>
                  </>
                )}
              </TouchableOpacity>
            )}

            <View style={styles.inputGroupModal}>
              <Text style={[styles.modalInputLabel, { color: colors.textPrimary }]}>
                Email de Mercado Pago (Opcional)
              </Text>
              <TextInput
                style={[styles.modalInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                value={mpAccountEmail}
                onChangeText={setMpAccountEmail}
                placeholder="Ej: ventas@mitienda.com"
                placeholderTextColor={colors.textSecondary}
                autoCapitalize="none"
                keyboardType="email-address"
              />
            </View>

            <TouchableOpacity
              style={[
                styles.actionBtnOutline,
                {
                  borderColor: colors.primary,
                  backgroundColor: colors.primarySoft,
                  paddingVertical: 11,
                  marginBottom: 8,
                },
              ]}
              onPress={handleSaveMpEmail}
              disabled={isSavingMpConfig}
            >
              <MaterialIcons name="save" size={18} color={colors.primary} style={{ marginRight: 6 }} />
              <Text style={[styles.actionBtnOutlineText, { color: colors.primary, fontSize: 13 }]}>
                Guardar Email de Mercado Pago
              </Text>
            </TouchableOpacity>

            {mpConnected && (
              <TouchableOpacity
                style={{ paddingVertical: 8, alignItems: 'center' }}
                onPress={handleDisconnectMp}
              >
                <Text style={{ color: '#DC2626', fontSize: 13, fontWeight: 'bold' }}>
                  Desvincular cuenta de Mercado Pago
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity style={styles.modalCloseBtn} onPress={() => setMpConfigModalVisible(false)}>
              <Text style={[styles.modalCloseText, { color: colors.textSecondary }]}>Cancelar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Acceso Directo Compacto a Panel Vendedor / Órdenes Recibidas (exclusivo Noon Market) */}
      <View style={{ paddingHorizontal: 16, marginTop: 16, gap: 10 }}>
        <TouchableOpacity
          style={[styles.cbuRow, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}
          onPress={() => router.push('/(tabs)/seller-dashboard' as any)}
          activeOpacity={0.85}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
            <MaterialIcons name="inventory-2" size={22} color={colors.primary} />
            <View style={{ marginLeft: 12, flex: 1 }}>
              <Text style={[styles.themeRowTitle, { color: colors.textPrimary }]}>
                Ir a Panel Vendedor / Órdenes Recibidas
              </Text>
              <Text style={[styles.themeRowSub, { color: colors.textSecondary }]}>
                Gestioná tus pedidos, estados de entrega y reseñas de clientes
              </Text>
            </View>
          </View>
          <MaterialIcons name="chevron-right" size={24} color={colors.textSecondary} />
        </TouchableOpacity>
      </View>

      {/* MODAL FORMULARIO DE DATOS FISCALES DEL VENDEDOR */}
      <Modal visible={isFiscalModalVisible} transparent={true} animationType="slide">
        <View style={[styles.modalBg, { backgroundColor: colors.overlay }]}>
          <View style={[styles.modalContent, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
            <View style={styles.modalTitleRow}>
              <MaterialIcons name="receipt-long" size={24} color={colors.primary} />
              <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>Formulario de Datos Fiscales AFIP</Text>
            </View>
            <Text style={[styles.modalSubTitle, { color: colors.textSecondary }]}>
              Registra los datos comerciales de tu tienda para facturación automática y habilitar las ventas en Noon Market.
            </Text>

            <View style={styles.inputGroupModal}>
              <Text style={[styles.modalInputLabel, { color: colors.textPrimary }]}>Razón Social / Nombre Comercial *</Text>
              <TextInput
                style={[styles.modalInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                value={businessName}
                onChangeText={setBusinessName}
                placeholder="Ej: Noon Market Supplies S.A.S."
                placeholderTextColor={colors.textSecondary}
              />
            </View>

            <View style={styles.inputGroupModal}>
              <Text style={[styles.modalInputLabel, { color: colors.textPrimary }]}>CUIT / CUIL *</Text>
              <TextInput
                style={[styles.modalInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                value={cuit}
                onChangeText={setCuit}
                placeholder="Ej: 30-71829384-9"
                placeholderTextColor={colors.textSecondary}
                keyboardType="numeric"
              />
            </View>

            <View style={styles.inputGroupModal}>
              <Text style={[styles.modalInputLabel, { color: colors.textPrimary }]}>Condición ante el IVA *</Text>
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                {(['Monotributo', 'Responsable Inscripto', 'Exento'] as const).map((cond) => {
                  const isActive = taxCondition === cond;
                  return (
                    <TouchableOpacity
                      key={cond}
                      style={[
                        styles.statusTag,
                        { backgroundColor: colors.background, borderColor: colors.border, borderWidth: 1 },
                        isActive && { backgroundColor: colors.primary, borderColor: colors.primary },
                      ]}
                      onPress={() => setTaxCondition(cond)}
                    >
                      <Text style={[styles.historyStatus, { color: colors.textSecondary }, isActive && { color: '#FFFFFF', fontWeight: 'bold' }]}>
                        {cond}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            <View style={styles.inputGroupModal}>
              <Text style={[styles.modalInputLabel, { color: colors.textPrimary }]}>Dirección Comercial / Punto de Despacho *</Text>
              <TextInput
                style={[styles.modalInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                value={address}
                onChangeText={setAddress}
                placeholder="Ej: Av. Cabildo 2400, CABA"
                placeholderTextColor={colors.textSecondary}
              />
            </View>

            <TouchableOpacity style={[styles.confirmWithdrawBtn, { backgroundColor: colors.primary }]} onPress={handleSaveFiscal}>
              <MaterialIcons name="check" size={20} color="#FFFFFF" style={{ marginRight: 6 }} />
              <Text style={styles.confirmWithdrawText}>Guardar Datos Fiscales</Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.modalCloseBtn} onPress={() => setFiscalModalVisible(false)}>
              <Text style={[styles.modalCloseText, { color: colors.textSecondary }]}>Cancelar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* MODAL CONFIGURACIÓN DE VIDRIERA PÚBLICA DE TIENDA OFICIAL */}
      <Modal
        visible={isStoreConfigModalVisible}
        transparent={true}
        animationType="slide"
        onRequestClose={() =>
          handleSafeClose(router, '/(tabs)', () => {
            setIsSavingStoreConfig(false);
            setStoreConfigModalVisible(false);
          })
        }
      >
        <View style={[styles.modalBg, { backgroundColor: colors.overlay }]}>
          <View style={[styles.modalContent, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
            <View style={[styles.modalTitleRow, { justifyContent: 'space-between' }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                <MaterialIcons name="storefront" size={24} color={colors.primary} />
                <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>Configurar Vidriera de Tienda</Text>
              </View>
              <TouchableOpacity
                onPress={() =>
                  handleSafeClose(router, '/(tabs)', () => {
                    setIsSavingStoreConfig(false);
                    setStoreConfigModalVisible(false);
                  })
                }
              >
                <MaterialIcons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
            <Text style={[styles.modalSubTitle, { color: colors.textSecondary }]}>
              Personaliza la información comercial que verán tus compradores al visitar tu tienda en Noon Market.
            </Text>

            <View style={styles.inputGroupModal}>
              <Text style={[styles.modalInputLabel, { color: colors.textPrimary }]}>Nombre Comercial de la Tienda (storeName) *</Text>
              <TextInput
                style={[styles.modalInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                value={storeName}
                onChangeText={setStoreName}
                placeholder="Ej: IvanProf Insumos Oficial"
                placeholderTextColor={colors.textSecondary}
              />
            </View>

            <View style={styles.inputGroupModal}>
              <Text style={[styles.modalInputLabel, { color: colors.textPrimary }]}>Dirección de Retiro / Despacho (pickupAddress) *</Text>
              <TextInput
                style={[styles.modalInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                value={pickupAddress}
                onChangeText={setPickupAddress}
                placeholder="Ej: Av. Cabildo 2400, CABA"
                placeholderTextColor={colors.textSecondary}
              />
            </View>

            <View style={styles.inputGroupModal}>
              <Text style={[styles.modalInputLabel, { color: colors.textPrimary }]}>Días y Horarios de Atención Comercial (storeHours)</Text>
              <TextInput
                style={[styles.modalInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                value={storeHours}
                onChangeText={setStoreHours}
                placeholder="Ej: Lun a Vie 9 a 18 hs • Sáb 9 a 13 hs"
                placeholderTextColor={colors.textSecondary}
              />
            </View>

            <View style={styles.inputGroupModal}>
              <Text style={[styles.modalInputLabel, { color: colors.textPrimary }]}>Descripción Comercial de la Tienda (storeDescription)</Text>
              <TextInput
                style={[
                  styles.modalInput,
                  {
                    backgroundColor: colors.background,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                    minHeight: 72,
                    textAlignVertical: 'top',
                  },
                ]}
                value={storeDescription}
                onChangeText={setStoreDescription}
                multiline
                placeholder="Describe los insumos y marcas que comercializa tu tienda..."
                placeholderTextColor={colors.textSecondary}
              />
            </View>

            <View style={styles.inputGroupModal}>
              <Text style={[styles.modalInputLabel, { color: colors.textPrimary }]}>
                Instagram comercial (opcional)
              </Text>
              <TextInput
                style={[styles.modalInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                value={storeInstagram}
                onChangeText={setStoreInstagram}
                autoCapitalize="none"
                placeholder="Ej: @estudio.jazmin"
                placeholderTextColor={colors.textSecondary}
              />
            </View>

            <TouchableOpacity
              style={[styles.confirmWithdrawBtn, { backgroundColor: colors.primary }, isSavingStoreConfig && { opacity: 0.6 }]}
              onPress={handleSaveStoreConfig}
              disabled={isSavingStoreConfig}
            >
              {isSavingStoreConfig ? (
                <>
                  <ActivityIndicator color="#FFFFFF" size="small" style={{ marginRight: 8 }} />
                  <Text style={styles.confirmWithdrawText}>Guardando...</Text>
                </>
              ) : (
                <>
                  <MaterialIcons name="check" size={20} color="#FFFFFF" style={{ marginRight: 6 }} />
                  <Text style={styles.confirmWithdrawText}>Guardar Configuración de Tienda</Text>
                </>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.modalCloseBtn}
              onPress={() =>
                handleSafeClose(router, '/(tabs)', () => {
                  setIsSavingStoreConfig(false);
                  setStoreConfigModalVisible(false);
                })
              }
            >
              <Text style={[styles.modalCloseText, { color: colors.textSecondary }]}>Cancelar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <AccountSettingsSection />

      <View style={{ height: 40 }} />
    </ScrollView>
  );
};

export default function ProfileScreen() {
  const { activeMode } = useRole();
  const { colors } = useTheme();

  return (
    <SafeAreaView
      edges={['bottom', 'left', 'right']}
      style={{ flex: 1, backgroundColor: colors.background }}
    >
      {activeMode === 'seller' ? (
        <ProviderProfile />
      ) : activeMode === 'professional' ? (
        <ProfessionalProfileView />
      ) : (
        <ConsumerProfile />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  headerCard: {
    alignItems: 'center',
    paddingVertical: 24,
    paddingHorizontal: 16,
    marginHorizontal: 16,
    marginTop: 16,
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
  avatarRow: {
    position: 'relative',
    alignItems: 'center',
    marginBottom: 12,
  },
  avatarPlaceholder: {
    width: 84,
    height: 84,
    borderRadius: 42,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderWidth: 2,
  },
  avatarImg: {
    width: '100%',
    height: '100%',
  },
  editButton: {
    position: 'absolute',
    bottom: 0,
    right: -4,
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
  },
  userName: {
    fontSize: 22,
    fontWeight: 'bold',
  },
  userEmail: {
    fontSize: 13,
    marginTop: 2,
  },
  statsContainer: {
    flexDirection: 'row',
    marginTop: 20,
    paddingTop: 16,
    borderTopWidth: 1,
    width: '100%',
    justifyContent: 'space-evenly',
    alignItems: 'center',
  },
  statBox: { alignItems: 'center' },
  statDivider: { width: 1, height: 28 },
  statNumber: { fontSize: 20, fontWeight: 'bold' },
  statLabel: { fontSize: 12, marginTop: 2 },

  cbuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },

  themeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  themeRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    flexShrink: 1,
  },
  themeRowTitle: {
    fontSize: 15,
    fontWeight: 'bold',
    flexShrink: 1,
  },
  themeRowSub: {
    fontSize: 12,
    marginTop: 2,
    flexShrink: 1,
  },

  qrCodeContainer: {
    alignItems: 'center',
    marginHorizontal: 16,
    marginTop: 16,
    padding: 20,
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
  qrHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  qrCodeTitle: { fontSize: 17, fontWeight: 'bold' },
  qrBookingInfo: { fontSize: 14, marginBottom: 2 },
  qrBookingId: { fontSize: 12, fontWeight: 'bold', marginBottom: 16 },
  qrCodeBox: {
    padding: 16,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    marginBottom: 16,
  },
  qrNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  qrCodeSub: { fontSize: 12, lineHeight: 16, flex: 1 },

  section: { padding: 20 },
  sectionTitle: { fontSize: 18, fontWeight: 'bold', marginBottom: 14 },
  historyCard: {
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
  },
  historyTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  historyDateBox: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    width: 44,
    height: 44,
    marginRight: 14,
  },
  historyInfo: { flex: 1 },
  historyTitle: { fontSize: 15, fontWeight: 'bold', marginBottom: 2 },
  historySubtitle: { fontSize: 12, marginBottom: 4 },
  historyAmount: { fontSize: 11 },
  statusTag: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  historyStatus: { fontSize: 10, fontWeight: '800' },

  wsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: 8,
    marginTop: 10,
  },
  wsBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: 'bold',
  },

  walletBox: {
    borderRadius: 16,
    padding: 18,
    marginBottom: 16,
    borderWidth: 1,
    alignItems: 'center',
    overflow: 'hidden',
  },
  walletTitle: { fontSize: 12, textTransform: 'uppercase', fontWeight: 'bold', marginBottom: 4 },
  walletAmount: { fontSize: 32, fontWeight: '900', marginBottom: 4 },
  walletSub: { fontSize: 12, textAlign: 'center', marginBottom: 16, width: '100%' },

  walletActionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    width: '100%',
  },
  withdrawCardBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 12,
    overflow: 'hidden',
  },
  withdrawCardBtnText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 13,
    flexShrink: 1,
    textAlign: 'center',
  },
  cbuCardBtn: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
  },
  cbuCardBtnText: {
    fontWeight: 'bold',
    fontSize: 13,
    flexShrink: 1,
    textAlign: 'center',
  },

  actionBtnPrimary: {
    flexDirection: 'row',
    padding: 16,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  actionBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: 'bold' },
  actionBtnSecondary: {
    flexDirection: 'row',
    padding: 16,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
    borderWidth: 1,
  },
  actionBtnSecondaryText: { fontSize: 14, fontWeight: 'bold' },
  actionBtnOutline: {
    flexDirection: 'row',
    padding: 16,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
    borderWidth: 1,
  },
  actionBtnOutlineText: { fontSize: 14, fontWeight: '600' },
  btnIcon: { marginRight: 10 },

  balanceContainer: {
    margin: 16,
    padding: 24,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
  },
  balanceTitle: { fontSize: 13, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 8 },
  balanceAmount: { fontSize: 36, fontWeight: '900', marginBottom: 20, fontFamily: 'monospace' },
  withdrawButton: {
    flexDirection: 'row',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 24,
    alignItems: 'center',
  },
  withdrawText: { color: '#FFFFFF', fontWeight: 'bold', fontSize: 14 },

  providerActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 12,
  },
  providerActionIconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  providerActionTextContainer: { flex: 1 },
  providerActionTitle: { fontSize: 15, fontWeight: 'bold', marginBottom: 2 },
  providerActionSub: { fontSize: 12 },

  officialBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  officialBadgeText: { fontSize: 11, fontWeight: 'bold' },

  /* Ficha Fiscal en Perfil Provider */
  fiscalBoxCard: {
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  fiscalBoxTitle: {
    fontSize: 15,
    fontWeight: 'bold',
    flexShrink: 1,
  },
  editFiscalBtnSmall: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    flexShrink: 0,
  },
  editFiscalBtnSmallText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: 'bold',
  },
  fiscalInfoGrid: {
    gap: 2,
  },
  fiscalInfoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
    marginVertical: 4,
  },
  fiscalInfoLabel: {
    fontSize: 12,
    flexShrink: 0,
  },
  fiscalInfoValue: {
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
    flexShrink: 1,
    textAlign: 'right',
    flexWrap: 'wrap',
  },

  /* Modal CBU / Retiro / Fiscal */
  modalBg: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalContent: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 24,
    borderTopWidth: 1,
  },
  modalTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 6 },
  modalTitle: { fontSize: 18, fontWeight: 'bold' },
  modalSubTitle: { fontSize: 13, lineHeight: 18, marginBottom: 18 },
  inputGroupModal: { marginBottom: 14 },
  modalInputLabel: { fontSize: 13, fontWeight: 'bold', marginBottom: 6 },
  modalInput: {
    borderWidth: 1,
    borderRadius: 12,
    fontSize: 15,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  confirmWithdrawBtn: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 12,
    marginTop: 8,
    marginBottom: 10,
    overflow: 'hidden',
  },
  confirmWithdrawText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 15,
    flexShrink: 1,
    textAlign: 'center',
  },
  modalCloseBtn: { paddingVertical: 12, alignItems: 'center' },
  modalCloseText: { fontSize: 15 },

  /* Sección Ajustes y Eliminar Cuenta */
  settingsCard: {
    padding: 18,
    borderRadius: 16,
    borderWidth: 1,
    marginHorizontal: 16,
    marginTop: 16,
    marginBottom: 20,
  },
  settingsHeaderTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    marginBottom: 14,
  },
  settingItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  settingItemLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    flexShrink: 1,
  },
  settingItemTitle: {
    fontSize: 14,
    fontWeight: 'bold',
  },
  settingItemSub: {
    fontSize: 12,
    marginTop: 2,
  },
  deleteAccountBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 14,
    borderWidth: 1,
    marginTop: 12,
  },
  deleteAccountBtnText: {
    color: '#DC2626',
    fontWeight: 'bold',
    fontSize: 14,
  },

  /* Selector de Rol en la parte superior */
  roleSelectorCard: {
    marginHorizontal: 16,
    marginTop: 12,
    padding: 12,
    borderRadius: 16,
    borderWidth: 1,
  },
  roleSelectorLabel: {
    fontSize: 11,
    fontWeight: 'bold',
    letterSpacing: 0.8,
    marginBottom: 8,
  },
  roleTabsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  roleTabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  roleTabText: {
    fontSize: 13,
    fontWeight: '600',
  },

  /* Card Catálogo de Servicios Profesional */
  serviceCatalogCard: {
    borderRadius: 18,
    padding: 18,
    borderWidth: 1.5,
  },
  serviceIconBadge: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  serviceCatalogTitle: {
    fontSize: 16,
    fontWeight: 'bold',
  },
  serviceCatalogSub: {
    fontSize: 12,
    marginTop: 2,
    lineHeight: 16,
  },
  addServicePrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 14,
  },
  addServicePrimaryBtnText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 14,
  },

  /* Banner Profesional en Perfil Cliente */
  proBannerCard: {
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
  },
  proBannerIconBox: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  proBannerTitle: {
    fontSize: 15,
    fontWeight: 'bold',
  },
  proBannerSub: {
    fontSize: 12,
    marginTop: 2,
  },
});
