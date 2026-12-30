import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import {
  filterPastSlotsForDate,
  proposeNewBookingTimeInFirestore,
  ProposeNewBookingTimeResult,
  SellerAvailabilityData,
  subscribeSellerAvailabilityAndBusySlots,
} from '../services/bookingLifecycleService';
import {
  formatBookingDateTime,
  parseBookingDateToLocalDate,
  resolveSellerIdFromRecord,
  resolveServiceDurationMinutes,
  toLocalISODateString,
} from '../utils/bookingUtils';

interface RecommendTimeModalProps {
  visible: boolean;
  booking: any | null;
  professionalUid?: string;
  onClose: () => void;
  onRecommended?: (result: ProposeNewBookingTimeResult) => void;
}

export const RecommendTimeModal: React.FC<RecommendTimeModalProps> = ({
  visible,
  booking,
  professionalUid,
  onClose,
  onRecommended,
}) => {
  const { colors } = useTheme();
  const [loadingAvailability, setLoadingAvailability] = useState(false);
  const [availability, setAvailability] = useState<SellerAvailabilityData | null>(null);
  const [selectedDateIso, setSelectedDateIso] = useState<string>('');
  const [selectedTime, setSelectedTime] = useState<string>('');
  const [proposalMessage, setProposalMessage] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>('');

  const currentBookingDateIso = (() => {
    if (!booking) return '';
    const parsed = parseBookingDateToLocalDate(
      booking.date,
      booking.appointmentDate,
      booking.time,
      booking.createdAt
    );
    return parsed ? toLocalISODateString(parsed) : '';
  })();
  const currentBookingTime = String(booking?.time || '').trim();

  useEffect(() => {
    if (!visible || !booking) return;

    setLoadingAvailability(true);
    setErrorMessage('');
    setSelectedTime('');
    setSelectedDateIso('');
    setProposalMessage(String(booking?.proposalMessage || '').trim());

    const sellerId = resolveSellerIdFromRecord(booking) || professionalUid || '';
    const duration = resolveServiceDurationMinutes(booking, 60);

    let hasAutoSelectedDay = false;
    const unsubscribe = subscribeSellerAvailabilityAndBusySlots(
      sellerId,
      booking.id,
      duration,
      (data) => {
        setAvailability(data);
        setLoadingAvailability(false);

        if (!hasAutoSelectedDay) {
          hasAutoSelectedDay = true;
          const firstBookableWithSlots = data.days.find((d) => {
            const isWorking = data.workingDays.includes(d.name);
            const isBlocked = data.blockedDates.includes(d.dateIso);
            if (!isWorking || isBlocked) return false;
            return filterPastSlotsForDate(d.dateIso, data.timeSlots).length > 0;
          });
          const firstWorkingNotBlocked = data.days.find(
            (d) =>
              data.workingDays.includes(d.name) && !data.blockedDates.includes(d.dateIso)
          );
          const fallbackDay =
            firstBookableWithSlots || firstWorkingNotBlocked || data.days[0];
          if (fallbackDay) {
            setSelectedDateIso(fallbackDay.dateIso);
          }
        }
      }
    );

    return () => {
      unsubscribe();
    };
  }, [visible, booking?.id, professionalUid]);

  useEffect(() => {
    if (!selectedDateIso || !selectedTime || !availability) return;
    const occupied = availability.occupiedSlotsByDate?.[selectedDateIso];
    if (occupied?.has(selectedTime)) {
      setSelectedTime('');
      setErrorMessage('Ese horario acaba de ocuparse. Elegí otro disponible.');
    }
  }, [availability, selectedDateIso, selectedTime]);

  if (!booking) return null;

  const currentLabel = formatBookingDateTime(
    booking.date,
    booking.time,
    booking.appointmentDate,
    booking.createdAt
  );
  const occupiedForSelectedDay =
    (selectedDateIso && availability?.occupiedSlotsByDate?.[selectedDateIso]) ||
    new Set<string>();
  const todayIso = toLocalISODateString(new Date());
  const visibleSlotsForSelectedDay = availability
    ? filterPastSlotsForDate(selectedDateIso, availability.timeSlots)
    : [];
  const isSelectedDayBlocked = Boolean(
    selectedDateIso && availability?.blockedDates?.includes(selectedDateIso)
  );
  const isSameAsCurrent =
    selectedDateIso === currentBookingDateIso && selectedTime === currentBookingTime;

  const handleSendRecommendation = async () => {
    if (!selectedDateIso || !selectedTime) {
      setErrorMessage('Seleccioná un día y un horario disponible para recomendar.');
      return;
    }
    if (isSameAsCurrent) {
      setErrorMessage('Elegí un día u horario distinto al turno actual.');
      return;
    }

    try {
      setIsSubmitting(true);
      setErrorMessage('');
      const result = await proposeNewBookingTimeInFirestore({
        bookingId: booking.id,
        proposedDateIso: selectedDateIso,
        proposedTime: selectedTime,
        proposalMessage: proposalMessage.trim(),
      });
      onRecommended?.(result);
      onClose();
    } catch (err: any) {
      setErrorMessage(
        err?.message || 'No se pudo enviar la recomendación de horario. Intentá nuevamente.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={() => {
        if (!isSubmitting) onClose();
      }}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={[styles.overlay, { backgroundColor: colors.overlay }]}
      >
        <View
          style={[
            styles.sheet,
            { backgroundColor: colors.cardBackground, borderColor: colors.border },
          ]}
        >
          {/* Header */}
          <View style={styles.headerRow}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
              <MaterialIcons name="schedule-send" size={24} color="#4338CA" />
              <Text style={[styles.title, { color: colors.textPrimary }]} numberOfLines={1}>
                Recomendar nuevo horario
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} disabled={isSubmitting}>
              <MaterialIcons name="close" size={24} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          {/* Resumen turno actual */}
          <View
            style={[
              styles.currentBox,
              { backgroundColor: '#EEF2FF', borderColor: '#C7D2FE' },
            ]}
          >
            <Text style={[styles.serviceName, { color: colors.textPrimary }]}>
              {booking.serviceTitle || booking.serviceName || 'Servicio Noon'}
            </Text>
            <Text style={[styles.subText, { color: colors.textSecondary }]}>
              Cliente:{' '}
              <Text style={{ fontWeight: '700', color: colors.textPrimary }}>
                {booking.clientName || 'Cliente Noon'}
              </Text>
            </Text>
            <Text style={[styles.subText, { color: colors.textSecondary }]}>
              Turno actual:{' '}
              <Text style={{ fontWeight: '700', color: '#4338CA' }}>{currentLabel}</Text>
            </Text>
            <Text style={[styles.hintText, { color: '#4338CA' }]}>
              El cliente recibirá una notificación y podrá aceptar tu propuesta o rechazarla con reembolso íntegro.
            </Text>
          </View>

          {loadingAvailability ? (
            <View style={styles.loadingBox}>
              <ActivityIndicator size="large" color="#4338CA" />
              <Text style={{ fontSize: 13, color: colors.textSecondary, marginTop: 10 }}>
                Cargando tu agenda real en tiempo real...
              </Text>
            </View>
          ) : availability ? (
            <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 370 }}>
              <Text style={[styles.sectionLabel, { color: colors.textPrimary }]}>
                1. Elegí el día sugerido
              </Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ marginBottom: 14 }}
              >
                {availability.days.map((day) => {
                  const isWorkingDay = availability.workingDays.includes(day.name);
                  const isBlocked = availability.blockedDates.includes(day.dateIso);
                  const isDisabledDay = !isWorkingDay || isBlocked;
                  const isSelected = selectedDateIso === day.dateIso;
                  return (
                    <TouchableOpacity
                      key={day.dateIso}
                      disabled={isDisabledDay}
                      onPress={() => {
                        setSelectedDateIso(day.dateIso);
                        setSelectedTime('');
                        setErrorMessage('');
                      }}
                      style={[
                        styles.dayCard,
                        {
                          backgroundColor: colors.background,
                          borderColor: colors.border,
                        },
                        isSelected && {
                          backgroundColor: '#EEF2FF',
                          borderColor: '#4338CA',
                        },
                        isDisabledDay && { opacity: 0.35 },
                      ]}
                    >
                      <Text
                        style={[
                          styles.dayName,
                          { color: colors.textSecondary },
                          isSelected && { color: '#4338CA', fontWeight: '700' },
                        ]}
                      >
                        {day.name}
                      </Text>
                      <Text
                        style={[
                          styles.dayNum,
                          { color: colors.textPrimary },
                          isSelected && { color: '#4338CA' },
                        ]}
                      >
                        {day.number}
                      </Text>
                      <Text
                        style={{
                          fontSize: 10,
                          color: isBlocked ? '#DC2626' : colors.textSecondary,
                        }}
                      >
                        {isBlocked ? 'Franco' : String(day.month).padStart(2, '0')}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>

              <Text style={[styles.sectionLabel, { color: colors.textPrimary }]}>
                2. Elegí un horario disponible {selectedDateIso === todayIso ? '(Hoy)' : ''}
              </Text>
              {isSelectedDayBlocked ? (
                <View
                  style={[
                    styles.emptySlotBox,
                    { backgroundColor: colors.background, borderColor: colors.border },
                  ]}
                >
                  <Text style={{ fontSize: 12, color: colors.textSecondary, textAlign: 'center' }}>
                    Tenés este día marcado como franco. Elegí otra fecha disponible.
                  </Text>
                </View>
              ) : visibleSlotsForSelectedDay.length === 0 ? (
                <View
                  style={[
                    styles.emptySlotBox,
                    { backgroundColor: colors.background, borderColor: colors.border },
                  ]}
                >
                  <Text style={{ fontSize: 12, color: colors.textSecondary, textAlign: 'center' }}>
                    {selectedDateIso === todayIso
                      ? 'Ya no quedan horarios disponibles para hoy. Elegí otro día.'
                      : 'No hay horarios configurados para este día.'}
                  </Text>
                </View>
              ) : (
                <View style={styles.slotsGrid}>
                  {visibleSlotsForSelectedDay.map((slot) => {
                    const isOccupied = occupiedForSelectedDay.has(slot);
                    const isCurrentSlot =
                      selectedDateIso === currentBookingDateIso &&
                      slot === currentBookingTime;
                    const isSelected = selectedTime === slot;

                    return (
                      <TouchableOpacity
                        key={slot}
                        disabled={isOccupied}
                        onPress={() => {
                          setSelectedTime(slot);
                          setErrorMessage('');
                        }}
                        style={[
                          styles.slotPill,
                          {
                            backgroundColor: colors.background,
                            borderColor: colors.border,
                          },
                          isSelected && {
                            backgroundColor: '#4338CA',
                            borderColor: '#4338CA',
                          },
                          isOccupied && {
                            backgroundColor: '#F3F4F6',
                            borderColor: '#E5E7EB',
                            opacity: 0.5,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.slotText,
                            { color: colors.textPrimary },
                            isSelected && { color: '#FFFFFF', fontWeight: 'bold' },
                            isOccupied && {
                              color: '#9CA3AF',
                              textDecorationLine: 'line-through',
                            },
                          ]}
                        >
                          {slot}
                          {isOccupied ? ' (Ocupado)' : isCurrentSlot ? ' (Actual)' : ''}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}

              <Text style={[styles.sectionLabel, { color: colors.textPrimary }]}>
                3. Mensaje breve para el cliente (opcional)
              </Text>
              <TextInput
                style={[
                  styles.noteInput,
                  {
                    backgroundColor: colors.background,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                  },
                ]}
                placeholder="Ej: Tuve un imprevisto, ¿te sirve este horario?"
                placeholderTextColor={colors.textSecondary}
                value={proposalMessage}
                onChangeText={setProposalMessage}
                multiline
                maxLength={220}
              />

              {selectedDateIso && selectedTime ? (
                <View
                  style={[
                    styles.previewBox,
                    { backgroundColor: '#EEF2FF', borderColor: '#A5B4FC' },
                  ]}
                >
                  <MaterialIcons name="event-available" size={18} color="#4338CA" />
                  <Text
                    style={{
                      flex: 1,
                      fontSize: 12,
                      fontWeight: '700',
                      color: '#4338CA',
                    }}
                  >
                    Horario recomendado: {formatBookingDateTime(selectedDateIso, selectedTime)}
                  </Text>
                </View>
              ) : null}
            </ScrollView>
          ) : null}

          {Boolean(errorMessage) && (
            <View style={styles.errorBox}>
              <MaterialIcons name="error-outline" size={16} color="#DC2626" />
              <Text style={styles.errorText}>{errorMessage}</Text>
            </View>
          )}

          {/* Botones de acción */}
          <View style={styles.actionsRow}>
            <TouchableOpacity
              style={[styles.cancelBtn, { borderColor: colors.border }]}
              onPress={onClose}
              disabled={isSubmitting}
            >
              <Text style={{ fontSize: 14, fontWeight: '600', color: colors.textSecondary }}>
                Cancelar
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.confirmBtn,
                { backgroundColor: '#4338CA' },
                (!selectedDateIso || !selectedTime || isSubmitting || isSameAsCurrent) && {
                  opacity: 0.55,
                },
              ]}
              onPress={handleSendRecommendation}
              disabled={!selectedDateIso || !selectedTime || isSubmitting || isSameAsCurrent}
            >
              {isSubmitting ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  <MaterialIcons name="send" size={17} color="#FFFFFF" style={{ marginRight: 6 }} />
                  <Text style={styles.confirmBtnText} numberOfLines={1}>
                    Enviar recomendación
                  </Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: Platform.OS === 'web' ? 'center' : 'flex-end',
    alignItems: 'center',
    padding: Platform.OS === 'web' ? 16 : 0,
  },
  sheet: {
    width: '100%',
    maxWidth: 480,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderBottomLeftRadius: Platform.OS === 'web' ? 24 : 0,
    borderBottomRightRadius: Platform.OS === 'web' ? 24 : 0,
    padding: 20,
    borderWidth: 1,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  title: { fontSize: 17, fontWeight: 'bold', flex: 1 },
  currentBox: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 14,
    gap: 3,
  },
  serviceName: { fontSize: 14, fontWeight: 'bold' },
  subText: { fontSize: 12 },
  hintText: { fontSize: 11, lineHeight: 15, marginTop: 2, fontWeight: '600' },
  loadingBox: { paddingVertical: 32, alignItems: 'center' },
  sectionLabel: { fontSize: 13, fontWeight: 'bold', marginBottom: 8 },
  dayCard: {
    width: 58,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1.5,
    alignItems: 'center',
    marginRight: 8,
  },
  dayName: { fontSize: 11, marginBottom: 2 },
  dayNum: { fontSize: 18, fontWeight: 'bold' },
  emptySlotBox: {
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: 12,
  },
  slotsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  slotPill: {
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1.5,
  },
  slotText: { fontSize: 13, fontWeight: '600' },
  noteInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    minHeight: 62,
    textAlignVertical: 'top',
    marginBottom: 12,
  },
  previewBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 11,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 8,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FEE2E2',
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    marginBottom: 10,
  },
  errorText: { flex: 1, fontSize: 12, color: '#DC2626', fontWeight: '600' },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  cancelBtn: {
    paddingVertical: 13,
    paddingHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmBtn: {
    flex: 1,
    flexDirection: 'row',
    paddingVertical: 13,
    paddingHorizontal: 14,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: 'bold' },
});

export default RecommendTimeModal;
