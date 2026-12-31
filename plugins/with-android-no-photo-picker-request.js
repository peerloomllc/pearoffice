// Expo config plugin: drop the entry with which expo-image-picker asks Google
// Play services to install a photo picker on older phones. Android 13 and
// later have their own; without one, Android's file chooser opens.

const { withAndroidManifest, AndroidConfig } = require('expo/config-plugins')

const NAME = 'com.google.android.gms.metadata.ModuleDependencies'

module.exports = function withAndroidNoPhotoPickerRequest (config) {
  return withAndroidManifest(config, (cfg) => {
    AndroidConfig.Manifest.ensureToolsAvailable(cfg.modResults)
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(cfg.modResults)
    // A prebuild over an existing android/ runs this again on its own output.
    app.service = (app.service || []).filter((s) => s.$['android:name'] !== NAME)
    app.service.push({ $: { 'android:name': NAME, 'tools:node': 'remove' } })
    return cfg
  })
}
