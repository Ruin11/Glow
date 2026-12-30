import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { SalonAddress } from '../types/firestore';
import { useAuth } from './AuthContext';
import { auth } from '../config/firebase';

export type Role = 'Cliente' | 'Profesional' | 'Proveedor';
export type ActiveRoleMode = 'client' | 'professional' | 'seller';

const DEFAULT_USER_AVATAR =
  'https://images.unsplash.com/photo-1534528741775-53994a69daeb?q=80&w=200&auto=format&fit=crop';

const DEFAULT_SALON_ADDRESS: SalonAddress = {
  street: '',
  floorDept: '',
  neighborhood: '',
  city: '',
  province: '',
};

interface RoleContextData {
  role: Role;
  activeRole: ActiveRoleMode;
  activeMode: ActiveRoleMode;
  setRole: (role: Role) => void;
  setActiveMode: (mode: ActiveRoleMode) => Promise<void>;
  switchMode: (mode: ActiveRoleMode) => Promise<void>;
  activateSellerMode: () => Promise<void>;
  activateProfessionalMode: () => Promise<void>;
  resetUserContext: () => void;
  isPro: boolean;
  setIsPro: (val: boolean) => void;
  profileImage: string;
  setProfileImage: (uri: string) => void;
  salonAddress: SalonAddress;
  setSalonAddress: (address: SalonAddress) => void;
}

const RoleContext = createContext<RoleContextData>({
  role: 'Cliente',
  activeRole: 'client',
  activeMode: 'client',
  setRole: () => {},
  setActiveMode: async () => {},
  switchMode: async () => {},
  activateSellerMode: async () => {},
  activateProfessionalMode: async () => {},
  resetUserContext: () => {},
  isPro: false,
  setIsPro: () => {},
  profileImage: DEFAULT_USER_AVATAR,
  setProfileImage: () => {},
  salonAddress: DEFAULT_SALON_ADDRESS,
  setSalonAddress: () => {},
});

const modeToRole = (mode: ActiveRoleMode): Role => {
  if (mode === 'seller') return 'Proveedor';
  if (mode === 'professional') return 'Profesional';
  return 'Cliente';
};

const roleToMode = (role: Role): ActiveRoleMode => {
  if (role === 'Proveedor') return 'seller';
  if (role === 'Profesional') return 'professional';
  return 'client';
};

export const RoleProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, userData, enableUserCapability, updateUserPhoto } = useAuth();
  const [activeMode, setActiveMode] = useState<ActiveRoleMode>('client');
  const [isPro, setIsPro] = useState<boolean>(false);
  const [customAvatar, setCustomAvatar] = useState<string | null>(null);
  const [salonAddress, setSalonAddress] = useState<SalonAddress>(DEFAULT_SALON_ADDRESS);
  const initializedUidRef = useRef<string | null>(null);
  const hasExplicitModeSelectionRef = useRef<boolean>(false);

  // Inicializar activeMode según el rol principal con el que se registró el usuario al autenticarse
  // Sin pisar nunca una selección manual reciente ni forzar modo Profesional por planes pagos o capacidades habilitadas
  useEffect(() => {
    if (!userData?.uid) {
      initializedUidRef.current = null;
      hasExplicitModeSelectionRef.current = false;
      return;
    }

    if (initializedUidRef.current !== userData.uid) {
      initializedUidRef.current = userData.uid;
      if (!hasExplicitModeSelectionRef.current) {
        const normalizedRole = String(userData.role || '').toUpperCase().trim();
        if (
          normalizedRole === 'MARKET' ||
          normalizedRole === 'SELLER' ||
          normalizedRole === 'VENDEDOR' ||
          normalizedRole === 'PROVEEDOR'
        ) {
          setActiveMode('seller');
        } else if (
          normalizedRole === 'PROFESIONAL' ||
          normalizedRole === 'PROFESSIONAL' ||
          normalizedRole === 'PRO'
        ) {
          setActiveMode('professional');
        } else {
          setActiveMode('client');
        }
      }
    }

    const rawSalonAddr =
      typeof (userData as any)?.salonAddress === 'object' &&
      (userData as any)?.salonAddress !== null
        ? (userData as any).salonAddress
        : {};
    const rawAddrObj =
      typeof userData?.address === 'object' && userData?.address !== null
        ? (userData.address as any)
        : {};
    setSalonAddress({
      street: String(
        rawSalonAddr.street ||
          (typeof userData?.address === 'string'
            ? userData.address
            : rawAddrObj.street) ||
          ''
      ).trim(),
      floorDept: String(
        rawSalonAddr.floorDept || rawAddrObj.floorDept || ''
      ).trim(),
      neighborhood: String(
        (userData as any)?.neighborhood ||
          rawSalonAddr.neighborhood ||
          rawAddrObj.neighborhood ||
          ''
      ).trim(),
      city: String(
        (userData as any)?.city || rawSalonAddr.city || rawAddrObj.city || ''
      ).trim(),
      province: String(
        (userData as any)?.province ||
          rawSalonAddr.province ||
          rawAddrObj.province ||
          ''
      ).trim(),
    });
  }, [userData?.uid, userData?.role, (userData as any)?.city, (userData as any)?.address]);

  const role: Role = modeToRole(activeMode);

  // Cambiar de modo manteniendo exactamente la misma cuenta (uid, name, email, photoURL)
  const switchMode = async (targetMode: ActiveRoleMode) => {
    hasExplicitModeSelectionRef.current = true;
    if (userData?.uid) {
      initializedUidRef.current = userData.uid;
    }
    setActiveMode(targetMode);
    if (targetMode === 'professional' && !userData?.isProfessional && enableUserCapability) {
      await enableUserCapability('isProfessional');
    } else if (targetMode === 'seller' && !userData?.isSeller && enableUserCapability) {
      await enableUserCapability('isSeller');
    }
  };

  const setRole = (newRole: Role) => {
    const targetMode = roleToMode(newRole);
    switchMode(targetMode);
  };

  const activateSellerMode = async () => {
    await switchMode('seller');
  };

  const activateProfessionalMode = async () => {
    await switchMode('professional');
  };

  const resetUserContext = () => {
    setActiveMode('client');
    setIsPro(false);
    setCustomAvatar(null);
    initializedUidRef.current = null;
    hasExplicitModeSelectionRef.current = false;
  };

  // La foto de perfil pertenece siempre al usuario autenticado único y NO cambia al alternar de modo
  const profileImage =
    customAvatar ||
    userData?.photoURL ||
    (userData as any)?.profileImage ||
    user?.photoURL ||
    auth.currentUser?.photoURL ||
    DEFAULT_USER_AVATAR;

  const setProfileImage = (uri: string) => {
    setCustomAvatar(uri);
    if (updateUserPhoto) {
      updateUserPhoto(uri);
    }
  };

  return (
    <RoleContext.Provider
      value={{
        role,
        activeRole: activeMode,
        activeMode,
        setRole,
        setActiveMode: switchMode,
        switchMode,
        activateSellerMode,
        activateProfessionalMode,
        resetUserContext,
        isPro,
        setIsPro,
        profileImage,
        setProfileImage,
        salonAddress,
        setSalonAddress,
      }}
    >
      {children}
    </RoleContext.Provider>
  );
};

export const useRole = () => useContext(RoleContext);
