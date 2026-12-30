import { Platform } from 'react-native';
import { Tabs } from 'expo-router';
import { MaterialIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRole } from '../../context/RoleContext';
import { useTheme } from '../../context/ThemeContext';

export default function TabsLayout() {
  const { role, activeMode } = useRole();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const isPro = activeMode === 'professional' || role === 'Profesional';
  const isVendor = activeMode === 'seller' || role === 'Proveedor';

  const bottomInset = insets.bottom > 0 ? insets.bottom : 10;
  const tabHeight = 62 + bottomInset;
  const isWeb = Platform.OS === 'web';

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarHideOnKeyboard: false,
        tabBarStyle: {
          display: 'flex',
          position: 'relative',
          bottom: 0,
          zIndex: 50,
          backgroundColor: colors.cardBackground,
          borderTopColor: colors.border,
          borderTopWidth: 1,
          height: tabHeight,
          paddingBottom: bottomInset,
          paddingTop: 8,
          maxWidth: isWeb ? 500 : undefined,
          width: '100%',
          alignSelf: isWeb ? 'center' : undefined,
          elevation: 12,
        },
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textSecondary,
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '600',
        },
      }}>
      {/* Pestaña 1: "Mi Tienda" (Proveedor) / "Mis Servicios" (Profesional) / "Explorar" (Cliente) */}
      <Tabs.Screen
        name="index"
        options={{
          title: isVendor ? 'Mi Tienda' : isPro ? 'Mis Servicios' : 'Explorar',
          tabBarIcon: ({ color, size }) => (
            <MaterialIcons
              name={isVendor ? 'storefront' : isPro ? 'content-cut' : 'apps'}
              size={size}
              color={color}
            />
          ),
        }}
      />

      {/* Pestaña Exclusiva Vendedor: "Ventas" (Oculta para Cliente y Profesional) */}
      <Tabs.Screen
        name="seller-dashboard"
        options={{
          href: isVendor ? undefined : null,
          title: 'Ventas',
          tabBarIcon: ({ color, size }) => (
            <MaterialIcons name="dashboard" size={size} color={color} />
          ),
        }}
      />

      {/* Pestaña: "Noon Market" (Cliente, Profesional y Vendedor) */}
      <Tabs.Screen
        name="market"
        options={{
          title: 'Noon Market',
          tabBarIcon: ({ color, size }) => (
            <MaterialIcons
              name={isVendor ? 'explore' : 'shopping-cart'}
              size={size}
              color={color}
            />
          ),
        }}
      />

      {/* Pestaña: "Mis Turnos" (Cliente) / "Agenda" (Profesional) — Oculta para Vendedor de Market */}
      <Tabs.Screen
        name="bookings"
        options={{
          href: isVendor ? null : undefined,
          title: isPro ? 'Agenda' : 'Mis Turnos',
          tabBarIcon: ({ color, size }) => (
            <MaterialIcons name="event" size={size} color={color} />
          ),
        }}
      />

      {/* Pestaña: Favoritos (Oculta para Proveedor) */}
      <Tabs.Screen
        name="favorites"
        options={{
          href: isVendor ? null : undefined,
          title: 'Favoritos',
          tabBarIcon: ({ color, size }) => (
            <MaterialIcons name="favorite" size={size} color={color} />
          ),
        }}
      />

      {/* Pestaña: Perfil (Visible en Cliente, Profesional y Proveedor) */}
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Perfil',
          tabBarIcon: ({ color, size }) => (
            <MaterialIcons name="person" size={size} color={color} />
          ),
        }}
      />

      {/* Rutas Internas dentro del TabLayout (mantienen visible el TabBar al abrirse) */}
      <Tabs.Screen
        name="provider/[id]"
        options={{
          href: null,
          title: 'Distribuidor',
        }}
      />
    </Tabs>
  );
}
