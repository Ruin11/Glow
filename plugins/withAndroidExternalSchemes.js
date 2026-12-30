const { withAndroidManifest } = require('expo/config-plugins');

/**
 * Config Plugin para Android 11+ (API 30+):
 * Declara en <queries> del AndroidManifest.xml la visibilidad de esquemas externos
 * (https://, http://, whatsapp://, mercadopago://) para que Linking.canOpenURL y
 * Linking.openURL funcionen sin restricciones al compilar la app nativa.
 */
module.exports = function withAndroidExternalSchemes(config) {
  return withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;

    if (!Array.isArray(manifest.queries)) {
      manifest.queries = [];
    }

    if (manifest.queries.length === 0) {
      manifest.queries.push({ intent: [] });
    }

    const queriesRoot = manifest.queries[0];
    if (!Array.isArray(queriesRoot.intent)) {
      queriesRoot.intent = [];
    }

    const requiredSchemes = ['https', 'http', 'whatsapp', 'mercadopago'];

    requiredSchemes.forEach((scheme) => {
      const alreadyExists = queriesRoot.intent.some((intentItem) =>
        Array.isArray(intentItem.data) &&
        intentItem.data.some((d) => d?.$?.['android:scheme'] === scheme)
      );

      if (!alreadyExists) {
        queriesRoot.intent.push({
          action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
          category: [{ $: { 'android:name': 'android.intent.category.BROWSABLE' } }],
          data: [{ $: { 'android:scheme': scheme } }],
        });
      }
    });

    return modConfig;
  });
};
