import {
    FacebookAuthProvider,
    GoogleAuthProvider,
    User,
    createUserWithEmailAndPassword,
    deleteUser,
    onAuthStateChanged,
    signInWithCredential,
    signInWithEmailAndPassword,
    signInWithPopup,
    signOut
} from 'firebase/auth';
import { deleteDoc, doc, getDoc, onSnapshot, setDoc } from 'firebase/firestore';
import React, { ReactNode, createContext, useContext, useEffect, useRef, useState } from 'react';
import { auth, db } from '../config/firebase';
import { registerForPushNotificationsAsync } from '../services/notificationService';

const DEFAULT_USER_PHOTO =
    'https://images.unsplash.com/photo-1534528741775-53994a69daeb?q=80&w=200&auto=format&fit=crop';

export const loginWithFacebook = async (accessToken: string) => {
    try {
        const credential = FacebookAuthProvider.credential(accessToken);
        const userCredential = await signInWithCredential(auth, credential);
        return userCredential.user;
    } catch (error) {
        console.error('Error con Facebook Auth:', error);
        throw error;
    }
};

import { normalizeUnifiedPlanId, UnifiedPlanId } from '../constants/plans';

export type UserRole = 'CLIENTE' | 'PROFESIONAL' | 'MARKET' | 'client' | 'professional' | 'seller';
export type ProPlanType = UnifiedPlanId;
export type MarketPlanType = UnifiedPlanId;

export interface UserData {
    uid: string;
    name: string;
    fullName: string;
    email: string;
    photoURL: string;
    phone?: string;
    role: UserRole;
    isClient: boolean;
    isProfessional: boolean;
    isSeller: boolean;
    plan?: UnifiedPlanId;
    proPlan: ProPlanType;
    marketPlan: MarketPlanType;
    trialEndsAt?: any;
    country?: string;
    createdAt: string;
    authProvider?: 'email' | 'phone' | 'facebook' | 'google';
    [key: string]: any;
}

interface AuthContextType {
    user: User | null;
    userData: UserData | null;
    loading: boolean;
    login: (email: string, pass: string) => Promise<void>;
    register: (email: string, pass: string, fullName: string, role: UserRole, phone?: string, country?: string) => Promise<void>;
    registerWithPhone: (phone: string, fullName: string, role: UserRole, country?: string) => Promise<void>;
    loginWithFacebookCred: (accessToken: string, fullName?: string, role?: UserRole) => Promise<void>;
    loginWithGoogle: (idToken?: string, accessToken?: string) => Promise<void>;
    enableUserCapability: (capability: 'isProfessional' | 'isSeller') => Promise<void>;
    updateUserPhoto: (photoURL: string) => Promise<void>;
    setSellerActive: (active: boolean) => Promise<void>;
    logout: () => Promise<void>;
    deleteAccount: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({} as AuthContextType);

interface AuthProviderProps {
    children: ReactNode;
}

const normalizeUserData = (raw: any, currentUser: User): UserData => {
    const resolvedName =
        raw?.name?.trim() ||
        raw?.fullName?.trim() ||
        currentUser.displayName?.trim() ||
        currentUser.email?.split('@')[0] ||
        'Usuario';
    const resolvedEmail = raw?.email || currentUser.email || '';
    const resolvedPhoto =
        raw?.photoURL ||
        raw?.profileImage ||
        currentUser.photoURL ||
        DEFAULT_USER_PHOTO;
    const rawRole: UserRole = raw?.role || 'CLIENTE';
    const upperRole = String(rawRole || '').toUpperCase().trim();

    const isPro = Boolean(
        raw?.isProfessional === true ||
        raw?.isPro === true ||
        upperRole === 'PROFESIONAL' ||
        upperRole === 'PROFESSIONAL' ||
        upperRole === 'PRO'
    );
    const isSel = Boolean(
        raw?.isSeller === true ||
        upperRole === 'MARKET' ||
        upperRole === 'SELLER' ||
        upperRole === 'VENDEDOR' ||
        upperRole === 'PROVEEDOR'
    );

    const resolvedUnifiedPlan: UnifiedPlanId = normalizeUnifiedPlanId(raw);

    return {
        ...raw,
        uid: currentUser.uid,
        name: resolvedName,
        fullName: resolvedName,
        email: resolvedEmail,
        photoURL: resolvedPhoto,
        phone: raw?.phone || currentUser.phoneNumber || '',
        role: rawRole,
        isClient: true,
        isProfessional: isPro,
        isSeller: isSel,
        plan: resolvedUnifiedPlan,
        proPlan: resolvedUnifiedPlan,
        marketPlan: resolvedUnifiedPlan,
        trialEndsAt: raw?.trialEndsAt || null,
        country: raw?.country || 'AR',
        createdAt: raw?.createdAt || new Date().toISOString(),
    };
};

export const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
    const [user, setUser] = useState<User | null>(null);
    const [userData, setUserData] = useState<UserData | null>(null);
    const [loading, setLoading] = useState<boolean>(true);
    const registeringUidsRef = useRef<Set<string>>(new Set());

    /**
     * Garantiza que `users/{currentUser.uid}` exista en Firestore usando SIEMPRE `currentUser.uid`
     * como ID del documento, sin condiciones de carrera ni escritura de campos protegidos en updates.
     */
    const ensureUserDocumentExists = async (
        currentUser: User,
        overrides?: {
            fullName?: string;
            email?: string;
            phone?: string;
            role?: UserRole;
            country?: string;
            authProvider?: 'email' | 'phone' | 'facebook' | 'google';
        }
    ): Promise<UserData> => {
        const uid = currentUser.uid;
        const docRef = doc(db, 'users', uid);
        const snap = await getDoc(docRef);

        const resolvedName =
            overrides?.fullName?.trim() ||
            currentUser.displayName?.trim() ||
            (overrides?.email || currentUser.email || '').split('@')[0] ||
            'Usuario';
        const resolvedEmail = (overrides?.email || currentUser.email || '').trim();
        const resolvedRole: UserRole = overrides?.role || 'CLIENTE';
        const upperRole = String(resolvedRole).toUpperCase().trim();
        const isProRole = upperRole === 'PROFESIONAL' || upperRole === 'PROFESSIONAL' || upperRole === 'PRO';
        const isSelRole = upperRole === 'MARKET' || upperRole === 'SELLER' || upperRole === 'VENDEDOR';

        if (!snap.exists()) {
            // Creación inicial limpia (cumple estrictamente `allow create` en firestore.rules)
            const createPayload: Record<string, any> = {
                uid,
                name: resolvedName,
                fullName: resolvedName,
                email: resolvedEmail,
                photoURL: currentUser.photoURL || DEFAULT_USER_PHOTO,
                phone: overrides?.phone ?? currentUser.phoneNumber ?? '',
                role: resolvedRole,
                isClient: true,
                isProfessional: isProRole,
                isSeller: isSelRole,
                plan: 'base',
                proPlan: 'base',
                marketPlan: 'base',
                isPro: false,
                balance: 0,
                walletBalance: 0,
                country: overrides?.country || 'AR',
                createdAt: new Date().toISOString(),
                ...(overrides?.authProvider ? { authProvider: overrides.authProvider } : {}),
            };
            await setDoc(docRef, createPayload);
            return normalizeUserData(createPayload, currentUser);
        }

        const existing = snap.data() || {};
        // Si el documento ya existía (ej. creado por trigger o parcialmente), solo completar campos de perfil permitidos
        // SIN sobrescribir campos protegidos (plan, proPlan, marketPlan, isPro, balance, walletBalance, trialEndsAt)
        const safeUpdate: Record<string, any> = {};
        if (!existing.uid) safeUpdate.uid = uid;
        if (overrides?.fullName?.trim() || !existing.name) {
            const finalName = overrides?.fullName?.trim() || existing.name || resolvedName;
            safeUpdate.name = finalName;
            safeUpdate.fullName = finalName;
        }
        if (resolvedEmail && !existing.email) safeUpdate.email = resolvedEmail;
        if (!existing.photoURL) safeUpdate.photoURL = currentUser.photoURL || DEFAULT_USER_PHOTO;
        if (overrides?.phone && !existing.phone) safeUpdate.phone = overrides.phone;
        if (overrides?.role) {
            safeUpdate.role = resolvedRole;
            if (isProRole) safeUpdate.isProfessional = true;
            if (isSelRole) safeUpdate.isSeller = true;
        }
        if (existing.isClient === undefined) safeUpdate.isClient = true;
        if (existing.isProfessional === undefined) safeUpdate.isProfessional = isProRole;
        if (existing.isSeller === undefined) safeUpdate.isSeller = isSelRole;
        if (!existing.country) safeUpdate.country = overrides?.country || 'AR';
        if (overrides?.authProvider && !existing.authProvider) {
            safeUpdate.authProvider = overrides.authProvider;
        }

        if (Object.keys(safeUpdate).length > 0) {
            await setDoc(docRef, safeUpdate, { merge: true });
        }

        return normalizeUserData({ ...existing, ...safeUpdate }, currentUser);
    };

    useEffect(() => {
        let unsubscribeDoc: (() => void) | null = null;

        const unsubscribeAuth = onAuthStateChanged(auth, async (currentUser) => {
            setUser(currentUser);
            if (unsubscribeDoc) {
                unsubscribeDoc();
                unsubscribeDoc = null;
            }

            if (currentUser) {
                const uid = currentUser.uid;
                const docRef = doc(db, 'users', uid);

                // Si NO está en medio de register(), asegurar que exista users/{uid} (recupera usuarios existentes en Auth sin doc en Firestore)
                if (!registeringUidsRef.current.has(uid)) {
                    ensureUserDocumentExists(currentUser)
                        .then(() => {
                            // Registrar push token DESPUÉS de garantizar el documento para evitar condiciones de carrera
                            registerForPushNotificationsAsync(uid).catch(() => {});
                        })
                        .catch((err) => {
                            console.error('[AuthContext] Error asegurando perfil en users/' + uid + ':', err);
                        });
                }

                unsubscribeDoc = onSnapshot(
                    docRef,
                    async (docSnap) => {
                        if (docSnap.exists()) {
                            const data = docSnap.data();
                            const normalized = normalizeUserData(data, currentUser);
                            setUserData(normalized);
                            setLoading(false);
                        } else if (!registeringUidsRef.current.has(uid)) {
                            try {
                                const created = await ensureUserDocumentExists(currentUser);
                                setUserData(created);
                            } catch (err) {
                                console.error('[AuthContext] No se pudo crear users/' + uid + ' desde onSnapshot:', err);
                                setUserData(normalizeUserData({}, currentUser));
                            } finally {
                                setLoading(false);
                            }
                        }
                    },
                    (error) => {
                        console.error('Error al escuchar datos de usuario en Firestore:', error);
                        setUserData(normalizeUserData({}, currentUser));
                        setLoading(false);
                    }
                );
            } else {
                setUserData(null);
                setLoading(false);
            }
        });

        return () => {
            if (unsubscribeDoc) unsubscribeDoc();
            unsubscribeAuth();
        };
    }, []);

    const register = async (
        email: string,
        pass: string,
        fullName: string,
        role: UserRole,
        phone?: string,
        country: string = 'AR'
    ) => {
        const cred = await createUserWithEmailAndPassword(auth, email, pass);
        const uid = cred.user.uid;
        registeringUidsRef.current.add(uid);
        try {
            const createdUser = await ensureUserDocumentExists(cred.user, {
                fullName,
                email: email.trim(),
                phone: phone || '',
                role,
                country: country || 'AR',
                authProvider: 'email',
            });
            setUserData(createdUser);
            registerForPushNotificationsAsync(uid).catch(() => {});
        } finally {
            registeringUidsRef.current.delete(uid);
        }
    };

    const registerWithPhone = async (
        phone: string,
        fullName: string,
        role: UserRole,
        country: string = 'AR'
    ) => {
        const currentUser = auth.currentUser;
        if (!currentUser?.uid) {
            throw new Error('Se requiere una sesión autenticada para registrar tu perfil.');
        }
        const uid = currentUser.uid;
        registeringUidsRef.current.add(uid);
        try {
            const createdUser = await ensureUserDocumentExists(currentUser, {
                fullName,
                email: currentUser.email || `${phone.replace(/\D/g, '')}@noon.app`,
                phone,
                role,
                country: country || 'AR',
                authProvider: 'phone',
            });
            setUserData(createdUser);
            registerForPushNotificationsAsync(uid).catch(() => {});
        } finally {
            registeringUidsRef.current.delete(uid);
        }
    };

    const loginWithFacebookCred = async (
        accessToken: string,
        fullName?: string,
        role: UserRole = 'CLIENTE'
    ) => {
        const credential = FacebookAuthProvider.credential(accessToken);
        const userCredential = await signInWithCredential(auth, credential);
        const currentUser = userCredential.user;
        registeringUidsRef.current.add(currentUser.uid);
        try {
            const synced = await ensureUserDocumentExists(currentUser, {
                fullName: fullName || currentUser.displayName || undefined,
                role,
                authProvider: 'facebook',
            });
            setUserData(synced);
            registerForPushNotificationsAsync(currentUser.uid).catch(() => {});
        } finally {
            registeringUidsRef.current.delete(currentUser.uid);
        }
    };

    const login = async (email: string, pass: string) => {
        const cred = await signInWithEmailAndPassword(auth, email, pass);
        if (cred.user) {
            try {
                const synced = await ensureUserDocumentExists(cred.user, {
                    authProvider: 'email',
                });
                setUserData(synced);
            } catch (err) {
                console.error('[AuthContext:login] Error verificando/creando users/' + cred.user.uid + ':', err);
            }
        }
    };

    const loginWithGoogle = async (idToken?: string, accessToken?: string) => {
        let currentUser: User;

        if (idToken) {
            const credential = GoogleAuthProvider.credential(idToken);
            const cred = await signInWithCredential(auth, credential);
            currentUser = cred.user;
        } else if (accessToken) {
            const credential = GoogleAuthProvider.credential(null, accessToken);
            const cred = await signInWithCredential(auth, credential);
            currentUser = cred.user;
        } else {
            const provider = new GoogleAuthProvider();
            const res = await signInWithPopup(auth, provider);
            currentUser = res.user;
        }

        registeringUidsRef.current.add(currentUser.uid);
        try {
            const synced = await ensureUserDocumentExists(currentUser, {
                authProvider: 'google',
            });
            setUserData(synced);
            registerForPushNotificationsAsync(currentUser.uid).catch(() => {});
        } finally {
            registeringUidsRef.current.delete(currentUser.uid);
        }
    };

    const enableUserCapability = async (capability: 'isProfessional' | 'isSeller') => {
        const currentUser = auth.currentUser;
        if (currentUser?.uid) {
            try {
                await setDoc(
                    doc(db, 'users', currentUser.uid),
                    {
                        [capability]: true,
                        isClient: true,
                    },
                    { merge: true }
                );
            } catch (e) {
                console.warn(`Error al habilitar ${capability} en Firestore:`, e);
            }
        }

        setUserData((prev) => {
            if (!prev && currentUser) {
                return normalizeUserData({ [capability]: true }, currentUser);
            }
            if (!prev) return prev;
            return {
                ...prev,
                isClient: true,
                [capability]: true,
            };
        });
    };

    const updateUserPhoto = async (photoURL: string) => {
        const currentUser = auth.currentUser;
        if (currentUser?.uid) {
            try {
                await setDoc(
                    doc(db, 'users', currentUser.uid),
                    { photoURL },
                    { merge: true }
                );
            } catch (e) {
                console.warn('Error al guardar photoURL en Firestore:', e);
            }
        }
        setUserData((prev) => (prev ? { ...prev, photoURL } : prev));
    };

    const setSellerActive = async (active: boolean) => {
        if (active) {
            await enableUserCapability('isSeller');
        }
    };

    const logout = async () => {
        await signOut(auth);
        setUser(null);
        setUserData(null);
    };

    const deleteAccount = async () => {
        if (!auth.currentUser) return;
        const uid = auth.currentUser.uid;
        try {
            await deleteDoc(doc(db, 'users', uid));
        } catch (e) {
            console.warn('Error al eliminar documento de usuario en Firestore:', e);
        }
        await deleteUser(auth.currentUser);
        setUser(null);
        setUserData(null);
    };

    return (
        <AuthContext.Provider
            value={{
                user,
                userData,
                loading,
                login,
                register,
                registerWithPhone,
                loginWithFacebookCred,
                loginWithGoogle,
                enableUserCapability,
                updateUserPhoto,
                setSellerActive,
                logout,
                deleteAccount,
            }}
        >
            {children}
        </AuthContext.Provider>
    );
};

export const useAuth = () => useContext(AuthContext);
