import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert, Modal, TextInput, KeyboardAvoidingView, Platform } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';

export default function ProfessionalScheduleScreen() {
  const router = useRouter();
  
  // Date selection mockup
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
  const [selectedDate, setSelectedDate] = useState<number>(new Date().getDate());

  // Times selection mockup
  const [availableTimeSlots, setAvailableTimeSlots] = useState<string[]>([
    '09:00', '10:00', '11:45', '13:00', '14:00', '15:30', '16:00', '17:45', '18:30', '20:00'
  ]);

  // We keep a state of selected times for the currently viewed day. 
  // In a real app this would be keyed by date.
  const [activeSlots, setActiveSlots] = useState<string[]>(['10:00', '11:45', '14:00', '15:30', '17:45']);

  const [isModalVisible, setModalVisible] = useState(false);
  const [newTime, setNewTime] = useState('');

  const handleAddCustomTime = () => {
    if (newTime.trim() === '') return;
    
    const formattedTime = newTime.trim();
    if (!availableTimeSlots.includes(formattedTime)) {
      const updatedSlots = [...availableTimeSlots, formattedTime].sort();
      setAvailableTimeSlots(updatedSlots);
    }
    
    if (!activeSlots.includes(formattedTime)) {
       setActiveSlots([...activeSlots, formattedTime].sort());
    }
    
    setModalVisible(false);
    setNewTime('');
  };

  const toggleSlot = (time: string) => {
    if (activeSlots.includes(time)) {
      setActiveSlots(activeSlots.filter(t => t !== time));
    } else {
      setActiveSlots([...activeSlots, time].sort());
    }
  };

  const handleSave = () => {
    Alert.alert('Agenda Actualizada', 'Tus horarios disponibles han sido guardados para este día.', [
      { text: 'OK' }
    ]);
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.backButton} onPress={() => router.back()}>
          <MaterialIcons name="arrow-back" size={24} color="#fff" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Mi Agenda</Text>
        <View style={{ width: 24 }} />
      </View>

      <ScrollView style={styles.content}>
        <Text style={styles.sectionTitle}>Seleccionar Fecha</Text>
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

        <Text style={styles.sectionTitle}>Horarios Disponibles</Text>
        <Text style={styles.subtitle}>Toca los horarios en los que vas a atender turnos este día.</Text>
        
        <View style={styles.timesRow}>
           {availableTimeSlots.map(time => {
             const isSelected = activeSlots.includes(time);
             return (
                 <TouchableOpacity 
                    key={time} 
                    style={[styles.timeSlot, isSelected && styles.timeSlotActive]}
                    onPress={() => toggleSlot(time)}
                 >
                    <Text style={[styles.timeText, isSelected && styles.timeTextActive]}>{time}</Text>
                    {isSelected && <MaterialIcons name="check-circle" size={16} color="#C084FC" style={{marginLeft: 6}} />}
                 </TouchableOpacity>
             );
           })}
           
           <TouchableOpacity 
               style={[styles.timeSlot, { borderStyle: 'dashed', backgroundColor: 'transparent' }]}
               onPress={() => setModalVisible(true)}
           >
              <MaterialIcons name="add" size={16} color="#aaa" />
              <Text style={{color: '#aaa', marginLeft: 4, fontSize: 16}}>Agregar</Text>
           </TouchableOpacity>
        </View>

        {/* Modal for adding custom time */}
        <Modal visible={isModalVisible} animationType="fade" transparent={true} onRequestClose={() => setModalVisible(false)}>
            <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={styles.modalBg}>
                <View style={styles.modalContent}>
                    <Text style={styles.modalTitle}>Nuevo Horario</Text>
                    <Text style={styles.modalSub}>Escribe la hora exacta (ej: 08:15)</Text>
                    
                    <TextInput 
                        style={styles.timeInput}
                        placeholder="HH:MM"
                        placeholderTextColor="#555"
                        value={newTime}
                        onChangeText={setNewTime}
                        keyboardType="numbers-and-punctuation"
                        autoFocus={true}
                    />

                    <View style={styles.modalActions}>
                        <TouchableOpacity style={styles.modalCancel} onPress={() => setModalVisible(false)}>
                            <Text style={styles.modalCancelText}>Cancelar</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={styles.modalAdd} onPress={handleAddCustomTime}>
                            <Text style={styles.modalAddText}>Añadir</Text>
                        </TouchableOpacity>
                    </View>
                </View>
            </KeyboardAvoidingView>
        </Modal>

        <View style={{ height: 120 }} />
      </ScrollView>

      <View style={styles.footer}>
         <TouchableOpacity style={styles.saveButton} onPress={handleSave}>
            <Text style={styles.saveText}>Guardar Disponibilidad</Text>
         </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  header: { 
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', 
    paddingHorizontal: 20, paddingTop: 60, paddingBottom: 20, backgroundColor: '#111', 
    borderBottomWidth: 1, borderColor: '#222' 
  },
  backButton: { padding: 4 },
  headerTitle: { color: '#fff', fontSize: 18, fontWeight: 'bold' },
  content: { padding: 20 },
  
  sectionTitle: { color: '#fff', fontSize: 18, fontWeight: 'bold', marginBottom: 8 },
  subtitle: { color: '#aaa', fontSize: 14, marginBottom: 16 },
  
  calendarContainer: { marginBottom: 32, flexDirection: 'row' },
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

  timesRow: { flexDirection: 'row', flexWrap: 'wrap' },
  timeSlot: { 
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#111', borderWidth: 1, borderColor: '#333', borderRadius: 8, 
    paddingVertical: 12, paddingHorizontal: 16, marginRight: 12, marginBottom: 12 
  },
  timeSlotActive: { borderColor: '#C084FC', backgroundColor: 'rgba(192, 132, 252, 0.2)' },
  timeText: { color: '#aaa', fontSize: 16, fontWeight: '600' },
  timeTextActive: { color: '#C084FC' },

  footer: { 
    position: 'absolute', bottom: 0, left: 0, right: 0, 
    backgroundColor: '#111', padding: 24, borderTopWidth: 1, borderColor: '#222' 
  },
  saveButton: { backgroundColor: '#C084FC', paddingVertical: 16, borderRadius: 12, alignItems: 'center' },
  saveText: { color: '#000', fontSize: 16, fontWeight: 'bold' },

  modalBg: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.8)', justifyContent: 'center', alignItems: 'center'
  },
  modalContent: {
    backgroundColor: '#111', width: '80%', padding: 24, borderRadius: 16, borderWidth: 1, borderColor: '#333'
  },
  modalTitle: { color: '#C084FC', fontSize: 18, fontWeight: 'bold', marginBottom: 8 },
  modalSub: { color: '#aaa', fontSize: 14, marginBottom: 16 },
  timeInput: { backgroundColor: '#000', borderWidth: 1, borderColor: '#333', borderRadius: 8, color: '#fff', fontSize: 18, padding: 12, textAlign: 'center', marginBottom: 24 },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end' },
  modalCancel: { padding: 12 },
  modalCancelText: { color: '#aaa', fontSize: 16 },
  modalAdd: { padding: 10, paddingHorizontal: 16, backgroundColor: '#C084FC', borderRadius: 8, marginLeft: 12 },
  modalAddText: { color: '#000', fontSize: 16, fontWeight: 'bold' }
});
