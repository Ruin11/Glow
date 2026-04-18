import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, Alert } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useRole } from '../context/RoleContext';

export default function MembershipScreen() {
  const router = useRouter();
  const { isPro, setIsPro } = useRole();

  const handleSubscribe = () => {
    if (isPro) {
      Alert.alert('Ya eres GlowPro', 'Actualmente disfrutas de los beneficios VIP.');
      return;
    }
    
    Alert.alert(
      '🌟 ¡Bienvenida a GlowPro!',
      'Tu suscripción (MOCK) ha sido procesada. Ya tienes el beneficio de 0% comisión y la Insignia de Diamante.',
      [
        { text: 'Ir a mi Panel', onPress: () => {
           setIsPro(true);
           router.back();
        }}
      ]
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.backButton} onPress={() => router.back()}>
          <MaterialIcons name="close" size={24} color="#fff" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Glow Membership</Text>
        <View style={{ width: 24 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.mainTitle}>Lleva tu negocio al siguiente nivel</Text>
        <Text style={styles.subTitle}>
          Pasa de pagar comisiones por servicio a un modelo fijo mensual con beneficios exclusivos.
        </Text>

        {/* Standard Card */}
        <View style={styles.cardStandard}>
          <Text style={styles.cardTitleStandard}>Plan Standard</Text>
          <Text style={styles.priceStandard}>$0 <Text style={styles.priceSub}>/mes</Text></Text>
          <Text style={styles.cardDesc}>Ideal para empezar sin costos fijos.</Text>
          
          <View style={styles.featureRow}>
            <MaterialIcons name="check" size={20} color="#888" />
            <Text style={styles.featureTextStandard}>Perfil en el Feed Principal</Text>
          </View>
          <View style={styles.featureRow}>
            <MaterialIcons name="check" size={20} color="#888" />
            <Text style={styles.featureTextStandard}>Gestión de Turnos Básico</Text>
          </View>
          <View style={styles.featureRow}>
            <MaterialIcons name="close" size={20} color="#ff4757" />
            <Text style={styles.featureTextStandard}>15% Comisión por turno</Text>
          </View>

          {!isPro ? (
            <View style={styles.currentBadge}><Text style={styles.currentBadgeText}>TU PLAN ACTUAL</Text></View>
          ) : null}
        </View>

        {/* GlowPro Card */}
        <View style={styles.cardPro}>
           <View style={styles.proBadge}><Text style={styles.proBadgeText}>RECOMENDADO</Text></View>
           
           <View style={styles.proTitleRow}>
             <MaterialIcons name="diamond" size={24} color="#C084FC" />
             <Text style={styles.cardTitlePro}>GlowPro</Text>
           </View>
           
           <Text style={styles.pricePro}>$15.000 <Text style={styles.priceSubPro}>/mes</Text></Text>
           <Text style={styles.cardDescPro}>Para profesionales establecidas que quieren maximizar ganancias.</Text>

           <View style={styles.featureRow}>
            <MaterialIcons name="check-circle" size={20} color="#C084FC" />
            <Text style={styles.featureTextPro}>0% Comisiones por Turno</Text>
          </View>
          <View style={styles.featureRow}>
            <MaterialIcons name="check-circle" size={20} color="#C084FC" />
            <Text style={styles.featureTextPro}>Insignia Diamante en tu Perfil</Text>
          </View>
          <View style={styles.featureRow}>
            <MaterialIcons name="check-circle" size={20} color="#C084FC" />
            <Text style={styles.featureTextPro}>Posicionamiento VIP en Búsquedas</Text>
          </View>
          
          <TouchableOpacity style={styles.proButton} onPress={handleSubscribe} disabled={isPro}>
             <Text style={styles.proButtonText}>{isPro ? 'Plan Activo' : 'Hacerse Pro'}</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  header: { 
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', 
    paddingHorizontal: 20, paddingTop: 60, paddingBottom: 20, backgroundColor: '#000', 
  },
  backButton: { padding: 4 },
  headerTitle: { color: '#fff', fontSize: 18, fontWeight: 'bold' },
  content: { padding: 24, paddingBottom: 60 },
  mainTitle: { color: '#fff', fontSize: 28, fontWeight: 'bold', marginBottom: 12 },
  subTitle: { color: '#aaa', fontSize: 16, lineHeight: 24, marginBottom: 32 },

  cardStandard: {
    backgroundColor: '#111',
    borderRadius: 16,
    padding: 24,
    borderWidth: 1,
    borderColor: '#333',
    marginBottom: 24,
  },
  cardTitleStandard: { color: '#fff', fontSize: 20, fontWeight: 'bold', marginBottom: 8 },
  priceStandard: { color: '#fff', fontSize: 32, fontWeight: 'bold', marginBottom: 8 },
  priceSub: { color: '#888', fontSize: 16, fontWeight: 'normal' },
  cardDesc: { color: '#aaa', fontSize: 14, marginBottom: 24 },
  featureRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 16 },
  featureTextStandard: { color: '#ccc', fontSize: 15, marginLeft: 12 },
  currentBadge: { marginTop: 16, alignSelf: 'flex-start', backgroundColor: '#333', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16 },
  currentBadgeText: { color: '#fff', fontSize: 12, fontWeight: 'bold' },

  cardPro: {
    backgroundColor: 'rgba(192, 132, 252, 0.05)',
    borderRadius: 16,
    padding: 24,
    borderWidth: 2,
    borderColor: '#C084FC',
    position: 'relative',
    overflow: 'hidden'
  },
  proBadge: { position: 'absolute', top: 0, right: 0, backgroundColor: '#C084FC', paddingHorizontal: 16, paddingVertical: 6, borderBottomLeftRadius: 16 },
  proBadgeText: { color: '#000', fontSize: 12, fontWeight: 'bold' },
  proTitleRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  cardTitlePro: { color: '#C084FC', fontSize: 24, fontWeight: 'bold', marginLeft: 8 },
  pricePro: { color: '#fff', fontSize: 36, fontWeight: 'bold', marginBottom: 8 },
  priceSubPro: { color: '#aaa', fontSize: 16, fontWeight: 'normal' },
  cardDescPro: { color: '#fff', fontSize: 14, marginBottom: 24, opacity: 0.9 },
  featureTextPro: { color: '#fff', fontSize: 15, marginLeft: 12, fontWeight: '500' },
  
  proButton: {
    backgroundColor: '#C084FC',
    borderRadius: 12,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: 24,
  },
  proButtonText: { color: '#000', fontSize: 16, fontWeight: 'bold' },
});
