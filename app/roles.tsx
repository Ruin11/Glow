import React, { useCallback } from 'react';
import { StyleSheet, Text, TouchableOpacity, View, BackHandler, Alert, Platform } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useRouter, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Role, useRole } from '../context/RoleContext';
import { useTheme } from '../context/ThemeContext';

export default function WelcomeScreen() {
  const router = useRouter();
  const { switchMode } = useRole();
  const { colors } = useTheme();

  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'android') return;

      const onBackPress = () => {
        Alert.alert(
          'Salir de Noon',
          '¿Estás seguro de que deseas salir de la aplicación?',
          [
            { text: 'Cancelar', onPress: () => null, style: 'cancel' },
            { text: 'Salir', onPress: () => BackHandler.exitApp(), style: 'destructive' },
          ],
          { cancelable: true }
        );
        return true; // Bloquea el cierre directo
      };

      const subscription = BackHandler.addEventListener(
        'hardwareBackPress',
        onBackPress
      );

      return () => subscription.remove();
    }, [])
  );

  const handleRoleSelection = async (role: Role) => {
    if (role === 'Proveedor') {
      await switchMode('seller');
    } else if (role === 'Profesional') {
      await switchMode('professional');
    } else {
      await switchMode('client');
    }
    router.replace('/(tabs)' as any);
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top']}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: colors.primary }]}>NOON</Text>
        <Text style={[styles.subtitle, { color: colors.success }]}>Conecta • Belleza • Simple</Text>
        <Text style={[styles.welcomeText, { color: colors.textSecondary }]}>¿Cómo te gustaría usar Noon hoy?</Text>
      </View>

      <View style={styles.cardsContainer}>
        {/* Cliente */}
        <TouchableOpacity
          style={[styles.roleCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}
          onPress={() => handleRoleSelection('Cliente')}
        >
          <View style={[styles.iconBox, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}>
            <MaterialIcons name="search" size={28} color={colors.primary} />
          </View>
          <View style={styles.cardContent}>
            <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Soy Cliente</Text>
            <Text style={[styles.cardSubtitle, { color: colors.textSecondary }]}>Busca profesionales, inspírate y reserva turnos con seña protegida.</Text>
          </View>
          <MaterialIcons name="chevron-right" size={24} color={colors.textSecondary} />
        </TouchableOpacity>

        {/* Profesional */}
        <TouchableOpacity
          style={[styles.roleCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}
          onPress={() => handleRoleSelection('Profesional')}
        >
          <View style={[styles.iconBox, { backgroundColor: colors.successSoft, borderColor: colors.success }]}>
            <MaterialIcons name="brush" size={28} color={colors.success} />
          </View>
          <View style={styles.cardContent}>
            <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>Soy Profesional</Text>
            <Text style={[styles.cardSubtitle, { color: colors.textSecondary }]}>Gestiona tus servicios, define tu % de seña, valida turnos con QR y arma tu portafolio.</Text>
          </View>
          <MaterialIcons name="chevron-right" size={24} color={colors.textSecondary} />
        </TouchableOpacity>

        {/* Noon Market */}
        <TouchableOpacity
          style={[styles.roleCard, { backgroundColor: colors.cardBackground, borderColor: colors.primary }]}
          onPress={() => handleRoleSelection('Proveedor')}
        >
          <View style={[styles.iconBox, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}>
            <MaterialIcons name="storefront" size={28} color={colors.primary} />
          </View>
          <View style={styles.cardContent}>
            <Text style={[styles.cardTitle, { color: colors.primary }]}>Noon Market</Text>
            <Text style={[styles.cardSubtitle, { color: colors.textSecondary }]}>Panel Mayorista, catálogo de insumos y gestión logística de envíos.</Text>
          </View>
          <MaterialIcons name="chevron-right" size={24} color={colors.primary} />
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingHorizontal: 24,
    justifyContent: 'center',
  },
  header: {
    marginBottom: 44,
    alignItems: 'center',
  },
  title: {
    fontFamily: 'monospace',
    fontSize: 56,
    fontWeight: '900',
    letterSpacing: -2,
    marginBottom: 6,
  },
  subtitle: {
    fontSize: 13,
    fontWeight: 'bold',
    textTransform: 'uppercase',
    letterSpacing: 2,
    marginBottom: 20,
  },
  welcomeText: {
    fontSize: 17,
    textAlign: 'center',
    fontWeight: '500',
  },
  cardsContainer: {
    gap: 14,
  },
  roleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 18,
    borderRadius: 16,
    borderWidth: 1,
  },
  iconBox: {
    width: 56,
    height: 56,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  cardContent: {
    flex: 1,
  },
  cardTitle: {
    fontSize: 17,
    fontWeight: 'bold',
    marginBottom: 3,
  },
  cardSubtitle: {
    fontSize: 12,
    lineHeight: 17,
  },
});
