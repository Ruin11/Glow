import React, { useState } from 'react';
import {
  Alert,
  FlatList,
  Image,
  Linking,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useCart } from '../context/CartContext';
import { useTheme } from '../context/ThemeContext';
import { GlobalHeader } from '../components/GlobalHeader';
import { getProductImageSource } from '../services/mediaUploadService';
import { formatE164Phone } from '../utils/whatsapp';
import { handleSafeClose } from '../utils/navigation';

type DeliveryMethod = 'pickup' | 'shipping';

export default function CartScreen() {
  const router = useRouter();
  const { items, updateQuantity, removeFromCart, clearCart, totalItems, totalAmount } =
    useCart();
  const { colors } = useTheme();
  const [deliveryMethod, setDeliveryMethod] = useState<DeliveryMethod>('pickup');

  const handleGoBack = () => {
    handleSafeClose(router, '/(tabs)/market');
  };

  const subtotalAmount = Number(totalAmount) || 0;
  const shippingFee = 0; // Envío se coordina con el vendedor o retiro gratis en local
  const finalTotalAmount = subtotalAmount + shippingFee;

  const handleCoordinateWhatsApp = async () => {
    if (items.length === 0) return;
    const firstSellerPhone = (items[0]?.product as any)?.sellerPhone || '';
    const firstSellerName = items[0]?.product?.sellerName || 'Vendedor Noon';
    const phoneClean = formatE164Phone(firstSellerPhone);
    const itemsSummary = items
      .map(
        (i) =>
          `• ${i.quantity}x ${i.product.title || i.product.name} ($${Number(
            i.product.price * i.quantity
          ).toLocaleString('es-AR')})`
      )
      .join('\n');
    const deliveryLabel =
      deliveryMethod === 'pickup' ? 'Retiro en local' : 'Envío a domicilio';
    const formattedTotal = `$${Number(finalTotalAmount).toLocaleString('es-AR')}`;
    const message = `¡Hola ${firstSellerName}! Quiero coordinar la compra de mi carrito en Noon Market (${deliveryLabel}):\n\n${itemsSummary}\n\nTotal: ${formattedTotal}`;
    const url = `https://wa.me/${phoneClean}?text=${encodeURIComponent(message)}`;

    try {
      await Linking.openURL(url);
    } catch {
      const msg = 'Asegurate de tener WhatsApp instalado o intentá nuevamente.';
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.alert(msg);
      } else {
        Alert.alert('No se pudo abrir WhatsApp', msg);
      }
    }
  };

  if (items.length === 0) {
    return (
      <View style={[styles.emptyContainer, { backgroundColor: colors.background }]}>
        <GlobalHeader showBack onBackPress={handleGoBack} title="Mi Carrito" />
        <View style={styles.emptyContent}>
          <MaterialIcons
            name="remove-shopping-cart"
            size={70}
            color={colors.textSecondary}
          />
          <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
            Tu carrito está vacío
          </Text>
          <Text style={[styles.emptySubtitle, { color: colors.textSecondary }]}>
            Explorá Noon Market y agregá los insumos o productos que necesitás.
          </Text>
          <TouchableOpacity
            style={[styles.goBackButton, { backgroundColor: colors.primary }]}
            onPress={() => router.replace('/(tabs)/market' as any)}
          >
            <Text style={styles.goBackButtonText}>Volver a Noon Market</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <GlobalHeader
        showBack
        onBackPress={handleGoBack}
        title={`Carrito (${totalItems})`}
      />

      <FlatList
        data={items}
        keyExtractor={(item) => item.product.id}
        contentContainerStyle={styles.listContainer}
        showsVerticalScrollIndicator={false}
        renderItem={({ item }) => {
          const unitPrice = Number(item.product.price) || 0;
          const lineTotal = unitPrice * item.quantity;
          return (
            <View
              style={[
                styles.cartItem,
                {
                  backgroundColor: colors.cardBackground,
                  borderColor: colors.border,
                },
              ]}
            >
              <Image
                source={getProductImageSource(item.product)}
                style={styles.itemImage}
              />
              <View style={styles.itemDetails}>
                <View>
                  <Text
                    style={[styles.itemName, { color: colors.textPrimary }]}
                    numberOfLines={2}
                  >
                    {item.product.title || item.product.name}
                  </Text>
                  {Boolean(item.product.sellerName) && (
                    <Text
                      style={[styles.sellerSub, { color: colors.textSecondary }]}
                      numberOfLines={1}
                    >
                      Tienda: {item.product.sellerName}
                    </Text>
                  )}
                  <View style={styles.priceLine}>
                    <Text style={[styles.itemPrice, { color: colors.primaryDark }]}>
                      {`$${unitPrice.toLocaleString('es-AR')} c/u`}
                    </Text>
                    <Text style={[styles.lineSubtotal, { color: colors.textPrimary }]}>
                      {`$${lineTotal.toLocaleString('es-AR')}`}
                    </Text>
                  </View>
                </View>

                <View style={styles.quantityRow}>
                  <View
                    style={[
                      styles.quantityControls,
                      {
                        backgroundColor: colors.background,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <TouchableOpacity
                      style={styles.qtyButton}
                      onPress={() =>
                        updateQuantity(item.product.id, item.quantity - 1)
                      }
                    >
                      <MaterialIcons
                        name="remove"
                        size={17}
                        color={colors.textPrimary}
                      />
                    </TouchableOpacity>
                    <Text style={[styles.qtyText, { color: colors.textPrimary }]}>
                      {item.quantity}
                    </Text>
                    <TouchableOpacity
                      style={styles.qtyButton}
                      onPress={() =>
                        updateQuantity(item.product.id, item.quantity + 1)
                      }
                    >
                      <MaterialIcons
                        name="add"
                        size={17}
                        color={colors.textPrimary}
                      />
                    </TouchableOpacity>
                  </View>

                  <TouchableOpacity
                    style={styles.deleteButton}
                    onPress={() => removeFromCart(item.product.id)}
                  >
                    <MaterialIcons
                      name="delete-outline"
                      size={22}
                      color={colors.error}
                    />
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          );
        }}
        ListFooterComponent={
          <View style={styles.footerContentSpacer}>
            {/* Selector de método de entrega: Retiro en local vs Envío a domicilio */}
            <View
              style={[
                styles.deliveryCard,
                {
                  backgroundColor: colors.cardBackground,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
                Método de entrega
              </Text>
              <View style={styles.deliveryRow}>
                <TouchableOpacity
                  style={[
                    styles.deliveryOption,
                    {
                      backgroundColor:
                        deliveryMethod === 'pickup'
                          ? colors.primarySoft
                          : colors.background,
                      borderColor:
                        deliveryMethod === 'pickup'
                          ? colors.primary
                          : colors.border,
                    },
                  ]}
                  onPress={() => setDeliveryMethod('pickup')}
                  activeOpacity={0.85}
                >
                  <MaterialIcons
                    name="storefront"
                    size={20}
                    color={
                      deliveryMethod === 'pickup'
                        ? colors.primary
                        : colors.textSecondary
                    }
                  />
                  <Text
                    style={[
                      styles.deliveryOptionTitle,
                      {
                        color:
                          deliveryMethod === 'pickup'
                            ? colors.primary
                            : colors.textPrimary,
                      },
                    ]}
                    numberOfLines={1}
                  >
                    Retiro en local
                  </Text>
                  <Text
                    style={[
                      styles.deliveryOptionSub,
                      { color: colors.success, fontWeight: '700' },
                    ]}
                  >
                    Sin cargo
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.deliveryOption,
                    {
                      backgroundColor:
                        deliveryMethod === 'shipping'
                          ? colors.primarySoft
                          : colors.background,
                      borderColor:
                        deliveryMethod === 'shipping'
                          ? colors.primary
                          : colors.border,
                    },
                  ]}
                  onPress={() => setDeliveryMethod('shipping')}
                  activeOpacity={0.85}
                >
                  <MaterialIcons
                    name="local-shipping"
                    size={20}
                    color={
                      deliveryMethod === 'shipping'
                        ? colors.primary
                        : colors.textSecondary
                    }
                  />
                  <Text
                    style={[
                      styles.deliveryOptionTitle,
                      {
                        color:
                          deliveryMethod === 'shipping'
                            ? colors.primary
                            : colors.textPrimary,
                      },
                    ]}
                    numberOfLines={1}
                  >
                    Envío a domicilio
                  </Text>
                  <Text
                    style={[
                      styles.deliveryOptionSub,
                      { color: colors.textSecondary },
                    ]}
                  >
                    A coordinar
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Resumen de compra */}
            <View
              style={[
                styles.summaryCard,
                {
                  backgroundColor: colors.cardBackground,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
                Resumen de compra
              </Text>
              <View style={styles.summaryRow}>
                <Text style={[styles.summaryLabel, { color: colors.textSecondary }]}>
                  Subtotal ({totalItems} {totalItems === 1 ? 'producto' : 'productos'})
                </Text>
                <Text style={[styles.summaryValue, { color: colors.textPrimary }]}>
                  {`$${subtotalAmount.toLocaleString('es-AR')}`}
                </Text>
              </View>
              <View style={styles.summaryRow}>
                <Text style={[styles.summaryLabel, { color: colors.textSecondary }]}>
                  {deliveryMethod === 'pickup' ? 'Retiro en local' : 'Envío a domicilio'}
                </Text>
                <Text
                  style={[
                    styles.summaryValue,
                    {
                      color:
                        deliveryMethod === 'pickup'
                          ? colors.success
                          : colors.textPrimary,
                    },
                  ]}
                >
                  {deliveryMethod === 'pickup' ? 'Gratis' : 'A coordinar'}
                </Text>
              </View>
              <View style={[styles.divider, { backgroundColor: colors.divider }]} />
              <View style={styles.summaryRow}>
                <Text style={[styles.totalLabelBold, { color: colors.textPrimary }]}>
                  Total a pagar
                </Text>
                <Text style={[styles.totalValueLarge, { color: colors.primary }]}>
                  {`$${finalTotalAmount.toLocaleString('es-AR')}`}
                </Text>
              </View>
            </View>

            <TouchableOpacity
              style={{ alignSelf: 'center', paddingVertical: 10, marginTop: 4 }}
              onPress={clearCart}
            >
              <Text
                style={{
                  color: colors.textSecondary,
                  fontSize: 13,
                  fontWeight: '600',
                }}
              >
                Vaciar Carrito
              </Text>
            </TouchableOpacity>
          </View>
        }
      />

      {/* Footer fijo de acciones de pago */}
      <View
        style={[
          styles.footer,
          {
            backgroundColor: colors.cardBackground,
            borderColor: colors.border,
          },
        ]}
      >
        <View style={styles.footerTotalRow}>
          <Text style={[styles.footerTotalLabel, { color: colors.textSecondary }]}>
            Total ({totalItems} {totalItems === 1 ? 'ítem' : 'ítems'}):
          </Text>
          <Text style={[styles.footerTotalValue, { color: colors.textPrimary }]}>
            {`$${finalTotalAmount.toLocaleString('es-AR')}`}
          </Text>
        </View>

        <View style={{ gap: 10 }}>
          <TouchableOpacity
            style={[styles.checkoutButton, { backgroundColor: colors.primary }]}
            onPress={() =>
              router.push({
                pathname: '/checkout' as any,
                params: {
                  type: 'product',
                  deliveryMethod,
                },
              })
            }
            activeOpacity={0.85}
          >
            <MaterialIcons
              name="account-balance-wallet"
              size={18}
              color="#FFFFFF"
              style={{ marginRight: 8 }}
            />
            <Text style={styles.checkoutText}>Continuar al Pago</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.checkoutButton, { backgroundColor: '#25D366' }]}
            onPress={handleCoordinateWhatsApp}
            activeOpacity={0.85}
          >
            <MaterialIcons
              name="chat"
              size={18}
              color="#FFFFFF"
              style={{ marginRight: 8 }}
            />
            <Text style={styles.checkoutText}>
              Coordinar Compra con el Vendedor
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  emptyContainer: { flex: 1 },
  emptyContent: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  emptyTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    marginTop: 20,
  },
  emptySubtitle: {
    fontSize: 15,
    marginTop: 6,
    marginBottom: 24,
    textAlign: 'center',
  },
  goBackButton: {
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 12,
  },
  goBackButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: 'bold',
  },
  listContainer: {
    padding: 16,
  },
  cartItem: {
    flexDirection: 'row',
    borderRadius: 14,
    padding: 12,
    marginBottom: 12,
    borderWidth: 1,
  },
  itemImage: {
    width: 80,
    height: 80,
    borderRadius: 10,
    marginRight: 12,
  },
  itemDetails: {
    flex: 1,
    justifyContent: 'space-between',
  },
  itemName: {
    fontSize: 14,
    fontWeight: 'bold',
  },
  sellerSub: {
    fontSize: 11,
    marginTop: 2,
  },
  priceLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  itemPrice: {
    fontSize: 12,
    fontWeight: '600',
  },
  lineSubtotal: {
    fontSize: 14,
    fontWeight: 'bold',
  },
  quantityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
  },
  quantityControls: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 8,
    borderWidth: 1,
  },
  qtyButton: {
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  qtyText: {
    fontSize: 14,
    fontWeight: 'bold',
    paddingHorizontal: 10,
  },
  deleteButton: {
    padding: 6,
  },
  footerContentSpacer: {
    paddingBottom: 205,
    gap: 12,
  },
  deliveryCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: 'bold',
    marginBottom: 10,
  },
  deliveryRow: {
    flexDirection: 'row',
    gap: 10,
  },
  deliveryOption: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1.5,
    paddingVertical: 11,
    paddingHorizontal: 10,
    alignItems: 'center',
    gap: 3,
  },
  deliveryOptionTitle: {
    fontSize: 12.5,
    fontWeight: 'bold',
  },
  deliveryOptionSub: {
    fontSize: 11,
  },
  summaryCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    gap: 8,
    overflow: 'hidden',
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginVertical: 4,
  },
  summaryLabel: {
    fontSize: 13,
    flex: 1,
    flexShrink: 1,
  },
  summaryValue: {
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 0,
    textAlign: 'right',
  },
  divider: {
    height: 1,
    marginVertical: 2,
  },
  totalLabelBold: {
    fontSize: 15,
    fontWeight: 'bold',
    flex: 1,
    flexShrink: 1,
  },
  totalValueLarge: {
    fontSize: 18,
    fontWeight: '900',
    flexShrink: 0,
    textAlign: 'right',
  },
  footer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    borderTopWidth: 1,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: Platform.OS === 'ios' ? 30 : 20,
  },
  footerTotalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  footerTotalLabel: {
    fontSize: 14,
    fontWeight: '600',
    flex: 1,
    flexShrink: 1,
  },
  footerTotalValue: {
    fontSize: 20,
    fontWeight: 'bold',
    flexShrink: 0,
    textAlign: 'right',
  },
  checkoutButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 13,
    borderRadius: 12,
  },
  checkoutText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: 'bold',
  },
});
