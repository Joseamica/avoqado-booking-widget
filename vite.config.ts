import { defineConfig, type Plugin } from 'vite'
import preact from '@preact/preset-vite'
import tailwindcss from '@tailwindcss/vite'

/**
 * hz:dfe25992:D24: widget.js sale sin una sola letra especial («é» → «\u00e9»). El dueño lo pega en su sitio y, si esa página no dice
 * `charset=utf-8`, el navegador lee cada acento como dos letras: las expresiones regulares con acentos truenan y no se ve nada.
 * `esbuild.charset: 'ascii'` no basta: no toca las expresiones regulares, y date-fns trae varias.
 * Límite: no sirve dentro de `String.raw` ni justo después de una diagonal invertida; hoy no hay ninguno de los dos.
 */
export const soloAscii: Plugin = {
  name: 'avoqado-solo-ascii',
  generateBundle(_, bundle) {
    for (const f of Object.values(bundle)) {
      if (f.type === 'chunk') f.code = f.code.replace(/[^\x00-\x7f]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
    }
  },
}

export default defineConfig({
  plugins: [preact(), tailwindcss(), soloAscii],
  server: {
    port: 5176, // antes 5174; movido para no chocar con avoqado-checkout (que usa 5174)
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
  preview: {
    port: 5175,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
  build: {
    lib: {
      entry: 'src/widget.ts',
      name: 'AvoqadoBooking',
      formats: ['iife'],
      fileName: () => 'widget.js',
    },
    rollupOptions: {
      external: [],
    },
    cssCodeSplit: false,
    target: 'es2017',
  },
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
  },
})
