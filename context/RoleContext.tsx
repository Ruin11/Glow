import React, { createContext, useContext, useState } from 'react';

export type Role = 'Cliente' | 'Profesional' | 'Proveedor';

interface RoleContextData {
  role: Role;
  setRole: (role: Role) => void;
  isPro: boolean;
  setIsPro: (val: boolean) => void;
}

const RoleContext = createContext<RoleContextData>({
  role: 'Cliente',
  setRole: () => {},
  isPro: false,
  setIsPro: () => {},
});

export const RoleProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // In a real app this might be initialized from AsyncStorage or Firebase
  const [role, setRole] = useState<Role>('Cliente');
  const [isPro, setIsPro] = useState<boolean>(false);

  return (
    <RoleContext.Provider value={{ role, setRole, isPro, setIsPro }}>
      {children}
    </RoleContext.Provider>
  );
};

export const useRole = () => useContext(RoleContext);
