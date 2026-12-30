import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Platform,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useTheme } from '../context/ThemeContext';
import { handleSafeClose } from '../utils/navigation';
import {
  ORDERED_UNIFIED_PLANS,
  CLIENT_PLAN_INFO,
  PLANS_LEGAL_DISCLAIMER,
} from '../constants/plans';
import {
  LEGAL_URLS,
  OFFICIAL_EMAILS,
  openExternalUrl,
  openOfficialMail,
} from '../constants/legal';

export default function TerminosScreen() {
  const router = useRouter();
  const { colors } = useTheme();

  const handleBack = () => {
    handleSafeClose(router, '/');
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Cabecera limpia con retorno seguro */}
      <View
        style={[
          styles.header,
          {
            backgroundColor: colors.cardBackground,
            borderBottomColor: colors.border,
          },
        ]}
      >
        <View style={styles.headerInner}>
          <TouchableOpacity
            style={[
              styles.backBtn,
              {
                backgroundColor: colors.background,
                borderColor: colors.border,
              },
            ]}
            onPress={handleBack}
            activeOpacity={0.8}
          >
            <MaterialIcons
              name="arrow-back"
              size={22}
              color={colors.textPrimary}
            />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
              Términos y Condiciones de Uso
            </Text>
            <Text style={[styles.headerSub, { color: colors.textSecondary }]}>
              Noon App & Noon Market • Documento Público Oficial
            </Text>
          </View>
          <TouchableOpacity
            style={[
              styles.switchDocBtn,
              {
                backgroundColor: colors.primarySoft,
                borderColor: colors.primary,
              },
            ]}
            onPress={() => openExternalUrl(LEGAL_URLS.privacy)}
          >
            <MaterialIcons
              name="privacy-tip"
              size={15}
              color={colors.primary}
              style={{ marginRight: 4 }}
            />
            <Text style={[styles.switchDocText, { color: colors.primary }]}>
              Privacidad
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.documentWrapper}>
          {/* Encabezado Legal e Identificación del Titular */}
          <View
            style={[
              styles.card,
              {
                backgroundColor: colors.cardBackground,
                borderColor: colors.primary,
                borderWidth: 1.5,
              },
            ]}
          >
            <View style={styles.badgeRow}>
              <MaterialIcons name="gavel" size={18} color={colors.primary} />
              <Text style={[styles.badgeText, { color: colors.primary }]}>
                VIGENCIA: NOVIEMBRE 2026 • REPÚBLICA ARGENTINA
              </Text>
            </View>
            <Text style={[styles.docMainTitle, { color: colors.textPrimary }]}>
              Términos y Condiciones Generales de Uso de Noon
            </Text>
            <Text style={[styles.paragraph, { color: colors.textSecondary }]}>
              Los presentes Términos y Condiciones regulan el acceso y uso de la
              plataforma móvil y web <Text style={styles.bold}>Noon</Text>{' '}
              (incluyendo sus módulos de reserva de turnos con seña y el
              marketplace de insumos <Text style={styles.bold}>Noon Market</Text>
              ), operada por:
            </Text>

            <View
              style={[
                styles.placeholderBox,
                {
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text style={[styles.placeholderItem, { color: colors.textPrimary }]}>
                • Soporte técnico, turnos, QR, pedidos y reembolsos:{' '}
                <Text
                  style={{ color: colors.primary, fontWeight: 'bold' }}
                  onPress={() => openOfficialMail(OFFICIAL_EMAILS.support, 'Soporte Noon')}
                >
                  {OFFICIAL_EMAILS.support}
                </Text>
              </Text>
              <Text style={[styles.placeholderItem, { color: colors.textPrimary }]}>
                • Asuntos legales y privacidad de datos (incl. LGPD):{' '}
                <Text
                  style={{ color: colors.primary, fontWeight: 'bold' }}
                  onPress={() => openOfficialMail(OFFICIAL_EMAILS.legal, 'Asuntos Legales Noon')}
                >
                  {OFFICIAL_EMAILS.legal}
                </Text>
              </Text>
              <Text style={[styles.placeholderItem, { color: colors.textPrimary }]}>
                • Documento público vigente:{' '}
                <Text
                  style={{ color: colors.primary, fontWeight: 'bold' }}
                  onPress={() => openExternalUrl(LEGAL_URLS.terms)}
                >
                  {LEGAL_URLS.terms}
                </Text>
              </Text>
            </View>

            <Text style={[styles.paragraph, { color: colors.textSecondary, marginBottom: 0 }]}>
              Cualquier persona humana o jurídica que acceda, se registre o
              utilice la plataforma acepta de forma libre, expresa e informada
              sujetarse a las disposiciones aquí establecidas.
            </Text>
          </View>

          {/* 1. Naturaleza del Servicio y Roles */}
          <View
            style={[
              styles.card,
              {
                backgroundColor: colors.cardBackground,
                borderColor: colors.border,
              },
            ]}
          >
            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
              1. Naturaleza de la Plataforma y Roles de Usuario
            </Text>
            <Text style={[styles.paragraph, { color: colors.textSecondary }]}>
              Noon es una plataforma tecnológica de intermediación que conecta a
              tres perfiles de usuarios bajo una misma cuenta autenticada:
            </Text>
            <Text style={[styles.bullet, { color: colors.textSecondary }]}>
              • <Text style={[styles.bold, { color: colors.textPrimary }]}>Modo Cliente (Consumidor):</Text> Permite explorar salones y profesionales de estética, reservar turnos mediante el pago de una seña y adquirir productos o insumos en Noon Market.
            </Text>
            <Text style={[styles.bullet, { color: colors.textSecondary }]}>
              • <Text style={[styles.bold, { color: colors.textPrimary }]}>Modo Profesional / Estudio:</Text> Permite publicar servicios de estética con seña personalizada, gestionar la agenda de turnos, presentar al equipo de especialistas (staff) y validar la asistencia mediante código QR.
            </Text>
            <Text style={[styles.bullet, { color: colors.textSecondary }]}>
              • <Text style={[styles.bold, { color: colors.textPrimary }]}>Modo Vendedor (Noon Market):</Text> Permite a tiendas, distribuidoras y marcas comercializar insumos y equipamiento de estética, cobrando de forma directa en su cuenta de Mercado Pago vinculada.
            </Text>
          </View>

          {/* 2. Reserva de Servicios, Señas y Política de Cancelación de 24 hs */}
          <View
            style={[
              styles.card,
              {
                backgroundColor: colors.cardBackground,
                borderColor: colors.border,
              },
            ]}
          >
            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
              2. Reserva de Turnos, Señas y Política de Cancelación
            </Text>
            <Text style={[styles.paragraph, { color: colors.textSecondary }]}>
              Para confirmar un turno con un Profesional o Estudio, el Cliente
              abona la seña establecida por el prestador a través de Mercado
              Pago. El saldo restante del servicio se abona directamente en el
              salón al momento de la atención.
            </Text>
            <Text style={[styles.bullet, { color: colors.textSecondary }]}>
              • <Text style={[styles.bold, { color: colors.textPrimary }]}>Validación por QR:</Text> Al finalizar la prestación del servicio, el Cliente exhibe su código QR de reserva para que el Profesional lo escanee desde la aplicación, dejando constancia de la efectiva realización del turno.
            </Text>
            <Text style={[styles.bullet, { color: colors.textSecondary }]}>
              • <Text style={[styles.bold, { color: colors.textPrimary }]}>Cancelaciones y Reprogramaciones (Regla de 24 horas):</Text> El Cliente puede cancelar o reprogramar su turno sin penalidad con al menos veinticuatro (24) horas de anticipación a la fecha y hora pactadas. Las cancelaciones efectuadas con menos de 24 horas de antelación o la inasistencia al turno implican la pérdida del derecho a reembolso de la seña, la cual queda a favor del Profesional en concepto de compensación por bloqueo de agenda.
            </Text>
          </View>

          {/* 3. Compras en Noon Market y Pago Directo al Vendedor */}
          <View
            style={[
              styles.card,
              {
                backgroundColor: colors.cardBackground,
                borderColor: colors.border,
              },
            ]}
          >
            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
              3. Operatoria de Noon Market y Cobro Directo
            </Text>
            <Text style={[styles.paragraph, { color: colors.textSecondary }]}>
              Las compras de insumos y productos realizadas en Noon Market se
              procesan mediante preferencias de pago generadas directamente con
              las credenciales de Mercado Pago vinculadas por cada Vendedor
              (<Text style={styles.bold}>Pago Directo</Text>). Noon no retiene ni
              administra fondos de terceros provenientes de la venta de
              mercaderías.
            </Text>
            <Text style={[styles.bullet, { color: colors.textSecondary }]}>
              • <Text style={[styles.bold, { color: colors.textPrimary }]}>Stock, Retiro y Entrega:</Text> Al aprobarse el pago, el sistema descuenta automáticamente la cantidad adquirida del stock del producto. La coordinación del retiro en el punto de despacho (pickupAddress) o el envío corre por cuenta exclusiva del Vendedor y del Comprador a través de los canales habilitados (incluyendo contacto directo por WhatsApp).
            </Text>
            <Text style={[styles.bullet, { color: colors.textSecondary }]}>
              • <Text style={[styles.bold, { color: colors.textPrimary }]}>Facturación y Garantía:</Text> Cada Vendedor es exclusivo responsable de la emisión de los comprobantes fiscales correspondientes conforme a su condición ante AFIP/ARCA, así como de la calidad, legitimidad y garantía legal de los productos entregados (Ley 24.240 de Defensa del Consumidor).
            </Text>
            <Text style={[styles.bullet, { color: colors.textSecondary }]}>
              • <Text style={[styles.bold, { color: colors.textPrimary }]}>Reseñas Verificadas y Derecho a Réplica:</Text> Solo los compradores con órdenes reales marcadas como entregadas (DELIVERED) pueden publicar una (1) calificación en la vidriera de la Tienda Oficial. El Vendedor dispone de una (1) única respuesta pública oficial por reseña.
            </Text>
          </View>

          {/* 4. ANEXO COMERCIAL: PLANES, LÍMITES Y COMISIONES */}
          <View
            style={[
              styles.card,
              {
                backgroundColor: colors.cardBackground,
                borderColor: colors.primary,
                borderWidth: 1.5,
              },
            ]}
          >
            <View style={styles.badgeRow}>
              <MaterialIcons
                name="workspace-premium"
                size={18}
                color={colors.primary}
              />
              <Text style={[styles.badgeText, { color: colors.primary }]}>
                ANEXO COMERCIAL OFICIAL
              </Text>
            </View>
            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
              4. Anexo Comercial: 3 Planes Unificados (Servicios + Noon Market)
            </Text>
            <Text style={[styles.paragraph, { color: colors.textSecondary }]}>
              El acceso para Clientes Consumidores es 100% gratuito (
              {CLIENT_PLAN_INFO.priceFormatted}). Para Profesionales, Estudios y
              Vendedores rige un esquema unificado de{' '}
              <Text style={[styles.bold, { color: colors.textPrimary }]}>
                3 planes únicos
              </Text>{' '}
              que cubren tanto Servicios como Noon Market bajo una sola
              suscripción. La comisión variable se calcula sobre el valor bruto
              del servicio (deducida prioritariamente de la seña online) o del
              producto en Noon Market:
            </Text>

            {ORDERED_UNIFIED_PLANS.map((plan) => (
              <View
                key={plan.id}
                style={[
                  styles.planSummaryBox,
                  {
                    backgroundColor: colors.background,
                    borderColor: colors.border,
                  },
                ]}
              >
                <View style={styles.planSummaryHeader}>
                  <Text
                    style={[
                      styles.planSummaryName,
                      { color: colors.textPrimary },
                    ]}
                  >
                    {plan.name} ({plan.id})
                  </Text>
                  <Text
                    style={[styles.planSummaryPrice, { color: colors.primary }]}
                  >
                    {plan.priceFormatted}
                  </Text>
                </View>
                <Text
                  style={[
                    styles.planSummaryMeta,
                    { color: colors.textSecondary },
                  ]}
                >
                  • Comisión variable Servicios y Market: {plan.commissionLabel} |
                  Servicios:{' '}
                  {plan.maxServices === null
                    ? 'Ilimitados'
                    : `Hasta ${plan.maxServices}`}{' '}
                  | Productos/SKUs:{' '}
                  {plan.maxProducts === null
                    ? 'Ilimitados'
                    : `Hasta ${plan.maxProducts}`}{' '}
                  | Equipo:{' '}
                  {plan.maxStaff === 1
                    ? '1 titular'
                    : `Hasta ${plan.maxStaff} especialistas`}{' '}
                  | Venta:{' '}
                  {plan.allowWholesale
                    ? 'Minorista y Mayorista'
                    : 'Minorista'}
                </Text>
                {plan.badgeLabel ? (
                  <Text
                    style={[
                      styles.planSummaryMeta,
                      { color: colors.success, fontWeight: '600', marginTop: 2 },
                    ]}
                  >
                    • Insignias y Prioridad:{' '}
                    {plan.id === 'integral'
                      ? 'Estudio Oficial + Tienda Oficial Verificada • Máxima prioridad'
                      : 'Profesional Verificado • Prioridad intermedia'}
                  </Text>
                ) : null}
              </View>
            ))}

            <View
              style={[
                styles.legalNoteBox,
                {
                  backgroundColor: colors.primarySoft,
                  borderColor: colors.primary,
                },
              ]}
            >
              <Text style={[styles.legalNoteText, { color: colors.textPrimary }]}>
                Nota Comercial Transparente: {PLANS_LEGAL_DISCLAIMER}
              </Text>
            </View>
          </View>

          {/* 5. Propiedad Intelectual, Conducta y Jurisdicción */}
          <View
            style={[
              styles.card,
              {
                backgroundColor: colors.cardBackground,
                borderColor: colors.border,
              },
            ]}
          >
            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
              5. Conducta del Usuario, Baja de Cuenta y Ley Aplicable
            </Text>
            <Text style={[styles.paragraph, { color: colors.textSecondary }]}>
              Queda prohibida la publicación de servicios o productos ilícitos,
              engañosos o que infrinjan derechos de propiedad intelectual de
              terceros. El usuario puede solicitar la baja y eliminación
              definitiva de su cuenta desde la app (Perfil → Configuración &amp;
              Cuenta → Eliminar Cuenta) o vía web en{' '}
              <Text
                style={{ color: colors.primary, fontWeight: 'bold' }}
                onPress={() => openExternalUrl(LEGAL_URLS.deleteAccount)}
              >
                {LEGAL_URLS.deleteAccount}
              </Text>
              .
            </Text>
            <Text
              style={[
                styles.paragraph,
                { color: colors.textSecondary, marginBottom: 0 },
              ]}
            >
              Estos Términos y Condiciones se rigen por las leyes de la
              República Argentina. Ante cualquier controversia, las partes se
              someten a la jurisdicción de los Tribunales Ordinarios competentes
              correspondientes al{' '}
              <Text style={[styles.bold, { color: colors.textPrimary }]}>
                [Domicilio Legal]
              </Text>
              , sin perjuicio de los fueros especiales que correspondan al
              consumidor conforme a la Ley 24.240.
            </Text>
          </View>

          {/* Botones de Pie de Página */}
          <View style={styles.footerActions}>
            <TouchableOpacity
              style={[
                styles.footerBtn,
                {
                  backgroundColor: colors.cardBackground,
                  borderColor: colors.primary,
                  borderWidth: 1,
                },
              ]}
              onPress={() => openExternalUrl(LEGAL_URLS.privacy)}
            >
              <MaterialIcons
                name="privacy-tip"
                size={18}
                color={colors.primary}
                style={{ marginRight: 6 }}
              />
              <Text style={[styles.footerBtnText, { color: colors.primary }]}>
                Ver Política de Privacidad
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.footerBtn, { backgroundColor: colors.primary }]}
              onPress={handleBack}
            >
              <MaterialIcons
                name="arrow-back"
                size={18}
                color="#FFFFFF"
                style={{ marginRight: 6 }}
              />
              <Text style={[styles.footerBtnText, { color: '#FFFFFF' }]}>
                Volver a Noon
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    paddingTop: Platform.OS === 'web' ? 18 : 50,
    paddingBottom: 14,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
  },
  headerInner: {
    flexDirection: 'row',
    alignItems: 'center',
    maxWidth: 820,
    width: '100%',
    alignSelf: 'center',
    gap: 12,
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: 'bold',
  },
  headerSub: {
    fontSize: 12,
    marginTop: 2,
  },
  switchDocBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 20,
    borderWidth: 1,
  },
  switchDocText: {
    fontSize: 12,
    fontWeight: 'bold',
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 48,
  },
  documentWrapper: {
    maxWidth: 820,
    width: '100%',
    alignSelf: 'center',
    gap: 16,
  },
  card: {
    borderRadius: 18,
    padding: 20,
    borderWidth: 1,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: 'bold',
    letterSpacing: 0.6,
  },
  docMainTitle: {
    fontSize: 22,
    fontWeight: 'bold',
    marginBottom: 10,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: 'bold',
    marginBottom: 10,
  },
  subSectionHeader: {
    fontSize: 14,
    fontWeight: 'bold',
    marginBottom: 8,
  },
  paragraph: {
    fontSize: 14,
    lineHeight: 21,
    marginBottom: 10,
  },
  bullet: {
    fontSize: 13.5,
    lineHeight: 20,
    marginBottom: 8,
  },
  bold: {
    fontWeight: 'bold',
  },
  placeholderBox: {
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    marginVertical: 10,
    gap: 6,
  },
  placeholderItem: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  planSummaryBox: {
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    marginBottom: 8,
  },
  planSummaryHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
    flexWrap: 'wrap',
    gap: 6,
  },
  planSummaryName: {
    fontSize: 14,
    fontWeight: 'bold',
  },
  planSummaryPrice: {
    fontSize: 14,
    fontWeight: '900',
  },
  planSummaryMeta: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  legalNoteBox: {
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    marginTop: 10,
  },
  legalNoteText: {
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '600',
  },
  footerActions: {
    flexDirection: 'row',
    gap: 10,
    flexWrap: 'wrap',
    marginTop: 4,
  },
  footerBtn: {
    flex: 1,
    minWidth: 200,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 14,
  },
  footerBtnText: {
    fontSize: 14,
    fontWeight: 'bold',
  },
});
