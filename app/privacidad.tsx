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
  LEGAL_URLS,
  OFFICIAL_EMAILS,
  openExternalUrl,
  openOfficialMail,
} from '../constants/legal';

export default function PrivacidadScreen() {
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
              Política de Privacidad
            </Text>
            <Text style={[styles.headerSub, { color: colors.textSecondary }]}>
              Ley 25.326 (Argentina) y LGPD (Brasil) • Noon App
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
            onPress={() => openExternalUrl(LEGAL_URLS.terms)}
          >
            <MaterialIcons
              name="gavel"
              size={15}
              color={colors.primary}
              style={{ marginRight: 4 }}
            />
            <Text style={[styles.switchDocText, { color: colors.primary }]}>
              Términos
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.documentWrapper}>
          {/* Encabezado Legal y Responsable del Tratamiento */}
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
                name="privacy-tip"
                size={18}
                color={colors.primary}
              />
              <Text style={[styles.badgeText, { color: colors.primary }]}>
                LEY N.º 25.326 (ARGENTINA) Y LGPD LEI N.º 13.709/2018 (BRASIL)
              </Text>
            </View>
            <Text style={[styles.docMainTitle, { color: colors.textPrimary }]}>
              Política de Privacidad y Protección de Datos de Noon
            </Text>
            <Text style={[styles.paragraph, { color: colors.textSecondary }]}>
              La presente Política de Privacidad describe cómo{' '}
              <Text style={styles.bold}>Noon</Text> recopila, utiliza, almacena y
              protege los datos personales de sus usuarios (Clientes,
              Profesionales/Estudios y Vendedores de Noon Market), en estricto
              cumplimiento de la{' '}
              <Text style={styles.bold}>
                Ley N.º 25.326 de Protección de los Datos Personales
              </Text>{' '}
              de la República Argentina, la{' '}
              <Text style={styles.bold}>
                Lei Geral de Proteção de Dados Pessoais (LGPD — Lei nº 13.709/2018)
              </Text>{' '}
              de la República Federativa de Brasil y los estándares de Google
              Play Store y Apple App Store.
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
                • Asuntos legales, privacidad de datos y solicitudes LGPD:{' '}
                <Text
                  style={{ color: colors.primary, fontWeight: 'bold' }}
                  onPress={() =>
                    openOfficialMail(
                      OFFICIAL_EMAILS.legal,
                      'Privacidad / Solicitud LGPD - Noon'
                    )
                  }
                >
                  {OFFICIAL_EMAILS.legal}
                </Text>
              </Text>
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
                • Documento público oficial:{' '}
                <Text
                  style={{ color: colors.primary, fontWeight: 'bold' }}
                  onPress={() => openExternalUrl(LEGAL_URLS.privacy)}
                >
                  {LEGAL_URLS.privacy}
                </Text>
              </Text>
            </View>
          </View>

          {/* 1. Datos que Recopilamos */}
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
              1. Información y Datos Personales que Recopilamos
            </Text>
            <Text style={[styles.paragraph, { color: colors.textSecondary }]}>
              Recopilamos únicamente los datos estrictamente necesarios para el
              funcionamiento de la plataforma:
            </Text>
            <Text style={[styles.bullet, { color: colors.textSecondary }]}>
              • <Text style={[styles.bold, { color: colors.textPrimary }]}>Datos de Identificación y Cuenta:</Text> Nombre completo, dirección de correo electrónico, número de teléfono de contacto y fotografía de perfil o logotipo comercial.
            </Text>
            <Text style={[styles.bullet, { color: colors.textSecondary }]}>
              • <Text style={[styles.bold, { color: colors.textPrimary }]}>Datos Comerciales de Profesionales y Tiendas:</Text> Nombre del estudio o tienda oficial, presentación comercial (bio), dirección de atención o punto de retiro/despacho (pickupAddress), horarios de atención, integrantes del equipo (staff), CUIT y condición fiscal ante AFIP/ARCA.
            </Text>
            <Text style={[styles.bullet, { color: colors.textSecondary }]}>
              • <Text style={[styles.bold, { color: colors.textPrimary }]}>Imágenes y Cámara (Permisos del Dispositivo):</Text> Acceso opcional a la galería fotográfica y cámara del dispositivo exclusivamente cuando el usuario decide subir su foto de perfil, fotos de especialistas del estudio, imágenes de productos de Noon Market o escanear el código QR de validación de un turno.
            </Text>
          </View>

          {/* 2. Uso de Google Firebase y Procesamiento de Pagos con Mercado Pago */}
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
              2. Infraestructura (Google Firebase) y Pagos (Mercado Pago)
            </Text>
            <Text style={[styles.bullet, { color: colors.textSecondary }]}>
              • <Text style={[styles.bold, { color: colors.textPrimary }]}>Google Firebase (Authentication, Firestore & Storage):</Text> Los datos de autenticación, perfiles, turnos, catálogo de productos, órdenes y reseñas se almacenan de manera cifrada en tránsito (HTTPS/TLS) y en reposo sobre la infraestructura de Google Cloud / Firebase.
            </Text>
            <Text style={[styles.bullet, { color: colors.textSecondary }]}>
              • <Text style={[styles.bold, { color: colors.textPrimary }]}>Procesamiento Financiero Seguro con Mercado Pago:</Text> Noon NO recopila, procesa ni almacena números completos de tarjetas de crédito o débito, códigos de seguridad (CVV) ni claves bancarias. Todas las operaciones de pago de señas, compras en Noon Market y suscripciones se ejecutan íntegramente en la pasarela segura de Mercado Pago conforme al estándar PCI-DSS.
            </Text>
            <Text style={[styles.bullet, { color: colors.textSecondary }]}>
              • <Text style={[styles.bold, { color: colors.textPrimary }]}>Credenciales de Cobro de Vendedores y Profesionales:</Text> Los datos de CBU/CVU/Alias o el token de vinculación de Mercado Pago configurados por el Profesional o Proveedor se utilizan exclusivamente para direccionar de forma directa los cobros de sus ventas o liberaciones de señas.
            </Text>
          </View>

          {/* 3. Ubicación y Notificaciones */}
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
              3. Datos de Ubicación y Notificaciones Push
            </Text>
            <Text style={[styles.bullet, { color: colors.textSecondary }]}>
              • <Text style={[styles.bold, { color: colors.textPrimary }]}>Ubicación y Mapas:</Text> La plataforma permite filtrar salones y tiendas por ciudad o zona geográfica y abrir la dirección comercial de los locales en Google Maps o Apple Maps para facilitar la llegada del cliente. Noon no realiza rastreo de geolocalización en segundo plano.
            </Text>
            <Text style={[styles.bullet, { color: colors.textSecondary }]}>
              • <Text style={[styles.bold, { color: colors.textPrimary }]}>Notificaciones Push y Comunicaciones:</Text> Utilizamos notificaciones para informar confirmaciones de turnos, estados de órdenes en Noon Market y recordatorios de agenda. El usuario puede activar o desactivar las notificaciones en cualquier momento desde la sección Configuración y Cuenta de su Perfil.
            </Text>
          </View>

          {/* 4. Derecho de Acceso, Rectificación y Eliminación de Cuenta */}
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
            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
              4. Derechos ARCO (Ley 25.326), Derechos LGPD (Brasil) y Eliminación de Cuenta
            </Text>
            <Text style={[styles.paragraph, { color: colors.textSecondary }]}>
              Los titulares de datos personales pueden ejercer gratuitamente sus
              derechos de acceso, rectificación, actualización, portabilidad,
              revocación del consentimiento y supresión conforme a la Ley N.º
              25.326 (Argentina) y la LGPD — Lei nº 13.709/2018 (Brasil)
              escribiendo a{' '}
              <Text
                style={{ color: colors.primary, fontWeight: 'bold' }}
                onPress={() =>
                  openOfficialMail(
                    OFFICIAL_EMAILS.legal,
                    'Ejercicio de Derechos de Datos / LGPD'
                  )
                }
              >
                {OFFICIAL_EMAILS.legal}
              </Text>
              . En Argentina, la AGENCIA DE ACCESO A LA INFORMACIÓN PÚBLICA es el
              Órgano de Control de la Ley N.º 25.326; en Brasil, la ANPD
              (Autoridade Nacional de Proteção de Dados) fiscaliza el
              cumplimiento de la LGPD.
            </Text>
            <View
              style={[
                styles.highlightDeleteBox,
                {
                  backgroundColor: colors.primarySoft,
                  borderColor: colors.primary,
                },
              ]}
            >
              <Text
                style={[
                  styles.highlightDeleteTitle,
                  { color: colors.primary },
                ]}
              >
                Eliminación Inmediata de Cuenta y Datos (Requisito Google Play &
                Apple App Store)
              </Text>
              <Text
                style={[
                  styles.highlightDeleteText,
                  { color: colors.textPrimary },
                ]}
              >
                Cualquier usuario puede eliminar su cuenta y sus datos personales
                asociados directamente desde la app ingresando a{' '}
                <Text style={styles.bold}>
                  Perfil → Configuración &amp; Cuenta → Eliminar Cuenta
                </Text>
                , o desde el portal público web:{'\n'}
                <Text
                  style={{ color: colors.primary, fontWeight: 'bold' }}
                  onPress={() => openExternalUrl(LEGAL_URLS.deleteAccount)}
                >
                  {LEGAL_URLS.deleteAccount}
                </Text>
                . Al confirmar la acción, se elimina de forma irreversible la
                credencial en Firebase Authentication y los datos personales
                asociados.
              </Text>
            </View>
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
              onPress={() => openExternalUrl(LEGAL_URLS.terms)}
            >
              <MaterialIcons
                name="gavel"
                size={18}
                color={colors.primary}
                style={{ marginRight: 6 }}
              />
              <Text style={[styles.footerBtnText, { color: colors.primary }]}>
                Ver Términos y Condiciones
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
  highlightDeleteBox: {
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    marginTop: 6,
  },
  highlightDeleteTitle: {
    fontSize: 13.5,
    fontWeight: 'bold',
    marginBottom: 6,
  },
  highlightDeleteText: {
    fontSize: 13,
    lineHeight: 19,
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
