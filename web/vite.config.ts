import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  server: {
    proxy: {
      '/__ping': 'http://localhost:8080',
      '/__down': 'http://localhost:8080',
      '/__up':   'http://localhost:8080',
      '/__meta': 'http://localhost:8080',
      '/__trace': 'http://localhost:8080',
      '/api':    'http://localhost:8080',
    },
  },
});
