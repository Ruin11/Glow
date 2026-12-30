import React from 'react';
import {
  ActivityIndicator,
  Image,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import {
  pickImageFromGalleryAsync,
  takePhotoWithCameraAsync,
} from '../services/mediaUploadService';

interface ItemImagePickerProps {
  label?: string;
  helperText?: string;
  imageUri: string | null;
  onChangeImage: (uri: string | null) => void;
  aspect?: [number, number];
  uploading?: boolean;
  disabled?: boolean;
  placeholderIcon?: keyof typeof MaterialIcons.glyphMap;
}

/**
 * Selector de imagen con vista previa y estética Soft Neumorphism
 * (tonos beige pastel / blanco cálido y sombras sutiles) para Servicios y Productos.
 */
export const ItemImagePicker: React.FC<ItemImagePickerProps> = ({
  label = 'Foto de Portada',
  helperText = 'Se comprime automáticamente para una carga rápida.',
  imageUri,
  onChangeImage,
  aspect = [4, 3],
  uploading = false,
  disabled = false,
  placeholderIcon = 'add-photo-alternate',
}) => {
  const { colors, isDark } = useTheme();
  const isBusy = uploading || disabled;

  const softSurfaceBg = isDark ? colors.cardBackground : '#FBF7F2';
  const softInnerBg = isDark ? colors.background : '#FFFDF9';
  const softBorderColor = isDark ? colors.border : '#EFE6DC';

  const handlePickGallery = async () => {
    if (isBusy) return;
    const uri = await pickImageFromGalleryAsync(aspect);
    if (uri) onChangeImage(uri);
  };

  const handleTakePhoto = async () => {
    if (isBusy) return;
    const uri = await takePhotoWithCameraAsync(aspect);
    if (uri) onChangeImage(uri);
  };

  return (
    <View style={styles.wrapper}>
      {Boolean(label) && (
        <Text style={[styles.label, { color: colors.textPrimary }]}>{label}</Text>
      )}

      <View
        style={[
          styles.neumorphicCard,
          {
            backgroundColor: softSurfaceBg,
            borderColor: softBorderColor,
          },
        ]}
      >
        {imageUri ? (
          <View style={styles.previewWrapper}>
            <View
              style={[
                styles.previewFrame,
                {
                  backgroundColor: softInnerBg,
                  borderColor: softBorderColor,
                  aspectRatio: aspect[0] / aspect[1],
                },
              ]}
            >
              <Image
                source={{ uri: imageUri }}
                style={styles.previewImage}
                resizeMode="cover"
              />

              {uploading && (
                <View style={styles.uploadingOverlay}>
                  <ActivityIndicator size="large" color="#FFFFFF" />
                  <Text style={styles.uploadingText}>Subiendo imagen...</Text>
                </View>
              )}
            </View>

            <View style={styles.previewActionsRow}>
              <TouchableOpacity
                style={[
                  styles.softActionBtn,
                  {
                    backgroundColor: softInnerBg,
                    borderColor: colors.primary,
                    flex: 1,
                  },
                  isBusy && styles.disabledBtn,
                ]}
                onPress={handlePickGallery}
                disabled={isBusy}
                activeOpacity={0.85}
              >
                <MaterialIcons name="photo-library" size={16} color={colors.primary} />
                <Text style={[styles.softActionText, { color: colors.primary }]} numberOfLines={1}>
                  Cambiar foto
                </Text>
              </TouchableOpacity>

              {Platform.OS !== 'web' && (
                <TouchableOpacity
                  style={[
                    styles.softActionBtn,
                    {
                      backgroundColor: softInnerBg,
                      borderColor: softBorderColor,
                    },
                    isBusy && styles.disabledBtn,
                  ]}
                  onPress={handleTakePhoto}
                  disabled={isBusy}
                  activeOpacity={0.85}
                >
                  <MaterialIcons name="photo-camera" size={16} color={colors.textPrimary} />
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={[
                  styles.softActionBtn,
                  {
                    backgroundColor: '#FEF2F2',
                    borderColor: '#FECACA',
                  },
                  isBusy && styles.disabledBtn,
                ]}
                onPress={() => onChangeImage(null)}
                disabled={isBusy}
                activeOpacity={0.85}
              >
                <MaterialIcons name="delete-outline" size={16} color="#DC2626" />
                <Text style={[styles.softActionText, { color: '#DC2626' }]} numberOfLines={1}>
                  Quitar
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <View style={styles.emptyContainer}>
            <TouchableOpacity
              style={[
                styles.dropzoneBox,
                {
                  backgroundColor: softInnerBg,
                  borderColor: softBorderColor,
                },
                isBusy && styles.disabledBtn,
              ]}
              onPress={handlePickGallery}
              disabled={isBusy}
              activeOpacity={0.85}
            >
              <View
                style={[
                  styles.iconCircle,
                  {
                    backgroundColor: colors.primarySoft,
                  },
                ]}
              >
                <MaterialIcons name={placeholderIcon} size={28} color={colors.primary} />
              </View>
              <Text style={[styles.dropzoneTitle, { color: colors.textPrimary }]}>
                Seleccioná una imagen única
              </Text>
              <Text style={[styles.dropzoneSub, { color: colors.textSecondary }]}>
                {helperText}
              </Text>
            </TouchableOpacity>

            <View style={styles.emptyActionsRow}>
              <TouchableOpacity
                style={[
                  styles.softActionBtn,
                  {
                    backgroundColor: softInnerBg,
                    borderColor: colors.primary,
                    flex: 1,
                  },
                  isBusy && styles.disabledBtn,
                ]}
                onPress={handlePickGallery}
                disabled={isBusy}
                activeOpacity={0.85}
              >
                <MaterialIcons name="photo-library" size={16} color={colors.primary} />
                <Text style={[styles.softActionText, { color: colors.primary }]} numberOfLines={1}>
                  Galería
                </Text>
              </TouchableOpacity>

              {Platform.OS !== 'web' && (
                <TouchableOpacity
                  style={[
                    styles.softActionBtn,
                    {
                      backgroundColor: softInnerBg,
                      borderColor: softBorderColor,
                      flex: 1,
                    },
                    isBusy && styles.disabledBtn,
                  ]}
                  onPress={handleTakePhoto}
                  disabled={isBusy}
                  activeOpacity={0.85}
                >
                  <MaterialIcons name="photo-camera" size={16} color={colors.textPrimary} />
                  <Text style={[styles.softActionText, { color: colors.textPrimary }]} numberOfLines={1}>
                    Cámara
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    marginBottom: 18,
  },
  label: {
    fontSize: 14,
    fontWeight: 'bold',
    marginBottom: 8,
  },
  neumorphicCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 12,
    ...Platform.select({
      web: {
        boxShadow: '0px 6px 16px rgba(139, 115, 95, 0.10)',
      },
      default: {
        shadowColor: '#8B735B',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.1,
        shadowRadius: 10,
        elevation: 3,
      },
    }),
  },
  previewWrapper: {
    gap: 10,
  },
  previewFrame: {
    width: '100%',
    maxHeight: 240,
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  previewImage: {
    width: '100%',
    height: '100%',
  },
  uploadingOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(24, 24, 27, 0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  uploadingText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  previewActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  emptyContainer: {
    gap: 10,
  },
  dropzoneBox: {
    borderRadius: 14,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    paddingVertical: 20,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  dropzoneTitle: {
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 3,
  },
  dropzoneSub: {
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 16,
  },
  emptyActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  softActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 40,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
  },
  softActionText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  disabledBtn: {
    opacity: 0.55,
  },
});

export default ItemImagePicker;
