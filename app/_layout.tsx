import { type ErrorBoundaryProps, Stack, useRouter, useSegments } from 'expo-router';
import React, { useEffect } from 'react';
import { LogBox, Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

LogBox.ignoreLogs([
  'setLayoutAnimationEnabledExperimental',
  'Cannot connect to Expo CLI',
]);

import { AuthProvider, useAuth } from '../context/AuthContext';
import { BookingProvider } from '../context/BookingContext';
import { CartProvider } from '../context/CartContext';
import { CatalogProvider } from '../context/CatalogContext';
import { FavoritesProvider } from '../context/FavoritesContext';
import { RoleProvider } from '../context/RoleContext';
import { ThemeProvider, useTheme } from '../context/ThemeContext';

function RootContent() {
  const { colors, isDark } = useTheme();
  const isWeb = Platform.OS === 'web';
  const { user, loading } = useAuth();
  const router = useRouter();
  const segments = useSegments();

  const currentSegment = segments[0] as string | undefined;
  const isPublicLegalRoute =
    currentSegment === 'terminos' || currentSegment === 'privacidad';

  // Guard de sesión: si el usuario ya está autenticado, reemplazar ruta hacia /roles ("¿Cómo quieres usar Noon hoy?")
  useEffect(() => {
    if (loading) return;

    const isAuthEntryRoute =
      !currentSegment ||
      currentSegment === 'index' ||
      currentSegment === 'login' ||
      currentSegment === 'register';

    if (user && isAuthEntryRoute) {
      router.replace('/roles');
    }
  }, [user, loading, currentSegment]);

  return (
    <View style={[styles.outerContainer, { backgroundColor: isWeb ? (isDark ? '#000000' : '#F4F4F5') : colors.background }]}>
      <View
        style={[
          styles.appFrame,
          isWeb && (isPublicLegalRoute ? styles.webLegalFrame : styles.webFrame),
          { backgroundColor: colors.background },
        ]}
      >
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Screen name="index" />
          <Stack.Screen name="roles" />
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="terminos" />
          <Stack.Screen name="privacidad" />
          <Stack.Screen name="edit-profile" options={{ presentation: 'modal' }} />
          <Stack.Screen name="provider-catalog" />
          <Stack.Screen name="add-service" options={{ presentation: 'modal' }} />
          <Stack.Screen name="create-service" options={{ presentation: 'modal' }} />
          <Stack.Screen name="add-product" options={{ presentation: 'modal' }} />
          <Stack.Screen name="scan" />
          <Stack.Screen name="cart" />
          <Stack.Screen name="checkout" />
          <Stack.Screen name="order-success" />
          <Stack.Screen name="pago-resultado" />
          <Stack.Screen name="payment-success" />
          <Stack.Screen name="payment-callback" />
          <Stack.Screen name="my-purchases" />
          <Stack.Screen name="notifications" />
          <Stack.Screen name="booking/[id]" />
          <Stack.Screen name="product/[id]" />
          <Stack.Screen name="store/[id]" />
          <Stack.Screen name="salon/[id]" />
          <Stack.Screen name="seller/fiscal-settings" />
          <Stack.Screen name="plans" />
          <Stack.Screen name="membership" options={{ presentation: 'modal' }} />
        </Stack>
      </View>
    </View>
  );
}

export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.errorContainer} edges={['top', 'bottom']}>
        <ScrollView
          contentContainerStyle={styles.errorCardWrapper}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.errorCard}>
            <Text style={styles.errorBrand}>NOON</Text>
            <Text style={styles.errorTitle}>Ocurrió un inconveniente inesperado</Text>
            <Text style={styles.errorMessage}>
              No pudimos cargar esta pantalla correctamente. Podés reintentar ahora para continuar usando Noon.
            </Text>
            {Boolean(error?.message) && (
              <View style={styles.errorDetailBox}>
                <Text style={styles.errorDetailText} numberOfLines={4}>
                  {error.message}
                </Text>
              </View>
            )}
            <TouchableOpacity
              style={styles.errorRetryBtn}
              onPress={retry}
              activeOpacity={0.85}
            >
              <Text style={styles.errorRetryBtnText}>Reintentar</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <ThemeProvider>
          <RoleProvider>
            <FavoritesProvider>
              <CartProvider>
                <CatalogProvider>
                  <BookingProvider>
                    <RootContent />
                  </BookingProvider>
                </CatalogProvider>
              </CartProvider>
            </FavoritesProvider>
          </RoleProvider>
        </ThemeProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  outerContainer: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
  appFrame: {
    flex: 1,
    width: '100%',
  },
  webFrame: {
    maxWidth: 500,
    width: '100%',
    alignSelf: 'center',
    ...Platform.select({
      web: {
        boxShadow: '0px 4px 12px rgba(0, 0, 0, 0.15)',
      },
      default: {
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.15,
        shadowRadius: 12,
        elevation: 8,
      },
    }),
  },
  webLegalFrame: {
    maxWidth: 900,
    width: '100%',
    alignSelf: 'center',
    ...Platform.select({
      web: {
        boxShadow: '0px 4px 12px rgba(0, 0, 0, 0.15)',
      },
      default: {
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.15,
        shadowRadius: 12,
        elevation: 8,
      },
    }),
  },
  errorContainer: {
    flex: 1,
    backgroundColor: '#FAFAFA',
  },
  errorCardWrapper: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  errorCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E4E4E7',
    padding: 24,
    alignItems: 'center',
  },
  errorBrand: {
    fontSize: 22,
    fontWeight: '900',
    letterSpacing: 3,
    color: '#FB7185',
    marginBottom: 10,
  },
  errorTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#18181B',
    textAlign: 'center',
    marginBottom: 8,
  },
  errorMessage: {
    fontSize: 14,
    lineHeight: 20,
    color: '#71717A',
    textAlign: 'center',
    marginBottom: 16,
  },
  errorDetailBox: {
    width: '100%',
    backgroundColor: '#FFF1F2',
    borderColor: '#FECDD3',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 18,
  },
  errorDetailText: {
    fontSize: 12,
    color: '#9F1239',
    textAlign: 'center',
  },
  errorRetryBtn: {
    width: '100%',
    backgroundColor: '#FB7185',
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 20,
    alignItems: 'center',
  },
  errorRetryBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: 'bold',
  },
});
