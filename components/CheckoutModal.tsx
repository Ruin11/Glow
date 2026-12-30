import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';

interface CheckoutModalProps {
  visible: boolean;
  onClose: () => void;
  totalAmount: number;
  depositAmount: number;
  remainingAmount: number;
  onSuccess: () => void;
  title?: string;
  itemTitle?: string;
}

export const CheckoutModal: React.FC<CheckoutModalProps> = ({
  visible,
  onClose,
  totalAmount,
  depositAmount,
  remainingAmount,
  onSuccess,
  title = 'Checkout de Seña',
  itemTitle,
}) => {
  const { colors } = useTheme();
  const [isProcessing, setIsProcessing] = useState(false);

  const handleMercadoPagoPayment = () => {
    setIsProcessing(true);

    // Simulación de procesamiento directo con Checkout de Mercado Pago
    setTimeout(() => {
      setIsProcessing(false);
      onSuccess();
    }, 1500);
  };

  return (
    <Modal visible={visible} transparent={true} animationType="slide" onRequestClose={onClose}>
      <View style={[styles.modalBgBottom, { backgroundColor: colors.overlay }]}>
        <View style={[styles.modalContentBottom, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
          {/* Header */}
          <View style={styles.headerRow}>
            <View style={styles.headerTitleGroup}>
              <MaterialIcons name="payment" size={24} color={colors.primary} />
              <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>{title}</Text>
            </View>
            <TouchableOpacity onPress={onClose} disabled={isProcessing}>
              <MaterialIcons name="close" size={24} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          {itemTitle && (
            <Text style={[styles.itemTitleText, { color: colors.textSecondary }]}>
              {itemTitle}
            </Text>
          )}

          {/* Card Resumen de Costos */}
          <View style={[styles.summaryCard, { backgroundColor: colors.background, borderColor: colors.border }]}>
            <View style={styles.summaryRow}>
              <Text style={{ color: colors.textSecondary, fontSize: 13, flex: 1, flexShrink: 1 }}>Costo del Servicio / Insumo</Text>
              <Text style={{ color: colors.textPrimary, fontSize: 14, fontWeight: 'bold', flexShrink: 0, textAlign: 'right' }}>
                ${totalAmount.toLocaleString('es-AR')}
              </Text>
            </View>

            <View style={[styles.divider, { backgroundColor: colors.divider }]} />

            <View style={styles.summaryRow}>
              <Text style={{ color: colors.primary, fontSize: 14, fontWeight: 'bold', flex: 1, flexShrink: 1 }}>
                Seña a Pagar Hoy
              </Text>
              <Text style={{ color: colors.primary, fontSize: 18, fontWeight: '900', flexShrink: 0, textAlign: 'right' }}>
                ${depositAmount.toLocaleString('es-AR')}
              </Text>
            </View>

            {remainingAmount > 0 && (
              <View style={styles.summaryRow}>
                <Text style={{ color: colors.textSecondary, fontSize: 12, flex: 1, flexShrink: 1 }}>Restante a abonar en el salón</Text>
                <Text style={{ color: colors.textPrimary, fontSize: 13, flexShrink: 0, textAlign: 'right' }}>
                  ${remainingAmount.toLocaleString('es-AR')}
                </Text>
              </View>
            )}
          </View>

          {/* MÉTODO UNIFICADO MERCADO PAGO */}
          <View style={[styles.mpContainer, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}>
            <View style={styles.mpHeaderRow}>
              <View style={styles.mpBadge}>
                <MaterialIcons name="account-balance-wallet" size={20} color="#009EE3" />
                <Text style={styles.mpBrandText}>Mercado Pago</Text>
              </View>
              <View style={styles.escrowTag}>
                <MaterialIcons name="verified-user" size={12} color={colors.success} style={{ marginRight: 3 }} />
                <Text style={[styles.escrowTagText, { color: colors.success }]}>Reserva Segura</Text>
              </View>
            </View>

            {/* BAJADA INFORMATIVA OFICIAL EXIGIDA */}
            <Text style={[styles.mpInfoText, { color: colors.textPrimary }]}>
              Abona tu seña de forma segura usando tu saldo en cuenta, tarjetas de débito/crédito o Mercado Crédito.
            </Text>
          </View>

          {/* Botón de Acción Directa */}
          <TouchableOpacity
            style={[styles.payButton, { backgroundColor: colors.primary }]}
            onPress={handleMercadoPagoPayment}
            disabled={isProcessing}
            activeOpacity={0.8}
          >
            {isProcessing ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <>
                <MaterialIcons name="lock" size={18} color="#FFFFFF" style={{ marginRight: 8 }} />
                <Text style={styles.payButtonText}>
                  Pagar Seña (${depositAmount.toLocaleString('es-AR')})
                </Text>
              </>
            )}
          </TouchableOpacity>

          <Text style={[styles.securityFootnote, { color: colors.textSecondary }]}>
            🔒 Pago seguro vía Mercado Pago. Al finalizar el turno, validá tu asistencia con el código QR.
          </Text>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalBgBottom: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalContentBottom: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 24,
    borderTopWidth: 1,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  headerTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    flexShrink: 1,
  },
  itemTitleText: {
    fontSize: 13,
    marginBottom: 14,
  },
  summaryCard: {
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 16,
    gap: 8,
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
  mpContainer: {
    padding: 16,
    borderRadius: 14,
    borderWidth: 1.5,
    marginBottom: 20,
  },
  mpHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  mpBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  mpBrandText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#009EE3',
  },
  escrowTag: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  escrowTagText: {
    fontSize: 11,
    fontWeight: '700',
  },
  mpInfoText: {
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '500',
  },
  payButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 15,
    borderRadius: 14,
    marginBottom: 12,
  },
  payButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: 'bold',
  },
  securityFootnote: {
    fontSize: 11,
    textAlign: 'center',
  },
});

export default CheckoutModal;
