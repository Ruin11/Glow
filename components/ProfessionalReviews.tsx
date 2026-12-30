import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
  Image,
  TouchableOpacity,
  Modal,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { collection, query, where, orderBy, onSnapshot } from 'firebase/firestore';
import { db, auth } from '../config/firebase';
import { useTheme } from '../context/ThemeContext';
import { formatPublicUserName, cleanServiceTitle } from '../utils/privacy';

export interface ReviewItem {
  id: string;
  bookingId?: string;
  serviceId?: string | null;
  professionalId?: string;
  clientId?: string;
  clientName?: string;
  rating: number;
  comment?: string;
  serviceTitle?: string;
  praiseChips?: string[];
  photoUrl?: string | null;
  createdAt?: any;
  proReply?: {
    text: string;
    date: string;
  };
}

export interface ProfessionalReviewsProps {
  proId?: string;
  showHeader?: boolean;
}

export const ProfessionalReviews: React.FC<ProfessionalReviewsProps> = ({
  proId,
  showHeader = true,
}) => {
  const { colors } = useTheme();
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [averageRating, setAverageRating] = useState<string>('0.0');
  const [totalReviews, setTotalReviews] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [expandedPhotoUrl, setExpandedPhotoUrl] = useState<string | null>(null);

  useEffect(() => {
    const targetProId = proId || auth.currentUser?.uid;
    if (!targetProId) {
      setLoading(false);
      return;
    }

    setLoading(true);
    let unsubscribe: (() => void) | null = null;

    try {
      const q = query(
        collection(db, 'reviews'),
        where('professionalId', '==', targetProId)
      );

      unsubscribe = onSnapshot(
        q,
        (snapshot) => {
          const fetchedReviews: ReviewItem[] = snapshot.docs.map((docSnap) => {
            const data = docSnap.data();
            return {
              ...data,
              id: docSnap.id,
              clientName: formatPublicUserName(
                data.authorName || data.clientName,
                'Cliente Noon'
              ),
              rating: Number(data.rating) || 5,
              comment: data.comment || '',
              serviceTitle: cleanServiceTitle(
                data.serviceTitle || data.serviceName,
                'Servicio'
              ),
              createdAt: data.createdAt,
              praiseChips: data.praiseChips || [],
              photoUrl: data.photoUrl || data.imageUrl || null,
              proReply: data.proReply,
            };
          });

          // Sort localmente en el cliente para garantizar orden descendente por fecha sin requerir índice compuesto en Firestore
          fetchedReviews.sort((a, b) => {
            const timeA = a.createdAt?.toDate
              ? a.createdAt.toDate().getTime()
              : a.createdAt?.seconds
              ? a.createdAt.seconds * 1000
              : typeof a.createdAt === 'number'
              ? a.createdAt
              : 0;
            const timeB = b.createdAt?.toDate
              ? b.createdAt.toDate().getTime()
              : b.createdAt?.seconds
              ? b.createdAt.seconds * 1000
              : typeof b.createdAt === 'number'
              ? b.createdAt
              : 0;
            return timeB - timeA;
          });

          setReviews(fetchedReviews);
          setTotalReviews(fetchedReviews.length);

          // Calcular promedio de calificación en tiempo real
          if (fetchedReviews.length > 0) {
            const sum = fetchedReviews.reduce(
              (acc, curr) => acc + (Number(curr.rating) || 5),
              0
            );
            setAverageRating((sum / fetchedReviews.length).toFixed(1));
          } else {
            setAverageRating('0.0');
          }

          setLoading(false);
        },
        (error) => {
          console.error('Error al escuchar reseñas:', error);
          setLoading(false);
        }
      );
    } catch (err) {
      console.error('Error al iniciar listener de reseñas:', err);
      setLoading(false);
    }

    return () => {
      if (unsubscribe) {
        unsubscribe();
      }
    };
  }, [proId]);

  const formatDate = (rawDate: any): string => {
    if (!rawDate) return 'Reciente';
    try {
      if (typeof rawDate.toDate === 'function') {
        return rawDate.toDate().toLocaleDateString('es-AR', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        });
      }
      if (rawDate?.seconds) {
        return new Date(rawDate.seconds * 1000).toLocaleDateString('es-AR', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        });
      }
      if (typeof rawDate === 'number' || typeof rawDate === 'string') {
        const d = new Date(rawDate);
        if (!isNaN(d.getTime())) {
          return d.toLocaleDateString('es-AR', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
          });
        }
      }
    } catch (e) {
      console.warn('Error al formatear fecha:', e);
    }
    return 'Reciente';
  };

  const numericAverage = parseFloat(averageRating);

  return (
    <View style={styles.container}>
      {/* Resumen de Calificaciones */}
      {showHeader && (
        <View
          style={[
            styles.summaryCard,
            { backgroundColor: colors.cardBackground, borderColor: colors.border },
          ]}
        >
          <View style={styles.summaryLeft}>
            <Text style={[styles.bigScoreText, { color: colors.textPrimary }]}>
              {reviews.length > 0 ? averageRating : '—'}
            </Text>
            <View style={styles.starsRow}>
              {[1, 2, 3, 4, 5].map((star) => (
                <MaterialIcons
                  key={star}
                  name={
                    reviews.length > 0 && star <= Math.round(numericAverage)
                      ? 'star'
                      : 'star-border'
                  }
                  size={20}
                  color={
                    reviews.length > 0 && star <= Math.round(numericAverage)
                      ? '#FFB800'
                      : colors.textSecondary
                  }
                />
              ))}
            </View>
            <Text style={[styles.summarySubText, { color: colors.textSecondary }]}>
              {reviews.length > 0
                ? `★ ${averageRating} (${totalReviews} ${
                    totalReviews === 1 ? 'reseña' : 'reseñas'
                  })`
                : '(0 reseñas)'}
            </Text>
          </View>

          <View style={styles.summaryRight}>
            <Text style={[styles.summaryTitle, { color: colors.textPrimary }]}>
              Opiniones / Reseñas
            </Text>
            <Text style={[styles.summaryDesc, { color: colors.textSecondary }]}>
              Calificaciones verificadas en tiempo real directamente desde Firestore.
            </Text>
          </View>
        </View>
      )}

      {/* Indicador de Carga */}
      {loading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="small" color={colors.primary} />
          <Text style={[styles.loadingText, { color: colors.textSecondary }]}>
            Cargando opiniones en tiempo real...
          </Text>
        </View>
      ) : reviews.length === 0 ? (
        /* Estado Vacío */
        <View style={[styles.emptyContainer, { backgroundColor: colors.cardBackground, borderColor: colors.border }]}>
          <MaterialIcons name="rate-review" size={48} color={colors.textSecondary} style={{ marginBottom: 12 }} />
          <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
            Aún no tienes opiniones. Completa servicios para recibir tus primeras calificaciones.
          </Text>
        </View>
      ) : (
        /* Renderizado de las Tarjetas de Opinión */
        <View style={styles.reviewsList}>
          {reviews.map((item) => (
            <View
              key={item.id}
              style={[
                styles.reviewCard,
                { backgroundColor: colors.cardBackground, borderColor: colors.border },
              ]}
            >
              <View style={styles.cardHeader}>
                <View style={styles.userRow}>
                  <View style={[styles.avatarFallback, { backgroundColor: colors.primarySoft }]}>
                    <Text style={[styles.avatarInitial, { color: colors.primary }]}>
                      {(item.clientName || 'C').charAt(0).toUpperCase()}
                    </Text>
                  </View>
                  <View style={{ marginLeft: 10, flex: 1 }}>
                    <Text style={[styles.clientName, { color: colors.textPrimary }]}>
                      {item.clientName || 'Cliente'}
                    </Text>
                    <Text style={[styles.serviceTitle, { color: colors.textSecondary }]}>
                      Servicio: <Text style={{ color: colors.primary, fontWeight: '600' }}>{item.serviceTitle || 'Servicio'}</Text>
                    </Text>
                  </View>
                </View>

                {/* Estrellas Otorgadas */}
                <View style={styles.starsRow}>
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

              {/* Texto del Comentario */}
              {item.comment ? (
                <Text style={[styles.commentText, { color: colors.textPrimary }]}>
                  {item.comment}
                </Text>
              ) : null}

              {/* Miniatura de la Foto Opcional de la Reseña (Tocar para ampliar) */}
              {item.photoUrl ? (
                <TouchableOpacity
                  activeOpacity={0.85}
                  onPress={() => setExpandedPhotoUrl(item.photoUrl || null)}
                  style={{
                    alignSelf: 'flex-start',
                    marginBottom: 10,
                    borderRadius: 10,
                    overflow: 'hidden',
                    borderWidth: 1,
                    borderColor: colors.border,
                  }}
                >
                  <Image
                    source={{ uri: item.photoUrl }}
                    style={{ width: 92, height: 92 }}
                  />
                  <View
                    style={{
                      position: 'absolute',
                      bottom: 4,
                      right: 4,
                      backgroundColor: 'rgba(0,0,0,0.6)',
                      borderRadius: 6,
                      paddingHorizontal: 5,
                      paddingVertical: 2,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 2,
                    }}
                  >
                    <MaterialIcons name="zoom-in" size={12} color="#FFFFFF" />
                    <Text style={{ color: '#FFFFFF', fontSize: 9, fontWeight: 'bold' }}>
                      Ver
                    </Text>
                  </View>
                </TouchableOpacity>
              ) : null}

              {/* Tags / Praise Chips */}
              {item.praiseChips && item.praiseChips.length > 0 && (
                <View style={styles.chipsRow}>
                  {item.praiseChips.map((chip, idx) => (
                    <View key={idx} style={[styles.chipBadge, { backgroundColor: colors.background, borderColor: colors.border }]}>
                      <Text style={[styles.chipText, { color: colors.primary }]}>{chip}</Text>
                    </View>
                  ))}
                </View>
              )}

              {/* Fecha Formateada */}
              <View style={styles.cardFooter}>
                <MaterialIcons name="event" size={14} color={colors.textSecondary} style={{ marginRight: 4 }} />
                <Text style={[styles.dateText, { color: colors.textSecondary }]}>
                  {formatDate(item.createdAt)}
                </Text>
              </View>

              {/* Respuesta del Profesional si existe */}
              {item.proReply && (
                <View style={[styles.proReplyBox, { backgroundColor: colors.primarySoft, borderColor: colors.primary }]}>
                  <View style={styles.proReplyHeader}>
                    <MaterialIcons name="reply" size={14} color={colors.primary} style={{ marginRight: 4 }} />
                    <Text style={[styles.proReplyTitle, { color: colors.primary }]}>Respuesta del Profesional</Text>
                  </View>
                  <Text style={[styles.proReplyText, { color: colors.textPrimary }]}>{item.proReply.text}</Text>
                </View>
              )}
            </View>
          ))}
        </View>
      )}

      {/* Modal para Ver Foto de la Reseña Ampliada */}
      <Modal
        visible={Boolean(expandedPhotoUrl)}
        transparent
        animationType="fade"
        onRequestClose={() => setExpandedPhotoUrl(null)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.88)',
            justifyContent: 'center',
            alignItems: 'center',
            padding: 20,
          }}
        >
          <TouchableOpacity
            style={{
              position: 'absolute',
              top: 48,
              right: 24,
              backgroundColor: 'rgba(255,255,255,0.2)',
              width: 40,
              height: 40,
              borderRadius: 20,
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 10,
            }}
            onPress={() => setExpandedPhotoUrl(null)}
          >
            <MaterialIcons name="close" size={24} color="#FFFFFF" />
          </TouchableOpacity>
          {expandedPhotoUrl ? (
            <Image
              source={{ uri: expandedPhotoUrl }}
              style={{
                width: '100%',
                maxWidth: 460,
                height: 420,
                borderRadius: 16,
                resizeMode: 'contain',
              }}
            />
          ) : null}
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  summaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 16,
  },
  summaryLeft: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingRight: 16,
    borderRightWidth: 1,
    borderRightColor: '#E4E4E7',
    width: '45%',
  },
  bigScoreText: {
    fontSize: 32,
    fontWeight: '900',
    lineHeight: 36,
  },
  starsRow: {
    flexDirection: 'row',
    gap: 2,
    marginVertical: 4,
  },
  summarySubText: {
    fontSize: 11,
    fontWeight: '600',
    textAlign: 'center',
    marginTop: 2,
  },
  summaryRight: {
    flex: 1,
    paddingLeft: 16,
  },
  summaryTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    marginBottom: 4,
  },
  summaryDesc: {
    fontSize: 12,
    lineHeight: 16,
  },
  loadingContainer: {
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingText: {
    marginTop: 8,
    fontSize: 13,
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    borderRadius: 16,
    borderWidth: 1,
  },
  emptyText: {
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
    fontWeight: '500',
  },
  reviewsList: {
    gap: 12,
  },
  reviewCard: {
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
  },
  cardHeader: {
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
  avatarFallback: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitial: {
    fontSize: 16,
    fontWeight: 'bold',
  },
  clientName: {
    fontSize: 15,
    fontWeight: 'bold',
  },
  serviceTitle: {
    fontSize: 12,
    marginTop: 2,
  },
  commentText: {
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 10,
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 10,
  },
  chipBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1,
  },
  chipText: {
    fontSize: 11,
    fontWeight: 'bold',
  },
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    marginTop: 4,
  },
  dateText: {
    fontSize: 11,
  },
  proReplyBox: {
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    marginTop: 10,
  },
  proReplyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 4,
  },
  proReplyTitle: {
    fontSize: 11,
    fontWeight: 'bold',
  },
  proReplyText: {
    fontSize: 12,
    lineHeight: 17,
  },
});

export default ProfessionalReviews;
