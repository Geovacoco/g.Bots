import { renderGeoBotMascot } from './mascot.js';

/**
 * Componente Hero Split 2.5D (Capa 1)
 * - Escena aérea con nubes suaves y ondas del Survey Lake.
 * - Izquierda: titular editorial, CTAs táctiles, mascota GeoBot y sticker circular 2.5D.
 * - Derecha: tablet 2.5D inclinada con HUD interactivo y preview del Workspace.
 */
export function renderHeroSplit(section, { actions, totalTabs = 6 }) {
  const { eyebrow, headline, subtitle, stickerLines, ctas, visualPreview } = section.props;

  const main = document.createElement('section');
  main.id = section.id;
  main.className = 'gb-hero';

  // Decoración atmosférica del cielo (nubes vectoriales suaves)
  const skyDecor = document.createElement('div');
  skyDecor.className = 'gb-sky-clouds';
  skyDecor.setAttribute('aria-hidden', 'true');
  skyDecor.innerHTML = `
    <svg class="gb-cloud gb-cloud-1" width="160" height="72" viewBox="0 0 160 72" fill="none">
      <path d="M36 62H126C141.5 62 154 49.5 154 34C154 19.6 143.1 7.7 129.1 6.2C122.4 2.2 114.6 0 106 0C86.6 0 70.3 13.4 65.8 31.4C62.2 29.8 58.2 29 54 29C37.4 29 24 42.4 24 59C24 60 24.1 61 24.2 62H36Z" fill="#FFFFFF" opacity="0.72"/>
    </svg>
    <svg class="gb-cloud gb-cloud-2" width="120" height="54" viewBox="0 0 160 72" fill="none">
      <path d="M36 62H126C141.5 62 154 49.5 154 34C154 19.6 143.1 7.7 129.1 6.2C122.4 2.2 114.6 0 106 0C86.6 0 70.3 13.4 65.8 31.4C62.2 29.8 58.2 29 54 29C37.4 29 24 42.4 24 59C24 60 24.1 61 24.2 62H36Z" fill="#FFFFFF" opacity="0.58"/>
    </svg>
  `;
  main.appendChild(skyDecor);

  const grid = document.createElement('div');
  grid.className = 'gb-hero-grid';

  // Left Column: Copy + CTAs + Character Row
  const copyCol = document.createElement('div');
  copyCol.className = 'gb-hero-copy';

  const eyebrowEl = document.createElement('div');
  eyebrowEl.className = 'gb-hero-eyebrow';
  eyebrowEl.innerHTML = `<span class="gb-hero-badge">${eyebrow.badge}</span>`;

  const h1 = document.createElement('h1');
  h1.className = 'gb-hero-title';
  h1.textContent = headline;

  const p = document.createElement('p');
  p.className = 'gb-hero-subtitle';
  p.textContent = subtitle;

  const ctaRow = document.createElement('div');
  ctaRow.className = 'gb-hero-ctas';

  ctas.forEach((cta) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className =
      cta.variant === 'primary'
        ? 'gb-btn gb-btn-primary gb-btn-lg'
        : 'gb-btn gb-btn-outline gb-btn-lg';
    btn.textContent = cta.label;
    btn.addEventListener('click', () => {
      actions.dispatch(cta.actionType, { target: cta.target, source: cta.id });
    });
    ctaRow.appendChild(btn);
  });

  // Mascot + Circular 2.5D Sticker Row (Tiddlebay-inspired)
  const characterStage = document.createElement('div');
  characterStage.className = 'gb-character-stage';
  const lines = stickerLines || ['Query.', 'Tablas.', 'Docs.'];
  characterStage.innerHTML = `
    ${renderGeoBotMascot()}
    <div class="gb-sticker-badge" aria-label="${lines.join(' ')}">
      ${lines.map((line) => `<span>${line}</span>`).join('')}
    </div>
  `;

  copyCol.appendChild(eyebrowEl);
  copyCol.appendChild(h1);
  copyCol.appendChild(p);
  copyCol.appendChild(ctaRow);
  copyCol.appendChild(characterStage);

  // Right Column: Tilted 2.5D Tablet Workspace Showcase
  const visualCol = document.createElement('div');
  visualCol.className = 'gb-hero-visual';
  visualCol.dataset.previewContainer = section.id;
  visualCol.innerHTML = buildPreviewMarkup(visualPreview, { activeDotIndex: 0, totalDots: totalTabs });

  grid.appendChild(copyCol);
  grid.appendChild(visualCol);
  main.appendChild(grid);
  return main;
}

export function updateHeroPreview(sectionId, previewData, { activeDotIndex = 0, totalDots = 6 } = {}) {
  const container = document.querySelector(`[data-preview-container="${sectionId}"]`);
  if (!container) return;
  container.classList.add('is-updating');
  setTimeout(() => {
    container.innerHTML = buildPreviewMarkup(previewData, { activeDotIndex, totalDots });
    container.classList.remove('is-updating');
  }, 110);
}

function buildPreviewMarkup(preview, { activeDotIndex = 0, totalDots = 6 } = {}) {
  const itemsHtml = (preview.items || [])
    .map(
      (item) => `
      <div class="gb-mock-row ${item.highlighted ? 'is-highlighted' : ''}">
        <span class="gb-mock-kind-icon kind-${item.kind}" aria-hidden="true">${getKindIcon(item.kind)}</span>
        <span class="gb-mock-row-name">${item.name}</span>
        <span class="gb-mock-row-meta">${item.meta || ''}</span>
      </div>
    `
    )
    .join('');

  const hudDotsHtml = Array.from({ length: totalDots }, (_, i) => {
    return `<span class="gb-hud-dot ${i === activeDotIndex ? 'is-active' : ''}"></span>`;
  }).join('');

  return `
    <div class="gb-tablet-stage">
      <!-- Tilted 2.5D Tablet Frame with Extruded Lip -->
      <div class="gb-tablet-bezel">
        <div class="gb-tablet-screen">
          <!-- Playful / Clean Top HUD (Home icon + Progress Stepper + AI Sparkle) -->
          <div class="gb-tablet-hud">
            <span class="gb-hud-circle gb-hud-home" title="Workspace Home">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3 10.5L12 3l9 7.5" />
                <path d="M5 9.5V20h14V9.5" />
              </svg>
            </span>

            <div class="gb-hud-dots" aria-hidden="true">
              ${hudDotsHtml}
            </div>

            <span class="gb-hud-circle gb-hud-ai" title="Survey Lake IA">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/>
              </svg>
            </span>
          </div>

          <!-- Inner Workspace Window -->
          <div class="gb-mock-window">
            <div class="gb-mock-topbar">
              <div class="gb-mock-brand">
                <span class="gb-dot gb-dot-coral"></span>
                <span class="gb-dot gb-dot-accent"></span>
                <span class="gb-mock-title">${preview.workspaceLabel || 'GeoBots'}</span>
              </div>
              <div class="gb-mock-search">Buscar queries, tablas...</div>
            </div>
            <div class="gb-mock-body">
              <aside class="gb-mock-sidebar">
                <div class="gb-mock-new-btn">+ Nuevo</div>
                <div class="gb-mock-side-item">Inicio</div>
                <div class="gb-mock-side-item">Compartidos</div>
                <div class="gb-mock-side-item is-active">Survey Lake</div>
                <div class="gb-mock-side-item">Queries</div>
                <div class="gb-mock-side-item">Documentos</div>
              </aside>
              <div class="gb-mock-content">
                <div class="gb-mock-breadcrumb">${preview.breadcrumb}</div>
                <div class="gb-mock-list">
                  ${itemsHtml}
                </div>
              </div>
            </div>
          </div>

          <!-- Bottom Status Strip inside Tablet -->
          <div class="gb-tablet-status">
            <span class="gb-status-pill">
              <span class="gb-checkbox is-checked">✓</span>
              <span>${preview.bottomCard?.label || 'Cifrado y trazabilidad de queries'}</span>
            </span>
            <span class="gb-status-tag">Survey Lake v1</span>
          </div>
        </div>
      </div>
    </div>
  `;
}

function getKindIcon(kind) {
  switch (kind) {
    case 'folder':
      return '📁';
    case 'table':
      return '▦';
    case 'query':
      return '>_';
    case 'doc':
      return '📄';
    default:
      return '•';
  }
}
