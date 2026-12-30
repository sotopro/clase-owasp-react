import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// A02: sin sourcemap público. Si tu monitoreo los necesita, usa 'hidden' y súbelos solo allí
export default defineConfig({ plugins: [react()], build: { modulePreload: { polyfill: false } } })
