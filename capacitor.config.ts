import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.papayacity.drivinggame',
  appName: 'STREET VENTURA',
  webDir: 'dist',
  bundledWebRuntime: false,
  android: {
    backgroundColor: '#050308',
    allowMixedContent: false,
  },
};
export default config;
