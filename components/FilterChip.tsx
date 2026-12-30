import React from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Keyboard,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';

const ACTIVE_PINK = '#FF6B8B';

export interface UnifiedSearchBarProps {
  value: string;
  onChangeText: (text: string) => void;
  placeholder: string;
  onSearchSubmit?: () => void;
  onClear?: () => void;
}

/**
 * Barra de Búsqueda Única compartida entre Explorar y Noon Market:
 * - Sin botones de ubicación incrustados adentro
 * - Lupita interactiva (TouchableOpacity) y soporte returnKeyType="search"
 * - Botón ✕ para limpiar cuando value.length > 0
 */
export const UnifiedSearchBar: React.FC<UnifiedSearchBarProps> = ({
  value,
  onChangeText,
  placeholder,
  onSearchSubmit,
  onClear,
}) => {
  const { colors } = useTheme();

  const handleSearchTrigger = () => {
    Keyboard.dismiss();
    if (onSearchSubmit) {
      onSearchSubmit();
    }
  };

  const handleClear = () => {
    onChangeText('');
    if (onClear) {
      onClear();
    }
  };

  return (
    <View
      style={[
        styles.searchContainer,
        {
          backgroundColor: colors.cardBackground,
          borderColor: colors.border,
        },
      ]}
    >
      <TouchableOpacity
        onPress={handleSearchTrigger}
        activeOpacity={0.7}
        style={styles.searchIconBtn}
        accessibilityRole="button"
        accessibilityLabel="Buscar"
      >
        <MaterialIcons
          name="search"
          size={22}
          color={value.trim().length > 0 ? ACTIVE_PINK : colors.textSecondary}
        />
      </TouchableOpacity>

      <TextInput
        style={[styles.searchInput, { color: colors.textPrimary }]}
        placeholder={placeholder}
        placeholderTextColor={colors.textSecondary}
        value={value}
        onChangeText={onChangeText}
        returnKeyType="search"
        onSubmitEditing={handleSearchTrigger}
      />

      {value.length > 0 && (
        <TouchableOpacity
          onPress={handleClear}
          activeOpacity={0.7}
          style={styles.clearBtn}
          accessibilityRole="button"
          accessibilityLabel="Limpiar búsqueda"
        >
          <Text style={[styles.clearBtnText, { color: colors.textSecondary }]}>✕</Text>
        </TouchableOpacity>
      )}
    </View>
  );
};

export interface CategoryChipProps {
  label: string;
  active: boolean;
  onPress: () => void;
  iconName?: string;
}

/**
 * Fila 1 — Píldora de Categoría compartida entre Explorar y Noon Market:
 * Fondo sólido rosa (#FF6B8B) y texto blanco cuando está seleccionada,
 * fondo blanco (cardBackground) con borde gris suave cuando está inactiva.
 */
export const CategoryChip: React.FC<CategoryChipProps> = ({
  label,
  active,
  onPress,
  iconName,
}) => {
  const { colors } = useTheme();

  return (
    <TouchableOpacity
      style={[
        styles.categoryPill,
        {
          backgroundColor: active ? ACTIVE_PINK : colors.cardBackground,
          borderColor: active ? ACTIVE_PINK : colors.border,
        },
      ]}
      onPress={onPress}
      activeOpacity={0.85}
    >
      {iconName ? (
        <MaterialIcons
          name={iconName as any}
          size={15}
          color={active ? '#FFFFFF' : ACTIVE_PINK}
          style={{ marginRight: 5 }}
        />
      ) : null}
      <Text
        style={[
          styles.categoryText,
          {
            color: active ? '#FFFFFF' : colors.textSecondary,
            fontWeight: active ? 'bold' : '500',
          },
        ]}
      >
        {label}
      </Text>
    </TouchableOpacity>
  );
};

export interface FilterChipProps {
  label: string;
  active: boolean;
  onPress: () => void;
  iconName?: string;
  showDropdownArrow?: boolean;
  activeColor?: string;
  activeBgColor?: string;
}

/**
 * Fila 2 — Píldora de Filtro Rápido compartida entre Explorar y Noon Market:
 * Mismo tamaño, altura y borde redondeado para:
 * - Explorar: 📍 Cerca de mí, 🏠 A domicilio, 🇦🇷 Todo el país ▾
 * - Noon Market: 🚚 Mayorista, 🏪 Minorista, 🇦🇷 Todo el país / Ubicación ▾
 */
export const FilterChip: React.FC<FilterChipProps> = ({
  label,
  active,
  onPress,
  iconName,
  showDropdownArrow = false,
  activeColor,
  activeBgColor,
}) => {
  const { colors } = useTheme();
  const resolvedActiveColor = activeColor || ACTIVE_PINK;
  const resolvedActiveBg = activeBgColor || colors.primarySoft;

  return (
    <TouchableOpacity
      style={[
        styles.filterChip,
        {
          backgroundColor: active ? resolvedActiveBg : colors.cardBackground,
          borderColor: active ? resolvedActiveColor : colors.border,
        },
      ]}
      onPress={onPress}
      activeOpacity={0.85}
    >
      {iconName ? (
        <MaterialIcons
          name={iconName as any}
          size={14}
          color={active ? resolvedActiveColor : colors.textSecondary}
          style={{ marginRight: 4 }}
        />
      ) : null}
      <Text
        style={[
          styles.filterChipText,
          {
            color: active ? resolvedActiveColor : colors.textSecondary,
            fontWeight: active ? 'bold' : '500',
          },
        ]}
        numberOfLines={1}
      >
        {label}
      </Text>
      {showDropdownArrow ? (
        <Text
          style={{
            fontSize: 12,
            marginLeft: 4,
            color: active ? resolvedActiveColor : colors.textSecondary,
            fontWeight: 'bold',
          }}
        >
          ▾
        </Text>
      ) : null}
    </TouchableOpacity>
  );
};

export interface UnifiedEmptySearchStateProps {
  searchQuery: string;
  isNearMeActive?: boolean;
  activeLocationLabel?: string;
  onResetAllCountry: () => void;
}

/**
 * Estado Vacío Claro y Unificado para Explorar y Noon Market cuando filteredResults.length === 0
 */
export const UnifiedEmptySearchState: React.FC<UnifiedEmptySearchStateProps> = ({
  searchQuery,
  isNearMeActive = false,
  activeLocationLabel,
  onResetAllCountry,
}) => {
  const { colors } = useTheme();
  const cleanQuery = searchQuery.trim();

  const resolvedTitle = isNearMeActive
    ? 'No encontramos servicios cerca'
    : cleanQuery.length > 0
      ? `No encontramos resultados para "${cleanQuery}"`
      : activeLocationLabel &&
          activeLocationLabel !== 'Todo el país' &&
          activeLocationLabel !== 'Todas' &&
          activeLocationLabel !== 'ALL'
        ? `No encontramos resultados para "${activeLocationLabel}"`
        : 'No encontramos servicios cerca';

  return (
    <View style={styles.emptyWrapper}>
      <View
        style={[
          styles.emptyCard,
          {
            backgroundColor: colors.cardBackground,
            borderColor: colors.border,
          },
        ]}
      >
        <View
          style={[
            styles.emptyIconCircle,
            { backgroundColor: colors.primarySoft },
          ]}
        >
          <MaterialIcons
            name={isNearMeActive ? 'location-off' : 'search-off'}
            size={36}
            color={ACTIVE_PINK}
          />
        </View>

        <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
          {resolvedTitle}
        </Text>

        <Text style={[styles.emptySubtitle, { color: colors.textSecondary }]}>
          Todavía no hay profesionales o tiendas disponibles en esta ubicación o filtro.
        </Text>

        <TouchableOpacity
          style={[styles.resetBtn, { backgroundColor: ACTIVE_PINK }]}
          onPress={onResetAllCountry}
          activeOpacity={0.85}
        >
          <Text style={styles.resetBtnText}>Mostrar todo en el país</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginTop: 12,
    paddingHorizontal: 12,
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
  },
  searchIconBtn: {
    paddingRight: 8,
    paddingVertical: 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 6,
  },
  clearBtn: {
    paddingLeft: 8,
    paddingHorizontal: 6,
    paddingVertical: 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  clearBtnText: {
    fontSize: 15,
    fontWeight: 'bold',
  },
  categoryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  categoryText: {
    fontSize: 13,
  },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    height: 34,
    borderRadius: 16,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  filterChipText: {
    fontSize: 13,
  },
  emptyWrapper: {
    paddingHorizontal: 20,
    paddingVertical: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyCard: {
    width: '100%',
    maxWidth: 420,
    borderRadius: 18,
    borderWidth: 1,
    paddingVertical: 28,
    paddingHorizontal: 22,
    alignItems: 'center',
  },
  emptyIconCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: 'bold',
    textAlign: 'center',
    marginBottom: 8,
  },
  emptySubtitle: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
    marginBottom: 20,
  },
  resetBtn: {
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resetBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: 'bold',
  },
});
