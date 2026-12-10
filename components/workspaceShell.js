import { renderBrandLogoMarkup } from './brandLogo.js';

/**
 * Componente Workspace Shell (Capa 2)
 * Basado en source/workspace.png (Databricks-inspired), adaptado a GeoBots Survey Lake:
 * - Topbar con búsqueda global (CTRL + P), identidad GeoBots y cierre de sesión.
 * - Sidebar izquierdo (Home, Shared with me, Workspace, Favorites, Trash).
 * - Tabla filtrable de carpetas, queries, tablas, documentos y notebooks.
 * - Panel Inspector derecho para previsualizar SQL, tablas y documentos generados.
 */
export function renderWorkspaceShell(section, { actions, sessionUser }) {
  const { user, topbar, sidebar, breadcrumbs, createOptions, items: initialItems } = section.props;

  const activeEmail = sessionUser?.email || user.email;
  const activeInitials = (activeEmail?.[0] || user.initials || 'G').toUpperCase();

  // Estado reactivo local del Workspace
  const state = {
    activeNav: 'workspace',
    searchQuery: '',
    typeFilter: 'ALL',
    sortAsc: true,
    items: initialItems.map((it) => ({ ...it })),
    selectedItemId: null,
    sidebarCollapsed: false
  };

  const root = document.createElement('div');
  root.id = section.id;
  root.className = 'ws-shell';

  root.innerHTML = `
    <!-- TOPBAR -->
    <header class="ws-topbar">
      <div class="ws-topbar-left">
        <button type="button" class="ws-icon-toggle" data-ws-toggle-sidebar title="Mostrar/ocultar barra lateral" aria-label="Alternar barra lateral">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <line x1="9" y1="4" x2="9" y2="20" />
          </svg>
        </button>
        <a href="#/" class="ws-brand-link" data-ws-go-landing title="Volver al Frontend">
          ${renderBrandLogoMarkup({ size: 'sm' })}
        </a>
      </div>

      <div class="ws-topbar-search">
        <svg class="ws-search-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
          <circle cx="11" cy="11" r="7" />
          <line x1="20" y1="20" x2="16.65" y2="16.65" />
        </svg>
        <input
          type="text"
          class="ws-global-search-input"
          data-ws-global-search
          placeholder="${topbar.searchPlaceholder}"
          aria-label="Búsqueda global del Workspace"
        />
        <kbd class="ws-kbd">${topbar.shortcutHint}</kbd>
      </div>

      <div class="ws-topbar-right">
        <span class="ws-env-pill">${topbar.badgeLabel}</span>
        <span class="ws-user-chip" title="${activeEmail}">
          <span class="ws-avatar">${activeInitials}</span>
        </span>
        <button type="button" class="ws-signout-btn" data-ws-signout>${topbar.signOutLabel}</button>
      </div>
    </header>

    <!-- BODY: SIDEBAR + MAIN + INSPECTOR -->
    <div class="ws-layout">
      <aside class="ws-sidebar" data-ws-sidebar>
        <div class="ws-sidebar-title">${sidebar.title}</div>
        <nav class="ws-sidebar-nav" data-ws-nav aria-label="Navegación del Workspace">
          ${sidebar.items
            .map(
              (nav) => `
            <button type="button" class="ws-nav-btn ${nav.id === state.activeNav ? 'is-active' : ''}" data-nav-id="${nav.id}">
              <span class="ws-nav-icon">${getNavIcon(nav.icon)}</span>
              <span class="ws-nav-label">${nav.label}</span>
              <span class="ws-nav-count" data-count-for="${nav.id}"></span>
            </button>
          `
            )
            .join('')}
        </nav>
      </aside>

      <main class="ws-main">
        <div class="ws-header-row">
          <div>
            <div class="ws-breadcrumbs">
              ${breadcrumbs.map((b) => `<span>${b}</span>`).join('<span class="ws-crumb-sep">&gt;</span>')}
              <span class="ws-crumb-sep">&gt;</span>
              <span class="ws-crumb-current" data-ws-section-label>Workspace</span>
            </div>
            <h1 class="ws-user-heading">${activeEmail}</h1>
          </div>

          <div class="ws-header-actions">
            <button type="button" class="ws-btn-secondary" data-ws-share>Share</button>
            <div class="ws-create-wrap" data-ws-create-wrap>
              <button type="button" class="ws-btn-create" data-ws-create-trigger>
                <span>Create</span>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                  <polyline points="6 9 12 15 18 9" />
                </svg>
              </button>
              <div class="ws-create-menu" data-ws-create-menu>
                ${createOptions
                  .map(
                    (opt) => `
                  <button type="button" class="ws-create-item" data-create-type="${opt.type}" data-default-name="${opt.defaultName}">
                    <span class="ws-type-dot type-${opt.type.toLowerCase()}"></span>
                    <span>${opt.label}</span>
                  </button>
                `
                  )
                  .join('')}
              </div>
            </div>
          </div>
        </div>

        <!-- TOOLBAR FILTERS -->
        <div class="ws-toolbar">
          <div class="ws-table-search-wrap">
            <svg class="ws-search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
              <circle cx="11" cy="11" r="7" />
              <line x1="20" y1="20" x2="16.65" y2="16.65" />
            </svg>
            <input type="text" class="ws-table-search" data-ws-table-search placeholder="Search" aria-label="Filtrar elementos" />
          </div>

          <select class="ws-filter-select" data-ws-type-filter aria-label="Filtrar por tipo">
            <option value="ALL">Type: All</option>
            <option value="Folder">Folder</option>
            <option value="Query">Query</option>
            <option value="Table">Table</option>
            <option value="Document">Document</option>
            <option value="Notebook">Notebook</option>
            <option value="File">File</option>
          </select>

          <button type="button" class="ws-filter-btn" data-ws-sort-btn>
            <span>Name: A → Z</span>
          </button>

          <span class="ws-toast" data-ws-toast aria-live="polite"></span>
        </div>

        <!-- TABLE -->
        <div class="ws-table-wrap">
          <table class="ws-table">
            <thead>
              <tr>
                <th class="col-fav" aria-label="Favorito"></th>
                <th>Name</th>
                <th>Type</th>
                <th>Owner</th>
                <th>Created at</th>
                <th>Last updated at</th>
              </tr>
            </thead>
            <tbody data-ws-tbody></tbody>
          </table>
        </div>
      </main>

      <!-- RIGHT INSPECTOR DRAWER -->
      <aside class="ws-inspector" data-ws-inspector aria-hidden="true"></aside>
    </div>
  `;

  // Referencias DOM
  const tbody = root.querySelector('[data-ws-tbody]');
  const inspectorEl = root.querySelector('[data-ws-inspector]');
  const sectionLabelEl = root.querySelector('[data-ws-section-label]');
  const globalSearchInput = root.querySelector('[data-ws-global-search]');
  const tableSearchInput = root.querySelector('[data-ws-table-search]');
  const typeFilterSelect = root.querySelector('[data-ws-type-filter]');
  const sortBtn = root.querySelector('[data-ws-sort-btn]');
  const toastEl = root.querySelector('[data-ws-toast]');
  const sidebarEl = root.querySelector('[data-ws-sidebar]');
  const createWrap = root.querySelector('[data-ws-create-wrap]');

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('is-visible');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => toastEl.classList.remove('is-visible'), 2600);
  }

  function getFilteredItems() {
    const q = state.searchQuery.trim().toLowerCase();
    return state.items
      .filter((item) => {
        if (state.activeNav === 'favorites') return item.favorite && item.section !== 'trash';
        if (state.activeNav === 'shared') return item.section === 'shared';
        if (state.activeNav === 'trash') return item.section === 'trash';
        // home & workspace muestran activos no eliminados
        return item.section !== 'trash';
      })
      .filter((item) => (state.typeFilter === 'ALL' ? true : item.type === state.typeFilter))
      .filter((item) => (!q ? true : item.name.toLowerCase().includes(q) || item.type.toLowerCase().includes(q)))
      .sort((a, b) => {
        // Carpetas primero como en Databricks/Drive
        if (a.type === 'Folder' && b.type !== 'Folder') return -1;
        if (a.type !== 'Folder' && b.type === 'Folder') return 1;
        return state.sortAsc ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name);
      });
  }

  function updateSidebarCounts() {
    const counts = {
      home: state.items.filter((i) => i.section !== 'trash').length,
      shared: state.items.filter((i) => i.section === 'shared').length,
      workspace: state.items.filter((i) => i.section === 'workspace').length,
      favorites: state.items.filter((i) => i.favorite && i.section !== 'trash').length,
      trash: state.items.filter((i) => i.section === 'trash').length
    };
    Object.entries(counts).forEach(([id, count]) => {
      const el = root.querySelector(`[data-count-for="${id}"]`);
      if (el) el.textContent = count > 0 ? String(count) : '';
    });
  }

  function renderTable() {
    updateSidebarCounts();
    const rows = getFilteredItems();

    if (rows.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6" class="ws-empty-row">No se encontraron elementos en esta vista.</td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = rows
      .map(
        (item) => `
      <tr class="ws-row ${item.id === state.selectedItemId ? 'is-selected' : ''}" data-item-id="${item.id}">
        <td class="col-fav">
          <button type="button" class="ws-star-btn ${item.favorite ? 'is-fav' : ''}" data-fav-id="${item.id}" title="Marcar favorito" aria-label="Marcar favorito">
            ${item.favorite ? '★' : '☆'}
          </button>
        </td>
        <td class="col-name">
          <span class="ws-item-icon type-${item.type.toLowerCase()}">${getItemIcon(item.type)}</span>
          <span class="ws-item-link">${item.name}</span>
        </td>
        <td><span class="ws-type-badge type-${item.type.toLowerCase()}">${item.type}</span></td>
        <td class="col-muted">${item.owner}</td>
        <td class="col-muted">${item.createdAt}</td>
        <td class="col-muted">${item.updatedAt}</td>
      </tr>
    `
      )
      .join('');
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

    let bodyHtml = '';
    const p = item.preview;

    if (p?.kind === 'query') {
      bodyHtml = `
        <div class="ws-insp-meta-row">
          <span class="ws-type-badge type-${item.type.toLowerCase()}">${p.language || item.type}</span>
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
          <span class="ws-item-icon type-${item.type.toLowerCase()}">${getItemIcon(item.type)}</span>
          <h3 class="ws-insp-title">${item.name}</h3>
        </div>
        <button type="button" class="ws-insp-close" data-ws-close-insp aria-label="Cerrar inspector">&times;</button>
      </div>
      <div class="ws-insp-body">
        ${bodyHtml}
        <div class="ws-insp-details">
          <div><span>Owner</span><strong>${item.owner}</strong></div>
          <div><span>Created</span><strong>${item.createdAt}</strong></div>
          <div><span>Updated</span><strong>${item.updatedAt}</strong></div>
        </div>
      </div>
    `;

    inspectorEl.querySelector('[data-ws-close-insp]')?.addEventListener('click', () => {
      state.selectedItemId = null;
      renderTable();
      renderInspector();
    });
  }

  // Eventos de tabla (selección + favorito)
  tbody.addEventListener('click', (e) => {
    const favBtn = e.target.closest('[data-fav-id]');
    if (favBtn) {
      e.stopPropagation();
      const id = favBtn.dataset.favId;
      const item = state.items.find((i) => i.id === id);
      if (item) {
        item.favorite = !item.favorite;
        renderTable();
      }
      return;
    }

    const row = e.target.closest('[data-item-id]');
    if (row) {
      state.selectedItemId = row.dataset.itemId;
      renderTable();
      renderInspector();
    }
  });

  // Navegación del Sidebar
  root.querySelector('[data-ws-nav]').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-nav-id]');
    if (!btn) return;
    state.activeNav = btn.dataset.navId;
    root.querySelectorAll('.ws-nav-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
    sectionLabelEl.textContent = btn.querySelector('.ws-nav-label').textContent;
    renderTable();
  });

  // Toggle sidebar
  root.querySelector('[data-ws-toggle-sidebar]').addEventListener('click', () => {
    state.sidebarCollapsed = !state.sidebarCollapsed;
    sidebarEl.classList.toggle('is-collapsed', state.sidebarCollapsed);
  });

  // Búsquedas sincronizadas
  function handleSearch(val) {
    state.searchQuery = val;
    if (globalSearchInput.value !== val) globalSearchInput.value = val;
    if (tableSearchInput.value !== val) tableSearchInput.value = val;
    renderTable();
  }
  globalSearchInput.addEventListener('input', (e) => handleSearch(e.target.value));
  tableSearchInput.addEventListener('input', (e) => handleSearch(e.target.value));

  // Atajo CTRL + P para enfocar búsqueda global
  const onKeyDown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
      if (!document.body.contains(root)) {
        document.removeEventListener('keydown', onKeyDown);
        return;
      }
      e.preventDefault();
      globalSearchInput.focus();
    }
  };
  document.addEventListener('keydown', onKeyDown);

  // Filtro de tipo & ordenamiento
  typeFilterSelect.addEventListener('change', (e) => {
    state.typeFilter = e.target.value;
    renderTable();
  });

  sortBtn.addEventListener('click', () => {
    state.sortAsc = !state.sortAsc;
    sortBtn.querySelector('span').textContent = state.sortAsc ? 'Name: A → Z' : 'Name: Z → A';
    renderTable();
  });

  // Botón Share
  root.querySelector('[data-ws-share]').addEventListener('click', () => {
    showToast('Enlace del Workspace copiado (modo local).');
  });

  // Menú Create (crea elementos reales en el estado)
  root.querySelector('[data-ws-create-trigger]').addEventListener('click', (e) => {
    e.stopPropagation();
    createWrap.classList.toggle('is-open');
  });

  document.addEventListener('click', () => {
    createWrap.classList.remove('is-open');
  });

  root.querySelector('[data-ws-create-menu]').addEventListener('click', (e) => {
    const opt = e.target.closest('[data-create-type]');
    if (!opt) return;
    const type = opt.dataset.createType;
    const defaultName = opt.dataset.defaultName;
    const nowLabel = 'Just now';
    const newItem = {
      id: `item-${Date.now()}`,
      name: defaultName,
      type,
      owner: activeEmail,
      createdAt: nowLabel,
      updatedAt: nowLabel,
      favorite: false,
      section: 'workspace',
      preview: buildDefaultPreview(type, defaultName)
    };
    state.items.unshift(newItem);
    state.activeNav = 'workspace';
    state.selectedItemId = newItem.id;
    createWrap.classList.remove('is-open');
    renderTable();
    renderInspector();
    showToast(`Creado: ${defaultName}`);
  });

  // Navegación de regreso al Frontend (Sign Out / Brand)
  root.querySelector('[data-ws-signout]').addEventListener('click', () => {
    actions.dispatch('sign-out');
  });

  root.querySelector('[data-ws-go-landing]').addEventListener('click', (e) => {
    e.preventDefault();
    actions.dispatch('sign-out');
  });

  renderTable();
  return root;
}

function buildDefaultPreview(type, name) {
  if (type === 'Query') {
    return {
      kind: 'query',
      language: 'SQL',
      code: `-- Nueva query en GeoBots Survey Lake\nSELECT *\nFROM survey_lake.geih_2026\nLIMIT 25;`,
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
  if (type === 'Document') {
    return {
      kind: 'document',
      docTitle: name,
      sourceQuery: 'Generado desde Survey Lake',
      excerpt: 'Plantilla lista para enlazar con las tablas y queries seleccionadas en tu Workspace.'
    };
  }
  return {
    kind: 'folder',
    summary: `Carpeta "${name}" creada en tu Workspace de GeoBots.`,
    stats: ['0 elementos']
  };
}

function getNavIcon(icon) {
  switch (icon) {
    case 'home':
      return '⌂';
    case 'users':
      return '◎';
    case 'folder':
      return '▤';
    case 'star':
      return '★';
    case 'trash':
      return '⌫';
    default:
      return '•';
  }
}

function getItemIcon(type) {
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

function escapeHtml(str = '') {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}
