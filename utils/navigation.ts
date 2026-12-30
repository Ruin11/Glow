export const handleSafeClose = (
  router: any,
  fallbackRoute: string,
  onCloseModal?: () => void
) => {
  // 1. Si es un modal controlado por estado local, cerrarlo primero
  if (onCloseModal) {
    onCloseModal();
    return;
  }
  // 2. Si es una ruta de Expo Router y hay historial previo, volver atrás
  if (router && typeof router.canGoBack === 'function' && router.canGoBack()) {
    router.back();
  } else if (router && typeof router.replace === 'function') {
    // 3. Fallback seguro si el historial está vacío (ej. tras recargar en Web)
    router.replace(fallbackRoute as any);
  }
};
