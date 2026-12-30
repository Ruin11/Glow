import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Alert,
  TextInput,
  Modal,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { MaterialIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useBooking } from '../context/BookingContext';
import { useTheme } from '../context/ThemeContext';
import {
  inspectBookingByQR,
  releaseEscrowFundsByQR,
} from '../services/paymentService';
import { handleSafeClose } from '../utils/navigation';

export default function ScanScreen() {
  const router = useRouter();
  const [permission, requestPermission] = useCameraPermissions();
  const { completeBooking } = useBooking();
  const { colors } = useTheme();

  const [scanned, setScanned] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [isManualModalVisible, setIsManualModalVisible] = useState(false);
  const [validatedBookingResult, setValidatedBookingResult] = useState<any | null>(null);
  const [isConfirmingCompletion, setIsConfirmingCompletion] = useState(false);
  const [isCompletedNow, setIsCompletedNow] = useState(false);

  const handleBarCodeScanned = ({ data }: { type: string; data: string }) => {
    if (scanned) return;
    setScanned(true);
    processBookingValidation(data);
  };

  const processBookingValidation = async (rawQrString: string) => {
    try {
      setIsCompletedNow(false);
      const inspected = await inspectBookingByQR(rawQrString);

      if (inspected.success) {
        setValidatedBookingResult(inspected);
      } else {
        // Fallback local si existe en BookingContext
        const localResult = completeBooking(rawQrString);
        if (localResult.success) {
          const totalAmt = Number(localResult.booking?.totalAmount || 12000);
          const depAmt = Number(localResult.booking?.depositAmount || Math.round(totalAmt * 0.25));
          const remBal = Math.max(0, totalAmt - depAmt);
          setValidatedBookingResult({
            bookingId: localResult.booking?.id || rawQrString,
            booking: localResult.booking || {
              id: rawQrString,
              serviceName: 'Servicio Noon',
              totalDuration: 60,
            },
            serviceTotalPrice: totalAmt,
            depositAmount: depAmt,
            remainingBalance: remBal,
            proPayout: Math.round(totalAmt * 0.85),
            message: `Seña online pagada: $${depAmt.toLocaleString('es-AR')} • Saldo a cobrar en local: $${remBal.toLocaleString('es-AR')}`,
          });
        } else {
          Alert.alert(
            '⚠️ Error de Validación',
            inspected.message || localResult.message,
            [
              {
                text: 'Reintentar',
                onPress: () => setScanned(false),
              },
            ]
          );
        }
      }
    } catch (err: any) {
      Alert.alert(
        '⚠️ Error de Escaneo',
        err?.message || 'No se pudo procesar la validación del código QR.',
        [{ text: 'Reintentar', onPress: () => setScanned(false) }]
      );
    }
  };

  const handleConfirmQrCompletion = async () => {
    if (!validatedBookingResult) return;
    const targetBookingId =
      validatedBookingResult.bookingId ||
      validatedBookingResult.booking?.id ||
      '';

    try {
      setIsConfirmingCompletion(true);
      if (targetBookingId) {
        const completedRes = await releaseEscrowFundsByQR(targetBookingId);
        if (completedRes.success) {
          setValidatedBookingResult(completedRes);
        }
      }
      setIsCompletedNow(true);
      setTimeout(() => {
        setValidatedBookingResult(null);
        setIsCompletedNow(false);
        setScanned(false);
        router.replace('/(tabs)/profile');
      }, 500);
    } catch (err: any) {
      Alert.alert(
        'Error al confirmar turno',
        err?.message || 'No se pudo actualizar el turno a COMPLETED.'
      );
    } finally {
      setIsConfirmingCompletion(false);
    }
  };

  const handleManualSubmit = () => {
    if (!manualCode.trim()) {
      Alert.alert('Código Requerido', 'Ingresa el código QR o referencia de la reserva.');
      return;
    }
    setIsManualModalVisible(false);
    const code = manualCode.trim();
    setManualCode('');
    processBookingValidation(code);
  };

  if (!permission) {
    return (
      <View style={[styles.centerContainer, { backgroundColor: colors.background }]}>
        <Text style={[styles.infoText, { color: colors.textPrimary }]}>Solicitando permisos de cámara...</Text>
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View style={[styles.centerContainer, { backgroundColor: colors.background }]}>
        <MaterialIcons name="camera-alt" size={60} color={colors.primary} />
        <Text style={[styles.titleText, { color: colors.textPrimary }]}>Acceso a la Cámara Requerido</Text>
        <Text style={[styles.subtitleText, { color: colors.textSecondary }]}>
          Necesitamos acceso a la cámara para escanear el código QR del cliente y validar la asistencia y cumplimiento del turno.
        </Text>
        <TouchableOpacity style={[styles.actionBtn, { backgroundColor: colors.primary }]} onPress={requestPermission}>
          <Text style={styles.actionBtnText}>Conceder Permisos de Cámara</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.actionBtn, { backgroundColor: colors.cardBackground, marginTop: 12, borderWidth: 1, borderColor: colors.border }]}
          onPress={() => setIsManualModalVisible(true)}
        >
          <Text style={[styles.actionBtnText, { color: colors.textPrimary }]}>
            Ingresar Código QR Manualmente
          </Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* Vista de Cámara Expo */}
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        onBarcodeScanned={scanned ? undefined : handleBarCodeScanned}
        barcodeScannerSettings={{
          barcodeTypes: ['qr'],
        }}
      />

      {/* Overlay de Escaneo */}
      <View style={styles.overlayContainer}>
        <View style={styles.headerBar}>
          <TouchableOpacity style={styles.backBtn} onPress={() => handleSafeClose(router, '/(tabs)/profile')}>
            <MaterialIcons name="arrow-back" size={24} color="#FFFFFF" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Escanear QR de Reserva</Text>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() => setIsManualModalVisible(true)}
          >
            <MaterialIcons name="keyboard" size={24} color="#FB7185" />
          </TouchableOpacity>
        </View>

        <View style={styles.scanFrameWrapper}>
          <View style={styles.scanFrame}>
            <View style={[styles.corner, styles.cornerTL, { borderColor: colors.success }]} />
            <View style={[styles.corner, styles.cornerTR, { borderColor: colors.success }]} />
            <View style={[styles.corner, styles.cornerBL, { borderColor: colors.success }]} />
            <View style={[styles.corner, styles.cornerBR, { borderColor: colors.success }]} />
          </View>
          <Text style={styles.guideText}>Apunta la cámara al código QR del cliente</Text>
        </View>

        <View style={styles.bottomBar}>
          <TouchableOpacity
            style={[styles.manualInputBtn, { backgroundColor: colors.primary }]}
            onPress={() => setIsManualModalVisible(true)}
          >
            <MaterialIcons name="edit" size={18} color="#FFFFFF" style={{ marginRight: 8 }} />
            <Text style={styles.manualInputText}>Validar Código Manualmente</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Modal de Validación Manual */}
      <Modal
        visible={isManualModalVisible}
        animationType="fade"
        transparent={true}
        onRequestClose={() => setIsManualModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={[styles.modalBg, { backgroundColor: colors.overlay }]}
        >
          <View style={[styles.modalContent, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
            <View style={[styles.mintBadgeIcon, { backgroundColor: colors.successSoft }]}>
              <MaterialIcons name="qr-code-scanner" size={28} color={colors.success} />
            </View>
            <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>Validación Manual de Reserva</Text>
            <Text style={[styles.modalSub, { color: colors.textSecondary }]}>
              Ingresa el código QR del turno para confirmar la asistencia presencial del cliente y habilitar su calificación verificada.
            </Text>

            <TextInput
              style={[styles.codeInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.textPrimary }]}
              placeholder="Código QR de la reserva"
              placeholderTextColor={colors.textSecondary}
              value={manualCode}
              onChangeText={setManualCode}
              autoCapitalize="none"
              autoFocus={true}
            />

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalCancel}
                onPress={() => setIsManualModalVisible(false)}
              >
                <Text style={[styles.modalCancelText, { color: colors.textSecondary }]}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.modalSubmit, { backgroundColor: colors.success }]} onPress={handleManualSubmit}>
                <Text style={styles.modalSubmitText}>Validar & Liberar Pago</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* MODAL RESUMEN DE LA VISITA: SEÑA ONLINE PAGADA + SALDO A COBRAR EN LOCAL */}
      <Modal visible={validatedBookingResult !== null} transparent={true} animationType="slide">
        <View style={[styles.modalBg, { backgroundColor: colors.overlay }]}>
          <View style={[styles.modalContent, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
            <View style={[styles.mintBadgeIcon, { backgroundColor: colors.successSoft }]}>
              <MaterialIcons name="check-circle" size={32} color={colors.success} />
            </View>

            <Text style={[styles.modalTitle, { color: colors.textPrimary, textAlign: 'center' }]}>
              {isCompletedNow
                ? '¡Turno Completado & Saldo Registrado!'
                : 'Validar Asistencia y Saldo en Local'}
            </Text>

            <Text style={[styles.modalSub, { color: colors.textSecondary, marginBottom: 10 }]}>
              Reserva: <Text style={{ color: colors.primary, fontWeight: 'bold' }}>{validatedBookingResult?.booking?.id || validatedBookingResult?.bookingId}</Text>
            </Text>

            {/* BANNER DESTACADO: "Seña online pagada: ${depositAmount} • Saldo a cobrar en local: ${remainingBalance}" */}
            <View
              style={{
                width: '100%',
                paddingVertical: 12,
                paddingHorizontal: 14,
                borderRadius: 12,
                backgroundColor: colors.primarySoft,
                borderWidth: 1.5,
                borderColor: colors.primary,
                marginBottom: 14,
                alignItems: 'center',
              }}
            >
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: 'bold',
                  color: colors.primary,
                  textAlign: 'center',
                  lineHeight: 19,
                }}
              >
                {`Seña online pagada: $${Number(
                  validatedBookingResult?.depositAmount ??
                    validatedBookingResult?.booking?.depositAmount ??
                    0
                ).toLocaleString('es-AR')} • Saldo a cobrar en local: $${Number(
                  validatedBookingResult?.remainingBalance ??
                    validatedBookingResult?.booking?.remainingBalance ??
                    validatedBookingResult?.booking?.remainingAmount ??
                    0
                ).toLocaleString('es-AR')}`}
              </Text>
            </View>

            {/* DETALLE DE SERVICIOS Y LIQUIDACIÓN */}
            <View style={{ width: '100%', padding: 14, borderRadius: 14, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border, marginBottom: 14 }}>
              <Text style={{ fontSize: 13, fontWeight: 'bold', color: colors.textPrimary, marginBottom: 8 }}>
                📋 Detalle del Turno:
              </Text>

              {validatedBookingResult?.booking?.services && validatedBookingResult.booking.services.length > 0 ? (
                validatedBookingResult.booking.services.map((item: any, idx: number) => (
                  <View key={idx} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, marginBottom: 4 }}>
                    <Text style={{ fontSize: 12, color: colors.textPrimary, flex: 1, flexShrink: 1 }}>
                      • {item.title || item.name}
                    </Text>
                    <Text style={{ fontSize: 12, fontWeight: 'bold', color: colors.textSecondary, flexShrink: 0, textAlign: 'right' }}>
                      ${Number(item.price || 0).toLocaleString('es-AR')} ({item.duration || 45} min)
                    </Text>
                  </View>
                ))
              ) : (
                <Text style={{ fontSize: 12, color: colors.textPrimary }}>
                  • {validatedBookingResult?.booking?.serviceName || 'Servicio Noon'}
                </Text>
              )}

              <View style={{ height: 1, backgroundColor: colors.border, marginVertical: 8 }} />

              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                <Text style={{ fontSize: 12, color: colors.textSecondary, flex: 1, flexShrink: 1 }}>Valor Total del Servicio:</Text>
                <Text style={{ fontSize: 13, fontWeight: 'bold', color: colors.textPrimary, flexShrink: 0, textAlign: 'right' }}>
                  ${Number(
                    validatedBookingResult?.serviceTotalPrice ??
                      validatedBookingResult?.booking?.serviceTotalPrice ??
                      validatedBookingResult?.booking?.totalAmount ??
                      0
                  ).toLocaleString('es-AR')}
                </Text>
              </View>

              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                <Text style={{ fontSize: 12, color: colors.success, fontWeight: '600', flex: 1, flexShrink: 1 }}>✓ Seña online pagada (MP):</Text>
                <Text style={{ fontSize: 13, fontWeight: 'bold', color: colors.success, flexShrink: 0, textAlign: 'right' }}>
                  ${Number(
                    validatedBookingResult?.depositAmount ??
                      validatedBookingResult?.booking?.depositAmount ??
                      0
                  ).toLocaleString('es-AR')}
                </Text>
              </View>

              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                <Text style={{ fontSize: 13, fontWeight: 'bold', color: colors.primary, flex: 1, flexShrink: 1 }}>Saldo a cobrar en local:</Text>
                <Text style={{ fontSize: 15, fontWeight: '900', color: colors.primary, flexShrink: 0, textAlign: 'right' }}>
                  ${Number(
                    validatedBookingResult?.remainingBalance ??
                      validatedBookingResult?.booking?.remainingBalance ??
                      0
                  ).toLocaleString('es-AR')}
                </Text>
              </View>

              <View style={{ height: 1, backgroundColor: colors.border, marginVertical: 6 }} />

              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <Text style={{ fontSize: 13, fontWeight: 'bold', color: colors.success, flex: 1, flexShrink: 1 }}>Ingreso Completo Neto:</Text>
                <Text style={{ fontSize: 16, fontWeight: '900', color: colors.success, flexShrink: 0, textAlign: 'right' }}>
                  💰 ${Number(validatedBookingResult?.proPayout || 0).toLocaleString('es-AR')}
                </Text>
              </View>
            </View>

            <View style={[styles.qrModalNotice, { backgroundColor: colors.successSoft, borderColor: colors.success, marginBottom: 16 }]}>
              <MaterialIcons name="verified-user" size={18} color={colors.success} style={{ marginRight: 8 }} />
              <Text style={[styles.qrModalNoticeText, { color: colors.success }]}>
                Al confirmar la validación del QR, el turno pasará a COMPLETED, se registrará el cobro del saldo en local (balanceCollected: true) y se sumará el ingreso completo neto a tu resumen.
              </Text>
            </View>

            <TouchableOpacity
              style={[
                styles.actionBtn,
                { backgroundColor: colors.primary, width: '100%', alignItems: 'center' },
                isConfirmingCompletion && { opacity: 0.6 },
              ]}
              onPress={handleConfirmQrCompletion}
              disabled={isConfirmingCompletion}
            >
              <Text style={styles.actionBtnText}>
                {isConfirmingCompletion
                  ? 'Confirmando turno...'
                  : 'Confirmar Validación del QR & Completar Turno'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={{ marginTop: 10, paddingVertical: 6 }}
              onPress={() => {
                setValidatedBookingResult(null);
                setScanned(false);
              }}
              disabled={isConfirmingCompletion}
            >
              <Text style={{ fontSize: 13, color: colors.textSecondary, fontWeight: '600' }}>
                Cancelar
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  infoText: {
    fontSize: 16,
  },
  titleText: {
    fontSize: 20,
    fontWeight: 'bold',
    marginTop: 16,
    marginBottom: 8,
    textAlign: 'center',
  },
  subtitleText: {
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 24,
  },
  actionBtn: {
    paddingHorizontal: 24,
    paddingVertical: 14,
    borderRadius: 24,
  },
  actionBtnText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 15,
  },
  overlayContainer: {
    flex: 1,
    justifyContent: 'space-between',
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  headerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 52,
    paddingBottom: 16,
    backgroundColor: 'rgba(0, 0, 0, 0.85)',
  },
  backBtn: {
    padding: 8,
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: 'bold',
  },
  scanFrameWrapper: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  scanFrame: {
    width: 250,
    height: 250,
    borderRadius: 20,
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.4)',
    position: 'relative',
  },
  corner: {
    position: 'absolute',
    width: 30,
    height: 30,
  },
  cornerTL: {
    top: -2,
    left: -2,
    borderTopWidth: 4,
    borderLeftWidth: 4,
    borderTopLeftRadius: 16,
  },
  cornerTR: {
    top: -2,
    right: -2,
    borderTopWidth: 4,
    borderRightWidth: 4,
    borderTopRightRadius: 16,
  },
  cornerBL: {
    bottom: -2,
    left: -2,
    borderBottomWidth: 4,
    borderLeftWidth: 4,
    borderBottomLeftRadius: 16,
  },
  cornerBR: {
    bottom: -2,
    right: -2,
    borderBottomWidth: 4,
    borderRightWidth: 4,
    borderBottomRightRadius: 16,
  },
  guideText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
    marginTop: 20,
    backgroundColor: 'rgba(0, 0, 0, 0.85)',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
  },
  bottomBar: {
    padding: 24,
    paddingBottom: 40,
    backgroundColor: 'rgba(0, 0, 0, 0.85)',
    alignItems: 'center',
  },
  manualInputBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 22,
    paddingVertical: 14,
    borderRadius: 24,
  },
  manualInputText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 15,
  },
  modalBg: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalContent: {
    width: '90%',
    padding: 24,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
  },
  mintBadgeIcon: {
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    marginBottom: 6,
  },
  modalSub: {
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
  },
  codeInput: {
    width: '100%',
    borderWidth: 1,
    borderRadius: 12,
    fontSize: 18,
    padding: 14,
    textAlign: 'center',
    fontWeight: 'bold',
    marginBottom: 20,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    width: '100%',
    gap: 8,
  },
  modalCancel: {
    padding: 12,
  },
  modalCancelText: {
    fontSize: 14,
  },
  modalSubmit: {
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 12,
  },
  modalSubmitText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 14,
  },
  qrModalNotice: {
    flexDirection: 'row',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
  },
  qrModalNoticeText: { fontSize: 11, lineHeight: 16, flex: 1, fontWeight: '500' },
});
