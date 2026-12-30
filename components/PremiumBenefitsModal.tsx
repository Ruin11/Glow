import React from 'react';
import { View, Text, StyleSheet, Modal, TouchableOpacity, ScrollView } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';

interface PremiumBenefitsModalProps {
  visible: boolean;
  onClose: () => void;
  onActivate: () => void;
  roleName?: string;
}

export const PremiumBenefitsModal: React.FC<PremiumBenefitsModalProps> = ({
  visible,
  onClose,
  onActivate,
  roleName = 'Cliente',
}) => {
  const { colors } = useTheme();
  const isPro = roleName === 'Profesional';

  return (
    <Modal visible={visible} transparent={true} animationType="slide">
      <View style={[styles.modalOverlay, { backgroundColor: colors.overlay }]}>
        <View style={[styles.modalContent, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
          {/* Header */}
          <View style={styles.modalHeader}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <MaterialIcons name="workspace-premium" size={26} color={colors.primary} />
              <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
                {isPro ? 'Plan NoonPro (Profesional)' : 'Beneficios Noon VIP'}
              </Text>
            </View>

            <TouchableOpacity onPress={onClose} style={styles.closeIcon}>
              <MaterialIcons name="close" size={22} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          <Text style={[styles.modalSub, { color: colors.textSecondary }]}>
            {isPro
              ? 'Maximiza tus ingresos de agenda y accede a privilegios exclusivos en la plataforma Noon.'
              : 'Disfruta de la mejor experiencia de reserva, navegación sin publicidad y protección en señas.'}
          </Text>

          <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 380 }}>
            {/* Beneficio 1 */}
            <View style={[styles.benefitCard, { backgroundColor: colors.background, borderColor: colors.border }]}>
              <View style={[styles.iconCircle, { backgroundColor: colors.primarySoft }]}>
                <MaterialIcons name="percent" size={20} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.benefitTitle, { color: colors.textPrimary }]}>
                  {isPro ? 'Comisión Reducida (8% Pro / 5% Integral)' : '0% Recargo para Clientes'}
                </Text>
                <Text style={[styles.benefitDesc, { color: colors.textSecondary }]}>
                  {isPro
                    ? 'Reduce la comisión de Noon del 15% al 8% con Plan Pro o al 5% con Plan Integral (Servicios + Noon Market).'
                    : 'Pagas exactamente el precio publicado sin cargos ocultos de servicio.'}
                </Text>
              </View>
            </View>

            {/* Beneficio 2: Navegación 100% libre de publicidad */}
            <View style={[styles.benefitCard, { backgroundColor: colors.background, borderColor: colors.border }]}>
              <View style={[styles.iconCircle, { backgroundColor: colors.successSoft }]}>
                <MaterialIcons name="block" size={20} color={colors.success} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.benefitTitle, { color: colors.textPrimary }]}>Navegación 100% libre de publicidad</Text>
                <Text style={[styles.benefitDesc, { color: colors.textSecondary }]}>
                  Experiencia fluida, veloz y sin anuncios ni banners de terceros en toda la plataforma.
                </Text>
              </View>
            </View>

            {/* Beneficio 3 */}
            <View style={[styles.benefitCard, { backgroundColor: colors.background, borderColor: colors.border }]}>
              <View style={[styles.iconCircle, { backgroundColor: colors.primarySoft }]}>
                <MaterialIcons name="star" size={20} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.benefitTitle, { color: colors.textPrimary }]}>Posicionamiento Destacado VIP</Text>
                <Text style={[styles.benefitDesc, { color: colors.textSecondary }]}>
                  {isPro
                    ? 'Tu salón e imagen aparecen en la parte superior del feed principal con insignia VIP.'
                    : 'Prioridad de aviso cuando se liberen turnos de alta demanda.'}
                </Text>
              </View>
            </View>

            {/* Beneficio 4 */}
            <View style={[styles.benefitCard, { backgroundColor: colors.background, borderColor: colors.border }]}>
              <View style={[styles.iconCircle, { backgroundColor: colors.successSoft }]}>
                <MaterialIcons name="verified-user" size={20} color={colors.success} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.benefitTitle, { color: colors.textPrimary }]}>Política de Cancelación 24 hs</Text>
                <Text style={[styles.benefitDesc, { color: colors.textSecondary }]}>
                  Reembolso inmediato de seña si se cancela la cita con más de 24 hs de anticipación.
                </Text>
              </View>
            </View>
          </ScrollView>

          {/* Botón de Acción */}
          <TouchableOpacity style={[styles.activateBtn, { backgroundColor: colors.primary }]} onPress={onActivate}>
            <MaterialIcons name="diamond" size={20} color="#FFFFFF" style={{ marginRight: 6 }} />
            <Text style={styles.activateBtnText}>
              {isPro ? 'Ver Plan Pro ($19.900 / mes)' : 'Obtener Noon VIP Gratis'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalContent: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 24,
    borderTopWidth: 1,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: 'bold',
  },
  closeIcon: {
    padding: 4,
  },
  modalSub: {
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 16,
  },
  benefitCard: {
    flexDirection: 'row',
    gap: 12,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 10,
    alignItems: 'center',
  },
  iconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  benefitTitle: {
    fontSize: 14,
    fontWeight: 'bold',
    marginBottom: 2,
  },
  benefitDesc: {
    fontSize: 12,
    lineHeight: 16,
  },
  activateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 12,
    marginTop: 14,
  },
  activateBtnText: {
    color: '#FFFFFF',
    fontWeight: 'bold',
    fontSize: 15,
  },
});
