import base44 from '@base44/vite-plugin';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const isBase44Mode = Boolean(
    env.VITE_BASE44_APP_ID ||
      env.VITE_BASE44_APP_BASE_URL ||
      process.env.VITE_BASE44_APP_ID ||
      process.env.VITE_BASE44_APP_BASE_URL
  );

  return {
    plugins: [base44(), react()],
    server: {
      port: 5173,
      host: '0.0.0.0',
      ...(isBase44Mode
        ? {}
        : {
            proxy: {
              '/api': {
                target: 'http://127.0.0.1:3001',
                changeOrigin: true,
              },
              '/health': {
                target: 'http://127.0.0.1:3001',
                changeOrigin: true,
              },
            },
          }),
    },
    build: {
      outDir: 'dist',
      sourcemap: true,
    },
  };
});
