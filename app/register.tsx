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
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth, UserRole } from '../context/AuthContext';
import { LEGAL_URLS, openExternalUrl } from '../constants/legal';
import { useTheme } from '../context/ThemeContext';
import { handleSafeClose } from '../utils/navigation';
import {
  validateFullName,
  validateEmailInput,
  validatePhoneInput,
  validatePasswordInput,
  normalizePhone,
} from '../services/validationService';

export default function RegisterScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { register } = useAuth();

  const [selectedRole, setSelectedRole] = useState<UserRole>('CLIENTE');

  // Campos de formulario
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  // Errores inline
  const [fullNameError, setFullNameError] = useState<string | undefined>();
  const [emailError, setEmailError] = useState<string | undefined>();
  const [phoneError, setPhoneError] = useState<string | undefined>();
  const [passwordError, setPasswordError] = useState<string | undefined>();
  const [confirmPasswordError, setConfirmPasswordError] = useState<string | undefined>();

  // Manejadores con validación y sanitización (Permiten espacios en nombre y teléfono)
  const handleFullNameChange = (text: string) => {
    const valRes = validateFullName(text);
    setFullName(valRes.sanitized);
    if (text.length > 0 && !valRes.isValid) {
      setFullNameError(valRes.error);
    } else {
      setFullNameError(undefined);
    }
  };

  const handleEmailChange = (text: string) => {
    const valRes = validateEmailInput(text);
    setEmail(valRes.sanitized);
    if (text.length > 0 && !valRes.isValid) {
      setEmailError(valRes.error);
    } else {
      setEmailError(undefined);
    }
  };

  const handlePhoneChange = (text: string) => {
    const valRes = validatePhoneInput(text);
    setPhone(text);
    if (text.length > 0 && !valRes.isValid) {
      setPhoneError(valRes.error);
    } else {
      setPhoneError(undefined);
    }
  };

  const handlePasswordChange = (text: string) => {
    // RESTRICCIÓN ESTRICTA DE ESPACIOS EN CONTRASEÑA
    if (text.includes(' ')) {
      setPasswordError('La contraseña no puede contener espacios.');
      return;
    }
    setPassword(text);
    const valRes = validatePasswordInput(text);
    if (text.length > 0 && !valRes.isValid) {
      setPasswordError(valRes.error);
    } else {
      setPasswordError(undefined);
    }

    if (confirmPassword.length > 0 && text !== confirmPassword) {
      setConfirmPasswordError('Las contraseñas no coinciden.');
    } else {
      setConfirmPasswordError(undefined);
    }
  };

  const handleConfirmPasswordChange = (text: string) => {
    if (text.includes(' ')) {
      setConfirmPasswordError('La contraseña no puede contener espacios.');
      return;
    }
    setConfirmPassword(text);
    if (text !== password) {
      setConfirmPasswordError('Las contraseñas no coinciden.');
    } else {
      setConfirmPasswordError(undefined);
    }
  };

  // Evaluación estricta de validez del formulario
  const isFullNameValid = validateFullName(fullName).isValid;
  const isEmailValid = validateEmailInput(email).isValid;
  const isPhoneValid = phone.length === 0 || validatePhoneInput(phone).isValid;
  const isPasswordValid = validatePasswordInput(password).isValid;
  const isConfirmValid = confirmPassword === password && confirmPassword.length > 0;

  const isFormValid =
    isFullNameValid &&
    isEmailValid &&
    isPhoneValid &&
    isPasswordValid &&
    isConfirmValid &&
    !fullNameError &&
    !emailError &&
    !phoneError &&
    !passwordError &&
    !confirmPasswordError;

  const handleRegister = async () => {
    if (!isFormValid) {
      Alert.alert('Datos Inválidos', 'Por favor corregí los campos marcados antes de continuar.');
      return;
    }

    setLoading(true);
    try {
      const normalizedPhone = normalizePhone(phone);
      await register(email.trim(), password, fullName.trim(), selectedRole, normalizedPhone);

      setLoading(false);
      Alert.alert(
        '✨ ¡Cuenta Creada!',
        `Bienvenido/a a Noon como ${selectedRole}. Tu perfil ha sido registrado con éxito de forma segura.`,
        [
          {
            text: 'Comenzar',
            onPress: () => router.replace('/roles' as any),
          },
        ]
      );
    } catch (error: any) {
      setLoading(false);
      let errorMessage = 'No se pudo completar el registro. Intenta nuevamente.';

      if (error?.code === 'auth/email-already-in-use') {
        errorMessage = 'Este correo electrónico ya se encuentra registrado. Inicia sesión.';
      } else if (error?.code === 'auth/invalid-email') {
        errorMessage = 'El correo electrónico ingresado no tiene un formato válido.';
      } else if (error?.code === 'auth/weak-password') {
        errorMessage = 'La contraseña es muy débil. Debe cumplir las políticas de seguridad.';
      } else if (error?.message) {
        errorMessage = error.message;
      }

      Alert.alert('Error de Registro', errorMessage);
    }
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top']}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[styles.scrollContent, { paddingBottom: 100 }]}>
        
        {/* Header Branding */}
        <View style={styles.brandHeader}>
          <TouchableOpacity
            style={[styles.backBtn, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}
            onPress={() => handleSafeClose(router, '/')}
          >
            <MaterialIcons name="arrow-back" size={22} color={colors.textPrimary} />
          </TouchableOpacity>
          <Text style={[styles.title, { color: colors.primary }]}>NOON</Text>
          <Text style={[styles.subTitle, { color: colors.textSecondary }]}>
            Crea tu cuenta para acceder a la red de belleza
          </Text>
        </View>

        {/* Selección de Rol (Chips) */}
        <View style={styles.roleSelectionBox}>
          <Text style={[styles.label, { color: colors.textPrimary }]}>Selecciona tu Rol</Text>
          <View style={styles.roleChipsRow}>
            {(
              [
                { role: 'CLIENTE', label: 'Clienta / Cliente', icon: 'person' },
                { role: 'PROFESIONAL', label: 'Profesional', icon: 'content-cut' },
                { role: 'MARKET', label: 'Vendedor / Market', icon: 'storefront' },
              ] as const
            ).map((item) => {
              const isSelected = selectedRole === item.role;
              return (
                <TouchableOpacity
                  key={item.role}
                  style={[
                    styles.roleChip,
                    { backgroundColor: colors.cardBackground, borderColor: colors.border },
                    isSelected && { backgroundColor: colors.primary, borderColor: colors.primary },
                  ]}
                  onPress={() => setSelectedRole(item.role)}
                  activeOpacity={0.8}
                >
                  <MaterialIcons
                    name={item.icon as any}
                    size={16}
                    color={isSelected ? '#FFFFFF' : colors.textSecondary}
                    style={{ marginRight: 6 }}
                  />
                  <Text
                    style={[
                      styles.roleChipText,
                      { color: colors.textSecondary },
                      isSelected && { color: '#FFFFFF', fontWeight: 'bold' },
                    ]}
                  >
                    {item.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {/* Formulario Directo de Registro */}
        <View style={styles.formContainer}>
          
          {/* Nombre Completo */}
          <View style={styles.inputGroup}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>Nombre Completo *</Text>
            <View
              style={[
                styles.inputWrapper,
                { backgroundColor: colors.cardBackground, borderColor: colors.border },
                fullNameError && { borderColor: '#EF4444', borderWidth: 1.5 },
              ]}
            >
              <MaterialIcons name="person-outline" size={20} color={fullNameError ? '#EF4444' : colors.textSecondary} style={styles.inputIcon} />
              <TextInput
                style={[styles.input, { color: colors.textPrimary }]}
                placeholder="Ej: María Rodríguez"
                placeholderTextColor={colors.textSecondary}
                value={fullName}
                onChangeText={handleFullNameChange}
                autoCapitalize="words"
              />
            </View>
            {fullNameError && (
              <View style={styles.errorInlineRow}>
                <MaterialIcons name="error-outline" size={14} color="#EF4444" style={{ marginRight: 4 }} />
                <Text style={styles.errorInlineText}>{fullNameError}</Text>
              </View>
            )}
          </View>

          {/* Email */}
          <View style={styles.inputGroup}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>Correo Electrónico *</Text>
            <View
              style={[
                styles.inputWrapper,
                { backgroundColor: colors.cardBackground, borderColor: colors.border },
                emailError && { borderColor: '#EF4444', borderWidth: 1.5 },
              ]}
            >
              <MaterialIcons name="email" size={20} color={emailError ? '#EF4444' : colors.textSecondary} style={styles.inputIcon} />
              <TextInput
                style={[styles.input, { color: colors.textPrimary }]}
                placeholder="tuemail@ejemplo.com"
                placeholderTextColor={colors.textSecondary}
                value={email}
                onChangeText={handleEmailChange}
                keyboardType="email-address"
                autoCapitalize="none"
              />
            </View>
            {emailError && (
              <View style={styles.errorInlineRow}>
                <MaterialIcons name="error-outline" size={14} color="#EF4444" style={{ marginRight: 4 }} />
                <Text style={styles.errorInlineText}>{emailError}</Text>
              </View>
            )}
          </View>

          {/* Teléfono (Opcional/Formateable con espacios) */}
          <View style={styles.inputGroup}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>Número de Teléfono (Opcional)</Text>
            <View
              style={[
                styles.inputWrapper,
                { backgroundColor: colors.cardBackground, borderColor: colors.border },
                phoneError && { borderColor: '#EF4444', borderWidth: 1.5 },
              ]}
            >
              <MaterialIcons name="phone" size={20} color={phoneError ? '#EF4444' : colors.textSecondary} style={styles.inputIcon} />
              <TextInput
                style={[styles.input, { color: colors.textPrimary }]}
                placeholder="Ej: +54 9 11 5555 4321"
                placeholderTextColor={colors.textSecondary}
                value={phone}
                onChangeText={handlePhoneChange}
                keyboardType="phone-pad"
              />
            </View>
            {phoneError && (
              <View style={styles.errorInlineRow}>
                <MaterialIcons name="error-outline" size={14} color="#EF4444" style={{ marginRight: 4 }} />
                <Text style={styles.errorInlineText}>{phoneError}</Text>
              </View>
            )}
          </View>

          {/* Contraseña */}
          <View style={styles.inputGroup}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>Contraseña *</Text>
            <View
              style={[
                styles.inputWrapper,
                { backgroundColor: colors.cardBackground, borderColor: colors.border },
                passwordError && { borderColor: '#EF4444', borderWidth: 1.5 },
              ]}
            >
              <MaterialIcons name="lock-outline" size={20} color={passwordError ? '#EF4444' : colors.textSecondary} style={styles.inputIcon} />
              <TextInput
                style={[styles.input, { color: colors.textPrimary }]}
                placeholder="Mínimo 8 caracteres (1 mayúscula, 1 número, 1 símbolo)"
                placeholderTextColor={colors.textSecondary}
                value={password}
                onChangeText={handlePasswordChange}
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
            {passwordError && (
              <View style={styles.errorInlineRow}>
                <MaterialIcons name="error-outline" size={14} color="#EF4444" style={{ marginRight: 4 }} />
                <Text style={styles.errorInlineText}>{passwordError}</Text>
              </View>
            )}
          </View>

          {/* Confirmar Contraseña */}
          <View style={styles.inputGroup}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>Confirmar Contraseña *</Text>
            <View
              style={[
                styles.inputWrapper,
                { backgroundColor: colors.cardBackground, borderColor: colors.border },
                confirmPasswordError && { borderColor: '#EF4444', borderWidth: 1.5 },
              ]}
            >
              <MaterialIcons name="lock" size={20} color={confirmPasswordError ? '#EF4444' : colors.textSecondary} style={styles.inputIcon} />
              <TextInput
                style={[styles.input, { color: colors.textPrimary }]}
                placeholder="Repite tu contraseña"
                placeholderTextColor={colors.textSecondary}
                value={confirmPassword}
                onChangeText={handleConfirmPasswordChange}
                secureTextEntry={!showPassword}
              />
            </View>
            {confirmPasswordError && (
              <View style={styles.errorInlineRow}>
                <MaterialIcons name="error-outline" size={14} color="#EF4444" style={{ marginRight: 4 }} />
                <Text style={styles.errorInlineText}>{confirmPasswordError}</Text>
              </View>
            )}
          </View>

          {/* Botón Submit */}
          <TouchableOpacity
            style={[
              styles.submitBtn,
              { backgroundColor: colors.primary },
              (!isFormValid || loading) && { opacity: 0.4 },
            ]}
            onPress={handleRegister}
            disabled={!isFormValid || loading}
            activeOpacity={0.85}
          >
            {loading ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <>
                <Text style={styles.submitBtnText}>Crear Mi Cuenta</Text>
                <MaterialIcons name="arrow-forward" size={20} color="#FFFFFF" style={{ marginLeft: 6 }} />
              </>
            )}
          </TouchableOpacity>

          <Text
            style={{
              fontSize: 12,
              color: colors.textSecondary,
              textAlign: 'center',
              lineHeight: 18,
              marginTop: 10,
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

          {/* Redirección a Login */}
          <View style={styles.footerRow}>
            <Text style={[styles.footerText, { color: colors.textSecondary }]}>¿Ya tienes una cuenta?</Text>
            <TouchableOpacity onPress={() => router.push('/login' as any)}>
              <Text style={[styles.linkText, { color: colors.primary }]}>Iniciar Sesión</Text>
            </TouchableOpacity>
          </View>

        </View>
      </ScrollView>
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
    marginBottom: 20,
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
    fontSize: 42,
    fontWeight: '900',
    letterSpacing: -1,
    marginBottom: 4,
  },
  subTitle: {
    fontSize: 14,
  },
  roleSelectionBox: {
    marginBottom: 20,
  },
  roleChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  roleChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 20,
    borderWidth: 1,
  },
  roleChipText: {
    fontSize: 12,
  },
  formContainer: {
    gap: 16,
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
  errorInlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
    paddingLeft: 2,
  },
  errorInlineText: {
    color: '#EF4444',
    fontSize: 12,
    fontWeight: '500',
  },
  submitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 54,
    borderRadius: 27,
    marginTop: 10,
  },
  submitBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: 'bold',
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 6,
    marginTop: 12,
  },
  footerText: {
    fontSize: 14,
  },
  linkText: {
    fontSize: 14,
    fontWeight: 'bold',
  },
});
