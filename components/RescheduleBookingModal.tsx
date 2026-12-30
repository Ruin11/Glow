import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import {
  filterPastSlotsForDate,
  rescheduleBookingInFirestore,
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

interface RescheduleBookingModalProps {
  visible: boolean;
  booking: any | null;
  actorRole?: 'client' | 'seller';
  onClose: () => void;
  onRescheduled?: (result: {
    bookingId: string;
    newDateIso: string;
    newTime: string;
    formattedDateTime: string;
  }) => void;
}

export const RescheduleBookingModal: React.FC<RescheduleBookingModalProps> = ({
  visible,
  booking,
  actorRole = 'client',
  onClose,
  onRescheduled,
}) => {
  const { colors } = useTheme();
  const [loadingAvailability, setLoadingAvailability] = useState(false);
  const [availability, setAvailability] = useState<SellerAvailabilityData | null>(null);
  const [selectedDateIso, setSelectedDateIso] = useState<string>('');
  const [selectedTime, setSelectedTime] = useState<string>('');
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

    const sellerId = resolveSellerIdFromRecord(booking);
    const duration = resolveServiceDurationMinutes(booking, 60);

    let hasAutoSelectedDay = false;
    const unsubscribe = subscribeSellerAvailabilityAndBusySlots(
      sellerId,
      booking.id,
      duration,
      (data) => {
        setAvailability(data);
        setLoadingAvailability(false);

        // Preseleccionar una única vez el primer día laboral no bloqueado que tenga horarios visibles
        if (!hasAutoSelectedDay) {
          hasAutoSelectedDay = true;
          const firstBookableWithSlots = data.days.find((d) => {
            const isWorking = data.workingDays.includes(d.name);
            const isBlocked = data.blockedDates.includes(d.dateIso);
            if (!isWorking || isBlocked) return false;
            const visibleSlots = filterPastSlotsForDate(d.dateIso, data.timeSlots);
            return visibleSlots.length > 0;
          });
          const firstWorkingNotBlocked = data.days.find(
            (d) => data.workingDays.includes(d.name) && !data.blockedDates.includes(d.dateIso)
          );
          const fallbackDay = firstBookableWithSlots || firstWorkingNotBlocked || data.days[0];
          if (fallbackDay) {
            setSelectedDateIso(fallbackDay.dateIso);
          }
        }
      }
    );

    return () => {
      unsubscribe();
    };
  }, [visible, booking?.id]);

  // Si un slot seleccionado pasa a estar ocupado en tiempo real por otra reserva, limpiarlo automáticamente
  useEffect(() => {
    if (!selectedDateIso || !selectedTime || !availability) return;
    const occupied = availability.occupiedSlotsByDate?.[selectedDateIso];
    if (occupied?.has(selectedTime)) {
      setSelectedTime('');
      setErrorMessage('Ese horario acaba de ser reservado. Elegí otro disponible.');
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

  const handleConfirm = async () => {
    if (!selectedDateIso || !selectedTime) {
      setErrorMessage('Seleccioná un día y un horario disponible para continuar.');
      return;
    }
    if (isSameAsCurrent) {
      setErrorMessage('Elegí un día u horario distinto al turno actual.');
      return;
    }

    try {
      setIsSubmitting(true);
      setErrorMessage('');
      const res = await rescheduleBookingInFirestore({
        bookingId: booking.id,
        newDateIso: selectedDateIso,
        newTime: selectedTime,
        actorRole,
      });
      onRescheduled?.({
        bookingId: res.bookingId,
        newDateIso: res.newDateIso,
        newTime: res.newTime,
        formattedDateTime: res.formattedDateTime,
      });
      onClose();
    } catch (err: any) {
      setErrorMessage(
        err?.message || 'No se pudo reprogramar el turno. Intentá nuevamente.'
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
      <View style={[styles.overlay, { backgroundColor: colors.overlay }]}>
        <View
          style={[
            styles.sheet,
            { backgroundColor: colors.cardBackground, borderColor: colors.border },
          ]}
        >
          {/* Header */}
          <View style={styles.headerRow}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
              <MaterialIcons name="edit-calendar" size={24} color={colors.primary} />
              <Text style={[styles.title, { color: colors.textPrimary }]}>
                Reprogramar Turno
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
              { backgroundColor: colors.background, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.serviceName, { color: colors.textPrimary }]}>
              {booking.serviceTitle || booking.serviceName || 'Servicio Noon'}
            </Text>
            <Text style={[styles.subText, { color: colors.textSecondary }]}>
              Turno actual: <Text style={{ fontWeight: '700', color: colors.primary }}>{currentLabel}</Text>
            </Text>
            <Text style={[styles.hintText, { color: colors.textSecondary }]}>
              Tu seña abonada se mantiene válida y el horario anterior se liberará automáticamente.
            </Text>
          </View>

          {loadingAvailability ? (
            <View style={styles.loadingBox}>
              <ActivityIndicator size="large" color={colors.primary} />
              <Text style={{ fontSize: 13, color: colors.textSecondary, marginTop: 10 }}>
                Cargando días y horarios disponibles del profesional...
              </Text>
            </View>
          ) : availability ? (
            <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 360 }}>
              <Text style={[styles.sectionLabel, { color: colors.textPrimary }]}>
                1. Elegí el nuevo día
              </Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ marginBottom: 16 }}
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
                          backgroundColor: colors.primarySoft,
                          borderColor: colors.primary,
                        },
                        isDisabledDay && { opacity: 0.35 },
                      ]}
                    >
                      <Text
                        style={[
                          styles.dayName,
                          { color: colors.textSecondary },
                          isSelected && { color: colors.primary, fontWeight: '700' },
                        ]}
                      >
                        {day.name}
                      </Text>
                      <Text
                        style={[
                          styles.dayNum,
                          { color: colors.textPrimary },
                          isSelected && { color: colors.primary },
                        ]}
                      >
                        {day.number}
                      </Text>
                      <Text style={{ fontSize: 10, color: isBlocked ? '#DC2626' : colors.textSecondary }}>
                        {isBlocked ? 'Franco' : String(day.month).padStart(2, '0')}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>

              <Text style={[styles.sectionLabel, { color: colors.textPrimary }]}>
                2. Elegí un horario libre {selectedDateIso === todayIso ? '(Hoy)' : ''}
              </Text>
              {isSelectedDayBlocked ? (
                <View style={[styles.currentBox, { backgroundColor: colors.background, borderColor: colors.border }]}>
                  <Text style={{ fontSize: 12, color: colors.textSecondary, textAlign: 'center' }}>
                    El profesional tiene este día bloqueado (franco). Elegí otra fecha disponible.
                  </Text>
                </View>
              ) : visibleSlotsForSelectedDay.length === 0 ? (
                <View style={[styles.currentBox, { backgroundColor: colors.background, borderColor: colors.border }]}>
                  <Text style={{ fontSize: 12, color: colors.textSecondary, textAlign: 'center' }}>
                    {selectedDateIso === todayIso
                      ? 'Ya no quedan horarios disponibles para hoy. Elegí otro día en el calendario.'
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
                            backgroundColor: colors.primary,
                            borderColor: colors.primary,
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

              {selectedDateIso && selectedTime ? (
                <View
                  style={[
                    styles.previewBox,
                    { backgroundColor: colors.primarySoft, borderColor: colors.primary },
                  ]}
                >
                  <MaterialIcons name="event-available" size={18} color={colors.primary} />
                  <Text
                    style={{
                      flex: 1,
                      fontSize: 12,
                      fontWeight: '700',
                      color: colors.primary,
                    }}
                  >
                    Nuevo horario: {formatBookingDateTime(selectedDateIso, selectedTime)}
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
                { backgroundColor: colors.primary },
                (!selectedDateIso || !selectedTime || isSubmitting || isSameAsCurrent) && {
                  opacity: 0.55,
                },
              ]}
              onPress={handleConfirm}
              disabled={!selectedDateIso || !selectedTime || isSubmitting || isSameAsCurrent}
            >
              {isSubmitting ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  <MaterialIcons name="check" size={18} color="#FFFFFF" style={{ marginRight: 6 }} />
                  <Text style={styles.confirmBtnText}>Confirmar Reprogramación</Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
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
  title: { fontSize: 18, fontWeight: 'bold' },
  currentBox: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 14,
    gap: 4,
  },
  serviceName: { fontSize: 15, fontWeight: 'bold' },
  subText: { fontSize: 12 },
  hintText: { fontSize: 11, lineHeight: 16 },
  loadingBox: { paddingVertical: 36, alignItems: 'center' },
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
  slotsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  slotPill: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1.5,
  },
  slotText: { fontSize: 13, fontWeight: '600' },
  previewBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 10,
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
    paddingHorizontal: 16,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: 'bold' },
});

export default RescheduleBookingModal;
