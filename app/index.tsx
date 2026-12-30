import React, { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, Alert, ScrollView } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LEGAL_URLS, openExternalUrl } from '../constants/legal';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';

export default function WelcomeScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { loginWithGoogle, loginWithFacebookCred } = useAuth();
  const [loadingGoogle, setLoadingGoogle] = useState(false);
  const [loadingFacebook, setLoadingFacebook] = useState(false);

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

  const handleFacebookLogin = async () => {
    setLoadingFacebook(true);
    try {
      const mockAccessToken = `fb_welcome_token_${Date.now()}`;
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

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top']}>
      <ScrollView contentContainerStyle={[styles.container, { backgroundColor: colors.background, paddingBottom: 100 }]} showsVerticalScrollIndicator={false}>
      <View style={styles.brandContainer}>
        <Text style={[styles.title, { color: colors.primary }]}>NOON</Text>
        <Text style={[styles.tagline, { color: colors.textSecondary }]}>Reconectando la belleza.</Text>
      </View>

      <View style={styles.authContainer}>
        <Text style={[styles.welcomeText, { color: colors.textSecondary }]}>Bienvenida a Noon</Text>

        {/* 1. Email y Contraseña */}
        <TouchableOpacity
          style={[styles.emailButtonPrimary, { backgroundColor: colors.primary }]}
          onPress={() => router.push('/login' as any)}
        >
          <MaterialIcons name="email" size={20} color="#FFFFFF" style={{ marginRight: 8 }} />
          <Text style={styles.emailButtonPrimaryText}>Iniciar Sesión</Text>
        </TouchableOpacity>

        {/* 2. Crear Cuenta Nueva */}
        <TouchableOpacity
          style={[styles.emailButtonSecondary, { backgroundColor: colors.cardBackground, borderColor: colors.primary }]}
          onPress={() => router.push('/register' as any)}
        >
          <MaterialIcons name="person-add" size={20} color={colors.primary} style={{ marginRight: 8 }} />
          <Text style={[styles.emailButtonSecondaryText, { color: colors.primary }]}>Crear Cuenta Nueva</Text>
        </TouchableOpacity>

        <View style={{ flexDirection: 'row', alignItems: 'center', marginVertical: 14 }}>
          <View style={{ flex: 1, height: 1, backgroundColor: colors.divider }} />
          <Text style={{ marginHorizontal: 10, fontSize: 12, color: colors.textSecondary }}>o acceder con</Text>
          <View style={{ flex: 1, height: 1, backgroundColor: colors.divider }} />
        </View>

        {/* 3. Botón Dedicado Google */}
        <TouchableOpacity
          style={[styles.socialButton, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}
          onPress={handleGoogleLogin}
          disabled={loadingGoogle}
        >
          {loadingGoogle ? (
            <ActivityIndicator color={colors.primary} />
          ) : (
            <>
              <Text style={[styles.socialIcon, { color: colors.primary }]}>G</Text>
              <Text style={[styles.socialButtonText, { color: colors.textPrimary }]}>Continuar con Google</Text>
            </>
          )}
        </TouchableOpacity>

        {/* 4. Botón Dedicado Facebook */}
        <TouchableOpacity
          style={[styles.socialButton, styles.facebookButton]}
          onPress={handleFacebookLogin}
          disabled={loadingFacebook}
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

        {/* 5. Acceso con Teléfono / SMS */}
        <TouchableOpacity
          style={[styles.socialButton, { backgroundColor: colors.cardBackground, borderColor: colors.primary }]}
          onPress={() => router.push('/login' as any)}
        >
          <MaterialIcons name="phone-android" size={20} color={colors.primary} style={styles.socialIconLeft} />
          <Text style={[styles.socialButtonText, { color: colors.primary }]}>
            Acceso con Teléfono (SMS)
          </Text>
        </TouchableOpacity>
      </View>

      <Text style={[styles.termsText, { color: colors.textSecondary }]}>
        Al continuar, aceptás nuestros{' '}
        <Text
          style={[styles.linkText, { color: colors.primary, fontWeight: 'bold' }]}
          onPress={() => openExternalUrl(LEGAL_URLS.terms)}
        >
          Términos y Condiciones
        </Text>{' '}
        y la{' '}
        <Text
          style={[styles.linkText, { color: colors.primary, fontWeight: 'bold' }]}
          onPress={() => openExternalUrl(LEGAL_URLS.privacy)}
        >
          Política de Privacidad
        </Text>
        .
      </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    padding: 24,
    justifyContent: 'space-between',
  },
  brandContainer: {
    marginTop: 60,
    alignItems: 'center',
  },
  title: {
    fontFamily: 'monospace',
    fontSize: 58,
    fontWeight: '900',
    letterSpacing: -2,
    marginBottom: 8,
  },
  tagline: {
    fontSize: 15,
    fontWeight: '600',
    letterSpacing: 1,
  },
  authContainer: {
    width: '100%',
    paddingVertical: 20,
  },
  welcomeText: {
    fontSize: 15,
    textAlign: 'center',
    marginBottom: 16,
    fontWeight: '500',
  },
  emailButtonPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 52,
    borderRadius: 26,
    marginBottom: 10,
  },
  emailButtonPrimaryText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: 'bold',
  },
  emailButtonSecondary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 52,
    borderRadius: 26,
    borderWidth: 1.5,
    marginBottom: 6,
  },
  emailButtonSecondaryText: {
    fontSize: 15,
    fontWeight: 'bold',
  },
  socialButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 52,
    borderRadius: 26,
    marginBottom: 10,
    borderWidth: 1,
    paddingHorizontal: 16,
  },
  facebookButton: {
    backgroundColor: '#1877F2',
    borderColor: '#1877F2',
  },
  facebookButtonText: {
    fontSize: 15,
    fontWeight: 'bold',
    color: '#FFFFFF',
  },
  socialIcon: {
    position: 'absolute',
    left: 20,
    fontSize: 18,
    fontWeight: 'bold',
  },
  socialIconLeft: {
    position: 'absolute',
    left: 20,
  },
  socialButtonText: {
    fontSize: 15,
    fontWeight: 'bold',
  },
  termsText: {
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 20,
  },
  linkText: {
    textDecorationLine: 'underline',
  },
});
