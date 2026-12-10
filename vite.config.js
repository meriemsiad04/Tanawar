import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  // The API only accepts http://localhost:5173 (CORS_ORIGIN): fail loudly instead of moving to another port.
  server: { port: 5173, strictPort: true },
  plugins: [
    // JSX goes through src/i18n/jsx-runtime.js, which translates the text pages render (French, Arabic).
    react({ jsxImportSource: '/src/i18n' }),
    tailwindcss(),
  ],
})
