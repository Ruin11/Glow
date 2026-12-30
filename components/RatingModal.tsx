import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  TextInput,
  Image,
  ScrollView,
  Alert,
  ActivityIndicator,
  Platform,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import { Booking, RatingReviewData } from '../context/BookingContext';
import { pickReviewImageAsync } from '../services/reviewService';
import { resolveSellerDisplayName } from '../utils/bookingUtils';

interface RatingModalProps {
  visible: boolean;
  booking: Booking | null;
  onClose: () => void;
  onSubmit: (reviewData: RatingReviewData) => Promise<void> | void;
  isSubmitting?: boolean;
}

const PRAISE_CHIPS_OPTIONS = [
  '⏰ Puntual',
  '💬 Excelente atención',
  '✨ Impecable',
  '🧼 Espacio limpio',
  '💅 Trabajo prolijo',
  '☕ Gran hospitalidad',
];

const RATING_LABELS: Record<number, string> = {
  1: 'Pobre 😞',
  2: 'Regular 😐',
  3: 'Bueno 🙂',
  4: 'Muy Bueno 😊',
  5: '¡Excelente! 🌟',
};

export const RatingModal: React.FC<RatingModalProps> = ({
  visible,
  booking,
  onClose,
  onSubmit,
  isSubmitting = false,
}) => {
  const { colors } = useTheme();
  const [rating, setRating] = useState<number>(5);
  const [comment, setComment] = useState<string>('');
  const [selectedChips, setSelectedChips] = useState<string[]>([]);
  const [selectedPhotoUri, setSelectedPhotoUri] = useState<string | null>(null);
  const [isSubmittingInternal, setIsSubmittingInternal] = useState(false);
  const isSubmittingRef = useRef(false);

  useEffect(() => {
    if (visible) {
      setRating(5);
      setComment('');
      setSelectedChips(['⏰ Puntual', '✨ Impecable']);
      setSelectedPhotoUri(null);
      setIsSubmittingInternal(false);
      isSubmittingRef.current = false;
    }
  }, [visible]);

  if (!booking) return null;

  const handlePickPhoto = async () => {
    const uri = await pickReviewImageAsync();
    if (uri) {
      setSelectedPhotoUri(uri);
    }
  };

  const toggleChip = (chip: string) => {
    if (selectedChips.includes(chip)) {
      setSelectedChips((prev) => prev.filter((c) => c !== chip));
    } else {
      setSelectedChips((prev) => [...prev, chip]);
    }
  };

  const handleSend = async () => {
    if (isSubmittingRef.current || isSubmitting || isSubmittingInternal) {
      return;
    }
    if (rating === 0) {
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.alert('Por favor seleccioná al menos una estrella.');
      } else {
        Alert.alert('Calificación requerida', 'Por favor seleccioná al menos una estrella.');
      }
      return;
    }
    const reviewData: RatingReviewData = {
      rating: Number(rating),
      comment: comment.trim(),
      praiseChips: selectedChips,
      photoUrl: selectedPhotoUri,
      createdAt: new Date().toISOString(),
    };

    try {
      isSubmittingRef.current = true;
      setIsSubmittingInternal(true);
      await onSubmit(reviewData);
      setComment('');
      setSelectedPhotoUri(null);
      setRating(5);
    } catch (error: any) {
      console.error(error);
      const errMsg = error?.message || 'No se pudo completar la operación.';
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.alert(errMsg);
      } else {
        Alert.alert('Error', errMsg);
      }
    } finally {
      isSubmittingRef.current = false;
      setIsSubmittingInternal(false);
    }
  };

  const activeSubmitting = isSubmitting || isSubmittingInternal;

  return (
    <Modal
      visible={visible}
      transparent={true}
      animationType="slide"
      onRequestClose={() => {
        if (!activeSubmitting) onClose();
      }}
    >
      <View style={[styles.overlay, { backgroundColor: colors.overlay }]}>
        <View style={[styles.container, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollBody}>
            
            {/* Header Imagen / Avatar Profesional Estilo Uber */}
            <View style={styles.headerAvatarSection}>
              <View style={[styles.avatarBorder, { borderColor: colors.primary }]}>
                <Image
                  source={{
                    uri: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?q=80&w=200&auto=format&fit=crop',
                  }}
                  style={styles.avatarImage}
                />
              </View>
              <Text style={[styles.proName, { color: colors.textPrimary }]}>
                {resolveSellerDisplayName(booking as any, undefined, 'Profesional')}
              </Text>
              <Text style={[styles.serviceSub, { color: colors.textSecondary }]}>
                {booking.salonName ? `${booking.salonName} • ` : ''}
                <Text style={{ color: colors.primary, fontWeight: 'bold' }}>{booking.serviceName}</Text>
              </Text>
            </View>

            {/* Title & Star Picker */}
            <View style={styles.ratingSection}>
              <Text style={[styles.promptTitle, { color: colors.textPrimary }]}>
                ¿Cómo estuvo tu turno?
              </Text>

              <View style={styles.starRow}>
                {[1, 2, 3, 4, 5].map((star) => (
                  <TouchableOpacity
                    key={star}
                    onPress={() => setRating(star)}
                    activeOpacity={0.7}
                    style={styles.starTouch}
                  >
                    <MaterialIcons
                      name="star"
                      size={40}
                      color={star <= rating ? '#FFB800' : colors.border}
                    />
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={[styles.ratingLabelText, { color: colors.primary }]}>
                {RATING_LABELS[rating] || ''}
              </Text>
            </View>

            {/* Elogios Rápidos (Chips para 4-5 estrellas) */}
            {rating >= 4 && (
              <View style={styles.praiseSection}>
                <Text style={[styles.sectionSubtitle, { color: colors.textSecondary }]}>
                  Elogios Rápidos (Opcional)
                </Text>
                <View style={styles.chipsWrap}>
                  {PRAISE_CHIPS_OPTIONS.map((chip) => {
                    const isSelected = selectedChips.includes(chip);
                    return (
                      <TouchableOpacity
                        key={chip}
                        style={[
                          styles.chipPill,
                          { backgroundColor: colors.background, borderColor: colors.border },
                          isSelected && { backgroundColor: colors.primary, borderColor: colors.primary },
                        ]}
                        onPress={() => toggleChip(chip)}
                        activeOpacity={0.8}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            { color: colors.textPrimary },
                            isSelected && { color: '#FFFFFF', fontWeight: 'bold' },
                          ]}
                        >
                          {chip}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            )}

            {/* Input de Comentarios */}
            <View style={styles.inputSection}>
              <Text style={[styles.sectionSubtitle, { color: colors.textSecondary }]}>
                Reseña Detallada
              </Text>
              <TextInput
                style={[
                  styles.textInput,
                  {
                    backgroundColor: colors.background,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                  },
                ]}
                placeholder="Contanos tu experiencia..."
                placeholderTextColor={colors.textSecondary}
                value={comment}
                onChangeText={setComment}
                multiline
                numberOfLines={3}
              />

              {/* Botón Opcional: 📷 Agregar foto del trabajo / producto */}
              <View style={{ marginTop: 12 }}>
                <TouchableOpacity
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: colors.primarySoft,
                    borderColor: colors.primary,
                    borderWidth: 1,
                    borderRadius: 12,
                    paddingVertical: 10,
                    paddingHorizontal: 14,
                  }}
                  onPress={handlePickPhoto}
                  activeOpacity={0.85}
                >
                  <Text
                    style={{
                      color: colors.primary,
                      fontWeight: 'bold',
                      fontSize: 13,
                    }}
                  >
                    {selectedPhotoUri
                      ? '📷 Cambiar foto del trabajo / producto'
                      : '📷 Agregar foto del trabajo / producto'}
                  </Text>
                </TouchableOpacity>

                {selectedPhotoUri && (
                  <View
                    style={{
                      marginTop: 10,
                      flexDirection: 'row',
                      alignItems: 'center',
                      backgroundColor: colors.background,
                      borderColor: colors.border,
                      borderWidth: 1,
                      borderRadius: 12,
                      padding: 8,
                      gap: 10,
                    }}
                  >
                    <Image
                      source={{ uri: selectedPhotoUri }}
                      style={{
                        width: 60,
                        height: 60,
                        borderRadius: 10,
                      }}
                    />
                    <View style={{ flex: 1 }}>
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: 'bold',
                          color: colors.textPrimary,
                        }}
                      >
                        Foto adjunta lista para subir ✓
                      </Text>
                      <Text
                        style={{
                          fontSize: 11,
                          color: colors.textSecondary,
                          marginTop: 2,
                        }}
                      >
                        Se mostrará junto a tu reseña verificada.
                      </Text>
                    </View>
                    <TouchableOpacity
                      onPress={() => setSelectedPhotoUri(null)}
                      style={{ padding: 6 }}
                    >
                      <MaterialIcons
                        name="delete-outline"
                        size={20}
                        color="#EF4444"
                      />
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            </View>

            {/* Botones de Acción */}
            <View style={styles.actionSection}>
              <TouchableOpacity
                style={[
                  styles.submitButton,
                  { backgroundColor: colors.primary },
                  activeSubmitting && { opacity: 0.6 },
                ]}
                onPress={handleSend}
                disabled={activeSubmitting}
                activeOpacity={0.85}
              >
                {activeSubmitting ? (
                  <>
                    <ActivityIndicator color="#FFFFFF" size="small" style={{ marginRight: 8 }} />
                    <Text style={styles.submitButtonText}>Publicando...</Text>
                  </>
                ) : (
                  <>
                    <MaterialIcons name="send" size={18} color="#FFFFFF" style={{ marginRight: 6 }} />
                    <Text style={styles.submitButtonText}>Publicar comentario</Text>
                  </>
                )}
              </TouchableOpacity>

              <TouchableOpacity style={styles.skipButton} onPress={onClose} disabled={activeSubmitting} activeOpacity={0.7}>
                <Text style={[styles.skipButtonText, { color: colors.textSecondary }]}>
                  Más tarde
                </Text>
              </TouchableOpacity>
            </View>

          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

export const ReviewModal = RatingModal;

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  container: {
    width: '100%',
    maxHeight: '90%',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingTop: 20,
    paddingHorizontal: 20,
    borderWidth: 1,
  },
  scrollBody: {
    paddingBottom: 30,
  },
  headerAvatarSection: {
    alignItems: 'center',
    marginBottom: 16,
  },
  avatarBorder: {
    width: 74,
    height: 74,
    borderRadius: 37,
    borderWidth: 2.5,
    padding: 2,
    marginBottom: 8,
  },
  avatarImage: {
    width: '100%',
    height: '100%',
    borderRadius: 35,
  },
  proName: {
    fontSize: 18,
    fontWeight: 'bold',
    marginBottom: 2,
  },
  serviceSub: {
    fontSize: 13,
  },
  ratingSection: {
    alignItems: 'center',
    marginBottom: 20,
  },
  promptTitle: {
    fontSize: 16,
    fontWeight: '600',
    marginBottom: 12,
  },
  starRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 6,
  },
  starTouch: {
    padding: 2,
  },
  ratingLabelText: {
    fontSize: 14,
    fontWeight: 'bold',
    height: 20,
  },
  praiseSection: {
    marginBottom: 16,
  },
  sectionSubtitle: {
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 10,
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chipPill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 18,
    borderWidth: 1,
  },
  chipText: {
    fontSize: 12,
  },
  inputSection: {
    marginBottom: 20,
  },
  textInput: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    height: 85,
    textAlignVertical: 'top',
    fontSize: 14,
  },
  actionSection: {
    gap: 10,
  },
  submitButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 25,
  },
  submitButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: 'bold',
  },
  skipButton: {
    alignItems: 'center',
    paddingVertical: 10,
  },
  skipButtonText: {
    fontSize: 14,
    fontWeight: '600',
  },
});
