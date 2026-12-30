import AsyncStorage from '@react-native-async-storage/async-storage';
import { getApp, getApps, initializeApp } from 'firebase/app';
import type { Auth } from 'firebase/auth';
// @ts-ignore - En React Native Metro resuelve `getReactNativePersistence` desde `@firebase/auth/dist/rn`
import { getAuth, getReactNativePersistence, initializeAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions } from 'firebase/functions';
import { getStorage } from 'firebase/storage';
import { Platform } from 'react-native';

// Valores públicos de la Web App de Firebase para el proyecto `glow-77ada`.
// Se usan como fallback explícito si un build de EAS se compila sin `.env` o sin
// variables `EXPO_PUBLIC_FIREBASE_*` cargadas en EAS Environment Variables.
const DEFAULT_PUBLIC_FIREBASE_CONFIG = {
    apiKey: 'AIzaSyA7eSz74MTdbHjvRXpEIPxAAxTXCbX2MQQ',
    authDomain: 'glow-77ada.firebaseapp.com',
    projectId: 'glow-77ada',
    storageBucket: 'glow-77ada.firebasestorage.app',
    messagingSenderId: '494106293608',
    appId: '1:494106293608:web:41ce7ca91e5a44902a52dd',
} as const;

const readEnvOrFallback = (envValue: string | undefined, fallback: string): string => {
    const trimmed = typeof envValue === 'string' ? envValue.trim() : '';
    return trimmed.length > 0 ? trimmed : fallback;
};

const firebaseConfig = {
    apiKey: readEnvOrFallback(
        process.env.EXPO_PUBLIC_FIREBASE_API_KEY,
        DEFAULT_PUBLIC_FIREBASE_CONFIG.apiKey
    ),
    authDomain: readEnvOrFallback(
        process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
        DEFAULT_PUBLIC_FIREBASE_CONFIG.authDomain
    ),
    projectId: readEnvOrFallback(
        process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
        DEFAULT_PUBLIC_FIREBASE_CONFIG.projectId
    ),
    storageBucket: readEnvOrFallback(
        process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET,
        DEFAULT_PUBLIC_FIREBASE_CONFIG.storageBucket
    ),
    messagingSenderId: readEnvOrFallback(
        process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
        DEFAULT_PUBLIC_FIREBASE_CONFIG.messagingSenderId
    ),
    appId: readEnvOrFallback(
        process.env.EXPO_PUBLIC_FIREBASE_APP_ID,
        DEFAULT_PUBLIC_FIREBASE_CONFIG.appId
    ),
};

if (!firebaseConfig.apiKey || !firebaseConfig.projectId) {
    console.error('[Firebase] Configuración incompleta: falta apiKey o projectId.');
}

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

const createSafeAuth = (): Auth => {
    if (Platform.OS === 'web') {
        return getAuth(app);
    }

    try {
        if (typeof getReactNativePersistence === 'function') {
            return initializeAuth(app, {
                persistence: getReactNativePersistence(AsyncStorage),
            });
        }
        console.warn(
            '[Firebase] getReactNativePersistence no está disponible en este bundle; usando getAuth(app).'
        );
        return getAuth(app);
    } catch (error: any) {
        // Cubre `auth/already-initialized` (Fast Refresh / doble import) y evita crasheo fatal al iniciar
        console.warn(
            '[Firebase] Fallback seguro a getAuth(app) tras error en initializeAuth:',
            error?.code || error?.message || error
        );
        return getAuth(app);
    }
};

export const auth = createSafeAuth();
export const db = getFirestore(app);
export const storage = getStorage(app);
export const functions = getFunctions(app, 'southamerica-east1');

// Conexión opcional a emuladores locales de Functions únicamente si se habilita explícitamente por variable de entorno.
// Por defecto en Web (localhost:8081) y móvil se conecta directo a Cloud Functions desplegadas en `southamerica-east1`.
if (__DEV__ && Platform.OS === 'web' && process.env.EXPO_PUBLIC_USE_FUNCTIONS_EMULATOR === 'true') {
    try {
        connectFunctionsEmulator(functions, 'localhost', 5001);
    } catch {
        // Prevenir advertencias en hot reload
    }
}

export default app;
