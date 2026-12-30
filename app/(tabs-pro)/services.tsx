import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Switch,
  ActivityIndicator,
  Alert,
  Image,
  Platform,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { GlobalHeader } from '../../components/GlobalHeader';
import { db } from '../../config/firebase';
import { handleSafeClose } from '../../utils/navigation';
import { getServiceImageSource, resolveItemImageUrl } from '../../services/mediaUploadService';
import { collection, query, where, onSnapshot, doc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';

export default function ProfessionalServicesScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { user } = useAuth();

  const [services, setServices] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const currentProUid = user?.uid || 'pro_sofia_101';

    const servicesRef = collection(db, 'services');
    const q = query(servicesRef, where('professionalId', '==', currentProUid));

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const servicesList: any[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data();
          const cleanPrice =
            typeof data.price === 'number'
              ? data.price
              : Number(String(data.price ?? '0').replace(/\./g, '').replace(',', '.')) || 0;
          const cleanDeposit =
            typeof data.depositPrice === 'number'
              ? data.depositPrice
              : Number(String(data.depositPrice || data.depositValue || '3600').replace(/\./g, '').replace(',', '.')) || 3600;
          servicesList.push({
            id: docSnap.id,
            title: data.title || data.name || 'Servicio Publicado',
            description: data.description || '',
            price: cleanPrice,
            depositPrice: cleanDeposit,
            duration: Number(data.duration) || 60,
            category: data.category || 'Estética',
            imageUrl: resolveItemImageUrl(data),
            isActive: data.isActive !== false,
          });
        });

        setServices(servicesList);
        setLoading(false);
      },
      (error) => {
        console.warn('Error al consultar servicios del profesional:', error);
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, [user]);

  const handleToggleActive = async (serviceId: string, currentStatus: boolean) => {
    try {
      await updateDoc(doc(db, 'services', serviceId), {
        isActive: !currentStatus,
        updatedAt: serverTimestamp(),
      });
    } catch (error: any) {
      console.error('Error al actualizar estado:', error);
    }
  };

  const executeDelete = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'services', id));
    } catch (error: any) {
      console.error('Error al eliminar:', error);
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.alert('No se pudo eliminar: ' + error.message);
      } else {
        Alert.alert('Error', 'No se pudo eliminar: ' + error.message);
      }
    }
  };

  const confirmDelete = (id: string) => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      if (window.confirm('¿Estás seguro de que deseas eliminar esta publicación?')) {
        executeDelete(id);
      }
    } else {
      Alert.alert(
        'Eliminar publicación',
        '¿Estás seguro? Esta acción no se puede deshacer.',
        [
          { text: 'Cancelar', style: 'cancel' },
          { text: 'Eliminar', style: 'destructive', onPress: () => executeDelete(id) },
        ]
      );
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <GlobalHeader
        title="Mis Servicios & Tarifario"
        showBack
        onBackPress={() => handleSafeClose(router, '/(tabs)')}
      />

      <ScrollView style={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Header Bar */}
        <View style={[styles.topHeaderBar, { borderBottomColor: colors.divider }]}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.topTitle, { color: colors.textPrimary }]}>Catálogo de Servicios</Text>
            <Text style={[styles.topSub, { color: colors.textSecondary }]}>
              Gestioná precios, duración, señas congeladas y pausá o editá tus servicios
            </Text>
          </View>
        </View>

        <View style={{ paddingHorizontal: 16, marginTop: 16, paddingBottom: 60 }}>
          {loading ? (
            <ActivityIndicator size="large" color={colors.primary} style={{ marginTop: 24 }} />
          ) : services.length === 0 ? (
            <View style={[styles.emptyBox, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
              <MaterialIcons name="content-cut" size={44} color={colors.primary} style={{ marginBottom: 12 }} />
              <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>Aún no creaste ningún servicio</Text>
              <Text style={[styles.emptySub, { color: colors.textSecondary }]}>
                Publicá tu primer servicio con seña protegida para figurar en el Feed principal de clientes.
              </Text>
              <TouchableOpacity
                style={[styles.createFirstBtn, { backgroundColor: colors.primary }]}
                onPress={() => router.push('/add-service' as any)}
              >
                <Text style={styles.createFirstBtnText}>+ Crear Mi Primer Servicio</Text>
              </TouchableOpacity>
            </View>
          ) : (
            services.map((service) => (
              <View
                key={service.id}
                style={[styles.serviceCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <Image
                    source={getServiceImageSource(service)}
                    style={{
                      width: 56,
                      height: 56,
                      borderRadius: 12,
                      marginRight: 10,
                      backgroundColor: '#FBF7F2',
                    }}
                  />
                  <View style={{ flex: 1, marginRight: 10 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                      <Text style={[styles.serviceTitle, { color: colors.textPrimary }]}>{service.title}</Text>
                      <View style={[styles.catBadge, { backgroundColor: colors.primarySoft }]}>
                        <Text style={[styles.catBadgeText, { color: colors.primary }]}>{service.category}</Text>
                      </View>
                    </View>

                    {service.description ? (
                      <Text style={[styles.serviceDesc, { color: colors.textSecondary }]} numberOfLines={2}>
                        {service.description}
                      </Text>
                    ) : null}
                  </View>

                  {/* Switch para Activar / Pausar */}
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: 'bold',
                        color: service.isActive ? colors.success : colors.textSecondary,
                        marginBottom: 2,
                      }}
                    >
                      {service.isActive ? 'Activo ✓' : 'Pausado ⏸'}
                    </Text>
                    <Switch
                      value={service.isActive}
                      onValueChange={() => handleToggleActive(service.id, service.isActive)}
                      trackColor={{ false: '#E4E4E7', true: colors.primarySoft }}
                      thumbColor={service.isActive ? colors.primary : '#FFFFFF'}
                    />
                  </View>
                </View>

                {/* Métricas: Duración, Precio, Seña */}
                <View style={[styles.metricsRow, { borderTopColor: colors.border, borderBottomColor: colors.border }]}>
                  <View style={styles.metricItem}>
                    <MaterialIcons name="schedule" size={14} color={colors.textSecondary} style={{ marginRight: 4 }} />
                    <Text style={[styles.metricText, { color: colors.textSecondary }]}>
                      Duración: <Text style={{ color: colors.textPrimary, fontWeight: 'bold' }}>{service.duration} min</Text>
                    </Text>
                  </View>

                  <View style={styles.metricItem}>
                    <MaterialIcons name="payments" size={14} color={colors.primary} style={{ marginRight: 4 }} />
                    <Text style={[styles.metricText, { color: colors.textSecondary }]}>
                      Precio: <Text style={{ color: colors.primary, fontWeight: 'bold' }}>${service.price.toLocaleString('es-AR')}</Text>
                    </Text>
                  </View>

                  <View style={styles.metricItem}>
                    <MaterialIcons name="lock-clock" size={14} color={colors.success} style={{ marginRight: 4 }} />
                    <Text style={[styles.metricText, { color: colors.textSecondary }]}>
                      Seña: <Text style={{ color: colors.success, fontWeight: 'bold' }}>${service.depositPrice.toLocaleString('es-AR')}</Text>
                    </Text>
                  </View>
                </View>

                {/* Botones de Acción: Editar y Eliminar */}
                <View style={styles.actionsRow}>
                  <TouchableOpacity
                    style={[styles.actionBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}
                    onPress={() => router.push(`/service/edit/${service.id}` as any)}
                  >
                    <MaterialIcons name="edit" size={16} color={colors.primary} style={{ marginRight: 6 }} />
                    <Text style={[styles.actionBtnText, { color: colors.primary }]}>Editar Servicio</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.actionBtn, { backgroundColor: '#FEE2E2', borderColor: '#EF4444' }]}
                    onPress={() => confirmDelete(service.id)}
                  >
                    <MaterialIcons name="delete-outline" size={16} color="#DC2626" style={{ marginRight: 4 }} />
                    <Text style={[styles.actionBtnText, { color: '#DC2626' }]}>Eliminar</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))
          )}
        </View>
      </ScrollView>

      {/* FAB + Nuevo Servicio si hay servicios */}
      {!loading && services.length > 0 && (
        <TouchableOpacity
          style={[styles.fabButton, { backgroundColor: colors.primary }]}
          onPress={() => router.push('/add-service' as any)}
          activeOpacity={0.85}
        >
          <MaterialIcons name="add" size={24} color="#FFFFFF" style={{ marginRight: 6 }} />
          <Text style={styles.fabText}>+ Nuevo Servicio</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { flex: 1 },

  topHeaderBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 16,
    borderBottomWidth: 1,
  },
  topTitle: { fontSize: 18, fontWeight: 'bold', marginBottom: 2 },
  topSub: { fontSize: 12, lineHeight: 16 },

  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    marginLeft: 12,
  },
  addBtnText: { color: '#FFFFFF', fontWeight: 'bold', fontSize: 13 },

  emptyBox: {
    alignItems: 'center',
    padding: 24,
    borderRadius: 16,
    borderWidth: 1,
    marginTop: 20,
  },
  emptyTitle: { fontSize: 16, fontWeight: 'bold', marginBottom: 6 },
  emptySub: { fontSize: 13, textAlign: 'center', marginBottom: 16 },
  createFirstBtn: {
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 20,
  },
  createFirstBtnText: { color: '#FFFFFF', fontWeight: 'bold', fontSize: 14 },

  serviceCard: {
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    marginBottom: 14,
  },
  serviceTitle: { fontSize: 16, fontWeight: 'bold' },
  catBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
  },
  catBadgeText: { fontSize: 11, fontWeight: 'bold' },
  serviceDesc: { fontSize: 12, lineHeight: 17 },

  metricsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 10,
    marginTop: 12,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    marginBottom: 12,
  },
  metricItem: { flexDirection: 'row', alignItems: 'center' },
  metricText: { fontSize: 12 },

  actionsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  actionBtnText: { fontSize: 13, fontWeight: 'bold' },
  fabButton: {
    position: 'absolute',
    bottom: 24,
    right: 20,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderRadius: 30,
    elevation: 6,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
  },
  fabText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 14,
  },
});
