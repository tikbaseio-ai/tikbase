import type { CapacitorConfig } from '@capacitor/cli';

// #09090B is the site's dark background: --background 240 8% 4% in
// client/src/index.css (.dark).
const DARK = '#09090B';

const config: CapacitorConfig = {
  appId: 'io.tikbase.app', // must equal DEFAULT_BUNDLE_ID in api/_lib/apple-subscription.ts
  appName: 'TikBase',
  webDir: 'www',
  backgroundColor: DARK,
  server: {
    url: 'https://tikbase.io',
    cleartext: false,
    errorPath: 'offline.html',
  },
  ios: {
    contentInset: 'automatic',
    backgroundColor: DARK,
  },
  plugins: {
    StatusBar: { style: 'DARK' },
    SplashScreen: {
      backgroundColor: DARK,
      launchAutoHide: true,
      showSpinner: false,
    },
  },
};

export default config;
