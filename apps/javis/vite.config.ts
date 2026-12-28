import { defineConfig } from 'vite'

export default defineConfig({
  // Relative asset paths are required so the packaged .ehpk can load its
  // JS/CSS from beside index.html inside the Even app WebView.
  base: './',
  build: {
    target: 'esnext',
  },
})
