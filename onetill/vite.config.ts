import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// `npm run dev`: the Une server's /api is proxied, so the till signs in with the same session.
export default defineConfig({
  plugins: [react()],
  base: './',
  server: { proxy: { '/api': process.env.UNE_SERVER ?? 'http://localhost:3000' } },
});
