import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useTheme } from '../context/ThemeContext';

interface EmptyBookingsStateProps {
  role?: string;
  isPro?: boolean;
  isVendor?: boolean;
  filterTab: 'Upcoming' | 'Past';
}

export const EmptyBookingsState: React.FC<EmptyBookingsStateProps> = ({
  role,
  isPro = false,
  isVendor = false,
  filterTab,
}) => {
  const router = useRouter();
  const { colors } = useTheme();

  const isSellerAgenda =
    isPro ||
    role === 'Profesional' ||
    role === 'pro' ||
    role === 'Vendedor' ||
    role === 'seller';

  if (isSellerAgenda) {
    if (filterTab === 'Upcoming') {
      return (
        <View style={[styles.emptyBox, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
          <MaterialIcons name="event-note" size={48} color={colors.primary} style={{ marginBottom: 12 }} />
          <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>No tienes turnos agendados</Text>
          <Text style={[styles.emptySub, { color: colors.textSecondary }]}>
            Cuando un cliente reserve uno de tus servicios, aparecerá aquí con los detalles de la cita.
          </Text>
          <TouchableOpacity
            style={[styles.actionBtn, { backgroundColor: colors.primary }]}
            onPress={() => router.push('/(tabs)' as any)}
            activeOpacity={0.85}
          >
            <Text style={styles.actionBtnText}>Gestionar Mis Servicios</Text>
          </TouchableOpacity>
        </View>
      );
    } else {
      return (
        <View style={[styles.emptyBox, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
          <MaterialIcons name="history" size={48} color={colors.textSecondary} style={{ marginBottom: 12 }} />
          <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>Aún no has completado servicios</Text>
          <Text style={[styles.emptySub, { color: colors.textSecondary }]}>
            Aquí verás el historial de los turnos que hayas realizado y las opiniones de tus clientes.
          </Text>
        </View>
      );
    }
  }

  if (isVendor) {
    if (filterTab === 'Upcoming') {
      return (
        <View style={[styles.emptyBox, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
          <MaterialIcons name="shopping-bag" size={48} color={colors.primary} style={{ marginBottom: 12 }} />
          <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>No tienes ventas recientes</Text>
          <Text style={[styles.emptySub, { color: colors.textSecondary }]}>
            Tus pedidos nuevos aparecerán aquí cuando los clientes compren en tu tienda.
          </Text>
          <TouchableOpacity
            style={[styles.actionBtn, { backgroundColor: colors.primary }]}
            onPress={() => router.push('/(tabs)')}
            activeOpacity={0.85}
          >
            <Text style={styles.actionBtnText}>Ir a Mi Tienda</Text>
          </TouchableOpacity>
        </View>
      );
    } else {
      return (
        <View style={[styles.emptyBox, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
          <MaterialIcons name="local-shipping" size={48} color={colors.textSecondary} style={{ marginBottom: 12 }} />
          <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>No hay ventas entregadas</Text>
          <Text style={[styles.emptySub, { color: colors.textSecondary }]}>
            Aquí verás el historial de los insumos y productos entregados con éxito.
          </Text>
        </View>
      );
    }
  }

  // Cliente por defecto
  if (filterTab === 'Upcoming') {
    return (
      <View style={[styles.emptyBox, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
        <MaterialIcons name="event-busy" size={48} color={colors.textSecondary} style={{ marginBottom: 12 }} />
        <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>No tienes turnos próximos</Text>
        <Text style={[styles.emptySub, { color: colors.textSecondary }]}>
          Explora salones y profesionales para reservar tu próximo turno de belleza.
        </Text>
        <TouchableOpacity
          style={[styles.actionBtn, { backgroundColor: colors.primary }]}
          onPress={() => router.push('/(tabs)')}
          activeOpacity={0.85}
        >
          <Text style={styles.actionBtnText}>Explorar Salones</Text>
        </TouchableOpacity>
      </View>
    );
  } else {
    return (
      <View style={[styles.emptyBox, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
        <MaterialIcons name="history" size={48} color={colors.textSecondary} style={{ marginBottom: 12 }} />
        <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>No hay historial de turnos pasados</Text>
        <Text style={[styles.emptySub, { color: colors.textSecondary }]}>
          Aquí figurarán los turnos de belleza que hayas realizado o cancelado.
        </Text>
      </View>
    );
  }
};

const styles = StyleSheet.create({
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
    borderRadius: 20,
    borderWidth: 1,
    marginTop: 20,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    marginBottom: 6,
    textAlign: 'center',
  },
  emptySub: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 16,
  },
  actionBtn: {
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 24,
    marginTop: 4,
  },
  actionBtnText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 14,
  },
});
