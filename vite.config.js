import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  // The API only accepts http://localhost:5173 (CORS_ORIGIN): fail loudly instead of moving to another port.
  server: { port: 5173, strictPort: true },
  plugins: [
    react(),
    tailwindcss(),
  ],
  build: {
    // Production bundles: no source maps (they would publish the original src/ tree), minified, no comments.
    sourcemap: false,
    minify: "oxc",
    rolldownOptions: {
      output: {
        minify: {
          compress: { dropConsole: true, dropDebugger: true },
          codegen: { legalComments: "none" },
        },
      },
    },
  },
})
