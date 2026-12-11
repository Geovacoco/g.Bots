import { renderBrandLogoMarkup } from './brandLogo.js';

/**
 * Componente Workspace Shell v2 (Capa 2)
 * Combina el layout Studio + Grid visual de iconos (source/desing folder.png)
 * con vista de Lista/Tabla opcional (source/workspace.png) e Inspector derecho.
 */
export function renderWorkspaceShell(section, { actions, sessionUser }) {
  const { user, studio, topTabs, searchPlaceholder, tutorialCard, items: initialItems } = section.props;

  const activeEmail = sessionUser?.email || user.email;
  const activeInitials = (activeEmail?.[0] || user.initials || 'G').toUpperCase();

  const state = {
    studioTabId: studio.tabs[0].id,
    studioModeId: studio.tabs[0].modes[1]?.id || studio.tabs[0].modes[0].id,
    activeTopTab: 'recent',
    viewMode: 'grid', // 'grid' | 'list'
    searchQuery: '',
    showTutorial: true,
    items: initialItems.map((it) => ({ ...it })),
    selectedItemId: null
  };

  const root = document.createElement('div');
  root.id = section.id;
  root.className = 'ws-studio-shell';

  root.innerHTML = `
    <!-- LEFT STUDIO SIDEBAR -->
    <aside class="ws-studio-rail">
      <div class="ws-rail-top">
        <div class="ws-rail-brand-row">
          <a href="#/" class="ws-rail-brand" data-ws-go-landing title="Volver al Frontend">
            ${renderBrandLogoMarkup({ size: 'sm' })}
          </a>
          <span class="ws-preview-pill">${user.badge || 'Survey Lake'}</span>
        </div>

        <!-- Studio Mode Tabs: Query | Tabla | Documento -->
        <div class="ws-studio-tabs" data-studio-tabs role="tablist">
          ${studio.tabs
            .map(
              (t) => `
            <button type="button" class="ws-studio-tab ${t.id === state.studioTabId ? 'is-active' : ''}" data-studio-tab="${t.id}">
              ${t.label}
            </button>
          `
            )
            .join('')}
        </div>

        <!-- Quick Create Card -->
        <div class="ws-create-card" data-studio-card></div>

        <p class="ws-privacy-note">${studio.privacyNote}</p>

        <!-- Secondary Catalog Card -->
        <div class="ws-secondary-card">
          <p>${studio.secondaryCard.description}</p>
          <button type="button" class="ws-btn-dark-full" data-ws-config-lake>${studio.secondaryCard.ctaLabel}</button>
        </div>
      </div>

      <!-- User Footer -->
      <div class="ws-rail-footer">
        <div class="ws-rail-user">
          <span class="ws-avatar">${activeInitials}</span>
          <span class="ws-rail-email" title="${activeEmail}">${activeEmail}</span>
        </div>
        <button type="button" class="ws-signout-link" data-ws-signout>Salir</button>
      </div>
    </aside>

    <!-- RIGHT MAIN CANVAS -->
    <div class="ws-canvas-wrap">
      <header class="ws-canvas-header">
        <nav class="ws-top-tabs" data-top-tabs aria-label="Vistas del Workspace">
          ${topTabs
            .map(
              (t) => `
            <button type="button" class="ws-top-tab ${t.id === state.activeTopTab ? 'is-active' : ''}" data-top-tab="${t.id}">
              ${t.label}
            </button>
          `
            )
            .join('')}
        </nav>

        <div class="ws-canvas-controls">
          <div class="ws-search-box">
            <svg class="ws-search-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
              <circle cx="11" cy="11" r="7" />
              <line x1="20" y1="20" x2="16.65" y2="16.65" />
            </svg>
            <input type="text" class="ws-search-input" data-ws-search placeholder="${searchPlaceholder}" aria-label="Buscar en el Workspace" />
          </div>

          <div class="ws-view-switch" role="group" aria-label="Modo de vista">
            <button type="button" class="ws-view-btn is-active" data-view-mode="grid" title="Vista Grid">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                <rect x="3" y="3" width="7" height="7" rx="1.5" />
                <rect x="14" y="3" width="7" height="7" rx="1.5" />
                <rect x="3" y="14" width="7" height="7" rx="1.5" />
                <rect x="14" y="14" width="7" height="7" rx="1.5" />
              </svg>
            </button>
            <button type="button" class="ws-view-btn" data-view-mode="list" title="Vista Lista / Tabla">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                <line x1="4" y1="6" x2="20" y2="6" />
                <line x1="4" y1="12" x2="20" y2="12" />
                <line x1="4" y1="18" x2="20" y2="18" />
              </svg>
            </button>
          </div>
        </div>
      </header>

      <div class="ws-canvas-body">
        <div class="ws-toast-bar" data-ws-toast aria-live="polite"></div>
        <div class="ws-content-stage" data-ws-stage></div>
      </div>
    </div>

    <!-- RIGHT INSPECTOR DRAWER -->
    <aside class="ws-inspector" data-ws-inspector aria-hidden="true"></aside>
  `;

  // DOM refs
  const studioCardEl = root.querySelector('[data-studio-card]');
  const stageEl = root.querySelector('[data-ws-stage]');
  const inspectorEl = root.querySelector('[data-ws-inspector]');
  const searchInput = root.querySelector('[data-ws-search]');
  const toastEl = root.querySelector('[data-ws-toast]');

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('is-visible');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => toastEl.classList.remove('is-visible'), 2500);
  }

  function renderStudioCard() {
    const activeTab = studio.tabs.find((t) => t.id === state.studioTabId) || studio.tabs[0];
    if (!activeTab.modes.some((m) => m.id === state.studioModeId)) {
      state.studioModeId = activeTab.modes[1]?.id || activeTab.modes[0].id;
    }

    studioCardEl.innerHTML = `
      <h2 class="ws-create-title">${activeTab.cardTitle}</h2>
      <form class="ws-create-form" data-studio-form>
        <input
          type="text"
          name="projectName"
          class="ws-create-input"
          placeholder="${activeTab.placeholder}"
          autocomplete="off"
        />
        <div class="ws-mode-grid">
          ${activeTab.modes
            .map(
              (m) => `
            <button
              type="button"
              class="ws-mode-tile ${m.id === state.studioModeId ? 'is-selected' : ''}"
              data-mode-id="${m.id}"
            >
              <div class="ws-mode-thumb">${getModeMiniSvg(m.visual)}</div>
              <span class="ws-mode-label">${m.label}</span>
            </button>
          `
            )
            .join('')}
        </div>
        <button type="submit" class="ws-btn-coral-full">${activeTab.ctaLabel}</button>
      </form>
    `;

    studioCardEl.querySelectorAll('[data-mode-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.studioModeId = btn.dataset.modeId;
        renderStudioCard();
      });
    });

    studioCardEl.querySelector('[data-studio-form]').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = studioCardEl.querySelector('input[name="projectName"]');
      const rawName = String(input.value || '').trim();
      const name = rawName || activeTab.defaultName;

      const newItem = {
        id: `item-${Date.now()}`,
        name,
        type: activeTab.id,
        owner: activeEmail,
        roleLabel: 'Owner',
        relativeTime: 'just now',
        createdAt: 'Hoy',
        updatedAt: 'just now',
        favorite: false,
        section: 'workspace',
        preview: buildDefaultPreview(activeTab.id, name, state.studioModeId)
      };

      state.items.unshift(newItem);
      state.selectedItemId = newItem.id;
      input.value = '';
      renderStage();
      renderInspector();
      showToast(`Creado en tu Workspace: ${name}`);
    });
  }

  function getFilteredItems() {
    const q = state.searchQuery.trim().toLowerCase();
    return state.items
      .filter((item) => {
        if (state.activeTopTab === 'tables') return item.type === 'Table' || item.type === 'Query' || item.type === 'Folder';
        if (state.activeTopTab === 'documents') return item.type === 'Document';
        if (state.activeTopTab === 'favorites') return item.favorite;
        return true;
      })
      .filter((item) => (!q ? true : item.name.toLowerCase().includes(q) || item.type.toLowerCase().includes(q)));
  }

  function renderStage() {
    const rows = getFilteredItems();

    if (state.viewMode === 'list') {
      stageEl.innerHTML = `
        <div class="ws-list-wrap">
          <table class="ws-list-table">
            <thead>
              <tr>
                <th class="col-fav"></th>
                <th>Nombre</th>
                <th>Tipo</th>
                <th>Owner</th>
                <th>Actualizado</th>
              </tr>
            </thead>
            <tbody>
              ${
                rows.length === 0
                  ? `<tr><td colspan="5" class="ws-empty">No se encontraron elementos.</td></tr>`
                  : rows
                      .map(
                        (item) => `
                  <tr class="ws-list-row ${item.id === state.selectedItemId ? 'is-selected' : ''}" data-item-id="${item.id}">
                    <td class="col-fav">
                      <button type="button" class="ws-star-btn ${item.favorite ? 'is-fav' : ''}" data-fav-id="${item.id}" aria-label="Favorito">
                        ${item.favorite ? '★' : '☆'}
                      </button>
                    </td>
                    <td class="ws-list-name-cell">
                      <span class="ws-list-badge-ico type-${item.type.toLowerCase()}">${getMiniIcon(item.type)}</span>
                      <span class="ws-list-title">${item.name}</span>
                    </td>
                    <td><span class="ws-pill-type type-${item.type.toLowerCase()}">${item.type}</span></td>
                    <td class="ws-list-muted">${item.owner}</td>
                    <td class="ws-list-muted">${item.relativeTime}</td>
                  </tr>
                `
                      )
                      .join('')
              }
            </tbody>
          </table>
        </div>
      `;
      return;
    }

    // VISTA GRID ESTÉTICA (inspirada en source/desing folder.png)
    const tutorialHtml =
      state.showTutorial && !state.searchQuery && state.activeTopTab === 'recent'
        ? `
      <article class="ws-card ws-card-tutorial" data-tutorial-card>
        <div class="ws-card-thumb ws-thumb-tutorial">
          <button type="button" class="ws-card-dismiss" data-dismiss-tutorial aria-label="Ocultar guía">&times;</button>
          ${getGeoBotGuideSvg()}
        </div>
        <div class="ws-card-meta">
          <h3 class="ws-card-title">${tutorialCard.title}</h3>
          <span class="ws-card-link">${tutorialCard.linkLabel}</span>
        </div>
      </article>
    `
        : '';

    const cardsHtml =
      rows.length === 0
        ? `<div class="ws-empty-grid">No hay elementos que coincidan con tu búsqueda.</div>`
        : rows
            .map(
              (item) => `
        <article class="ws-card ${item.id === state.selectedItemId ? 'is-selected' : ''}" data-item-id="${item.id}">
          <div class="ws-card-thumb ws-thumb-${item.type.toLowerCase()}">
            <button type="button" class="ws-card-star ${item.favorite ? 'is-fav' : ''}" data-fav-id="${item.id}" title="Marcar favorito" aria-label="Favorito">
              ${item.favorite ? '★' : '☆'}
            </button>
            <span class="ws-card-kind-tag">${item.type}</span>
            ${getLargeCardSvg(item.type)}
          </div>
          <div class="ws-card-meta">
            <h3 class="ws-card-title" title="${item.name}">${item.name}</h3>
            <div class="ws-card-foot">
              <span class="ws-card-sub">Survey Lake · ${item.relativeTime}</span>
              <span class="ws-owner-pill">${item.roleLabel || 'Owner'}</span>
            </div>
          </div>
        </article>
      `
            )
            .join('');

    stageEl.innerHTML = `<div class="ws-card-grid">${tutorialHtml}${cardsHtml}</div>`;
  }

  function renderInspector() {
    const item = state.items.find((i) => i.id === state.selectedItemId);
    if (!item) {
      inspectorEl.classList.remove('is-open');
      inspectorEl.setAttribute('aria-hidden', 'true');
      inspectorEl.innerHTML = '';
      return;
    }

    inspectorEl.classList.add('is-open');
    inspectorEl.setAttribute('aria-hidden', 'false');

    const p = item.preview;
    let bodyHtml = '';

    if (p?.kind === 'query') {
      bodyHtml = `
        <div class="ws-insp-meta-row">
          <span class="ws-pill-type type-${item.type.toLowerCase()}">${p.language || item.type}</span>
          <span class="ws-insp-subtle">${p.rowsReturned || ''}</span>
        </div>
        <pre class="ws-code-block"><code>${escapeHtml(p.code)}</code></pre>
      `;
    } else if (p?.kind === 'table') {
      bodyHtml = `
        <div class="ws-mini-table-wrap">
          <table class="ws-mini-table">
            <thead>
              <tr>${p.columns.map((c) => `<th>${c}</th>`).join('')}</tr>
            </thead>
            <tbody>
              ${p.rows.map((r) => `<tr>${r.map((cell) => `<td>${cell}</td>`).join('')}</tr>`).join('')}
            </tbody>
          </table>
        </div>
      `;
    } else if (p?.kind === 'document') {
      bodyHtml = `
        <div class="ws-doc-card">
          <div class="ws-doc-lineage">${p.sourceQuery || 'Survey Lake'}</div>
          <h4>${p.docTitle || item.name}</h4>
          <p>${p.excerpt || ''}</p>
        </div>
      `;
    } else {
      bodyHtml = `
        <p class="ws-insp-summary">${p?.summary || 'Elemento del Survey Lake.'}</p>
        ${
          p?.stats
            ? `<div class="ws-stat-chips">${p.stats.map((s) => `<span class="ws-stat-chip">${s}</span>`).join('')}</div>`
            : ''
        }
      `;
    }

    inspectorEl.innerHTML = `
      <div class="ws-insp-header">
        <div class="ws-insp-title-wrap">
          <span class="ws-list-badge-ico type-${item.type.toLowerCase()}">${getMiniIcon(item.type)}</span>
          <h3 class="ws-insp-title">${item.name}</h3>
        </div>
        <button type="button" class="ws-insp-close" data-ws-close-insp aria-label="Cerrar inspector">&times;</button>
      </div>
      <div class="ws-insp-body">
        ${bodyHtml}
        <div class="ws-insp-details">
          <div><span>Tipo</span><strong>${item.type}</strong></div>
          <div><span>Owner</span><strong>${item.owner}</strong></div>
          <div><span>Actualizado</span><strong>${item.relativeTime}</strong></div>
        </div>
      </div>
    `;

    inspectorEl.querySelector('[data-ws-close-insp]')?.addEventListener('click', () => {
      state.selectedItemId = null;
      renderStage();
      renderInspector();
    });
  }

  // Studio tab switch
  root.querySelector('[data-studio-tabs]').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-studio-tab]');
    if (!btn) return;
    state.studioTabId = btn.dataset.studioTab;
    root.querySelectorAll('[data-studio-tab]').forEach((b) => b.classList.toggle('is-active', b === btn));
    renderStudioCard();
  });

  // Top tabs switch
  root.querySelector('[data-top-tabs]').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-top-tab]');
    if (!btn) return;
    state.activeTopTab = btn.dataset.topTab;
    root.querySelectorAll('[data-top-tab]').forEach((b) => b.classList.toggle('is-active', b === btn));
    renderStage();
  });

  // View mode switch (Grid / List)
  root.querySelectorAll('[data-view-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.viewMode = btn.dataset.viewMode;
      root.querySelectorAll('[data-view-mode]').forEach((b) => b.classList.toggle('is-active', b === btn));
      renderStage();
    });
  });

  // Search
  searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderStage();
  });

  // Stage clicks (cards, rows, stars, tutorial dismiss)
  stageEl.addEventListener('click', (e) => {
    if (e.target.closest('[data-dismiss-tutorial]')) {
      state.showTutorial = false;
      renderStage();
      return;
    }

    const favBtn = e.target.closest('[data-fav-id]');
    if (favBtn) {
      e.stopPropagation();
      const item = state.items.find((i) => i.id === favBtn.dataset.favId);
      if (item) {
        item.favorite = !item.favorite;
        renderStage();
      }
      return;
    }

    const tutorial = e.target.closest('[data-tutorial-card]');
    if (tutorial) {
      showToast('Tip: Crea una Query o haz clic en cualquier tarjeta para inspeccionarla.');
      return;
    }

    const cardOrRow = e.target.closest('[data-item-id]');
    if (cardOrRow) {
      state.selectedItemId = cardOrRow.dataset.itemId;
      renderStage();
      renderInspector();
    }
  });

  // Secondary button & Sign out
  root.querySelector('[data-ws-config-lake]').addEventListener('click', () => {
    showToast('Catálogo Survey Lake conectado (14 tablas disponibles).');
  });

  root.querySelector('[data-ws-signout]').addEventListener('click', () => actions.dispatch('sign-out'));
  root.querySelector('[data-ws-go-landing]').addEventListener('click', (e) => {
    e.preventDefault();
    actions.dispatch('sign-out');
  });

  renderStudioCard();
  renderStage();
  return root;
}

/* =========================================================
   LARGE AESTHETIC SVG ICONS FOR CARDS (Grid View)
   ========================================================= */
function getLargeCardSvg(type) {
  switch (type) {
    case 'Folder':
      return `
        <svg class="ws-card-art" width="76" height="62" viewBox="0 0 88 72" fill="none">
          <path d="M8 18C8 13.6 11.6 10 16 10H34L41 18H72C76.4 18 80 21.6 80 26V56C80 60.4 76.4 64 72 64H16C11.6 64 8 60.4 8 56V18Z" fill="#FFFFFF" stroke="#0B1F3B" stroke-width="2.6"/>
          <path d="M8 26H80V56C80 60.4 76.4 64 72 64H16C11.6 64 8 60.4 8 56V26Z" fill="#E0F4FE" stroke="#0B1F3B" stroke-width="2.6"/>
          <rect x="20" y="38" width="26" height="5" rx="2.5" fill="#1E3A8A" opacity="0.35"/>
          <rect x="20" y="47" width="16" height="4" rx="2" fill="#38BDF8"/>
        </svg>
      `;
    case 'Query':
      return `
        <svg class="ws-card-art" width="78" height="62" viewBox="0 0 88 72" fill="none">
          <rect x="8" y="10" width="72" height="52" rx="10" fill="#0B1F3B" stroke="#0B1F3B" stroke-width="2.4"/>
          <circle cx="18" cy="19" r="2.6" fill="#EF4444"/>
          <circle cx="26" cy="19" r="2.6" fill="#38BDF8"/>
          <path d="M18 33L24 38L18 43" stroke="#38BDF8" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
          <rect x="30" y="35" width="28" height="5" rx="2.5" fill="#FFFFFF" opacity="0.9"/>
          <rect x="18" y="48" width="44" height="4" rx="2" fill="#38BDF8" opacity="0.5"/>
        </svg>
      `;
    case 'Table':
      return `
        <svg class="ws-card-art" width="78" height="62" viewBox="0 0 88 72" fill="none">
          <rect x="8" y="10" width="72" height="52" rx="10" fill="#FFFFFF" stroke="#0B1F3B" stroke-width="2.5"/>
          <path d="M8 20C8 14.5 12.5 10 18 10H70C75.5 10 80 14.5 80 20V25H8V20Z" fill="#1E3A8A"/>
          <line x1="8" y1="38" x2="80" y2="38" stroke="#CBD5E1" stroke-width="2"/>
          <line x1="8" y1="50" x2="80" y2="50" stroke="#CBD5E1" stroke-width="2"/>
          <line x1="34" y1="25" x2="34" y2="62" stroke="#CBD5E1" stroke-width="2"/>
          <line x1="58" y1="25" x2="58" y2="62" stroke="#CBD5E1" stroke-width="2"/>
          <rect x="14" y="29" width="14" height="4.5" rx="2" fill="#38BDF8"/>
          <rect x="40" y="42" width="12" height="4" rx="2" fill="#0B1F3B" opacity="0.35"/>
        </svg>
      `;
    case 'Document':
      return `
        <svg class="ws-card-art" width="66" height="66" viewBox="0 0 76 76" fill="none">
          <path d="M16 10H48L62 24V64C62 67.3 59.3 70 56 70H16C12.7 70 10 67.3 10 64V16C10 12.7 12.7 10 16 10Z" fill="#FFFFFF" stroke="#0B1F3B" stroke-width="2.5" stroke-linejoin="round"/>
          <path d="M48 10V24H62" stroke="#0B1F3B" stroke-width="2.5" stroke-linejoin="round"/>
          <rect x="18" y="24" width="22" height="6" rx="3" fill="#EF4444"/>
          <rect x="18" y="37" width="36" height="4.5" rx="2.2" fill="#0B1F3B" opacity="0.22"/>
          <rect x="18" y="46" width="30" height="4.5" rx="2.2" fill="#0B1F3B" opacity="0.22"/>
          <rect x="18" y="55" width="22" height="4.5" rx="2.2" fill="#38BDF8"/>
        </svg>
      `;
    default:
      return `
        <svg class="ws-card-art" width="76" height="62" viewBox="0 0 88 72" fill="none">
          <rect x="10" y="10" width="68" height="52" rx="10" fill="#FFFFFF" stroke="#0B1F3B" stroke-width="2.5"/>
          <rect x="20" y="24" width="22" height="6" rx="3" fill="#38BDF8"/>
          <rect x="20" y="36" width="46" height="4.5" rx="2.2" fill="#0B1F3B" opacity="0.22"/>
          <rect x="20" y="46" width="32" height="4.5" rx="2.2" fill="#1E3A8A" opacity="0.4"/>
        </svg>
      `;
  }
}

function getGeoBotGuideSvg() {
  return `
    <svg class="ws-card-art" width="84" height="68" viewBox="0 0 120 92" fill="none">
      <rect x="24" y="66" width="72" height="12" rx="6" fill="#FFFFFF" stroke="#0B1F3B" stroke-width="3"/>
      <line x1="36" y1="72" x2="84" y2="72" stroke="#38BDF8" stroke-width="3" stroke-linecap="round"/>
      <path d="M36 58C24 58 14 49 14 38C14 28.5 21.5 20.5 31 18.6C35 9.8 45.8 4 58.5 4C71.2 4 82 9.8 86 18.6C95.5 20.5 103 28.5 103 38C103 49 93 58 81 58C74 63 66.5 65.5 58.5 65.5C50.5 65.5 43 63 36 58Z" fill="#FFFFFF" stroke="#0B1F3B" stroke-width="4.5" stroke-linejoin="round"/>
      <path d="M39 52C29.5 52 22 45.8 22 38C22 31 28 25.3 35.8 24.4L38 24.1L39 22C42.5 15.2 49.8 10.8 58.5 10.8C67.2 10.8 74.5 15.2 78 22L79 24.1L81.2 24.4C89 25.3 95 31 95 38C95 45.8 87.5 52 78 52C72 56 65.5 58 58.5 58C51.5 58 45 56 39 52Z" fill="#EF4444"/>
      <circle cx="48" cy="37" r="4.5" fill="#0B1F3B"/>
      <circle cx="69" cy="37" r="4.5" fill="#0B1F3B"/>
    </svg>
  `;
}

function getModeMiniSvg(visual) {
  if (visual === 'ai') {
    return `
      <svg width="86" height="54" viewBox="0 0 86 54" fill="none">
        <rect x="4" y="4" width="78" height="46" rx="7" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="1.5"/>
        <rect x="12" y="13" width="30" height="5" rx="2.5" fill="#0B1F3B"/>
        <rect x="12" y="22" width="44" height="4" rx="2" fill="#94A3B8"/>
        <rect x="12" y="32" width="22" height="8" rx="4" fill="#EF4444"/>
        <circle cx="66" cy="24" r="9" fill="#E0F4FE" stroke="#38BDF8" stroke-width="1.5"/>
        <path d="M66 19L67.3 22.7L71 24L67.3 25.3L66 29L64.7 25.3L61 24L64.7 22.7L66 19Z" fill="#1E3A8A"/>
      </svg>
    `;
  }
  if (visual === 'table' || visual === 'grid') {
    return `
      <svg width="86" height="54" viewBox="0 0 86 54" fill="none">
        <rect x="4" y="4" width="78" height="46" rx="7" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="1.5"/>
        <rect x="10" y="11" width="66" height="8" rx="3" fill="#1E3A8A"/>
        <rect x="10" y="23" width="20" height="8" rx="2" fill="#E0F4FE"/>
        <rect x="33" y="23" width="20" height="8" rx="2" fill="#F3F4F6"/>
        <rect x="56" y="23" width="20" height="8" rx="2" fill="#F3F4F6"/>
        <rect x="10" y="34" width="20" height="8" rx="2" fill="#F3F4F6"/>
        <rect x="33" y="34" width="43" height="8" rx="2" fill="#F3F4F6"/>
      </svg>
    `;
  }
  if (visual === 'doc' || visual === 'summary') {
    return `
      <svg width="86" height="54" viewBox="0 0 86 54" fill="none">
        <rect x="4" y="4" width="78" height="46" rx="7" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="1.5"/>
        <rect x="12" y="12" width="28" height="6" rx="3" fill="#EF4444"/>
        <rect x="12" y="22" width="60" height="4" rx="2" fill="#CBD5E1"/>
        <rect x="12" y="30" width="52" height="4" rx="2" fill="#CBD5E1"/>
        <rect x="12" y="38" width="32" height="4" rx="2" fill="#38BDF8"/>
      </svg>
    `;
  }
  // sql default
  return `
    <svg width="86" height="54" viewBox="0 0 86 54" fill="none">
      <rect x="4" y="4" width="78" height="46" rx="7" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1.5" stroke-dasharray="3 2"/>
      <rect x="12" y="13" width="24" height="5" rx="2.5" fill="#94A3B8"/>
      <rect x="12" y="23" width="56" height="4" rx="2" fill="#CBD5E1"/>
      <rect x="12" y="32" width="40" height="4" rx="2" fill="#CBD5E1"/>
    </svg>
  `;
}

function getMiniIcon(type) {
  switch (type) {
    case 'Folder':
      return '📁';
    case 'Query':
      return '>_';
    case 'Table':
      return '▦';
    case 'Document':
      return '📄';
    case 'Notebook':
      return '◫';
    default:
      return '◇';
  }
}

function buildDefaultPreview(type, name, modeId) {
  if (type === 'Query') {
    return {
      kind: 'query',
      language: modeId === 'ai' ? 'AI SQL' : 'SQL',
      code: `-- Query creada (${modeId}) en GeoBots Survey Lake\nSELECT region, COUNT(*) AS total\nFROM survey_lake.geih_2026\nGROUP BY region\nLIMIT 25;`,
      rowsReturned: 'Borrador listo para ejecutar'
    };
  }
  if (type === 'Table') {
    return {
      kind: 'table',
      columns: ['id', 'encuesta', 'periodo', 'estado'],
      rows: [
        ['001', 'GEIH', '2026-Q1', 'Activa'],
        ['002', 'Survey-Lake', '2026-Q1', 'Sincronizada']
      ]
    };
  }
  return {
    kind: 'document',
    docTitle: name,
    sourceQuery: 'Generado desde Survey Lake',
    excerpt: 'Documento creado desde el panel Studio de GeoBots, listo para vincular con tus tablas y queries.'
  };
}

function escapeHtml(str = '') {
  return str.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}
