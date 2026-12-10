/**
 * Componente Hero Split (Capa 1)
 * Columna izquierda: identidad GeoBots + H1 + subtítulo + CTAs.
 * Columna derecha: mockup interactivo por capas del Workspace Survey Lake.
 */
export function renderHeroSplit(section, { actions }) {
  const { eyebrow, headline, subtitle, ctas, visualPreview } = section.props;

  const main = document.createElement('section');
  main.id = section.id;
  main.className = 'gb-hero';

  const grid = document.createElement('div');
  grid.className = 'gb-hero-grid';

  // Left Column: Copy + CTAs
  const copyCol = document.createElement('div');
  copyCol.className = 'gb-hero-copy';

  const eyebrowEl = document.createElement('div');
  eyebrowEl.className = 'gb-hero-eyebrow';
  eyebrowEl.innerHTML = `
    <img src="${eyebrow.logoSrc}" alt="GeoBots" class="gb-hero-eyebrow-logo" />
    <span class="gb-hero-badge">${eyebrow.badge}</span>
  `;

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
    btn.className = cta.variant === 'primary' ? 'gb-btn gb-btn-primary gb-btn-lg' : 'gb-btn gb-btn-outline gb-btn-lg';
    btn.textContent = cta.label;
    btn.addEventListener('click', () => {
      actions.dispatch(cta.actionType, { target: cta.target, source: cta.id });
    });
    ctaRow.appendChild(btn);
  });

  copyCol.appendChild(eyebrowEl);
  copyCol.appendChild(h1);
  copyCol.appendChild(p);
  copyCol.appendChild(ctaRow);

  // Right Column: Layered Interactive Mockup
  const visualCol = document.createElement('div');
  visualCol.className = 'gb-hero-visual';
  visualCol.dataset.previewContainer = section.id;
  visualCol.innerHTML = buildPreviewMarkup(visualPreview);

  grid.appendChild(copyCol);
  grid.appendChild(visualCol);
  main.appendChild(grid);
  return main;
}

export function updateHeroPreview(sectionId, previewData) {
  const container = document.querySelector(`[data-preview-container="${sectionId}"]`);
  if (!container) return;
  container.classList.add('is-updating');
  setTimeout(() => {
    container.innerHTML = buildPreviewMarkup(previewData);
    container.classList.remove('is-updating');
  }, 110);
}

function buildPreviewMarkup(preview) {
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

  const membersHtml = (preview.topRightCard?.members || [])
    .map(
      (m) => `
      <div class="gb-share-member">
        <span class="gb-avatar">${m.initials}</span>
        <div class="gb-member-info">
          <span class="gb-member-name">${m.name}</span>
          <span class="gb-member-role">${m.role}</span>
        </div>
      </div>
    `
    )
    .join('');

  return `
    <div class="gb-mockup-stage">
      <!-- Base Workspace Window -->
      <div class="gb-mock-window">
        <div class="gb-mock-topbar">
          <div class="gb-mock-brand">
            <span class="gb-dot gb-dot-coral"></span>
            <span class="gb-dot gb-dot-accent"></span>
            <span class="gb-mock-title">${preview.workspaceLabel || 'GeoBots'}</span>
          </div>
          <div class="gb-mock-search">Buscar queries, tablas, documentos...</div>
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

      <!-- Floating Share / Access Card (Top-Right) -->
      <div class="gb-float-card gb-float-share">
        <div class="gb-share-title">${preview.topRightCard?.title || 'Compartir Workspace'}</div>
        <div class="gb-share-sub">${preview.topRightCard?.subtitle || 'Accesos'}</div>
        <div class="gb-share-members">
          ${membersHtml}
        </div>
        <div class="gb-share-footer">
          <span class="gb-mini-outline">${preview.topRightCard?.copyLabel || 'Copiar enlace'}</span>
          <span class="gb-mini-primary">${preview.topRightCard?.doneLabel || 'Listo'}</span>
        </div>
      </div>

      <!-- Floating Encryption / Traceability Card (Bottom-Center) -->
      <div class="gb-float-card gb-float-security">
        <div class="gb-sec-bars">
          <span class="gb-sec-bar long"></span>
          <span class="gb-sec-bar short"></span>
        </div>
        <div class="gb-sec-check">
          <span class="gb-checkbox ${preview.bottomCard?.checked ? 'is-checked' : ''}">✓</span>
          <span>${preview.bottomCard?.label || 'Cifrado activo'}</span>
        </div>
      </div>

      <!-- Floating Shield Badge (Bottom-Right) -->
      <div class="gb-float-shield" aria-hidden="true">
        <svg viewBox="0 0 64 74" width="60" height="70" fill="none">
          <path d="M32 3L59 14V34C59 51.5 47.4 64.5 32 71C16.6 64.5 5 51.5 5 34V14L32 3Z" fill="var(--color-navy)" stroke="var(--color-accent)" stroke-width="2.5"/>
          <path d="M32 4.5L57.5 15V34C57.5 50.6 46.6 63.1 32 69.5V4.5Z" fill="var(--color-primary)" opacity="0.65"/>
          <circle cx="48" cy="18" r="4" fill="var(--color-coral)"/>
          <text x="32" y="45" text-anchor="middle" fill="#FFFFFF" font-family="var(--font-mono)" font-weight="700" font-size="25">${preview.shieldLabel || 'G'}</text>
        </svg>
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
