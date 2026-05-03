import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Vitest config inherits Vite's plugin pipeline so React components and
// `import.meta` work in tests. We don't render components from tests in
// v1 (only pure-function modules), so jsdom is sufficient for
// localStorage-using libs without RTL.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
    globals: false,
  },
});
