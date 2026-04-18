import React, { useState } from 'react';
import { View, Text, StyleSheet, Image, TouchableOpacity, ScrollView, Alert } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { CLIENT_DATA_MOCK } from '../(tabs)/index'; // Importa el mock de inicio

export default function BookingScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();

  const service = CLIENT_DATA_MOCK.find(s => s.id === id);
  const [selectedTime, setSelectedTime] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<number>(new Date().getDate());

  const generateDays = () => {
    const days = [];
    const today = new Date();
    const dayNames = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
    for (let i = 0; i < 14; i++) {
       const date = new Date(today);
       date.setDate(today.getDate() + i);
       days.push({
         number: date.getDate(),
         name: dayNames[date.getDay()],
         fullDate: date.toISOString(),
         id: i
       });
    }
    return days;
  };
  
  const [mockDays] = useState(generateDays());

  if (!service) {
    return (
      <View style={styles.centerContainer}>
        <Text style={styles.errorText}>Servicio no encontrado.</Text>
      </View>
    );
  }

  // Lógica Matemática de la Seña
  // Convertimos el string ej: "$15.000" a número 15000
  const rawPriceStr = service.price.replace('$', '').replace('.', '');
  const totalAmount = parseInt(rawPriceStr, 10) || 0;
  
  const reservationFee = totalAmount * 0.20; // 20% Seña
  const remainingAmount = totalAmount * 0.80; // 80% Escrow

  const handleCheckout = () => {
    if (!selectedTime) {
      Alert.alert('Falta Horario', 'Toca un horario disponible para reservar.');
      return;
    }

    Alert.alert(
      'Pago Exitoso',
      'Tu seña ha sido procesada. Tienes tu QR protegido en tu perfil.',
      [{ text: 'Ver mi Perfil', onPress: () => router.replace('/(tabs)/profile') }]
    );
  };

  const timeSlots = ['10:00', '11:45', '14:00', '15:30', '17:45'];

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.backButton} onPress={() => router.back()}>
          <MaterialIcons name="arrow-back" size={24} color="#fff" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Reserva Protegida</Text>
        <View style={{ width: 24 }} />
      </View>

      <ScrollView style={styles.content}>
        <View style={styles.serviceCard}>
           <Image source={{ uri: service.image }} style={styles.serviceImage} />
           <View style={styles.serviceInfo}>
              <Text style={styles.serviceTitle}>{service.technique}</Text>
              <Text style={styles.serviceProfessional}>con {service.name}</Text>
              {service.safeSpace && (
                <View style={[styles.badgeContainer, { marginTop: 8 }]}>
                  <Text style={styles.badgeText}>Espacio Seguro</Text>
                </View>
              )}
           </View>
        </View>

        <Text style={styles.sectionTitle}>Calendario de Reserva</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.calendarContainer} contentContainerStyle={{ paddingRight: 20 }}>
           {mockDays.map((day) => (
             <TouchableOpacity 
                key={day.id} 
                style={[styles.dayCard, selectedDate === day.number && styles.dayCardActive]}
                onPress={() => setSelectedDate(day.number)}
             >
                <Text style={[styles.dayName, selectedDate === day.number && styles.dayTextActive]}>{day.name}</Text>
                <Text style={[styles.dayNumber, selectedDate === day.number && styles.dayTextActive]}>{day.number}</Text>
             </TouchableOpacity>
           ))}
        </ScrollView>

        <Text style={styles.sectionTitle}>
           Horarios Disponibles {selectedDate === new Date().getDate() ? '(Hoy)' : ''}
        </Text>
        <View style={styles.timesRow}>
           {timeSlots.map(time => (
             <TouchableOpacity 
                key={time} 
                style={[styles.timeSlot, selectedTime === time && styles.timeSlotActive]}
                onPress={() => setSelectedTime(time)}
             >
                <Text style={[styles.timeText, selectedTime === time && styles.timeTextActive]}>{time}</Text>
             </TouchableOpacity>
           ))}
        </View>

        <View style={styles.escrowBanner}>
           <MaterialIcons name="security" size={28} color="#C084FC" style={{marginRight: 16}} />
           <View style={{flex: 1}}>
              <Text style={styles.escrowTitle}>Pago Protegido Escrow</Text>
              <Text style={styles.escrowSub}>Abona solo la seña ahora. El saldo retenido se libera cuando la profesional escanee el QR al terminar.</Text>
           </View>
        </View>

        <View style={styles.receiptBox}>
           <Text style={styles.receiptTitle}>Resumen de Pago</Text>
           
           <View style={styles.receiptRow}>
              <Text style={styles.receiptLabel}>Total del Servicio</Text>
              <Text style={styles.receiptValue}>${totalAmount.toLocaleString('es-AR')}</Text>
           </View>
           
           <View style={styles.receiptRowDivider} />
           
           <View style={styles.receiptRow}>
              <Text style={[styles.receiptLabel, { color: '#C084FC', fontWeight: 'bold' }]}>Seña a abonar hoy (20%)</Text>
              <Text style={[styles.receiptValue, { color: '#C084FC', fontWeight: 'bold' }]}>${reservationFee.toLocaleString('es-AR')}</Text>
           </View>
           
           <View style={styles.receiptRow}>
              <Text style={styles.receiptLabelRemaining}>Restante post-servicio (80%)</Text>
              <Text style={styles.receiptValueRemaining}>${remainingAmount.toLocaleString('es-AR')}</Text>
           </View>
        </View>
        
        <View style={{ height: 100 }} />
      </ScrollView>

      <View style={styles.footer}>
         <TouchableOpacity 
            style={[styles.checkoutButton, !selectedTime && { opacity: 0.5 }]} 
            onPress={handleCheckout} 
            disabled={!selectedTime}
         >
            <Text style={styles.checkoutText}>Abonar Seña (${reservationFee.toLocaleString('es-AR')})</Text>
         </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  centerContainer: { flex: 1, backgroundColor: '#000', justifyContent: 'center', alignItems: 'center' },
  errorText: { color: '#ff4757', fontSize: 16 },
  header: { 
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', 
    paddingHorizontal: 20, paddingTop: 60, paddingBottom: 20, backgroundColor: '#111', 
    borderBottomWidth: 1, borderColor: '#222' 
  },
  backButton: { padding: 4 },
  headerTitle: { color: '#fff', fontSize: 18, fontWeight: 'bold' },
  content: { padding: 20 },
  
  serviceCard: { 
    flexDirection: 'row', backgroundColor: '#111', borderRadius: 12, 
    borderWidth: 1, borderColor: '#333', padding: 12, marginBottom: 24 
  },
  serviceImage: { width: 80, height: 80, borderRadius: 8, marginRight: 16 },
  serviceInfo: { flex: 1, justifyContent: 'center' },
  serviceTitle: { color: '#fff', fontSize: 18, fontWeight: 'bold', marginBottom: 4 },
  serviceProfessional: { color: '#aaa', fontSize: 14 },
  badgeContainer: { backgroundColor: 'rgba(192, 132, 252, 0.2)', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, alignSelf: 'flex-start' },
  badgeText: { color: '#C084FC', fontSize: 12, fontWeight: '600' },

  sectionTitle: { color: '#fff', fontSize: 18, fontWeight: 'bold', marginBottom: 16 },
  
  calendarContainer: { marginBottom: 24, flexDirection: 'row' },
  dayCard: { 
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: '#111', borderWidth: 1, borderColor: '#333', 
    borderRadius: 12, paddingVertical: 12, paddingHorizontal: 16, 
    marginRight: 12, width: 64
  },
  dayCardActive: { borderColor: '#C084FC', backgroundColor: 'rgba(192, 132, 252, 0.2)' },
  dayName: { color: '#aaa', fontSize: 14, marginBottom: 4 },
  dayNumber: { color: '#fff', fontSize: 20, fontWeight: 'bold' },
  dayTextActive: { color: '#C084FC' },

  timesRow: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: 24 },
  timeSlot: { 
    backgroundColor: '#111', borderWidth: 1, borderColor: '#333', borderRadius: 8, 
    paddingVertical: 10, paddingHorizontal: 16, marginRight: 12, marginBottom: 12 
  },
  timeSlotActive: { borderColor: '#C084FC', backgroundColor: 'rgba(192, 132, 252, 0.2)' },
  timeText: { color: '#aaa', fontSize: 16, fontWeight: '600' },
  timeTextActive: { color: '#C084FC' },

  escrowBanner: { 
    flexDirection: 'row', backgroundColor: '#111', padding: 20, borderRadius: 12, 
    borderWidth: 1, borderColor: '#C084FC', borderStyle: 'dashed', alignItems: 'center', marginBottom: 24 
  },
  escrowTitle: { color: '#fff', fontSize: 16, fontWeight: 'bold', marginBottom: 4 },
  escrowSub: { color: '#aaa', fontSize: 13, lineHeight: 18 },

  receiptBox: { backgroundColor: '#151515', borderRadius: 12, padding: 20, borderWidth: 1, borderColor: '#222' },
  receiptTitle: { color: '#fff', fontSize: 16, fontWeight: 'bold', marginBottom: 16 },
  receiptRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 12 },
  receiptLabel: { color: '#aaa', fontSize: 14 },
  receiptValue: { color: '#fff', fontSize: 14, fontWeight: 'bold' },
  receiptRowDivider: { height: 1, backgroundColor: '#333', marginVertical: 12 },
  receiptLabelRemaining: { color: '#555', fontSize: 14 },
  receiptValueRemaining: { color: '#888', fontSize: 14, fontWeight: 'bold' },

  footer: { 
    position: 'absolute', bottom: 0, left: 0, right: 0, 
    backgroundColor: '#111', padding: 24, borderTopWidth: 1, borderColor: '#222' 
  },
  checkoutButton: { backgroundColor: '#C084FC', paddingVertical: 16, borderRadius: 12, alignItems: 'center' },
  checkoutText: { color: '#000', fontSize: 16, fontWeight: 'bold' },
});
