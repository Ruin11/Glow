export type ProductType = 'Mayorista' | 'Minorista';

export interface Product {
  id: string;
  title?: string;
  name: string;
  category: string;
  price: number;
  type: ProductType;
  vendorId: string;
  sellerId?: string;
  sellerName?: string;
  sellerPhone?: string;
  imageUrl?: string | null;
  image: string;
  images?: string[];
  stock?: number;
  description?: string;
  isActive?: boolean;
}

export interface Provider {
  id: string;
  name: string;
  province: string;
  isOfficial: boolean;
  logo: string;
}

export const PROVIDERS_MOCK: Provider[] = [
  {
    id: 'p1',
    name: 'Noon Supplies',
    province: 'Buenos Aires',
    isOfficial: true,
    logo: 'https://images.unsplash.com/photo-1616248981607-cc6234eb89e6?q=80&w=200&auto=format&fit=crop',
  },
  {
    id: 'p2',
    name: 'TechNail',
    province: 'Chaco',
    isOfficial: false,
    logo: 'https://images.unsplash.com/photo-1596462502278-27bfdc403348?q=80&w=200&auto=format&fit=crop',
  },
];

export const PRODUCTS_MOCK: Product[] = [];
