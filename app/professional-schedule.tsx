import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  Modal,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Linking,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  where,
  setDoc,
  serverTimestamp,
} from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { GlobalHeader } from '../components/GlobalHeader';
import { handleSafeClose } from '../utils/navigation';
import { getPublicDisplayName, cleanServiceTitle } from '../utils/privacy';
import {
  formatBookingDateTime,
  formatPreviousBookingScheduleLabel,
  generateLocalCalendarDays,
  getBookingSortTimestampMs,
  getBookingStatusStyle,
  isUpcomingBookingStatus,
  resolveBookingAmounts,
  resolveServiceDurationMinutes,
} from '../utils/bookingUtils';
import { safeOnSnapshot } from '../utils/safeFirestore';
import { openWhatsAppContact } from '../utils/whatsapp';
import { processMercadoPagoRefund } from '../services/paymentService';

const DEFAULT_TIME_SLOTS = [
  '09:00',
  '10:00',
  '11:45',
  '13:00',
  '14:00',
  '15:30',
  '16:00',
  '17:45',
  '18:30',
  '20:00',
];

const WEEK_DAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

export default function ProfessionalScheduleScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { user } = useAuth();

  const [mockDays] = useState(() => generateLocalCalendarDays(14));
  const [selectedDateIso, setSelectedDateIso] = useState<string>(
    () => generateLocalCalendarDays(1)[0].dateIso
  );
  const [blockedDates, setBlockedDates] = useState<string[]>([]);
  const [workingDays, setWorkingDays] = useState<string[]>([
    'Lun',
    'Mar',
    'Mié',
    'Jue',
    'Vie',
    'Sáb',
  ]);
  const [availableTimeSlots, setAvailableTimeSlots] = useState<string[]>(DEFAULT_TIME_SLOTS);
  const [activeSlots, setActiveSlots] = useState<string[]>([
    '10:00',
    '11:45',
    '14:00',
    '15:30',
    '17:45',
  ]);

  const [isModalVisible, setModalVisible] = useState(false);
  const [newTime, setNewTime] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [proBookings, setProBookings] = useState<any[]>([]);
  const [scheduleQueryError, setScheduleQueryError] = useState<string>('');
  const [scheduleRetryKey, setScheduleRetryKey] = useState<number>(0);
  const [selectedScheduleBookingForRefund, setSelectedScheduleBookingForRefund] = useState<any | null>(null);
  const [scheduleRefundReason, setScheduleRefundReason] = useState('Imprevisto en la agenda del profesional');
  const [isProcessingScheduleRefund, setIsProcessingScheduleRefund] = useState(false);

  const handleConfirmScheduleRefund = async () => {
    if (!selectedScheduleBookingForRefund) return;
    const cleanReason =
      scheduleRefundReason.trim() || 'Cancelación y reembolso de seña por el profesional';
    try {
      setIsProcessingScheduleRefund(true);
      const res = await processMercadoPagoRefund({
        type: 'booking',
        recordId: selectedScheduleBookingForRefund.id,
        reason: cleanReason,
      });
      setSelectedScheduleBookingForRefund(null);
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.alert(`💸 ${res.message}`);
      } else {
        Alert.alert('💸 Reembolso Procesado', res.message);
      }
    } catch (err: any) {
      const msg = err?.message || 'No se pudo procesar el reembolso de la seña.';
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.alert(msg);
      } else {
        Alert.alert('Error al reembolsar', msg);
      }
    } finally {
      setIsProcessingScheduleRefund(false);
    }
  };

  useEffect(() => {
    const uid = auth.currentUser?.uid || user?.uid;
    if (!uid) {
      setProBookings([]);
      setScheduleQueryError('');
      return;
    }

    setScheduleQueryError('');
    const fieldKeys: Array<'sellerId' | 'professionalId' | 'proId' | 'providerId'> = [
      'sellerId',
      'professionalId',
      'proId',
      'providerId',
    ];
    const docsByField: Record<string, Record<string, any>> = {
      sellerId: {},
      professionalId: {},
      proId: {},
      providerId: {},
    };
    const errorsByField: Record<string, any> = {};
    const responded = new Set<string>();

    const syncSellerAgenda = () => {
      const merged = Object.values({
        ...docsByField.providerId,
        ...docsByField.proId,
        ...docsByField.professionalId,
        ...docsByField.sellerId,
      }).filter((item) => {
        if (!isUpcomingBookingStatus(item?.status)) return false;
        const paySt = String(item?.paymentStatus || '').toUpperCase().trim();
        if (paySt && paySt !== 'APPROVED' && paySt !== 'PAID') return false;
        return true;
      });
      merged.sort((a, b) => getBookingSortTimestampMs(a) - getBookingSortTimestampMs(b));
      setProBookings(merged);

      if (responded.size > Object.keys(errorsByField).length) {
        setScheduleQueryError('');
      } else if (responded.size === fieldKeys.length) {
        const primaryErr = errorsByField.sellerId || Object.values(errorsByField)[0];
        const code = primaryErr?.code ? ` (${primaryErr.code})` : '';
        setScheduleQueryError(
          `No se pudo cargar tu agenda de turnos${code}. Verificá tu conexión o permisos de Firestore.`
        );
      }
    };

    const unsubs = fieldKeys.map((fieldKey) =>
      onSnapshot(
        query(collection(db, 'bookings'), where(fieldKey, '==', uid)),
        (snap) => {
          const next: Record<string, any> = {};
          snap.forEach((d) => {
            next[d.id] = { id: d.id, ...d.data() };
          });
          docsByField[fieldKey] = next;
          delete errorsByField[fieldKey];
          responded.add(fieldKey);
          syncSellerAgenda();
        },
        (error) => {
          console.error(`[ProfessionalSchedule:onSnapshot:${fieldKey}] Error consultando bookings (uid=${uid}):`, error);
          errorsByField[fieldKey] = error;
          responded.add(fieldKey);
          syncSellerAgenda();
        }
      )
    );

    return () => {
      unsubs.forEach((u) => {
        try {
          u();
        } catch {}
      });
    };
  }, [user?.uid, auth.currentUser?.uid, scheduleRetryKey]);

  useEffect(() => {
    const loadAvailability = async () => {
      const uid = auth.currentUser?.uid;
      if (!uid) return;
      try {
        const snap = await getDoc(doc(db, 'users', uid));
        if (snap.exists()) {
          const avail = snap.data()?.availability;
          if (avail) {
            if (Array.isArray(avail.workingDays) && avail.workingDays.length > 0) {
              setWorkingDays(avail.workingDays);
            }
            if (Array.isArray(avail.availableTimeSlots) && avail.availableTimeSlots.length > 0) {
              setAvailableTimeSlots(avail.availableTimeSlots);
            }
            if (Array.isArray(avail.activeSlots)) {
              setActiveSlots(avail.activeSlots);
            }
            if (Array.isArray(avail.blockedDates)) {
              setBlockedDates(avail.blockedDates);
            }
          }
        }
      } catch (e) {
        console.warn('No se pudo cargar disponibilidad previa:', e);
      }
    };
    loadAvailability();
  }, []);

  const toggleWorkingDay = (dayName: string) => {
    if (workingDays.includes(dayName)) {
      setWorkingDays(workingDays.filter((d) => d !== dayName));
    } else {
      setWorkingDays([...workingDays, dayName]);
    }
  };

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
      setActiveSlots(activeSlots.filter((t) => t !== time));
    } else {
      setActiveSlots([...activeSlots, time].sort());
    }
  };

  const toggleBlockedDate = (dateIso: string) => {
    setBlockedDates((prev) =>
      prev.includes(dateIso) ? prev.filter((d) => d !== dateIso) : [...prev, dateIso].sort()
    );
  };

  const handleSave = async () => {
    try {
      setIsSubmitting(true);
      const uid = auth.currentUser?.uid;
      if (uid) {
        const sortedSlots = [...activeSlots].sort();
        await setDoc(
          doc(db, 'users', uid),
          {
            availability: {
              workingDays,
              activeSlots: sortedSlots,
              availableTimeSlots,
              blockedDates,
              openingTime: sortedSlots[0] || '09:00',
              closingTime: sortedSlots[sortedSlots.length - 1] || '20:00',
              selectedDateIso,
              updatedAt: new Date().toISOString(),
            },
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }

      Alert.alert(
        '✨ Agenda Actualizada',
        'Tus días laborales, francos y horarios fueron guardados en tu perfil profesional.'
      );
      handleSafeClose(router, '/(tabs)/profile');
    } catch (error: any) {
      console.error('Error al guardar agenda:', error);
      Alert.alert('Error', error?.message || 'No se pudo guardar la disponibilidad.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <GlobalHeader
        title="Mi Agenda & Disponibilidad"
        showBack
        onBackPress={() => {
          setIsSubmitting(false);
          handleSafeClose(router, '/(tabs)/profile');
        }}
      />

      <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
          Días Laborales de Atención
        </Text>
        <View style={styles.weekDaysRow}>
          {WEEK_DAYS.map((dayName) => {
            const active = workingDays.includes(dayName);
            return (
              <TouchableOpacity
                key={dayName}
                style={[
                  styles.weekDayChip,
                  { backgroundColor: colors.cardBackground, borderColor: colors.border },
                  active && { backgroundColor: colors.primary, borderColor: colors.primary },
                ]}
                onPress={() => toggleWorkingDay(dayName)}
              >
                <Text
                  style={[
                    styles.weekDayChipText,
                    { color: colors.textSecondary },
                    active && { color: '#FFFFFF', fontWeight: 'bold' },
                  ]}
                >
                  {dayName}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
          Calendario Próximos 14 Días y Francos
        </Text>
        <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
          Seleccioná un día para marcarlo como franco/bloqueado y ocultar sus turnos automáticamente.
        </Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.calendarContainer}
          contentContainerStyle={{ paddingRight: 20 }}
        >
          {mockDays.map((day) => {
            const isSelected = selectedDateIso === day.dateIso;
            const isBlocked = blockedDates.includes(day.dateIso);
            return (
              <TouchableOpacity
                key={day.dateIso}
                style={[
                  styles.dayCard,
                  { backgroundColor: colors.cardBackground, borderColor: colors.border },
                  isSelected && { borderColor: colors.primary, backgroundColor: colors.primarySoft },
                  isBlocked && { borderColor: '#DC2626', backgroundColor: '#FEF2F2' },
                ]}
                onPress={() => setSelectedDateIso(day.dateIso)}
              >
                <Text
                  style={[
                    styles.dayName,
                    { color: colors.textSecondary },
                    isSelected && { color: colors.primary, fontWeight: 'bold' },
                    isBlocked && { color: '#DC2626', fontWeight: 'bold' },
                  ]}
                >
                  {day.name}
                </Text>
                <Text
                  style={[
                    styles.dayNumber,
                    { color: colors.textPrimary },
                    isSelected && { color: colors.primary },
                    isBlocked && { color: '#DC2626' },
                  ]}
                >
                  {day.number}
                </Text>
                {isBlocked && (
                  <Text style={{ fontSize: 9, fontWeight: 'bold', color: '#DC2626', marginTop: 2 }}>
                    Franco
                  </Text>
                )}
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        <TouchableOpacity
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            paddingVertical: 10,
            paddingHorizontal: 14,
            borderRadius: 12,
            borderWidth: 1,
            marginBottom: 18,
            borderColor: blockedDates.includes(selectedDateIso) ? '#16A34A' : '#DC2626',
            backgroundColor: blockedDates.includes(selectedDateIso) ? '#F0FDF4' : '#FEF2F2',
          }}
          onPress={() => toggleBlockedDate(selectedDateIso)}
        >
          <MaterialIcons
            name={blockedDates.includes(selectedDateIso) ? 'event-available' : 'event-busy'}
            size={18}
            color={blockedDates.includes(selectedDateIso) ? '#16A34A' : '#DC2626'}
          />
          <Text
            style={{
              fontSize: 13,
              fontWeight: 'bold',
              color: blockedDates.includes(selectedDateIso) ? '#15803D' : '#DC2626',
            }}
          >
            {blockedDates.includes(selectedDateIso)
              ? `Quitar franco del ${selectedDateIso}`
              : `Bloquear día ${selectedDateIso} (Franco)`}
          </Text>
        </TouchableOpacity>

        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
          Horarios Disponibles
        </Text>
        <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
          Toca los horarios en los que vas a atender turnos.
        </Text>

        <View style={styles.timesRow}>
          {availableTimeSlots.map((time) => {
            const isSelected = activeSlots.includes(time);
            return (
              <TouchableOpacity
                key={time}
                style={[
                  styles.timeSlot,
                  { backgroundColor: colors.cardBackground, borderColor: colors.border },
                  isSelected && { borderColor: colors.primary, backgroundColor: colors.primarySoft },
                ]}
                onPress={() => toggleSlot(time)}
              >
                <Text
                  style={[
                    styles.timeText,
                    { color: colors.textSecondary },
                    isSelected && { color: colors.primary, fontWeight: 'bold' },
                  ]}
                >
                  {time}
                </Text>
                {isSelected && (
                  <MaterialIcons
                    name="check-circle"
                    size={16}
                    color={colors.primary}
                    style={{ marginLeft: 6 }}
                  />
                )}
              </TouchableOpacity>
            );
          })}

          <TouchableOpacity
            style={[
              styles.timeSlot,
              {
                borderStyle: 'dashed',
                backgroundColor: 'transparent',
                borderColor: colors.primary,
              },
            ]}
            onPress={() => setModalVisible(true)}
          >
            <MaterialIcons name="add" size={16} color={colors.primary} />
            <Text style={{ color: colors.primary, marginLeft: 4, fontSize: 15, fontWeight: 'bold' }}>
              Agregar
            </Text>
          </TouchableOpacity>
        </View>

        {/* Turnos Agendados del Profesional (con soporte para Servicios a Domicilio y botón Abrir en Maps) */}
        <View style={{ marginTop: 18 }}>
          <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
            Turnos Reservados en tu Agenda ({proBookings.length})
          </Text>
          {Boolean(scheduleQueryError) && (
            <View
              style={{
                backgroundColor: '#FEF2F2',
                borderColor: '#FCA5A5',
                borderWidth: 1,
                borderRadius: 12,
                padding: 12,
                marginBottom: 12,
                gap: 6,
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#991B1B' }}>
                ⚠️ {scheduleQueryError}
              </Text>
              <TouchableOpacity
                style={{
                  alignSelf: 'flex-start',
                  backgroundColor: '#DC2626',
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 8,
                }}
                onPress={() => setScheduleRetryKey((k) => k + 1)}
              >
                <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: 'bold' }}>
                  Reintentar
                </Text>
              </TouchableOpacity>
            </View>
          )}
          {proBookings.length === 0 ? (
            <View
              style={{
                backgroundColor: colors.cardBackground,
                borderColor: colors.border,
                borderWidth: 1,
                borderRadius: 14,
                padding: 16,
                alignItems: 'center',
              }}
            >
              <Text style={{ fontSize: 13, color: colors.textSecondary }}>
                Aún no tenés turnos activos agendados.
              </Text>
            </View>
          ) : (
            <View style={{ gap: 12 }}>
              {proBookings.map((bk) => {
                const serviceTitle = cleanServiceTitle(
                  bk.serviceTitle || bk.serviceName || bk.services?.[0]?.title,
                  'Servicio Noon'
                );
                const clientPublicName = getPublicDisplayName(
                  bk.clientName,
                  'Cliente Noon'
                );
                const formattedDateTime = formatBookingDateTime(
                  bk.date,
                  bk.time,
                  bk.appointmentDate,
                  bk.createdAt
                );
                const bkDuration = resolveServiceDurationMinutes(bk, 60);
                const bkAmounts = resolveBookingAmounts(bk);
                const isHome = Boolean(bk.isHomeService);
                const bkStatusStyle = getBookingStatusStyle(bk.status, colors);
                const bkPreviousSchedule = bkStatusStyle.isRescheduled
                  ? formatPreviousBookingScheduleLabel(bk.previousDate, bk.previousTime)
                  : null;
                return (
                  <View
                    key={bk.id}
                    style={{
                      backgroundColor: colors.cardBackground,
                      borderColor: bkStatusStyle.cardBorderColor || (isHome ? colors.primary : colors.border),
                      borderWidth: isHome || bkStatusStyle.isRescheduled ? 1.5 : 1,
                      ...(bkStatusStyle.cardLeftAccentColor
                        ? {
                            borderLeftWidth: 4,
                            borderLeftColor: bkStatusStyle.cardLeftAccentColor,
                          }
                        : {}),
                      borderRadius: 14,
                      padding: 14,
                      gap: 8,
                    }}
                  >
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <Text style={{ fontSize: 15, fontWeight: 'bold', color: colors.textPrimary, flex: 1 }}>
                        {serviceTitle}
                      </Text>
                      <View
                        style={{
                          backgroundColor: bkStatusStyle.badgeBg,
                          borderColor: bkStatusStyle.badgeBorder,
                          borderWidth: bkStatusStyle.badgeBorder !== 'transparent' ? 1 : 0,
                          paddingHorizontal: 8,
                          paddingVertical: 3,
                          borderRadius: 8,
                        }}
                      >
                        <Text style={{ color: bkStatusStyle.badgeText, fontSize: 10, fontWeight: 'bold' }}>
                          {bkStatusStyle.label}
                        </Text>
                      </View>
                    </View>

                    {isHome && (
                      <View
                        style={{
                          alignSelf: 'flex-start',
                          backgroundColor: colors.primary,
                          paddingHorizontal: 8,
                          paddingVertical: 3,
                          borderRadius: 6,
                        }}
                      >
                        <Text style={{ color: '#FFFFFF', fontSize: 10, fontWeight: 'bold' }}>
                          🏠 SERVICIO A DOMICILIO
                        </Text>
                      </View>
                    )}

                    <Text style={{ fontSize: 13, color: colors.textSecondary }}>
                      Cliente: <Text style={{ fontWeight: 'bold', color: colors.textPrimary }}>{clientPublicName}</Text>
                    </Text>
                    <View style={{ gap: 2 }}>
                      <Text style={{ fontSize: 12, color: bkStatusStyle.dateTextColor, fontWeight: '700' }}>
                        🗓️ {formattedDateTime} ({bkDuration} min)
                      </Text>
                      {bkStatusStyle.isRescheduled && (
                        <Text style={{ fontSize: 11, color: '#4338CA', fontWeight: '700' }}>
                          Horario actualizado
                          {bkPreviousSchedule ? (
                            <Text style={{ color: colors.textSecondary, fontWeight: 'normal' }}>
                              {` • ${bkPreviousSchedule}`}
                            </Text>
                          ) : null}
                        </Text>
                      )}
                      {bkStatusStyle.isTimeSuggested && (bk.proposedDate || bk.proposedTime) && (
                        <Text style={{ fontSize: 11, color: '#4338CA', fontWeight: '700' }}>
                          ⏳ Sugerido al cliente: {formatBookingDateTime(bk.proposedDate, bk.proposedTime, bk.proposedAppointmentDate)}
                        </Text>
                      )}
                    </View>
                    <Text style={{ fontSize: 12, color: colors.textSecondary }}>
                      Total: <Text style={{ fontWeight: 'bold', color: colors.textPrimary }}>${bkAmounts.totalAmount.toLocaleString('es-AR')}</Text>
                      {'  |  '}
                      Seña abonada ({bkAmounts.depositPercentage}%): <Text style={{ fontWeight: 'bold', color: colors.success }}>${bkAmounts.depositAmount.toLocaleString('es-AR')}</Text>
                    </Text>

                    {isHome && (
                      <View
                        style={{
                          backgroundColor: colors.primarySoft,
                          borderColor: colors.primary,
                          borderWidth: 1,
                          borderRadius: 10,
                          padding: 10,
                          gap: 4,
                        }}
                      >
                        <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.textPrimary }}>
                          📍 Dirección: {bk.clientAddress || 'Domicilio a confirmar'}
                          {bk.clientNeighborhood ? ` (${bk.clientNeighborhood})` : ''}
                        </Text>
                        {Boolean(bk.clientAddressNotes) && (
                          <Text style={{ fontSize: 11, color: colors.textSecondary }}>
                            🏢 Piso / Depto / Ref: {bk.clientAddressNotes}
                          </Text>
                        )}
                      </View>
                    )}

                    <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
                      {isHome && Boolean(bk.clientAddress) && (
                        <TouchableOpacity
                          style={{
                            flex: 1,
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'center',
                            backgroundColor: colors.primarySoft,
                            borderColor: colors.primary,
                            borderWidth: 1,
                            paddingVertical: 10,
                            borderRadius: 10,
                          }}
                          onPress={() => {
                            const queryAddr = [bk.clientAddress, bk.clientNeighborhood]
                              .filter(Boolean)
                              .join(', ');
                            Linking.openURL(
                              `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(queryAddr)}`
                            ).catch(() => {});
                          }}
                        >
                          <MaterialIcons name="place" size={16} color={colors.primary} style={{ marginRight: 4 }} />
                          <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.primary }}>
                            📍 Abrir en Maps
                          </Text>
                        </TouchableOpacity>
                      )}

                      <TouchableOpacity
                        style={{
                          flex: 1,
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'center',
                          backgroundColor: '#25D366',
                          paddingVertical: 10,
                          borderRadius: 10,
                        }}
                        onPress={() =>
                          openWhatsAppContact({
                            professionalName: clientPublicName,
                            serviceTitle,
                          })
                        }
                      >
                        <MaterialIcons name="chat" size={16} color="#FFFFFF" style={{ marginRight: 6 }} />
                        <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#FFFFFF' }}>
                          WhatsApp
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={{
                          flex: 1,
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'center',
                          backgroundColor: colors.cardBackground,
                          borderColor: '#DC2626',
                          borderWidth: 1,
                          paddingVertical: 10,
                          paddingHorizontal: 8,
                          borderRadius: 10,
                        }}
                        onPress={() => {
                          setSelectedScheduleBookingForRefund(bk);
                          setScheduleRefundReason('Imprevisto en la agenda del profesional');
                        }}
                      >
                        <MaterialIcons name="currency-exchange" size={15} color="#DC2626" style={{ marginRight: 4 }} />
                        <Text style={{ fontSize: 11, fontWeight: 'bold', color: '#DC2626' }}>
                          Cancelar y Reembolsar
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </View>

        {/* Modal de Confirmación de Cancelación y Reembolso de Seña desde Agenda */}
        <Modal
          visible={Boolean(selectedScheduleBookingForRefund)}
          animationType="fade"
          transparent={true}
          onRequestClose={() => {
            if (!isProcessingScheduleRefund) {
              setSelectedScheduleBookingForRefund(null);
            }
          }}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={[styles.modalBg, { backgroundColor: colors.overlay }]}
          >
            <View
              style={[
                styles.modalContent,
                { backgroundColor: colors.cardBackground, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.modalTitle, { color: '#DC2626' }]}>
                Cancelar Turno y Reembolsar Seña
              </Text>
              <Text style={[styles.modalSub, { color: colors.textSecondary }]}>
                Se reembolsarán automáticamente $
                {Number(
                  resolveBookingAmounts(selectedScheduleBookingForRefund).depositAmount || 0
                ).toLocaleString('es-AR')}{' '}
                ARS a{' '}
                {getPublicDisplayName(
                  selectedScheduleBookingForRefund?.clientName,
                  'el cliente'
                )}{' '}
                a través de Mercado Pago.
              </Text>

              <TextInput
                style={[
                  styles.timeInput,
                  {
                    backgroundColor: colors.background,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                    fontSize: 14,
                    textAlign: 'left',
                    fontWeight: 'normal',
                  },
                ]}
                placeholder="Motivo de la cancelación..."
                placeholderTextColor={colors.textSecondary}
                value={scheduleRefundReason}
                onChangeText={setScheduleRefundReason}
              />

              <View style={styles.modalActions}>
                <TouchableOpacity
                  style={styles.modalCancel}
                  onPress={() => setSelectedScheduleBookingForRefund(null)}
                  disabled={isProcessingScheduleRefund}
                >
                  <Text style={{ color: colors.textSecondary, fontWeight: 'bold' }}>
                    Volver
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.modalAdd,
                    { backgroundColor: '#DC2626' },
                    isProcessingScheduleRefund && { opacity: 0.6 },
                  ]}
                  onPress={handleConfirmScheduleRefund}
                  disabled={isProcessingScheduleRefund}
                >
                  {isProcessingScheduleRefund ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.modalAddText}>
                      Reembolsar Seña
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </KeyboardAvoidingView>
        </Modal>

        {/* Modal para agregar horario personalizado */}
        <Modal
          visible={isModalVisible}
          animationType="fade"
          transparent={true}
          onRequestClose={() => setModalVisible(false)}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={[styles.modalBg, { backgroundColor: colors.overlay }]}
          >
            <View
              style={[
                styles.modalContent,
                { backgroundColor: colors.cardBackground, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.modalTitle, { color: colors.primary }]}>Nuevo Horario</Text>
              <Text style={[styles.modalSub, { color: colors.textSecondary }]}>
                Escribe la hora exacta (ej: 08:15)
              </Text>

              <TextInput
                style={[
                  styles.timeInput,
                  {
                    backgroundColor: colors.background,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                  },
                ]}
                placeholder="HH:MM"
                placeholderTextColor={colors.textSecondary}
                value={newTime}
                onChangeText={setNewTime}
                keyboardType="numbers-and-punctuation"
                autoFocus={true}
              />

              <View style={styles.modalActions}>
                <TouchableOpacity
                  style={styles.modalCancel}
                  onPress={() =>
                    handleSafeClose(router, '/(tabs)/profile', () => {
                      setNewTime('');
                      setModalVisible(false);
                    })
                  }
                >
                  <Text style={{ color: colors.textSecondary, fontSize: 15 }}>Cancelar</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.modalAdd, { backgroundColor: colors.primary }]}
                  onPress={handleAddCustomTime}
                >
                  <Text style={styles.modalAddText}>Añadir</Text>
                </TouchableOpacity>
              </View>
            </View>
          </KeyboardAvoidingView>
        </Modal>

        <View style={{ height: 120 }} />
      </ScrollView>

      <View
        style={[
          styles.footer,
          { backgroundColor: colors.cardBackground, borderColor: colors.border },
        ]}
      >
        <TouchableOpacity
          style={[
            styles.saveButton,
            { backgroundColor: colors.primary },
            isSubmitting && { opacity: 0.6 },
          ]}
          onPress={handleSave}
          disabled={isSubmitting}
        >
          {isSubmitting ? (
            <>
              <ActivityIndicator color="#FFFFFF" size="small" style={{ marginRight: 8 }} />
              <Text style={styles.saveText}>Guardando...</Text>
            </>
          ) : (
            <>
              <MaterialIcons name="save" size={20} color="#FFFFFF" style={{ marginRight: 8 }} />
              <Text style={styles.saveText}>Guardar Disponibilidad</Text>
            </>
          )}
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 20 },
  sectionTitle: { fontSize: 17, fontWeight: 'bold', marginBottom: 10 },
  subtitle: { fontSize: 13, marginBottom: 14 },
  weekDaysRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 22,
  },
  weekDayChip: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
  },
  weekDayChipText: {
    fontSize: 13,
  },
  calendarContainer: { marginBottom: 24, flexDirection: 'row' },
  dayCard: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 14,
    marginRight: 10,
    width: 62,
  },
  dayName: { fontSize: 13, marginBottom: 4 },
  dayNumber: { fontSize: 19, fontWeight: 'bold' },
  timesRow: { flexDirection: 'row', flexWrap: 'wrap' },
  timeSlot: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
    marginRight: 10,
    marginBottom: 10,
  },
  timeText: { fontSize: 15, fontWeight: '600' },
  footer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    padding: 20,
    paddingBottom: 32,
    borderTopWidth: 1,
  },
  saveButton: {
    flexDirection: 'row',
    justifyContent: 'center',
    paddingVertical: 15,
    borderRadius: 14,
    alignItems: 'center',
  },
  saveText: { color: '#FFFFFF', fontSize: 16, fontWeight: 'bold' },
  modalBg: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalContent: {
    width: '84%',
    padding: 24,
    borderRadius: 16,
    borderWidth: 1,
  },
  modalTitle: { fontSize: 18, fontWeight: 'bold', marginBottom: 6 },
  modalSub: { fontSize: 13, marginBottom: 16 },
  timeInput: {
    borderWidth: 1,
    borderRadius: 10,
    fontSize: 18,
    padding: 12,
    textAlign: 'center',
    marginBottom: 20,
  },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center' },
  modalCancel: { padding: 10 },
  modalAdd: { paddingVertical: 10, paddingHorizontal: 18, borderRadius: 10, marginLeft: 12 },
  modalAddText: { color: '#FFFFFF', fontSize: 15, fontWeight: 'bold' },
});
