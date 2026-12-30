import React, { createContext, useContext, useState, useEffect } from 'react';
import { collection, onSnapshot, deleteDoc, doc } from 'firebase/firestore';
import { db } from '../config/firebase';
import { Product } from '../data/ecommerce_mock';
import { resolveItemImageUrl } from '../services/mediaUploadService';

interface CatalogContextData {
  products: Product[];
  loading: boolean;
  error: string | null;
  addProduct: (product: Omit<Product, 'id'>) => void;
  removeProduct: (id: string) => void;
}

const CatalogContext = createContext<CatalogContextData>({
  products: [],
  loading: true,
  error: null,
  addProduct: () => {},
  removeProduct: () => {},
});

export const CatalogProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let unsubscribe: (() => void) | null = null;
    try {
      unsubscribe = onSnapshot(
        collection(db, 'products'),
        (snapshot) => {
          const list: Product[] = [];
          snapshot.forEach((docSnap) => {
            const data = docSnap.data();
            const isActive = data.isActive !== false && !data.paused;
            if (!isActive) return;

            const resolvedImageUrl = resolveItemImageUrl(data);

            const titleStr = data.title || data.name || 'Producto Noon';
            const cleanPrice =
              typeof data.price === 'number'
                ? data.price
                : Number(String(data.price ?? '0').replace(/\./g, '').replace(',', '.')) || 0;

            list.push({
              id: docSnap.id,
              title: titleStr,
              name: titleStr,
              description: data.description || '',
              price: cleanPrice,
              stock: Number(data.stock) || 1,
              category: data.category || 'General',
              type: data.type === 'Mayorista' ? 'Mayorista' : 'Minorista',
              vendorId: data.sellerId || data.vendorId || '',
              sellerId: data.sellerId || data.vendorId || '',
              sellerName: data.sellerName || 'Vendedor Noon',
              sellerPhone: data.sellerPhone || '',
              imageUrl: resolvedImageUrl,
              image: resolvedImageUrl ?? '',
              images:
                Array.isArray(data.images) && data.images.filter(Boolean).length > 0
                  ? data.images.filter(Boolean)
                  : resolvedImageUrl
                    ? [resolvedImageUrl]
                    : [],
              isActive: true,
            });
          });
          setProducts(list);
          setError(null);
          setLoading(false);
        },
        (snapshotError: any) => {
          const code = String(snapshotError?.code || '');
          if (code === 'permission-denied') {
            console.warn(
              'Permisos insuficientes al leer la colección products en Firestore. Verificá que firestore.rules esté desplegado.'
            );
            setError('No se pudo cargar el catálogo por permisos de Firestore.');
          } else {
            console.error('Error al escuchar la colección products en Firestore:', snapshotError);
            setError(snapshotError?.message || 'Error al cargar el catálogo de productos.');
          }
          setLoading(false);
        }
      );
    } catch (initError: any) {
      console.error('Error al inicializar listener de products en Firestore:', initError);
      setError(initError?.message || 'No se pudo conectar con el catálogo.');
      setLoading(false);
    }

    return () => {
      if (unsubscribe) {
        unsubscribe();
      }
    };
  }, []);

  const addProduct = (_newProduct: Omit<Product, 'id'>) => {
    // La lista se actualiza en tiempo real desde Firestore mediante onSnapshot
  };

  const removeProduct = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'products', id));
    } catch (err) {
      console.error('Error al eliminar producto en Firestore:', err);
    }
  };

  return (
    <CatalogContext.Provider value={{ products, loading, error, addProduct, removeProduct }}>
      {children}
    </CatalogContext.Provider>
  );
};

export const useCatalog = () => useContext(CatalogContext);
