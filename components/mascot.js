/**
 * Ilustración vectorial 2.5D de la mascota GeoBot (nube coral con personalidad).
 * Inspirada en la integración de personaje protagonista tipo Tiddlebay,
 * respetando exactamente la identidad de source/logo.png y la paleta del proyecto.
 */
export function renderGeoBotMascot() {
  return `
    <div class="gb-mascot-wrap" aria-hidden="true">
      <svg class="gb-mascot-svg" width="186" height="156" viewBox="0 -14 220 189" fill="none" xmlns="http://www.w3.org/2000/svg">
        <!-- Sombra suave en el suelo/lago -->
        <ellipse class="gb-mascot-shadow" cx="110" cy="158" rx="64" ry="10" fill="var(--color-navy)" opacity="0.22" />

        <!-- Grupo flotante del personaje -->
        <g class="gb-mascot-body">
          <!-- Pequeña antena / chispa de IA sutil -->
          <line x1="110" y1="24" x2="110" y2="11" stroke="var(--color-navy)" stroke-width="5" stroke-linecap="round" />
          <circle cx="110" cy="9" r="6" fill="var(--color-accent)" stroke="var(--color-navy)" stroke-width="3.5" />

          <!-- Patitas redondeadas estilo personaje -->
          <ellipse cx="86" cy="138" rx="14" ry="8.5" fill="var(--color-navy)" />
          <ellipse cx="134" cy="138" rx="14" ry="8.5" fill="var(--color-navy)" />

          <!-- Contorno exterior blanco + trazo azul marino grueso -->
          <path
            d="M66 128C41.7 128 22 109.8 22 87.5C22 68.1 36.8 51.8 56.5 48C64.5 30 85.4 18 110 18C134.6 18 155.5 30 163.5 48C183.2 51.8 198 68.1 198 87.5C198 109.8 178.3 128 154 128C139.6 138 125.3 142.5 110 142.5C94.7 142.5 80.4 138 66 128Z"
            fill="#FFFFFF"
            stroke="var(--color-navy)"
            stroke-width="8"
            stroke-linejoin="round"
          />

          <!-- Cuerpo nube coral -->
          <path
            d="M71 118C52.5 118 37.5 105.2 37.5 89.5C37.5 75.3 49.5 63.6 65 61.9L69.8 61.4L72 57C78.8 43.5 93.2 34.5 110 34.5C126.8 34.5 141.2 43.5 148 57L150.2 61.4L155 61.9C170.5 63.6 182.5 75.3 182.5 89.5C182.5 105.2 167.5 118 149 118C137.3 125.8 124.2 129.8 110 129.8C95.8 129.8 82.7 125.8 71 118Z"
            fill="var(--color-coral)"
          />

          <!-- Brillo suave superior en la nube -->
          <path
            d="M84 48C91.5 42.5 100.5 40 110 40C119.5 40 128.5 42.5 136 48"
            stroke="#FFFFFF"
            stroke-width="4.5"
            stroke-linecap="round"
            opacity="0.32"
          />

          <!-- Mejillas cálidas -->
          <ellipse cx="67" cy="96" rx="9" ry="5.5" fill="#FCA5A5" opacity="0.7" />
          <ellipse cx="153" cy="96" rx="9" ry="5.5" fill="#FCA5A5" opacity="0.7" />

          <!-- Ojos expresivos con brillo (catchlights) -->
          <g class="gb-mascot-eyes">
            <circle cx="88" cy="84" r="10.5" fill="var(--color-navy)" />
            <circle cx="84.5" cy="80.5" r="3.4" fill="#FFFFFF" />
            <circle cx="91" cy="87" r="1.5" fill="#FFFFFF" opacity="0.75" />

            <circle cx="132" cy="84" r="10.5" fill="var(--color-navy)" />
            <circle cx="128.5" cy="80.5" r="3.4" fill="#FFFFFF" />
            <circle cx="135" cy="87" r="1.5" fill="#FFFFFF" opacity="0.75" />
          </g>

          <!-- Sonrisa amigable -->
          <path
            d="M102 97C104.5 101 115.5 101 118 97"
            stroke="var(--color-navy)"
            stroke-width="4.2"
            stroke-linecap="round"
          />
        </g>
      </svg>
    </div>
  `;
}
