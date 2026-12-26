// El botón de «¡Tu lugar está apartado!» (`.avq-ls-btn`), en un solo lugar: lo usan esa pantalla y «¿Algo para cuando salgas?», que también
// sale en «Mi cuenta».
export const BOTON_DE_LISTO = `
  .avq-ls-btn {
    display: flex; align-items: center; justify-content: center; gap: 10px; width: 100%; min-height: 52px; padding: 0 16px;
    box-sizing: border-box; border: 0; border-radius: var(--avq-btn-radius, 14px); background: var(--avq-accent, #2563eb);
    color: #ffffff; font: inherit; font-size: 16px; font-weight: 600; text-decoration: none; cursor: pointer;
    transition: filter 0.15s ease;
  }
  .avq-ls-btn:hover { filter: brightness(0.94); }
  .avq-ls-btn--sec { background: var(--avq-bg, #ffffff); color: var(--avq-fg, #111827); border: 1px solid var(--avq-border, #dcd8d4); }
  .avq-ls-btn:focus-visible { outline: 2px solid var(--avq-accent, #2563eb); outline-offset: 2px; }
`
/** Lo suyo en el celular: va dentro de `@media (max-width: 640px)`. */
export const BOTON_DE_LISTO_CELULAR = `
    .avq-ls-btn { min-height: 56px; font-size: 17px; }
    .avq-ls-btn--sec { min-height: 54px; font-size: 16px; }
`
