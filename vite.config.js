import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// VITE_BETA_UNLOCK_ALL comes from the environment at build time.
// Unset, or any value other than the string "false", keeps beta Tour Pro open.
// Production store builds set VITE_BETA_UNLOCK_ALL=false with no code change.
export default defineConfig({
  plugins: [react(), tailwindcss()],
})
