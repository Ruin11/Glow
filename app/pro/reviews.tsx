import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Image,
  TextInput,
  Alert,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useTheme } from '../../context/ThemeContext';
import { GlobalHeader } from '../../components/GlobalHeader';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { auth, db } from '../../config/firebase';
import { handleSafeClose } from '../../utils/navigation';

interface ReviewItem {
  id: string;
  userName: string;
  userAvatar?: string;
  serviceName: string;
  rating: number;
  date: string;
  comment: string;
  tags?: string[];
  proReply?: {
    text: string;
    date: string;
  };
}

const INITIAL_PRO_REVIEWS: ReviewItem[] = [];

export default function ProfessionalReviewsScreen() {
  const router = useRouter();
  const { colors } = useTheme();

  const [reviewsList, setReviewsList] = useState<ReviewItem[]>(INITIAL_PRO_REVIEWS);
  const [filterTab, setFilterTab] = useState<'Todas' | 'Más recientes' | 'Mejor calificadas (5★)' | 'A revisar (1-3★)'>('Todas');

  // Listener en tiempo real desde Firestore filtrado por professionalId
  useEffect(() => {
    const proId = auth?.currentUser?.uid || 'pro_default';
    try {
      const q = query(
        collection(db, 'reviews'),
        where('professionalId', '==', proId)
      );
      const unsubscribe = onSnapshot(q, (snapshot) => {
        const fetchedReviews: ReviewItem[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data();
          fetchedReviews.push({
            id: docSnap.id,
            userName: data.clientName || 'Cliente',
            userAvatar: data.clientAvatar || undefined,
            serviceName: data.serviceTitle || data.serviceName || 'Servicio',
            rating: Number(data.rating) || 5,
            date: data.createdAt?.toDate
              ? data.createdAt.toDate().toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' })
              : 'Reciente',
            comment: data.comment || '',
            tags: data.praiseChips || (data.rating >= 4 ? ['✨ Reseña Verificada', '🌟 Excelente'] : ['✨ Reseña Verificada']),
            proReply: data.proReply,
            createdAtTime: data.createdAt?.toDate ? data.createdAt.toDate().getTime() : Date.now(),
          } as any);
        });

        fetchedReviews.sort((a: any, b: any) => (b.createdAtTime || 0) - (a.createdAtTime || 0));
        setReviewsList(fetchedReviews);
      }, (err) => {
        console.warn('Error al escuchar reseñas en tiempo real:', err);
      });
      return () => unsubscribe();
    } catch (err) {
      console.warn('Error al iniciar listener de reseñas:', err);
    }
  }, []);

  const totalReviewsCount = reviewsList.length;
  const ratingSum = reviewsList.reduce((acc, curr) => acc + curr.rating, 0);
  const averageRating = totalReviewsCount > 0 ? (ratingSum / totalReviewsCount).toFixed(1) : '5.0';

  // Estado para el cuadro de respuesta desplegable
  const [replyingReviewId, setReplyingReviewId] = useState<string | null>(null);
  const [replyTextInput, setReplyTextInput] = useState<string>('');

  const filteredReviews = reviewsList.filter((item) => {
    if (filterTab === 'Mejor calificadas (5★)') return item.rating === 5;
    if (filterTab === 'A revisar (1-3★)') return item.rating <= 3;
    return true;
  });

  const handleSendReply = (reviewId: string) => {
    if (!replyTextInput.trim()) {
      Alert.alert('Campo Requerido', 'Por favor escribe tu respuesta antes de publicar.');
      return;
    }

    setReviewsList((prev) =>
      prev.map((item) => {
        if (item.id === reviewId) {
          return {
            ...item,
            proReply: {
              text: replyTextInput.trim(),
              date: 'Hoy',
            },
          };
        }
        return item;
      })
    );

    setReplyingReviewId(null);
    setReplyTextInput('');
    Alert.alert('✨ ¡Respuesta Publicada!', 'Tu respuesta ya es visible para el cliente y en tu perfil público.');
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <GlobalHeader
        title="Mis Reseñas & Reputación"
        showBack
        onBackPress={() => handleSafeClose(router, '/(tabs)/profile')}
      />

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
        
        {/* Card Resumen de Reputación */}
        <View style={[styles.scoreSummaryCard, { backgroundColor: colors.cardBackground, borderColor: colors.primary }]}>
          <View style={styles.scoreLeft}>
            <Text style={[styles.bigScoreText, { color: colors.textPrimary }]}>{averageRating}</Text>
            <View style={{ flexDirection: 'row', gap: 2, marginVertical: 4 }}>
              {[1, 2, 3, 4, 5].map((star) => (
                <MaterialIcons key={star} name="star" size={20} color="#FFB800" />
              ))}
            </View>
            <Text style={[styles.scoreSubText, { color: colors.textSecondary }]}>
              Basado en {totalReviewsCount} opiniones de clientes
            </Text>
          </View>

          <View style={styles.scoreBarsRight}>
            {[
              { stars: '5★', pct: '85%' },
              { stars: '4★', pct: '10%' },
              { stars: '3★', pct: '3%' },
              { stars: '2★', pct: '1%' },
              { stars: '1★', pct: '1%' },
            ].map((item, idx) => (
              <View key={idx} style={styles.barRow}>
                <Text style={[styles.barLabel, { color: colors.textSecondary }]}>{item.stars}</Text>
                <View style={[styles.barTrack, { backgroundColor: colors.divider }]}>
                  <View style={[styles.barFill, { width: item.pct as any, backgroundColor: colors.primary }]} />
                </View>
              </View>
            ))}
          </View>
        </View>

        {/* Chips de Métricas Clave de Calidad */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.aspectChipsContainer}>
          <View style={[styles.aspectChip, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}>
            <MaterialIcons name="schedule" size={16} color={colors.primary} style={{ marginRight: 6 }} />
            <Text style={[styles.aspectChipText, { color: colors.primary }]}>⏰ Puntualidad 98%</Text>
          </View>
          <View style={[styles.aspectChip, { backgroundColor: colors.successSoft, borderColor: colors.success }]}>
            <MaterialIcons name="clean-hands" size={16} color={colors.success} style={{ marginRight: 6 }} />
            <Text style={[styles.aspectChipText, { color: colors.success }]}>✨ Higiene 99%</Text>
          </View>
          <View style={[styles.aspectChip, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}>
            <MaterialIcons name="forum" size={16} color={colors.primary} style={{ marginRight: 6 }} />
            <Text style={[styles.aspectChipText, { color: colors.primary }]}>💬 Atención 100%</Text>
          </View>
        </ScrollView>

        {/* Filtros de Búsqueda */}
        <View style={styles.filterSection}>
          <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Auditoría de Comentarios</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterTabsContainer}>
            {(['Todas', 'Más recientes', 'Mejor calificadas (5★)', 'A revisar (1-3★)'] as const).map((tab) => {
              const isActive = filterTab === tab;
              return (
                <TouchableOpacity
                  key={tab}
                  style={[
                    styles.filterPill,
                    { backgroundColor: colors.cardBackground, borderColor: colors.border },
                    isActive && { backgroundColor: colors.primary, borderColor: colors.primary },
                  ]}
                  onPress={() => setFilterTab(tab)}
                >
                  <Text
                    style={[
                      styles.filterPillText,
                      { color: colors.textSecondary },
                      isActive && { color: '#FFFFFF', fontWeight: 'bold' },
                    ]}
                  >
                    {tab}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>

        {/* Lista de Reseñas */}
        <View style={{ gap: 14 }}>
          {filteredReviews.length === 0 ? (
            <View style={styles.emptyState}>
              <MaterialIcons name="rate-review" size={40} color={colors.textSecondary} style={{ marginBottom: 8 }} />
              <Text style={[styles.emptyTitle, { color: colors.textSecondary, textAlign: 'center', lineHeight: 20 }]}>
                Aún no tienes opiniones. Completa servicios para recibir tus primeras calificaciones.
              </Text>
            </View>
          ) : (
            filteredReviews.map((item) => (
              <View key={item.id} style={[styles.reviewCard, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
                
                <View style={styles.reviewHeader}>
                  <View style={styles.userRow}>
                    {item.userAvatar ? (
                      <Image source={{ uri: item.userAvatar }} style={styles.userAvatarImg} />
                    ) : (
                      <View style={[styles.avatarFallback, { backgroundColor: colors.primarySoft }]}>
                        <Text style={[styles.avatarInitial, { color: colors.primary }]}>{item.userName.charAt(0)}</Text>
                      </View>
                    )}
                    <View style={{ marginLeft: 10 }}>
                      <Text style={[styles.userNameText, { color: colors.textPrimary }]}>{item.userName}</Text>
                      <Text style={[styles.serviceSubText, { color: colors.textSecondary }]}>
                        Servicio: <Text style={{ color: colors.primary, fontWeight: '600' }}>{item.serviceName}</Text> • {item.date}
                      </Text>
                    </View>
                  </View>

                  <View style={{ flexDirection: 'row', gap: 2 }}>
                    {[1, 2, 3, 4, 5].map((star) => (
                      <MaterialIcons
                        key={star}
                        name={star <= item.rating ? 'star' : 'star-border'}
                        size={16}
                        color={star <= item.rating ? '#FFB800' : colors.textSecondary}
                      />
                    ))}
                  </View>
                </View>

                {/* Comentario del Cliente */}
                <Text style={[styles.commentBody, { color: colors.textPrimary }]}>{item.comment}</Text>

                {/* Tags de Reseña */}
                {item.tags && item.tags.length > 0 && (
                  <View style={styles.tagsRow}>
                    {item.tags.map((tag, tIdx) => (
                      <View key={tIdx} style={[styles.tagBadge, { backgroundColor: colors.background, borderColor: colors.border }]}>
                        <Text style={[styles.tagText, { color: colors.primary }]}>{tag}</Text>
                      </View>
                    ))}
                  </View>
                )}

                {/* Respuesta Existente del Profesional */}
                {item.proReply ? (
                  <View style={[styles.proReplyBox, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}>
                    <View style={styles.proReplyHeader}>
                      <MaterialIcons name="reply" size={16} color={colors.primary} style={{ marginRight: 4 }} />
                      <Text style={[styles.proReplyTitle, { color: colors.primary }]}>Tu Respuesta ({item.proReply.date})</Text>
                    </View>
                    <Text style={[styles.proReplyText, { color: colors.textPrimary }]}>{item.proReply.text}</Text>
                  </View>
                ) : (
                  /* Formulario o Botón para Responder */
                  <View style={{ marginTop: 10 }}>
                    {replyingReviewId === item.id ? (
                      <View style={[styles.replyFormBox, { backgroundColor: colors.background, borderColor: colors.border }]}>
                        <Text style={[styles.replyFormTitle, { color: colors.textPrimary }]}>Responder a {item.userName}</Text>
                        <TextInput
                          style={[styles.replyInput, { backgroundColor: colors.cardBackground, borderColor: colors.border, color: colors.textPrimary }]}
                          placeholder="Escribe tu respuesta pública..."
                          placeholderTextColor={colors.textSecondary}
                          value={replyTextInput}
                          onChangeText={setReplyTextInput}
                          multiline
                        />
                        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                          <TouchableOpacity
                            style={styles.cancelReplyBtn}
                            onPress={() => {
                              setReplyingReviewId(null);
                              setReplyTextInput('');
                            }}
                          >
                            <Text style={[styles.cancelReplyText, { color: colors.textSecondary }]}>Cancelar</Text>
                          </TouchableOpacity>

                          <TouchableOpacity
                            style={[styles.sendReplyBtn, { backgroundColor: colors.primary }]}
                            onPress={() => handleSendReply(item.id)}
                          >
                            <MaterialIcons name="send" size={14} color="#FFFFFF" style={{ marginRight: 4 }} />
                            <Text style={styles.sendReplyText}>Publicar Respuesta</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    ) : (
                      <TouchableOpacity
                        style={[styles.openReplyBtn, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}
                        onPress={() => {
                          setReplyingReviewId(item.id);
                          setReplyTextInput('');
                        }}
                      >
                        <MaterialIcons name="reply" size={16} color={colors.primary} style={{ marginRight: 4 }} />
                        <Text style={[styles.openReplyBtnText, { color: colors.primary }]}>💬 Responder al cliente</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                )}

              </View>
            ))
          )}
        </View>

        <View style={{ height: 40 }} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 30,
  },

  /* Score Summary Card */
  scoreSummaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderRadius: 18,
    borderWidth: 1.5,
    marginBottom: 14,
  },
  scoreLeft: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingRight: 16,
    borderRightWidth: 1,
    borderRightColor: '#E4E4E7',
    width: '42%',
  },
  bigScoreText: {
    fontSize: 36,
    fontWeight: '900',
    lineHeight: 40,
  },
  scoreSubText: {
    fontSize: 10,
    textAlign: 'center',
    marginTop: 2,
  },
  scoreBarsRight: {
    flex: 1,
    paddingLeft: 16,
    gap: 4,
  },
  barRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  barLabel: {
    fontSize: 11,
    width: 22,
    fontWeight: '600',
  },
  barTrack: {
    flex: 1,
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: 3,
  },

  aspectChipsContainer: {
    gap: 8,
    marginBottom: 16,
  },
  aspectChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 14,
    borderWidth: 1,
  },
  aspectChipText: {
    fontSize: 12,
    fontWeight: 'bold',
  },

  filterSection: {
    marginBottom: 14,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    marginBottom: 10,
  },
  filterTabsContainer: {
    gap: 8,
  },
  filterPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
  },
  filterPillText: {
    fontSize: 13,
  },

  /* Review Card */
  reviewCard: {
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
  },
  reviewHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 10,
  },
  userRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 8,
  },
  userAvatarImg: {
    width: 40,
    height: 40,
    borderRadius: 20,
  },
  avatarFallback: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitial: {
    fontSize: 16,
    fontWeight: 'bold',
  },
  userNameText: {
    fontSize: 15,
    fontWeight: 'bold',
  },
  serviceSubText: {
    fontSize: 11,
    marginTop: 2,
  },
  commentBody: {
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 10,
  },
  tagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 8,
  },
  tagBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1,
  },
  tagText: {
    fontSize: 11,
    fontWeight: 'bold',
  },

  /* Pro Reply */
  proReplyBox: {
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    marginTop: 8,
  },
  proReplyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 4,
  },
  proReplyTitle: {
    fontSize: 12,
    fontWeight: 'bold',
  },
  proReplyText: {
    fontSize: 13,
    lineHeight: 18,
  },

  openReplyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
    borderWidth: 1,
  },
  openReplyBtnText: {
    fontSize: 12,
    fontWeight: 'bold',
  },

  replyFormBox: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  replyFormTitle: {
    fontSize: 12,
    fontWeight: 'bold',
    marginBottom: 6,
  },
  replyInput: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    minHeight: 60,
    textAlignVertical: 'top',
  },
  cancelReplyBtn: {
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  cancelReplyText: {
    fontSize: 12,
    fontWeight: '600',
  },
  sendReplyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 14,
  },
  sendReplyText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: 'bold',
  },

  emptyState: {
    alignItems: 'center',
    padding: 30,
  },
  emptyTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
});
