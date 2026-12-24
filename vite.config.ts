import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        options: 'options.html',
        popup: 'popup.html',
        background: 'src/background.ts',
      },
      output: {
        entryFileNames: (chunk) => chunk.name === 'background'
          ? 'background.js'
          : 'assets/[name]-[hash].js',
      },
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
