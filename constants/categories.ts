/**
 * Listado maestro de categorías de servicios para Explorar (Cliente) y
 * Crear / Editar Servicio (Modo Profesional).
 */

export interface ServiceCategoryItem {
  id: string;
  label: string;
  icon: string; // Nombre de ícono en MaterialIcons
}

export const SERVICE_CATEGORIES_MASTER: ServiceCategoryItem[] = [
  { id: 'Uñas', label: 'Uñas', icon: 'brush' },
  { id: 'Peluquería', label: 'Peluquería', icon: 'content-cut' },
  { id: 'Pestañas', label: 'Pestañas', icon: 'visibility' },
  { id: 'Masajes', label: 'Masajes', icon: 'spa' },
  { id: 'Cuidado de la piel', label: 'Cuidado de la piel', icon: 'face-retouching-natural' },
  { id: 'Cejas', label: 'Cejas', icon: 'auto-fix-high' },
  { id: 'Maquillaje', label: 'Maquillaje', icon: 'palette' },
  { id: 'Estética', label: 'Estética', icon: 'auto-awesome' },
];

export const EXPLORE_SERVICE_CATEGORIES: ServiceCategoryItem[] = [
  { id: 'Todo', label: 'Todo', icon: 'apps' },
  ...SERVICE_CATEGORIES_MASTER,
];

export const PRO_SERVICE_CATEGORY_NAMES: string[] = SERVICE_CATEGORIES_MASTER.map(
  (c) => c.label
);

export const getCategoryIconName = (categoryName?: string | null): string => {
  if (!categoryName) return 'auto-awesome';
  const normalized = categoryName.trim().toLowerCase();
  if (normalized.includes('masaje') || normalized.includes('spa')) return 'spa';
  if (normalized.includes('uña') || normalized.includes('nail')) return 'brush';
  if (normalized.includes('pelo') || normalized.includes('peluquer')) return 'content-cut';
  if (normalized.includes('pestaña')) return 'visibility';
  if (normalized.includes('piel') || normalized.includes('facial')) return 'face-retouching-natural';
  if (normalized.includes('ceja')) return 'auto-fix-high';
  if (normalized.includes('maquillaje')) return 'palette';
  const found = SERVICE_CATEGORIES_MASTER.find(
    (c) => c.label.toLowerCase() === normalized
  );
  return found ? found.icon : 'auto-awesome';
};
