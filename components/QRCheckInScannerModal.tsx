import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { MaterialIcons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import {
  completeBookingCheckInByQR,
  CompleteBookingCheckInResult,
} from '../services/bookingLifecycleService';

interface QRCheckInScannerModalProps {
  visible: boolean;
  professionalUid: string;
  expectedBooking?: any | null;
  onClose: () => void;
  onCheckedIn?: (result: CompleteBookingCheckInResult) => void;
}

export const QRCheckInScannerModal: React.FC<QRCheckInScannerModalProps> = ({
  visible,
  professionalUid,
  expectedBooking,
  onClose,
  onCheckedIn,
}) => {
  const { colors } = useTheme();
  const [permission, requestPermission] = useCameraPermissions();
  const [isScanningLocked, setIsScanningLocked] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [successResult, setSuccessResult] = useState<CompleteBookingCheckInResult | null>(
    null
  );
  const [showManualInput, setShowManualInput] = useState(false);
  const [manualCode, setManualCode] = useState('');

  useEffect(() => {
    if (!visible) return;
    setIsScanningLocked(false);
    setIsProcessing(false);
    setErrorMessage('');
    setSuccessResult(null);
    setShowManualInput(Platform.OS === 'web');
    setManualCode('');

    if (Platform.OS !== 'web' && permission && !permission.granted && permission.canAskAgain) {
      requestPermission().catch(() => {});
    }
  }, [visible]);

  const handleValidateQrCode = async (rawCode: string) => {
    const clean = String(rawCode || '').trim();
    if (!clean || isProcessing) return;

    try {
      setIsScanningLocked(true);
      setIsProcessing(true);
      setErrorMessage('');

      const result = await completeBookingCheckInByQR({
        rawQrCode: clean,
        professionalUid,
        expectedBookingId: expectedBooking?.id,
      });

      setSuccessResult(result);
      onCheckedIn?.(result);
    } catch (err: any) {
      setErrorMessage(
        err?.message || 'No se pudo validar el código QR. Intentá nuevamente.'
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const handleBarcodeScanned = ({ data }: { type: string; data: string }) => {
    if (isScanningLocked || isProcessing || successResult) return;
    handleValidateQrCode(data);
  };

  const handleRetryScan = () => {
    setErrorMessage('');
    setIsScanningLocked(false);
  };

  const handleManualSubmit = () => {
    if (!manualCode.trim()) {
      setErrorMessage('Ingresá el código QR o la referencia (#XXXX) del turno.');
      return;
    }
    handleValidateQrCode(manualCode.trim());
  };

  const canUseCamera = Platform.OS !== 'web' && permission?.granted && !showManualInput;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent={false}
      onRequestClose={() => {
        if (!isProcessing) onClose();
      }}
    >
      <View style={styles.root}>
        {/* Cámara activa en pantalla completa */}
        {canUseCamera && !successResult ? (
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            onBarcodeScanned={isScanningLocked ? undefined : handleBarcodeScanned}
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          />
        ) : (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: '#111827' }]} />
        )}

        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.overlay}
        >
          {/* Barra superior */}
          <View style={styles.topBar}>
            <TouchableOpacity
              style={styles.topBtn}
              onPress={onClose}
              disabled={isProcessing}
            >
              <MaterialIcons name="close" size={24} color="#FFFFFF" />
            </TouchableOpacity>
            <View style={{ flex: 1, alignItems: 'center', paddingHorizontal: 8 }}>
              <Text style={styles.topTitle} numberOfLines={1}>
                Leer QR de Check-in
              </Text>
              {expectedBooking?.clientName ? (
                <Text style={styles.topSub} numberOfLines={1}>
                  {expectedBooking.serviceTitle || expectedBooking.serviceName || 'Turno'} •{' '}
                  {expectedBooking.clientName}
                </Text>
              ) : null}
            </View>
            <TouchableOpacity
              style={styles.topBtn}
              onPress={() => {
                setErrorMessage('');
                setShowManualInput((prev) => !prev);
                setIsScanningLocked(false);
              }}
              disabled={isProcessing || Boolean(successResult)}
            >
              <MaterialIcons
                name={showManualInput ? 'qr-code-scanner' : 'keyboard'}
                size={22}
                color="#FFFFFF"
              />
            </TouchableOpacity>
          </View>

          {/* Contenido central: Éxito / Permisos / Ingreso manual / Marco de escáner */}
          <View style={styles.centerArea}>
            {successResult ? (
              <View
                style={[
                  styles.cardBox,
                  { backgroundColor: colors.cardBackground, borderColor: colors.success },
                ]}
              >
                <View style={[styles.iconCircle, { backgroundColor: colors.successSoft }]}>
                  <MaterialIcons name="check-circle" size={40} color={colors.success} />
                </View>
                <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
                  ¡Check-in Validado!
                </Text>
                <Text style={[styles.cardSub, { color: colors.textSecondary }]}>
                  {successResult.serviceTitle} • {successResult.clientName}
                </Text>

                <View
                  style={[
                    styles.summaryBox,
                    { backgroundColor: colors.background, borderColor: colors.border },
                  ]}
                >
                  <View style={styles.summaryRow}>
                    <Text style={{ fontSize: 12, color: colors.textSecondary, flex: 1, flexShrink: 1 }}>
                      Total del servicio
                    </Text>
                    <Text style={{ fontSize: 13, fontWeight: 'bold', color: colors.textPrimary, flexShrink: 0, textAlign: 'right' }}>
                      ${successResult.totalAmount.toLocaleString('es-AR')}
                    </Text>
                  </View>
                  <View style={styles.summaryRow}>
                    <Text style={{ fontSize: 12, color: colors.textSecondary, flex: 1, flexShrink: 1 }}>
                      Seña online abonada
                    </Text>
                    <Text style={{ fontSize: 13, fontWeight: 'bold', color: colors.success, flexShrink: 0, textAlign: 'right' }}>
                      ${successResult.depositAmount.toLocaleString('es-AR')}
                    </Text>
                  </View>
                  <View style={styles.summaryRow}>
                    <Text style={{ fontSize: 12, color: colors.textSecondary, flex: 1, flexShrink: 1 }}>
                      Saldo en local
                    </Text>
                    <Text style={{ fontSize: 13, fontWeight: 'bold', color: colors.primary, flexShrink: 0, textAlign: 'right' }}>
                      ${successResult.remainingBalance.toLocaleString('es-AR')}
                    </Text>
                  </View>
                  <View style={[styles.divider, { backgroundColor: colors.border }]} />
                  <View style={styles.summaryRow}>
                    <Text style={{ fontSize: 13, fontWeight: 'bold', color: colors.success, flex: 1, flexShrink: 1 }}>
                      Acreditado en tu panel
                    </Text>
                    <Text style={{ fontSize: 15, fontWeight: '900', color: colors.success, flexShrink: 0, textAlign: 'right' }}>
                      +${successResult.proPayout.toLocaleString('es-AR')} ARS
                    </Text>
                  </View>
                </View>

                <Text
                  style={{
                    fontSize: 11,
                    color: colors.textSecondary,
                    textAlign: 'center',
                    marginBottom: 14,
                    lineHeight: 16,
                  }}
                >
                  El turno se movió automáticamente a "Servicios Brindados" y notificamos al cliente para que califique tu atención.
                </Text>

                <TouchableOpacity
                  style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
                  onPress={onClose}
                >
                  <Text style={styles.primaryBtnText}>Listo</Text>
                </TouchableOpacity>
              </View>
            ) : showManualInput ? (
              <View
                style={[
                  styles.cardBox,
                  { backgroundColor: colors.cardBackground, borderColor: colors.border },
                ]}
              >
                <View style={[styles.iconCircle, { backgroundColor: colors.primarySoft }]}>
                  <MaterialIcons name="qr-code-2" size={32} color={colors.primary} />
                </View>
                <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
                  Validar código manualmente
                </Text>
                <Text style={[styles.cardSub, { color: colors.textSecondary }]}>
                  Ingresá el código QR del turno o la referencia corta (ej. #
                  {expectedBooking?.id
                    ? String(expectedBooking.id).slice(-4).toUpperCase()
                    : 'A1B2'}
                  ) para completar el Check-in.
                </Text>

                <TextInput
                  style={[
                    styles.manualInput,
                    {
                      backgroundColor: colors.background,
                      borderColor: colors.border,
                      color: colors.textPrimary,
                    },
                  ]}
                  placeholder="Ej: QR_booking_... o #A1B2"
                  placeholderTextColor={colors.textSecondary}
                  value={manualCode}
                  onChangeText={(val) => {
                    setManualCode(val);
                    setErrorMessage('');
                  }}
                  autoCapitalize="none"
                  autoCorrect={false}
                />

                {Boolean(errorMessage) && (
                  <Text style={styles.errorTextInline}>⚠️ {errorMessage}</Text>
                )}

                <TouchableOpacity
                  style={[
                    styles.primaryBtn,
                    { backgroundColor: colors.primary },
                    isProcessing && { opacity: 0.6 },
                  ]}
                  onPress={handleManualSubmit}
                  disabled={isProcessing}
                >
                  {isProcessing ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.primaryBtnText}>Confirmar Check-in</Text>
                  )}
                </TouchableOpacity>

                {Platform.OS !== 'web' && (
                  <TouchableOpacity
                    style={{ marginTop: 12, paddingVertical: 6 }}
                    onPress={() => {
                      setShowManualInput(false);
                      setErrorMessage('');
                      setIsScanningLocked(false);
                    }}
                    disabled={isProcessing}
                  >
                    <Text style={{ fontSize: 13, fontWeight: '700', color: colors.primary }}>
                      Volver a la cámara
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            ) : !permission ? (
              <View style={{ alignItems: 'center', gap: 12 }}>
                <ActivityIndicator size="large" color={colors.primary} />
                <Text style={{ color: '#FFFFFF', fontSize: 14 }}>
                  Verificando permisos de cámara...
                </Text>
              </View>
            ) : !permission.granted ? (
              <View
                style={[
                  styles.cardBox,
                  { backgroundColor: colors.cardBackground, borderColor: colors.border },
                ]}
              >
                <View style={[styles.iconCircle, { backgroundColor: colors.primarySoft }]}>
                  <MaterialIcons name="camera-alt" size={34} color={colors.primary} />
                </View>
                <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
                  Permiso de cámara requerido
                </Text>
                <Text style={[styles.cardSub, { color: colors.textSecondary }]}>
                  Necesitamos acceder a la cámara para escanear el código QR del cliente y confirmar el servicio.
                </Text>
                <TouchableOpacity
                  style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
                  onPress={() => requestPermission()}
                >
                  <Text style={styles.primaryBtnText}>Permitir acceso a la cámara</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.secondaryBtn,
                    { borderColor: colors.border, marginTop: 10 },
                  ]}
                  onPress={() => setShowManualInput(true)}
                >
                  <Text style={{ color: colors.textPrimary, fontWeight: '700', fontSize: 13 }}>
                    Ingresar código manualmente
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View style={{ alignItems: 'center', width: '100%' }}>
                {/* Marco guía de escaneo QR */}
                <View style={styles.scanFrame}>
                  <View style={[styles.corner, styles.cornerTL, { borderColor: colors.primary }]} />
                  <View style={[styles.corner, styles.cornerTR, { borderColor: colors.primary }]} />
                  <View style={[styles.corner, styles.cornerBL, { borderColor: colors.primary }]} />
                  <View style={[styles.corner, styles.cornerBR, { borderColor: colors.primary }]} />
                  {isProcessing && (
                    <View style={styles.processingOverlay}>
                      <ActivityIndicator size="large" color="#FFFFFF" />
                      <Text style={{ color: '#FFFFFF', fontWeight: 'bold', marginTop: 8 }}>
                        Validando turno...
                      </Text>
                    </View>
                  )}
                </View>

                <View style={styles.guidePill}>
                  <Text style={styles.guideText}>
                    Encuadrá el código QR del cliente dentro del marco
                  </Text>
                </View>

                {Boolean(errorMessage) && (
                  <View style={styles.scanErrorBox}>
                    <Text style={styles.scanErrorText}>⚠️ {errorMessage}</Text>
                    <TouchableOpacity
                      style={[styles.retryPill, { backgroundColor: colors.primary }]}
                      onPress={handleRetryScan}
                    >
                      <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: 'bold' }}>
                        Reintentar escaneo
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            )}
          </View>

          {/* Pie de escáner */}
          {!successResult && !showManualInput && permission?.granted && (
            <View style={styles.bottomBar}>
              <TouchableOpacity
                style={[styles.bottomManualBtn, { borderColor: 'rgba(255,255,255,0.35)' }]}
                onPress={() => {
                  setErrorMessage('');
                  setShowManualInput(true);
                }}
              >
                <MaterialIcons name="keyboard" size={18} color="#FFFFFF" style={{ marginRight: 6 }} />
                <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '700' }}>
                  Ingresar código manualmente
                </Text>
              </TouchableOpacity>
            </View>
          )}
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#000000',
  },
  overlay: {
    flex: 1,
    justifyContent: 'space-between',
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: Platform.OS === 'ios' ? 54 : 42,
    paddingBottom: 14,
    paddingHorizontal: 16,
    backgroundColor: 'rgba(0,0,0,0.75)',
  },
  topBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  topTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: 'bold',
  },
  topSub: {
    color: '#D1D5DB',
    fontSize: 11,
    marginTop: 2,
  },
  centerArea: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  scanFrame: {
    width: 248,
    height: 248,
    borderRadius: 20,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.35)',
    backgroundColor: 'rgba(0,0,0,0.12)',
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  processingOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(0,0,0,0.72)',
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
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
  guidePill: {
    marginTop: 20,
    backgroundColor: 'rgba(0,0,0,0.78)',
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 20,
  },
  guideText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
  scanErrorBox: {
    marginTop: 14,
    width: '100%',
    maxWidth: 340,
    backgroundColor: '#FEF2F2',
    borderColor: '#FCA5A5',
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    alignItems: 'center',
    gap: 8,
  },
  scanErrorText: {
    color: '#991B1B',
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
  retryPill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 10,
  },
  bottomBar: {
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: Platform.OS === 'ios' ? 36 : 24,
    backgroundColor: 'rgba(0,0,0,0.75)',
    alignItems: 'center',
  },
  bottomManualBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 14,
    borderWidth: 1,
  },
  cardBox: {
    width: '100%',
    maxWidth: 400,
    borderRadius: 22,
    borderWidth: 1.5,
    padding: 22,
    alignItems: 'center',
  },
  iconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    textAlign: 'center',
    marginBottom: 4,
  },
  cardSub: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 14,
  },
  summaryBox: {
    width: '100%',
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    marginBottom: 12,
    gap: 6,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  divider: {
    height: 1,
    marginVertical: 4,
  },
  manualInput: {
    width: '100%',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 12,
  },
  errorTextInline: {
    color: '#DC2626',
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
    marginBottom: 10,
  },
  primaryBtn: {
    width: '100%',
    minHeight: 46,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: 'bold',
  },
  secondaryBtn: {
    width: '100%',
    minHeight: 42,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
});

export default QRCheckInScannerModal;
