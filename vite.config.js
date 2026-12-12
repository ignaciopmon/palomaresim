import { defineConfig } from 'vite';

// Web estática: base relativa ('./') para que dist/ funcione igual en la raíz de un dominio (Vercel,
// Cloudflare Pages) que en una subruta (GitHub Pages: https://usuario.github.io/<repo>/).
// Los datos se piden con rutas relativas ('data/…'), así que no dependen de la base.
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    // three.js en su propio fichero: cambia poco entre versiones del juego y el navegador lo conserva en caché
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three/examples')) return 'three-addons';
          if (id.includes('node_modules/three')) return 'three';
          // Los alzados y sus materiales se comparten entre edificios, tapias
          // y comercios. Una revisión de una calle no invalida todo el motor.
          if (/\/src\/(casas|comercios|naves)(-material)?\.js$/.test(id)) return 'alzados';
        },
      },
    },
    chunkSizeWarningLimit: 700,       // three.js minificado ronda los 650 kB (≈ 165 kB con gzip)
  },
});
