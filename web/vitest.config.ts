import { defineConfig } from 'vitest/config'

export default defineConfig({
  define: {
    'import.meta.env.VITE_APP_EDITION': JSON.stringify('main'),
  },
  test: {
    environment: 'node',
    include: ['src/edition.test.ts', 'src/home/helpIcons.test.ts', 'src/home/summaries.test.ts', 'src/home/clearCompleted.test.ts', 'src/home/featureRegistry.test.ts', 'src/home/gemStatus.test.ts', 'src/home/gemStatusStore.test.ts', 'src/home/gatherPauseStore.test.ts', 'viteConfig.test.ts'],
  },
})
