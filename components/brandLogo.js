/**
 * Logo vectorial + CSS de GeoBots.
 * Dimensiones explícitas (width/height + aspect-ratio) para evitar
 * deformaciones dentro de contenedores flex en cualquier navegador.
 */
export function renderBrandLogoMarkup({ size = 'md', showWordmark = true } = {}) {
  return `
    <span class="gb-logo gb-logo--${size}" aria-label="G.bots">
      <svg
        class="gb-logo-mark"
        width="48"
        height="32"
        viewBox="0 0 120 80"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <!-- Nube exterior (contorno azul marino + fondo blanco) -->
        <path
          d="M36 66C22.7 66 12 56.2 12 44C12 33.4 20.1 24.5 30.8 22.4C35.2 12.6 46.6 6 60 6C73.4 6 84.8 12.6 89.2 22.4C99.9 24.5 108 33.4 108 44C108 56.2 97.3 66 84 66C76.2 71.5 68.4 74 60 74C51.6 74 43.8 71.5 36 66Z"
          fill="#FFFFFF"
          stroke="var(--color-navy)"
          stroke-width="5"
          stroke-linejoin="round"
        />
        <!-- Nube interior coral -->
        <path
          d="M39 59.5C28.8 59.5 20.5 52.5 20.5 44C20.5 36.2 27.1 29.8 35.6 28.9L38.2 28.6L39.4 26.2C43.1 18.8 50.9 14 60 14C69.1 14 76.9 18.8 80.6 26.2L81.8 28.6L84.4 28.9C92.9 29.8 99.5 36.2 99.5 44C99.5 52.5 91.2 59.5 81 59.5C74.6 63.8 67.6 66 60 66C52.4 66 45.4 63.8 39 59.5Z"
          fill="var(--color-coral)"
        />
        <!-- Ojos del bot -->
        <circle cx="49" cy="43" r="5" fill="var(--color-navy)" />
        <circle cx="71" cy="43" r="5" fill="var(--color-navy)" />
      </svg>
      ${
        showWordmark
          ? `<span class="gb-logo-wordmark"><span class="gb-logo-geo">G</span><span class="gb-logo-dot">.</span><span class="gb-logo-bots">bots</span></span>`
          : ''
      }
    </span>
  `;
}
