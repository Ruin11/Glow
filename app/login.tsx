import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  Alert,
  Modal,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth, UserRole } from '../context/AuthContext';
import { LEGAL_URLS, openExternalUrl } from '../constants/legal';
import { useTheme } from '../context/ThemeContext';
import { normalizePhone, validatePhoneInput } from '../services/validationService';
import { handleSafeClose } from '../utils/navigation';

export default function LoginScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { login, loginWithGoogle, loginWithFacebookCred, registerWithPhone } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Estados para modales y botones de autenticación
  const [loadingEmail, setLoadingEmail] = useState(false);
  const [loadingGoogle, setLoadingGoogle] = useState(false);
  const [loadingFacebook, setLoadingFacebook] = useState(false);

  // Modal Acceso con Teléfono
  const [isPhoneModalVisible, setPhoneModalVisible] = useState(false);
  const [phoneInput, setPhoneInput] = useState('');
  const [phoneName, setPhoneName] = useState('');
  const [selectedRole, setSelectedRole] = useState<UserRole>('CLIENTE');
  const [loadingPhone, setLoadingPhone] = useState(false);

  // Iniciar Sesión con Email y Contraseña
  const handleEmailLogin = async () => {
    if (!email.trim()) {
      Alert.alert('Campo Requerido', 'Por favor ingresa tu correo electrónico.');
      return;
    }
    if (!password) {
      Alert.alert('Campo Requerido', 'Por favor ingresa tu contraseña.');
      return;
    }
    if (password.includes(' ')) {
      Alert.alert('Contraseña Inválida', 'La contraseña no puede contener espacios.');
      return;
    }

    setLoadingEmail(true);
    try {
      await login(email.trim(), password);
      setLoadingEmail(false);
      router.replace('/roles' as any);
    } catch (error: any) {
      setLoadingEmail(false);
      let errorMessage = 'No se pudo iniciar sesión. Verifique sus datos.';

      if (
        error?.code === 'auth/invalid-credential' ||
        error?.code === 'auth/user-not-found' ||
        error?.code === 'auth/wrong-password'
      ) {
        errorMessage = 'Credenciales incorrectas. Verifique su correo y contraseña.';
      } else if (error?.code === 'auth/invalid-email') {
        errorMessage = 'El correo electrónico ingresado no es válido.';
      } else if (error?.code === 'auth/too-many-requests') {
        errorMessage = 'Demasiados intentos fallidos. Intente más tarde por seguridad.';
      } else if (error?.message) {
        errorMessage = error.message;
      }

      Alert.alert('Error de Inicio de Sesión', errorMessage);
    }
  };

  // Iniciar Sesión con Google
  const handleGoogleLogin = async () => {
    setLoadingGoogle(true);
    try {
      await loginWithGoogle();
      setLoadingGoogle(false);
      router.replace('/roles' as any);
    } catch (error: any) {
      setLoadingGoogle(false);
      if (error?.code === 'auth/popup-closed-by-user' || error?.code === 'auth/cancelled-popup-request') {
        return;
      }
      Alert.alert(
        'Error de Autenticación',
        error?.message || 'No se pudo iniciar sesión con Google. Intente nuevamente.'
      );
    }
  };

  // Iniciar Sesión con Facebook
  const handleFacebookLogin = async () => {
    setLoadingFacebook(true);
    try {
      const mockAccessToken = `fb_login_token_${Date.now()}`;
      await loginWithFacebookCred(mockAccessToken, 'Usuario Facebook', 'CLIENTE');
      setLoadingFacebook(false);
      router.replace('/roles' as any);
    } catch (error: any) {
      setLoadingFacebook(false);
      Alert.alert(
        'Error de Autenticación',
        error?.message || 'No se pudo iniciar sesión con Facebook. Intente nuevamente.'
      );
    }
  };

  // Iniciar Sesión con Teléfono / SMS OTP
  const handlePhoneLoginSubmit = async () => {
    const valRes = validatePhoneInput(phoneInput);
    if (!valRes.isValid) {
      Alert.alert('Teléfono Inválido', 'Por favor ingresa un número de teléfono válido.');
      return;
    }

    setLoadingPhone(true);
    try {
      const normalized = normalizePhone(phoneInput);
      await registerWithPhone(normalized, phoneName.trim() || 'Usuario Teléfono', selectedRole);
      setLoadingPhone(false);
      setPhoneModalVisible(false);
      router.replace('/roles' as any);
    } catch (error: any) {
      setLoadingPhone(false);
      Alert.alert('Error de Autenticación por Teléfono', error?.message || 'No se pudo ingresar.');
    }
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top']}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[styles.scrollContent, { paddingTop: 16, paddingBottom: 100 }]}>
        
        {/* Header Branding */}
        <View style={styles.brandHeader}>
          <TouchableOpacity
            style={[styles.backBtn, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}
            onPress={() => handleSafeClose(router, '/')}
          >
            <MaterialIcons name="arrow-back" size={22} color={colors.textPrimary} />
          </TouchableOpacity>
          <Text style={[styles.title, { color: colors.primary }]}>Iniciar Sesión</Text>
          <Text style={[styles.subTitle, { color: colors.textSecondary }]}>
            Ingresa a tu cuenta para continuar
          </Text>
        </View>

        {/* 1. Acceso Tradicional: Email y Contraseña */}
        <View style={styles.formContainer}>
          <View style={styles.inputGroup}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>Correo electrónico</Text>
            <View style={[styles.inputWrapper, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
              <MaterialIcons name="email" size={20} color={colors.textSecondary} style={styles.inputIcon} />
              <TextInput
                style={[styles.input, { color: colors.textPrimary }]}
                placeholder="Correo electrónico"
                placeholderTextColor={colors.textSecondary}
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoCapitalize="none"
              />
            </View>
          </View>

          <View style={styles.inputGroup}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>Contraseña</Text>
            <View style={[styles.inputWrapper, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
              <MaterialIcons name="lock-outline" size={20} color={colors.textSecondary} style={styles.inputIcon} />
              <TextInput
                style={[styles.input, { color: colors.textPrimary }]}
                placeholder="Contraseña"
                placeholderTextColor={colors.textSecondary}
                value={password}
                onChangeText={(text) => {
                  if (!text.includes(' ')) setPassword(text);
                }}
                secureTextEntry={!showPassword}
              />
              <TouchableOpacity onPress={() => setShowPassword(!showPassword)}>
                <MaterialIcons
                  name={showPassword ? 'visibility-off' : 'visibility'}
                  size={20}
                  color={colors.textSecondary}
                />
              </TouchableOpacity>
            </View>
          </View>

          {/* Botón Iniciar Sesión */}
          <TouchableOpacity
            style={[styles.submitBtn, { backgroundColor: colors.primary }]}
            onPress={handleEmailLogin}
            disabled={loadingEmail}
            activeOpacity={0.85}
          >
            {loadingEmail ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <>
                <Text style={styles.submitBtnText}>Iniciar Sesión</Text>
                <MaterialIcons name="login" size={20} color="#FFFFFF" style={{ marginLeft: 8 }} />
              </>
            )}
          </TouchableOpacity>

          <Text
            style={{
              fontSize: 12,
              color: colors.textSecondary,
              textAlign: 'center',
              lineHeight: 18,
              marginBottom: 8,
            }}
          >
            Al continuar, aceptás nuestros{' '}
            <Text
              style={{ color: colors.primary, fontWeight: 'bold', textDecorationLine: 'underline' }}
              onPress={() => openExternalUrl(LEGAL_URLS.terms)}
            >
              Términos y Condiciones
            </Text>{' '}
            y la{' '}
            <Text
              style={{ color: colors.primary, fontWeight: 'bold', textDecorationLine: 'underline' }}
              onPress={() => openExternalUrl(LEGAL_URLS.privacy)}
            >
              Política de Privacidad
            </Text>
            .
          </Text>

          {/* Separador */}
          <View style={{ flexDirection: 'row', alignItems: 'center', marginVertical: 8 }}>
            <View style={{ flex: 1, height: 1, backgroundColor: colors.divider }} />
            <Text style={{ marginHorizontal: 12, fontSize: 12, color: colors.textSecondary, fontWeight: 'bold' }}>
              O CONTINUAR CON
            </Text>
            <View style={{ flex: 1, height: 1, backgroundColor: colors.divider }} />
          </View>

          {/* 2. Botón Dedicado Google */}
          <TouchableOpacity
            style={[styles.socialButton, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}
            onPress={handleGoogleLogin}
            disabled={loadingGoogle}
            activeOpacity={0.85}
          >
            {loadingGoogle ? (
              <ActivityIndicator color={colors.primary} />
            ) : (
              <>
                <Text style={[styles.googleIconText, { color: colors.primary }]}>G</Text>
                <Text style={[styles.socialButtonText, { color: colors.textPrimary }]}>Continuar con Google</Text>
              </>
            )}
          </TouchableOpacity>

          {/* 3. Botón Dedicado Facebook */}
          <TouchableOpacity
            style={[styles.socialButton, styles.facebookButton]}
            onPress={handleFacebookLogin}
            disabled={loadingFacebook}
            activeOpacity={0.85}
          >
            {loadingFacebook ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <>
                <MaterialIcons name="facebook" size={22} color="#FFFFFF" style={styles.socialIconLeft} />
                <Text style={styles.facebookButtonText}>Continuar con Facebook</Text>
              </>
            )}
          </TouchableOpacity>

          {/* 4. Opción de Acceso con Número de Teléfono */}
          <TouchableOpacity
            style={[styles.socialButton, { backgroundColor: colors.cardBackground, borderColor: colors.primary }]}
            onPress={() => setPhoneModalVisible(true)}
            activeOpacity={0.85}
          >
            <MaterialIcons name="phone-android" size={20} color={colors.primary} style={styles.socialIconLeft} />
            <Text style={[styles.socialButtonText, { color: colors.primary }]}>
              Ingresar con Número de Teléfono (SMS)
            </Text>
          </TouchableOpacity>

          {/* 5. Enlace visible a Pantalla de Registro */}
          <View style={styles.footerRow}>
            <Text style={[styles.footerText, { color: colors.textSecondary }]}>¿Aún no tienes cuenta en Noon?</Text>
            <TouchableOpacity onPress={() => router.push('/register' as any)}>
              <Text style={[styles.linkText, { color: colors.primary }]}>Registrarme</Text>
            </TouchableOpacity>
          </View>

        </View>
      </ScrollView>

      {/* Modal para Inicio de Sesión / Acceso por Teléfono */}
      <Modal visible={isPhoneModalVisible} transparent={true} animationType="slide">
        <View style={[styles.modalBg, { backgroundColor: colors.overlay }]}>
          <View style={[styles.modalContent, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <MaterialIcons name="phone-android" size={24} color={colors.primary} />
                <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>Acceso con Teléfono</Text>
              </View>
              <TouchableOpacity onPress={() => setPhoneModalVisible(false)}>
                <MaterialIcons name="close" size={22} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <Text style={[styles.modalSubTitle, { color: colors.textSecondary }]}>
              Ingresa tu número telefónico para autenticarte mediante código SMS OTP.
            </Text>

            <View style={styles.inputGroupModal}>
              <Text style={[styles.label, { color: colors.textPrimary }]}>Número de Teléfono</Text>
              <TextInput
                style={[styles.modalInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                value={phoneInput}
                onChangeText={setPhoneInput}
                placeholder="Ej: +54 9 11 5555 4321"
                placeholderTextColor={colors.textSecondary}
                keyboardType="phone-pad"
              />
            </View>

            <View style={styles.inputGroupModal}>
              <Text style={[styles.label, { color: colors.textPrimary }]}>Nombre de Usuario (Opcional)</Text>
              <TextInput
                style={[styles.modalInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
                value={phoneName}
                onChangeText={setPhoneName}
                placeholder="Ej: Sofía Martinez"
                placeholderTextColor={colors.textSecondary}
              />
            </View>

            <TouchableOpacity
              style={[styles.submitBtn, { backgroundColor: colors.primary, marginTop: 16 }]}
              onPress={handlePhoneLoginSubmit}
              disabled={loadingPhone}
            >
              {loadingPhone ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.submitBtnText}>Enviar Código SMS & Entrar</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 24,
    paddingTop: 54,
    paddingBottom: 40,
  },
  brandHeader: {
    marginBottom: 28,
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    marginBottom: 16,
  },
  title: {
    fontFamily: 'monospace',
    fontSize: 48,
    fontWeight: '900',
    letterSpacing: -1,
    marginBottom: 4,
  },
  subTitle: {
    fontSize: 14,
  },
  formContainer: {
    gap: 14,
  },
  inputGroup: {
    gap: 6,
  },
  label: {
    fontSize: 13,
    fontWeight: 'bold',
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 52,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
  },
  inputIcon: {
    marginRight: 10,
  },
  input: {
    flex: 1,
    fontSize: 14,
    height: '100%',
  },
  submitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 52,
    borderRadius: 26,
    marginTop: 6,
  },
  submitBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: 'bold',
  },
  socialButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 52,
    borderRadius: 26,
    borderWidth: 1,
    paddingHorizontal: 16,
  },
  facebookButton: {
    backgroundColor: '#1877F2',
    borderColor: '#1877F2',
  },
  facebookButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: 'bold',
  },
  googleIconText: {
    fontSize: 18,
    fontWeight: 'bold',
    marginRight: 10,
  },
  socialIconLeft: {
    marginRight: 10,
  },
  socialButtonText: {
    fontSize: 15,
    fontWeight: 'bold',
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 6,
    marginTop: 16,
  },
  footerText: {
    fontSize: 14,
  },
  linkText: {
    fontSize: 14,
    fontWeight: 'bold',
  },
  modalBg: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalContent: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 24,
    borderWidth: 1,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: 'bold',
  },
  modalSubTitle: {
    fontSize: 13,
    marginBottom: 18,
  },
  inputGroupModal: {
    gap: 6,
    marginBottom: 12,
  },
  modalInput: {
    height: 50,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    fontSize: 14,
  },
});
