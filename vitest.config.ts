import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 45000,
    hookTimeout: 30000,
    environment: 'node'
  }
});
