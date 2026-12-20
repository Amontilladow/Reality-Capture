// Extends app.json at build time. The Firebase file for Android push is a build-time secret-ish input:
// it is NOT committed. Provide it as an EAS file environment variable named GOOGLE_SERVICES_JSON
// (or a path to a local google-services.json for local builds). Without it the app still builds and runs,
// it just cannot register for native push on Android.
module.exports = ({ config }) => ({
  ...config,
  android: {
    ...config.android,
    ...(process.env.GOOGLE_SERVICES_JSON ? { googleServicesFile: process.env.GOOGLE_SERVICES_JSON } : {}),
  },
});
