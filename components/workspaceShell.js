import { renderBrandLogoMarkup } from './brandLogo.js';
import { workspaceApi } from '../engine/apiClient.js';
import {
  createDefaultNotebookConfig,
  renderQueryNotebook
} from './queryNotebook.js';

/**
 * Componente Workspace Shell v3 (Capa 2)
 * - Navegación izquierda: Workspace, Survey Lake, Documentos y Favoritos.
 * - Entry point en Workspace: Carpetas (Folders). Al abrir una carpeta se
 *   muestra su contenido: Queries, Scripts, Tablas, Excel y Word.
 * - Conectado al backend FastAPI (/api/workspace, /api/lake, /api/query) con fallback local.
 */
export function renderWorkspaceShell(section, { actions, sessionUser, backendConnected = false }) {
  const {
    user,
    leftNav,
    studio,
    searchPlaceholder,
    tutorialCard,
    folders: initialFolders,
    lakeStatus,
    navCounts: initialNavCounts
  } = section.props;

  const isLive = Boolean(backendConnected);
  const activeEmail = sessionUser?.email || user.email;
  const activeInitials = (activeEmail?.[0] || user.initials || 'G').toUpperCase();

  const state = {
    activeNav: leftNav[0]?.id || 'survey-lake', // 'survey-lake' | 'workspace' | 'documents' | 'favorites'
    openFolderId: null,     // null = root folders; string = inside that folder
    createType: studio.folderCreateTabs[0].id,
    viewMode: 'grid',       // 'grid' | 'list'
    searchQuery: '',
    typeFilter: 'ALL',      // 'ALL' | 'Query' | 'Script' | 'Table' | 'Excel' | 'Word'
    sortMode: 'default',    // 'default' | 'az' | 'za'
    showTutorial: !isLive,
    folders: initialFolders.map((f) => ({
      ...f,
      loaded: isLive ? Boolean(f.loaded) : true,
      childrenCount: f.childrenCount ?? (f.children || []).length,
      children: (f.children || []).map((c) => ({ ...c }))
    })),
    selectedFileId: null,
    detailTab: 'overview',  // 'overview' | 'details'
    // Lazy on-demand caches
    navCounts: initialNavCounts ? { ...initialNavCounts } : null,
    viewItems: { documents: null, favorites: null },
    loadingFolderId: null,
    loadingView: null,
    runResults: new Map(),
    tableSchemas: new Map(),
    livePreviews: new Map(),
    loadingPreviewIds: new Set(),
    busyAction: false
  };

  const root = document.createElement('div');
  root.id = section.id;
  root.className = 'ws-studio-shell';

  root.innerHTML = `
    <!-- LEFT RAIL: BRAND + NAVIGATION + CONTEXTUAL CREATE -->
    <aside class="ws-studio-rail">
      <div class="ws-rail-top">
        <div class="ws-rail-brand-row">
          <a href="#/" class="ws-rail-brand" data-ws-go-landing title="Volver al Frontend">
            ${renderBrandLogoMarkup({ size: 'sm' })}
          </a>
          <span class="ws-preview-pill ${isLive && lakeStatus?.connected ? 'is-live' : ''}" title="${
            isLive && lakeStatus?.lakeRoot ? `Conectado a ${lakeStatus.lakeRoot}` : 'Modo local'
          }">${isLive && lakeStatus?.connected ? 'Lake Live' : user.badge || 'Survey Lake'}</span>
        </div>

        <!-- Navegación principal izquierda -->
        <nav class="ws-left-nav" data-left-nav aria-label="Secciones del Workspace">
          ${leftNav
            .map(
              (item) => `
            <button type="button" class="ws-left-nav-btn ${item.id === state.activeNav ? 'is-active' : ''}" data-nav-id="${item.id}">
              <span class="ws-left-nav-ico">${getLeftNavSvg(item.icon)}</span>
              <span class="ws-left-nav-label">${item.label}</span>
              <span class="ws-left-nav-count" data-nav-count="${item.id}"></span>
            </button>
          `
            )
            .join('')}
        </nav>
      </div>

      <!-- Pie con usuario y Salir -->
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
        <div class="ws-breadcrumb-bar" data-ws-breadcrumbs></div>

        <div class="ws-canvas-controls">
          <div class="ws-search-box">
            <svg class="ws-search-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
              <circle cx="11" cy="11" r="7" />
              <line x1="20" y1="20" x2="16.65" y2="16.65" />
            </svg>
            <input type="text" class="ws-search-input" data-ws-search placeholder="${searchPlaceholder}" aria-label="Buscar en el Workspace" />
            <kbd class="ws-search-kbd">CTRL+P</kbd>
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
            <button type="button" class="ws-view-btn" data-view-mode="list" title="Vista Lista">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                <line x1="4" y1="6" x2="20" y2="6" />
                <line x1="4" y1="12" x2="20" y2="12" />
                <line x1="4" y1="18" x2="20" y2="18" />
              </svg>
            </button>
          </div>

          <div class="ws-header-create-slot" data-studio-card></div>
        </div>
      </header>

      <div class="ws-canvas-body">
        <div class="ws-utility-strip" data-ws-filters></div>
        <div class="ws-toast-bar" data-ws-toast aria-live="polite"></div>
        <div class="ws-content-stage" data-ws-stage></div>
        <section class="ws-detail-page" data-ws-inspector aria-hidden="true"></section>
      </div>
    </div>

    <!-- PLATFORM CONFIRM DIALOG -->
    <div class="ws-confirm-backdrop" data-ws-confirm-backdrop aria-hidden="true"></div>
  `;

  // DOM refs
  const studioCardEl = root.querySelector('[data-studio-card]');
  const canvasWrapEl = root.querySelector('.ws-canvas-wrap');
  const breadcrumbsEl = root.querySelector('[data-ws-breadcrumbs]');
  const stageEl = root.querySelector('[data-ws-stage]');
  const filtersEl = root.querySelector('[data-ws-filters]');
  const inspectorEl = root.querySelector('[data-ws-inspector]');
  const confirmBackdropEl = root.querySelector('[data-ws-confirm-backdrop]');
  const searchInput = root.querySelector('[data-ws-search]');
  const toastEl = root.querySelector('[data-ws-toast]');

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('is-visible');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => toastEl.classList.remove('is-visible'), 2500);
  }

  function getOpenFolder() {
    return state.folders.find((f) => f.id === state.openFolderId) || null;
  }

  function isLakeFolder(folder) {
    if (!folder) return false;
    return (
      folder.source === 'lake' ||
      folder.source === 'catalog' ||
      String(folder.id || '').startsWith('folder-survey-') ||
      folder.id === 'folder-lake-catalog'
    );
  }

  function getWorkspaceFolders() {
    return state.folders.filter((f) => !isLakeFolder(f) && !f.parentId);
  }

  function registerFolderRecord(folderObj) {
    if (!folderObj || !folderObj.id) return folderObj;
    const existing = state.folders.find((f) => f.id === folderObj.id);
    if (existing) {
      Object.assign(existing, {
        name: folderObj.name,
        parentId: folderObj.parentId ?? existing.parentId ?? null,
        childrenCount: folderObj.childrenCount ?? existing.childrenCount ?? 0,
        favorite: folderObj.favorite ?? existing.favorite ?? false,
        relativeTime: folderObj.relativeTime ?? existing.relativeTime
      });
      return existing;
    }
    const normalized = {
      ...folderObj,
      parentId: folderObj.parentId ?? null,
      children: Array.isArray(folderObj.children) ? folderObj.children : []
    };
    state.folders.push(normalized);
    return normalized;
  }

  function getFolderAncestors(folder) {
    const chain = [];
    const seen = new Set();
    let curr = folder;
    while (curr && curr.parentId && !seen.has(curr.parentId)) {
      seen.add(curr.parentId);
      const parent = state.folders.find((f) => f.id === curr.parentId);
      if (!parent) break;
      chain.unshift(parent);
      curr = parent;
    }
    return chain;
  }

  function getLakeFolders() {
    return state.folders.filter((f) => isLakeFolder(f));
  }

  function isNotebookFile(file) {
    if (!file) return false;
    const name = String(file.name || '').toLowerCase();
    if (file.type === 'Notebook' || name.includes('.gbnb') || file.preview?.kind === 'notebook') {
      return true;
    }
    const rawCode = typeof file.preview?.code === 'string' ? file.preview.code.trim() : '';
    if (rawCode.startsWith('{') && (rawCode.includes('"cells"') || rawCode.includes('"source"'))) {
      try {
        const parsed = JSON.parse(rawCode);
        return Boolean(parsed && (Array.isArray(parsed.cells) || parsed.source));
      } catch {
        return false;
      }
    }
    return false;
  }

  function getAvailableLakeTables() {
    const tables = [];
    for (const folder of getLakeFolders()) {
      for (const child of folder.children || []) {
        if (child.lakeRef) {
          const cachedSchema = state.tableSchemas.get(child.id);
          const cols =
            cachedSchema && !cachedSchema.error
              ? cachedSchema.rows.map((r) => String(r[0]))
              : [];
          tables.push({
            id: child.id,
            survey: child.lakeRef.survey,
            table: child.lakeRef.table,
            viewName: child.lakeRef.viewName,
            columns: cols
          });
        }
      }
    }
    return tables;
  }

  async function ensureAllLakeFoldersLoaded() {
    if (!isLive) return;
    const unloaded = getLakeFolders().filter((f) => f.source === 'lake' && !f.loaded);
    if (unloaded.length === 0) return;
    await Promise.all(
      unloaded.map(async (folder) => {
        try {
          const data = await workspaceApi.getFolderItems(folder.id);
          folder.children = (data.items || []).map((c) => ({ ...c }));
          folder.childrenCount = folder.children.length;
          folder.loaded = true;
        } catch {
          // ignore individual folder errors
        }
      })
    );
  }

  async function createVisualNotebook({ targetFolder = null, name = '', presetSource = null } = {}) {
    await ensureAllLakeFoldersLoaded();

    let folder =
      targetFolder && !isLakeFolder(targetFolder)
        ? targetFolder
        : getWorkspaceFolders()[0] || null;

    if (!folder) {
      if (isLive) {
        folder = await ensureTargetWorkspaceFolder(null, 'Notebooks');
      } else {
        folder = {
          id: `folder-${Date.now()}`,
          name: 'Notebooks',
          type: 'Folder',
          owner: activeEmail,
          roleLabel: 'Owner',
          relativeTime: 'just now',
          favorite: false,
          source: 'workspace',
          loaded: true,
          childrenCount: 0,
          children: []
        };
        state.folders.unshift(folder);
      }
    }

    const availableTables = getAvailableLakeTables();
    const effectivePreset =
      presetSource ||
      (availableTables[0]
        ? {
            survey: availableTables[0].survey,
            table: availableTables[0].table,
            viewName: availableTables[0].viewName,
            columns: availableTables[0].columns || []
          }
        : {});

    const shortStem = (str) =>
      String(str || '')
        .replace(/\.gbnb$/i, '')
        .slice(0, 14)
        .replace(/_+$/g, '');

    const baseName = name
      ? shortStem(name)
      : presetSource?.table
        ? `nb_${shortStem(presetSource.table).slice(0, 11)}`
        : `nb_${shortStem(effectivePreset?.survey || 'lake').toLowerCase()}`;
    const nbName = `${baseName || 'notebook'}.gbnb`;

    const nbConfig = createDefaultNotebookConfig(effectivePreset);
    const jsonContent = JSON.stringify(nbConfig, null, 2);

    let created;
    if (isLive) {
      try {
        created = await workspaceApi.createFile(folder.id, {
          name: nbName,
          type: 'Notebook',
          owner: activeEmail,
          content: jsonContent
        });
        created.type = 'Notebook';
        created.preview = { kind: 'notebook', config: nbConfig };
      } catch (err) {
        showToast(`Error creando notebook: ${err.message}`);
        return;
      }
    } else {
      created = {
        id: `nb-${Date.now()}`,
        name: nbName,
        type: 'Notebook',
        owner: activeEmail,
        roleLabel: 'Owner',
        relativeTime: 'just now',
        favorite: false,
        source: 'workspace',
        preview: { kind: 'notebook', config: nbConfig }
      };
    }

    folder.children.unshift(created);
    folder.childrenCount = folder.children.length;
    folder.loaded = true;
    state.activeNav = 'workspace';
    state.openFolderId = folder.id;
    state.selectedFileId = created.id;
    state.detailTab = 'overview';
    root
      .querySelectorAll('[data-nav-id]')
      .forEach((b) => b.classList.toggle('is-active', b.dataset.navId === 'workspace'));
    renderAll();
    showToast(`Notebook abierto: ${created.name}`);
  }

  function getFolderCount(folder) {
    if (!folder) return 0;
    return folder.loaded ? folder.children.length : (folder.childrenCount ?? folder.children.length);
  }

  function getAllFilesWithFolder() {
    const fromFolders = state.folders.flatMap((folder) =>
      folder.children.map((file) => ({
        ...file,
        parentFolderId: file.parentFolderId || folder.id,
        parentFolderName: file.parentFolderName || folder.name
      }))
    );
    const seen = new Set(fromFolders.map((f) => f.id));
    for (const key of ['documents', 'favorites']) {
      const list = state.viewItems[key];
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (item.type !== 'Folder' && !seen.has(item.id)) {
          seen.add(item.id);
          fromFolders.push(item);
        }
      }
    }
    return fromFolders;
  }

  async function ensureFolderLoaded(folder) {
    if (!isLive || !folder || folder.loaded) return;
    if (state.loadingFolderId === folder.id) return;
    state.loadingFolderId = folder.id;
    renderStage();
    try {
      const data = await workspaceApi.getFolderItems(folder.id);
      folder.children = (data.items || []).map((c) => {
        const item = { ...c };
        if (item.type === 'Folder') {
          item.parentId = item.parentId ?? folder.id;
          return registerFolderRecord(item);
        }
        if (String(item.name || '').toLowerCase().includes('.gbnb')) {
          item.type = 'Notebook';
        }
        return item;
      });
      folder.childrenCount = folder.children.length;
      folder.loaded = true;
    } catch (err) {
      showToast(`Error cargando ${folder.name}: ${err.message}`);
    } finally {
      if (state.loadingFolderId === folder.id) {
        state.loadingFolderId = null;
      }
      renderAll();
    }
  }

  async function ensureViewLoaded(viewName, force = false) {
    if (!isLive || (viewName !== 'documents' && viewName !== 'favorites')) return;
    if (!force && state.viewItems[viewName] !== null) return;
    state.loadingView = viewName;
    renderStage();
    try {
      const data = await workspaceApi.getViewItems(viewName);
      state.viewItems[viewName] = (data.items || []).map((it) => ({ ...it }));
      if (state.navCounts) {
        state.navCounts[viewName] = state.viewItems[viewName].length;
      }
    } catch (err) {
      showToast(`Error cargando ${viewName}: ${err.message}`);
      state.viewItems[viewName] = [];
    } finally {
      if (state.loadingView === viewName) {
        state.loadingView = null;
      }
      renderAll();
    }
  }

  function invalidateLazyViews() {
    state.viewItems.documents = null;
    state.viewItems.favorites = null;
  }

  function updateNavCounts() {
    const wsFolders = getWorkspaceFolders();
    const lakeFolders = getLakeFolders();
    const allFiles = getAllFilesWithFolder();
    const docCount =
      state.viewItems.documents !== null
        ? state.viewItems.documents.length
        : state.navCounts?.documents ?? allFiles.filter((f) => ['Excel', 'Word'].includes(f.type)).length;
    const favCount =
      state.viewItems.favorites !== null
        ? state.viewItems.favorites.length
        : state.navCounts?.favorites ??
          state.folders.filter((f) => f.favorite).length + allFiles.filter((f) => f.favorite).length;

    const counts = {
      'survey-lake': lakeFolders.length,
      workspace: wsFolders.length,
      documents: docCount,
      favorites: favCount
    };
    Object.entries(counts).forEach(([id, count]) => {
      const el = root.querySelector(`[data-nav-count="${id}"]`);
      if (el) el.textContent = String(count);
    });

    renderFilterControls();
  }

  function renderFilterControls() {
    if (!filtersEl) return;
    const openFolder = getOpenFolder();
    const showTypePills = Boolean(openFolder) || state.activeNav === 'documents' || state.activeNav === 'favorites';
    const typeOptions =
      state.activeNav === 'documents'
        ? ['ALL', 'Excel', 'Word']
        : ['ALL', 'Query', 'Script', 'Table', 'Excel', 'Word'];

    const sortLabel =
      state.sortMode === 'az' ? 'A → Z' : state.sortMode === 'za' ? 'Z → A' : 'Orden';

    filtersEl.innerHTML = `
      ${
        showTypePills
          ? `<div class="ws-filter-pills" data-type-filter-pills>
               ${typeOptions
                 .map(
                   (t) => `
                 <button type="button" class="ws-filter-pill ${state.typeFilter === t ? 'is-active' : ''}" data-filter-type="${t}">
                   ${t === 'ALL' ? 'Todos' : t}
                 </button>
               `
                 )
                 .join('')}
             </div>`
          : ''
      }
      <button type="button" class="ws-sort-pill ${state.sortMode !== 'default' ? 'is-active' : ''}" data-sort-toggle title="Ordenar por nombre">
        <span>${sortLabel}</span>
      </button>
    `;

    filtersEl.querySelectorAll('[data-filter-type]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.typeFilter = btn.dataset.filterType;
        renderFilterControls();
        renderStage();
      });
    });

    filtersEl.querySelector('[data-sort-toggle]')?.addEventListener('click', () => {
      state.sortMode = state.sortMode === 'default' ? 'az' : state.sortMode === 'az' ? 'za' : 'default';
      renderFilterControls();
      renderStage();
    });
  }

  function isRemovableItem(item) {
    if (!item) return false;
    if (item.source === 'lake' || item.source === 'catalog') return false;
    if (isLive) return item.source === 'workspace';
    return true;
  }

  function showConfirmModal({ title, detail, confirmLabel = 'Eliminar', cancelLabel = 'Cancelar' }) {
    return new Promise((resolve) => {
      confirmBackdropEl.innerHTML = `
        <div class="ws-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="ws-confirm-title">
          <div class="ws-confirm-icon" aria-hidden="true">${getTrashSvg()}</div>
          <h3 id="ws-confirm-title" class="ws-confirm-title">${escapeHtml(title)}</h3>
          ${detail ? `<p class="ws-confirm-detail">${escapeHtml(detail)}</p>` : ''}
          <div class="ws-confirm-actions">
            <button type="button" class="ws-confirm-cancel" data-confirm-cancel>${escapeHtml(cancelLabel)}</button>
            <button type="button" class="ws-confirm-danger" data-confirm-ok>${escapeHtml(confirmLabel)}</button>
          </div>
        </div>
      `;

      let closed = false;
      const cleanup = (accepted) => {
        if (closed) return;
        closed = true;
        document.removeEventListener('keydown', onKeyDown);
        confirmBackdropEl.classList.remove('is-open');
        confirmBackdropEl.classList.add('is-closing');
        confirmBackdropEl.setAttribute('aria-hidden', 'true');
        setTimeout(() => {
          confirmBackdropEl.classList.remove('is-closing');
          confirmBackdropEl.innerHTML = '';
          resolve(accepted);
        }, 180);
      };

      const onKeyDown = (e) => {
        if (e.key === 'Escape') cleanup(false);
      };

      confirmBackdropEl.onclick = (e) => {
        if (e.target === confirmBackdropEl) cleanup(false);
      };
      confirmBackdropEl.querySelector('[data-confirm-cancel]')?.addEventListener('click', () => cleanup(false));
      confirmBackdropEl.querySelector('[data-confirm-ok]')?.addEventListener('click', () => cleanup(true));

      document.addEventListener('keydown', onKeyDown);
      confirmBackdropEl.setAttribute('aria-hidden', 'false');
      // Double rAF so the browser paints the initial scale(0.92)/opacity:0 state before animating in
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          confirmBackdropEl.classList.add('is-open');
          confirmBackdropEl.querySelector('[data-confirm-cancel]')?.focus();
        });
      });
    });
  }

  function animateItemRemoval(itemId) {
    return new Promise((resolve) => {
      const el = stageEl.querySelector(`[data-item-id="${CSS.escape(itemId)}"]`);
      if (!el) {
        resolve();
        return;
      }
      el.classList.add('is-removing');
      setTimeout(resolve, 220);
    });
  }

  async function handleRemoveItem(id, kind) {
    if (kind === 'folder') {
      const folder = state.folders.find((f) => f.id === id);
      if (!folder || !isRemovableItem(folder)) return;
      const count = folder.children?.length || 0;
      const detail =
        count > 0
          ? `También se eliminarán sus ${count} archivo${count === 1 ? '' : 's'} de forma permanente.`
          : 'Esta acción eliminará el folder de tu Workspace.';
      const confirmed = await showConfirmModal({
        title: `¿Quieres eliminar el folder "${folder.name}"?`,
        detail,
        confirmLabel: 'Eliminar folder'
      });
      if (!confirmed) return;

      try {
        if (isLive) {
          await workspaceApi.deleteFolder(folder.id);
        }
        await animateItemRemoval(folder.id);
        const parentId = folder.parentId || null;
        // Remove folder and any descendant folders from state.folders
        const toRemove = new Set([folder.id]);
        let added = true;
        while (added) {
          added = false;
          for (const f of state.folders) {
            if (f.parentId && toRemove.has(f.parentId) && !toRemove.has(f.id)) {
              toRemove.add(f.id);
              added = true;
            }
          }
        }
        state.folders = state.folders.filter((f) => !toRemove.has(f.id));
        if (parentId) {
          const parentFolder = state.folders.find((f) => f.id === parentId);
          if (parentFolder && Array.isArray(parentFolder.children)) {
            parentFolder.children = parentFolder.children.filter((c) => c.id !== folder.id);
            parentFolder.childrenCount = parentFolder.children.length;
          }
        }
        invalidateLazyViews();
        if (toRemove.has(state.openFolderId)) {
          state.openFolderId = parentId;
          state.selectedFileId = null;
        }
        renderAll();
        showToast(`Se eliminó el folder "${folder.name}"`);
      } catch (err) {
        showToast(`Error eliminando folder: ${err.message}`);
      }
      return;
    }

    const file = getAllFilesWithFolder().find((f) => f.id === id);
    if (!file || !isRemovableItem(file)) return;
    const confirmed = await showConfirmModal({
      title: `¿Quieres eliminar "${file.name}"?`,
      detail: 'El archivo se eliminará de forma permanente de tu Workspace.',
      confirmLabel: 'Eliminar archivo'
    });
    if (!confirmed) return;

    try {
      if (isLive) {
        await workspaceApi.deleteFile(file.id);
      }
      await animateItemRemoval(file.id);
      for (const f of state.folders) {
        const before = f.children.length;
        f.children = f.children.filter((c) => c.id !== file.id);
        if (f.children.length !== before) {
          f.childrenCount = f.children.length;
        }
      }
      if (state.navCounts && ['Excel', 'Word'].includes(file.type)) {
        state.navCounts.documents = Math.max(0, (state.navCounts.documents || 0) - 1);
      }
      invalidateLazyViews();
      if (state.selectedFileId === file.id) {
        state.selectedFileId = null;
      }
      state.runResults.delete(file.id);
      renderAll();
      showToast(`Se eliminó "${file.name}"`);
    } catch (err) {
      showToast(`Error eliminando archivo: ${err.message}`);
    }
  }

  async function handleRenameFolder(folder, rawName) {
    const cleaned = String(rawName || '').trim();
    if (!folder || !cleaned || cleaned === folder.name) {
      renderBreadcrumbs();
      return;
    }
    try {
      if (isLive) {
        const res = await workspaceApi.renameFolder(folder.id, cleaned);
        folder.name = res.name;
      } else {
        folder.name = cleaned;
      }
      renderAll();
      showToast(`Carpeta renombrada: ${folder.name}`);
    } catch (err) {
      showToast(`Error renombrando carpeta: ${err.message}`);
      renderBreadcrumbs();
    }
  }

  async function handleRenameFile(file, rawName) {
    const cleaned = String(rawName || '').trim();
    if (!file || !cleaned || cleaned === file.name) {
      renderInspector();
      return;
    }
    try {
      if (isLive) {
        const updated = await workspaceApi.renameFile(file.id, cleaned);
        if (isNotebookFile(file)) updated.type = 'Notebook';
        syncUpdatedFile(updated);
      } else {
        file.name = cleaned;
      }
      renderAll();
      showToast(`Renombrado: ${cleaned}`);
    } catch (err) {
      showToast(`Error renombrando: ${err.message}`);
      renderInspector();
    }
  }

  function bindNativeTitleInput(inputEl, currentName, onCommit) {
    if (!inputEl) return;
    let committed = false;
    const commit = (save) => {
      if (committed) return;
      committed = true;
      const next = save ? inputEl.value.trim() : currentName;
      if (!next || next === currentName) {
        inputEl.value = currentName;
        committed = false;
        return;
      }
      onCommit(next);
    };
    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        inputEl.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        inputEl.value = currentName;
        committed = true;
        inputEl.blur();
        committed = false;
      }
    });
    inputEl.addEventListener('blur', () => commit(true));
  }

  function renderBreadcrumbs() {
    const openFolder = getOpenFolder();
    const selectedFile = state.selectedFileId
      ? getAllFilesWithFolder().find((f) => f.id === state.selectedFileId)
      : null;
    const navMeta = leftNav.find((n) => n.id === state.activeNav);

    if (selectedFile) {
      const rootLabel =
        state.activeNav === 'survey-lake'
          ? 'Survey Lake'
          : state.activeNav === 'documents'
            ? 'Documentos'
            : state.activeNav === 'favorites'
              ? 'Favoritos'
              : 'Workspace';
      const parentName = openFolder?.name || selectedFile.parentFolderName;
      breadcrumbsEl.innerHTML = `
        <button type="button" class="ws-back-btn" data-close-detail title="Volver">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
            <polyline points="15 18 9 12 15 6" />
          </svg>
          <span>${escapeHtml(parentName || rootLabel)}</span>
        </button>
        <span class="ws-crumb-sep">/</span>
        <span class="ws-crumb-active">${escapeHtml(selectedFile.name)}</span>
      `;
      breadcrumbsEl.querySelector('[data-close-detail]')?.addEventListener('click', () => {
        state.selectedFileId = null;
        state.detailTab = 'overview';
        renderAll();
      });
      return;
    }

    if ((state.activeNav === 'workspace' || state.activeNav === 'survey-lake') && openFolder) {
      const rootLabel = state.activeNav === 'survey-lake' ? 'Survey Lake' : 'Workspace';
      const itemUnit = state.activeNav === 'survey-lake' ? 'tablas' : 'elementos';
      const canDeleteFolder = isRemovableItem(openFolder);
      const ancestors = getFolderAncestors(openFolder);
      const ancestorCrumbsHtml = ancestors
        .map(
          (anc) => `
          <button type="button" class="ws-crumb-link" data-jump-folder="${anc.id}">${escapeHtml(anc.name)}</button>
          <span class="ws-crumb-sep">/</span>
        `
        )
        .join('');

      breadcrumbsEl.innerHTML = `
        <button type="button" class="ws-back-btn" data-go-root title="Volver a ${escapeHtml(rootLabel)}">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
            <polyline points="15 18 9 12 15 6" />
          </svg>
          <span>${escapeHtml(rootLabel)}</span>
        </button>
        <span class="ws-crumb-sep">/</span>
        ${ancestorCrumbsHtml}
        ${
          canDeleteFolder
            ? `<input type="text" class="ws-title-input ws-crumb-title-input" data-rename-folder-input value="${escapeHtml(openFolder.name)}" maxlength="80" title="${escapeHtml(openFolder.name)}" size="${Math.min(Math.max(openFolder.name.length + 1, 8), 36)}" aria-label="Nombre de carpeta" />`
            : `<span class="ws-crumb-active">${escapeHtml(openFolder.name)}</span>`
        }
        <span class="ws-crumb-count">${getFolderCount(openFolder)} ${itemUnit}</span>
        ${
          canDeleteFolder
            ? `<button type="button" class="ws-crumb-delete-btn" data-delete-open-folder title="Eliminar esta carpeta">
                 ${getTrashSvg()}
                 <span>Eliminar carpeta</span>
               </button>`
            : ''
        }
      `;
      breadcrumbsEl.querySelector('[data-go-root]')?.addEventListener('click', () => {
        state.openFolderId = null;
        state.selectedFileId = null;
        renderAll();
      });
      breadcrumbsEl.querySelectorAll('[data-jump-folder]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.openFolderId = btn.dataset.jumpFolder;
          state.selectedFileId = null;
          renderAll();
        });
      });
      breadcrumbsEl.querySelector('[data-delete-open-folder]')?.addEventListener('click', () => {
        handleRemoveItem(openFolder.id, 'folder');
      });
      if (canDeleteFolder) {
        bindNativeTitleInput(
          breadcrumbsEl.querySelector('[data-rename-folder-input]'),
          openFolder.name,
          (val) => handleRenameFolder(openFolder, val)
        );
      }
    } else {
      const countText =
        state.activeNav === 'workspace'
          ? `${getWorkspaceFolders().length} carpetas`
          : state.activeNav === 'survey-lake'
            ? `${getLakeFolders().length} fuentes · ${lakeStatus?.lakeRoot || 'C:\\datos\\lake'}`
            : 'Vista filtrada';
      breadcrumbsEl.innerHTML = `
        <h1 class="ws-view-heading">${navMeta?.label || 'Workspace'}</h1>
        <span class="ws-crumb-count">${escapeHtml(countText)}</span>
      `;
    }
  }

  function renderStudioCard() {
    if (!studioCardEl) return;

    // Botón "Crear ▾" estilo Databricks: solo aparece cuando estamos en Workspace
    if (state.activeNav !== 'workspace') {
      studioCardEl.innerHTML = '';
      return;
    }

    const openFolder = getOpenFolder();
    const inWorkspaceFolder = Boolean(openFolder && !isLakeFolder(openFolder));

    const menuItemsHtml = inWorkspaceFolder
      ? `
        <button type="button" class="ws-top-create-item ws-create-item-primary" data-hdr-create="Notebook">
          <span class="ws-create-ico">${getMiniIcon('Notebook')}</span>
          <span>Notebook</span>
        </button>
        <button type="button" class="ws-top-create-item" data-hdr-create="Folder">
          <span class="ws-create-ico">${getMiniIcon('Folder')}</span>
          <span>Carpeta</span>
        </button>
        <div class="ws-menu-sep"></div>
        ${studio.folderCreateTabs
          .map(
            (t) => `
          <button type="button" class="ws-top-create-item" data-hdr-create="${t.id}" data-default-name="${t.defaultName}">
            <span class="ws-create-ico">${getMiniIcon(t.id)}</span>
            <span>${t.label}</span>
          </button>
        `
          )
          .join('')}
      `
      : `
        <button type="button" class="ws-top-create-item ws-create-item-primary" data-hdr-create="Notebook">
          <span class="ws-create-ico">${getMiniIcon('Notebook')}</span>
          <span>Notebook</span>
        </button>
        <button type="button" class="ws-top-create-item" data-hdr-create="Folder">
          <span class="ws-create-ico">${getMiniIcon('Folder')}</span>
          <span>Carpeta</span>
        </button>
      `;

    studioCardEl.innerHTML = `
      <div class="ws-top-create-wrap" data-ws-hdr-create-wrap>
        <button type="button" class="ws-hdr-create-btn" data-ws-hdr-create-trigger>
          <span>Crear</span>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6">
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </button>
        <div class="ws-top-create-menu" data-ws-hdr-create-menu>
          ${menuItemsHtml}
        </div>
      </div>
    `;

    const wrap = studioCardEl.querySelector('[data-ws-hdr-create-wrap]');
    studioCardEl.querySelector('[data-ws-hdr-create-trigger]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !wrap?.classList.contains('is-open');
      wrap?.classList.toggle('is-open', willOpen);
      if (willOpen) {
        document.addEventListener('click', () => wrap?.classList.remove('is-open'), { once: true });
      }
    });

    studioCardEl.querySelectorAll('[data-hdr-create]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const kind = btn.dataset.hdrCreate;
        wrap?.classList.remove('is-open');

        if (kind === 'Notebook') {
          await createVisualNotebook({ targetFolder: inWorkspaceFolder ? openFolder : null });
          return;
        }

        if (kind === 'Folder') {
          const name = 'Carpeta';
          const parentId = inWorkspaceFolder ? openFolder.id : null;
          try {
            let newFolder;
            if (isLive) {
              newFolder = await workspaceApi.createFolder({
                name,
                owner: activeEmail,
                parent_id: parentId
              });
            } else {
              newFolder = {
                id: `folder-${Date.now()}`,
                name,
                type: 'Folder',
                owner: activeEmail,
                roleLabel: 'Owner',
                relativeTime: 'just now',
                favorite: false,
                source: 'workspace',
                parentId,
                loaded: true,
                childrenCount: 0,
                description: `Carpeta de proyecto "${name}" en GeoBots Survey Lake.`,
                children: []
              };
            }
            const registered = registerFolderRecord(newFolder);
            if (parentId && openFolder) {
              if (!Array.isArray(openFolder.children)) openFolder.children = [];
              openFolder.children.unshift(registered);
              openFolder.childrenCount = openFolder.children.length;
              openFolder.loaded = true;
            }
            state.activeNav = 'workspace';
            state.openFolderId = registered.id;
            renderAll();
            showToast(
              parentId
                ? `Subcarpeta creada en ${openFolder.name}: ${registered.name}`
                : `Carpeta creada: ${registered.name}`
            );
          } catch (err) {
            showToast(`Error creando carpeta: ${err.message}`);
          }
          return;
        }

        if (inWorkspaceFolder) {
          const defaultName = btn.dataset.defaultName || `nuevo_${kind.toLowerCase()}`;
          try {
            let newFile;
            if (isLive) {
              newFile = await workspaceApi.createFile(openFolder.id, {
                name: defaultName,
                type: kind,
                owner: activeEmail
              });
            } else {
              newFile = {
                id: `file-${Date.now()}`,
                name: defaultName,
                type: kind,
                owner: activeEmail,
                roleLabel: 'Owner',
                relativeTime: 'just now',
                favorite: false,
                source: 'workspace',
                preview: buildDefaultPreview(kind, defaultName)
              };
            }
            openFolder.children.unshift(newFile);
            openFolder.childrenCount = openFolder.children.length;
            if (state.navCounts && ['Excel', 'Word'].includes(newFile.type)) {
              state.navCounts.documents = (state.navCounts.documents || 0) + 1;
            }
            invalidateLazyViews();
            state.selectedFileId = newFile.id;
            state.detailTab = 'overview';
            renderAll();
            showToast(`Archivo creado en ${openFolder.name}: ${newFile.name}`);
          } catch (err) {
            showToast(`Error creando archivo: ${err.message}`);
          }
        }
      });
    });
  }

  function getVisibleItems() {
    const q = state.searchQuery.trim().toLowerCase();
    const openFolder = getOpenFolder();

    let items = [];
    if (state.activeNav === 'workspace') {
      if (openFolder && !isLakeFolder(openFolder)) {
        items = openFolder.children.map((c) => ({
          ...c,
          parentFolderId: openFolder.id,
          parentFolderName: openFolder.name
        }));
      } else {
        items = getWorkspaceFolders();
      }
    } else if (state.activeNav === 'survey-lake') {
      if (openFolder && isLakeFolder(openFolder)) {
        items = openFolder.children.map((c) => ({
          ...c,
          parentFolderId: openFolder.id,
          parentFolderName: openFolder.name
        }));
      } else {
        items = getLakeFolders();
      }
    } else if (state.activeNav === 'documents') {
      items = isLive
        ? state.viewItems.documents || []
        : getAllFilesWithFolder().filter((f) => ['Excel', 'Word'].includes(f.type));
    } else if (state.activeNav === 'favorites') {
      items = isLive
        ? state.viewItems.favorites || []
        : [
            ...state.folders.filter((f) => f.favorite),
            ...getAllFilesWithFolder().filter((f) => f.favorite)
          ];
    }

    let result = items;
    if (state.typeFilter !== 'ALL') {
      result = result.filter((it) => it.type === state.typeFilter);
    }
    if (q) {
      result = result.filter(
        (it) =>
          it.name.toLowerCase().includes(q) ||
          it.type.toLowerCase().includes(q) ||
          (it.parentFolderName || '').toLowerCase().includes(q)
      );
    }
    if (state.sortMode === 'az') {
      result = [...result].sort((a, b) => a.name.localeCompare(b.name));
    } else if (state.sortMode === 'za') {
      result = [...result].sort((a, b) => b.name.localeCompare(a.name));
    }
    return result;
  }

  function renderStage() {
    const openFolder = getOpenFolder();
    const isLoadingCurrent =
      (openFolder && state.loadingFolderId === openFolder.id) ||
      (state.loadingView && state.loadingView === state.activeNav);

    if (isLoadingCurrent) {
      stageEl.innerHTML = `
        <div class="ws-card-grid" aria-busy="true" aria-label="Cargando contenido">
          ${Array.from({ length: 4 })
            .map(
              () => `
            <div class="ws-skeleton-card">
              <div class="ws-skeleton-thumb"></div>
              <div class="ws-skeleton-line"></div>
              <div class="ws-skeleton-line is-short"></div>
            </div>
          `
            )
            .join('')}
        </div>
      `;
      return;
    }

    const items = getVisibleItems();

    if (state.viewMode === 'list') {
      stageEl.innerHTML = `
        <div class="ws-list-wrap">
          <table class="ws-list-table">
            <thead>
              <tr>
                <th class="col-fav"></th>
                <th>Nombre</th>
                <th>Tipo</th>
                <th>Ubicación</th>
                <th>Actualizado</th>
                <th class="col-actions"></th>
              </tr>
            </thead>
            <tbody>
              ${
                items.length === 0
                  ? `<tr><td colspan="6" class="ws-empty">No hay elementos en esta vista.</td></tr>`
                  : items
                      .map((item) => {
                        const itemKind = item.type === 'Folder' ? 'folder' : 'file';
                        const removable = isRemovableItem(item);
                        return `
                  <tr
                    class="ws-list-row ${item.id === state.selectedFileId ? 'is-selected' : ''}"
                    data-item-id="${item.id}"
                    data-item-kind="${itemKind}"
                  >
                    <td class="col-fav">
                      <button type="button" class="ws-star-btn ${item.favorite ? 'is-fav' : ''}" data-fav-id="${item.id}" aria-label="Favorito">
                        ${item.favorite ? '★' : '☆'}
                      </button>
                    </td>
                    <td class="ws-list-name-cell">
                      <span class="ws-list-badge-ico type-${item.type.toLowerCase()}">${getMiniIcon(item.type)}</span>
                      <span class="ws-list-title">${escapeHtml(item.name)}</span>
                    </td>
                    <td><span class="ws-pill-type type-${item.type.toLowerCase()}">${item.type}</span></td>
                    <td class="ws-list-muted">${
                      item.type === 'Folder'
                        ? `${getFolderCount(item)} ${isLakeFolder(item) ? 'tablas' : 'archivos'}`
                        : escapeHtml(item.parentFolderName || 'Workspace')
                    }</td>
                    <td class="ws-list-muted">${escapeHtml(item.relativeTime)}</td>
                    <td class="col-actions">
                      ${
                        removable
                          ? `<button type="button" class="ws-row-delete-btn" data-delete-id="${item.id}" data-delete-kind="${itemKind}" title="Eliminar" aria-label="Eliminar ${escapeHtml(item.name)}">
                               ${getTrashSvg()}
                             </button>`
                          : ''
                      }
                    </td>
                  </tr>
                `;
                      })
                      .join('')
              }
            </tbody>
          </table>
        </div>
      `;
      return;
    }

    // VISTA GRID ESTÉTICA
    const showGuide =
      state.showTutorial && !state.searchQuery && state.activeNav === 'workspace' && !openFolder;

    const guideHtml = showGuide
      ? `
      <article class="ws-card ws-card-tutorial ws-card-enter" style="--stagger-idx: 0" data-tutorial-card>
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

    const emptyGridMessage =
      !openFolder && state.activeNav === 'workspace'
        ? 'Aún no tienes carpetas en tu Workspace. Crea tu primera carpeta en el panel izquierdo o explora tus datos en Survey Lake.'
        : !openFolder && state.activeNav === 'survey-lake'
          ? 'No se detectaron encuestas en el Survey Lake. Verifica la ruta configurada (C:\\datos\\lake).'
          : 'Esta carpeta aún no tiene archivos. Usa el panel izquierdo para agregar Queries, Scripts, Tablas, Excel o Word.';

    const renderCard = (item, idx) => {
      const isFolder = item.type === 'Folder';
      const itemKind = isFolder ? 'folder' : 'file';
      const removable = isRemovableItem(item);
      const staggerIndex = showGuide ? idx + 1 : idx;
      const typeSlug = item.type.toLowerCase();
      const subText = isFolder
        ? `${getFolderCount(item)} ${isLakeFolder(item) ? 'tablas' : 'elementos'} · ${item.relativeTime}`
        : `${item.parentFolderName || 'Survey Lake'} · ${item.relativeTime}`;

      // Compact horizontal Drive-style pill for subfolders inside an open folder
      if (isFolder && openFolder) {
        return `
          <article
            class="ws-folder-pill ws-card-enter"
            style="--stagger-idx: ${staggerIndex}"
            data-item-id="${item.id}"
            data-item-kind="folder"
          >
            <div class="ws-folder-pill-ico">
              ${getLeftNavSvg('folder')}
            </div>
            <div class="ws-folder-pill-info">
              <h3 class="ws-folder-pill-title" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</h3>
              <span class="ws-folder-pill-sub">${getFolderCount(item)} elementos</span>
            </div>
            <div class="ws-folder-pill-actions">
              <button type="button" class="ws-pill-action-btn ${item.favorite ? 'is-fav' : ''}" data-fav-id="${item.id}" title="Favorito" aria-label="Favorito">
                ${item.favorite ? '★' : '☆'}
              </button>
              ${
                removable
                  ? `<button type="button" class="ws-pill-action-btn ws-pill-del" data-delete-id="${item.id}" data-delete-kind="folder" title="Eliminar" aria-label="Eliminar ${escapeHtml(item.name)}">
                       ${getTrashSvg()}
                     </button>`
                  : ''
              }
            </div>
          </article>
        `;
      }

      return `
        <article
          class="ws-card ws-card-type-${typeSlug} ws-card-enter ${item.id === state.selectedFileId ? 'is-selected' : ''} ${isFolder ? 'is-folder-card' : ''}"
          style="--stagger-idx: ${staggerIndex}"
          data-item-id="${item.id}"
          data-item-kind="${itemKind}"
        >
          <div class="ws-card-thumb ws-thumb-${typeSlug}">
            ${
              removable
                ? `<button type="button" class="ws-card-delete" data-delete-id="${item.id}" data-delete-kind="${itemKind}" title="Eliminar" aria-label="Eliminar ${escapeHtml(item.name)}">
                     ${getTrashSvg()}
                   </button>`
                : ''
            }
            <button type="button" class="ws-card-star ${item.favorite ? 'is-fav' : ''}" data-fav-id="${item.id}" title="Favorito" aria-label="Favorito">
              ${item.favorite ? '★' : '☆'}
            </button>
            <span class="ws-card-kind-tag ws-kind-${typeSlug}">
              <span class="ws-dot-ind dot-${typeSlug}"></span>
              <span>${item.type}</span>
            </span>
            ${getLargeCardSvg(item.type)}
          </div>
          <div class="ws-card-meta">
            <h3 class="ws-card-title" title="${item.name}">${item.name}</h3>
            <div class="ws-card-foot">
              <span class="ws-card-sub">${subText}</span>
              <span class="ws-owner-pill">${item.roleLabel || 'Owner'}</span>
            </div>
          </div>
        </article>
      `;
    };

    if (items.length === 0) {
      stageEl.innerHTML = `<div class="ws-card-grid">${guideHtml}<div class="ws-empty-grid">${emptyGridMessage}</div></div>`;
      return;
    }

    const folderItems = items.filter((it) => it.type === 'Folder');
    const fileItems = items.filter((it) => it.type !== 'Folder');

    if (openFolder && folderItems.length > 0) {
      const foldersHtml = folderItems.map((it, i) => renderCard(it, i)).join('');
      const filesHtml = fileItems.map((it, i) => renderCard(it, i)).join('');
      stageEl.innerHTML = `
        <div class="ws-stage-sections">
          <div class="ws-stage-section">
            <div class="ws-section-label">Carpetas (${folderItems.length})</div>
            <div class="ws-folder-pill-grid">${foldersHtml}</div>
          </div>
          ${
            fileItems.length > 0
              ? `<div class="ws-stage-section">
                   <div class="ws-section-label">Archivos (${fileItems.length})</div>
                   <div class="ws-card-grid">${filesHtml}</div>
                 </div>`
              : ''
          }
        </div>
      `;
      return;
    }

    const cardsHtml = items.map((item, idx) => renderCard(item, idx)).join('');
    stageEl.innerHTML = `<div class="ws-card-grid">${guideHtml}${cardsHtml}</div>`;
  }

  async function loadTableSchemaIfNeeded(file) {
    if (!isLive || !file?.lakeRef) return;
    if (state.tableSchemas.has(file.id) || state.loadingPreviewIds.has(file.id)) return;
    state.loadingPreviewIds.add(file.id);
    renderInspector();
    try {
      const data = await workspaceApi.getTableMetadata(file.lakeRef.survey, file.lakeRef.table);
      state.tableSchemas.set(file.id, data);
    } catch (err) {
      state.tableSchemas.set(file.id, { error: err.message });
    } finally {
      state.loadingPreviewIds.delete(file.id);
      if (state.selectedFileId === file.id) renderInspector();
    }
  }

  async function loadLakePreviewOnDemand(file) {
    if (!isLive || !file?.lakeRef) return;
    if (state.loadingPreviewIds.has(file.id)) return;
    state.loadingPreviewIds.add(file.id);
    renderInspector();
    try {
      const data = await workspaceApi.previewLakeTable(file.lakeRef.survey, file.lakeRef.table, 15);
      state.livePreviews.set(file.id, data);
    } catch (err) {
      state.livePreviews.set(file.id, { error: err.message });
    } finally {
      state.loadingPreviewIds.delete(file.id);
      if (state.selectedFileId === file.id) renderInspector();
    }
  }

  async function loadWorkspaceFilePreviewIfNeeded(file) {
    if (!isLive || !file || file.source !== 'workspace') return;
    if (file.previewLoaded && file.preview) return;
    if (state.loadingPreviewIds.has(file.id)) return;
    state.loadingPreviewIds.add(file.id);
    renderInspector();
    try {
      const data = await workspaceApi.getFilePreview(file.id);
      file.preview = data.preview;
      file.previewLoaded = true;
      if (isNotebookFile(file)) {
        file.type = 'Notebook';
        const rawCode = file.preview?.code;
        if (typeof rawCode === 'string') {
          try {
            file.preview = { kind: 'notebook', config: JSON.parse(rawCode) };
          } catch {
            // keep original preview
          }
        }
      }
    } catch (err) {
      file.preview = {
        kind: 'document',
        docTitle: file.name,
        sourceQuery: 'Error',
        excerpt: `No se pudo cargar la vista previa: ${err.message}`
      };
      file.previewLoaded = true;
    } finally {
      state.loadingPreviewIds.delete(file.id);
      if (state.selectedFileId === file.id) renderInspector();
    }
  }

  async function ensureTargetWorkspaceFolder(folderId, fallbackName = 'Consultas_Survey_Lake') {
    const existing = state.folders.find((f) => f.id === folderId);
    if (existing && !isLakeFolder(existing)) {
      return existing;
    }
    const wsFolders = getWorkspaceFolders();
    if (wsFolders.length > 0) {
      return wsFolders[0];
    }
    const created = await workspaceApi.createFolder({
      name: fallbackName,
      owner: activeEmail,
      description: 'Carpeta de trabajo creada automáticamente para consultas y entregables del Survey Lake.'
    });
    state.folders.unshift(created);
    return created;
  }

  async function materializeDerivedFile(folderId, baseName, targetType, columns, rows, sourceLabel) {
    if (!isLive) {
      showToast('Conecta el backend FastAPI para generar archivos reales en disco.');
      return;
    }
    const stem = baseName.replace(/\.[^.]+$/, '');
    const ext = targetType === 'Excel' ? '.xlsx' : targetType === 'Word' ? '.docx' : '.table';
    const fileName = `${stem}${ext}`;
    try {
      const targetFolder = await ensureTargetWorkspaceFolder(folderId);
      const created = await workspaceApi.createFile(targetFolder.id, {
        name: fileName,
        type: targetType,
        owner: activeEmail,
        columns,
        rows,
        source_label: sourceLabel
      });
      targetFolder.children.unshift(created);
      state.activeNav = 'workspace';
      state.openFolderId = targetFolder.id;
      state.selectedFileId = created.id;
      root
        .querySelectorAll('[data-nav-id]')
        .forEach((b) => b.classList.toggle('is-active', b.dataset.navId === 'workspace'));
      renderAll();
      showToast(`${targetType} guardado en Workspace / ${targetFolder.name}: ${created.name}`);
    } catch (err) {
      showToast(`Error generando ${targetType}: ${err.message}`);
    }
  }

  function renderTableHtml(columns = [], rows = [], maxCols = 8, { showRowNumbers = false, fullRows = false } = {}) {
    const shownCols = columns.slice(0, maxCols);
    const hiddenCols = Math.max(0, columns.length - shownCols.length);
    const visibleRows = fullRows ? rows : rows.slice(0, 50);
    const colClassFor = (colName) => {
      const lower = String(colName || '').toLowerCase();
      if (lower.includes('descripci') || lower.includes('pregunta')) return 'ws-col-desc';
      if (lower === 'valores') return 'ws-col-vals';
      return '';
    };
    return `
      <div class="ws-mini-table-wrap">
        <table class="ws-mini-table ${showRowNumbers ? 'has-row-nums' : ''}">
          <thead>
            <tr>
              ${showRowNumbers ? '<th class="ws-row-num-col">#</th>' : ''}
              ${shownCols
                .map((c, colIdx) => {
                  const cls = colClassFor(c);
                  return `<th class="${cls}" data-col-idx="${colIdx}"><span>${escapeHtml(String(c))}</span><span class="ws-col-resizer" data-col-resizer></span></th>`;
                })
                .join('')}
              ${hiddenCols > 0 ? `<th>+${hiddenCols} cols</th>` : ''}
            </tr>
          </thead>
          <tbody>
            ${visibleRows
              .map(
                (r, rowIdx) =>
                  `<tr>${
                    showRowNumbers ? `<td class="ws-row-num-col">${rowIdx + 1}</td>` : ''
                  }${shownCols
                    .map((colName, idx) => {
                      const val = r[idx];
                      const cls = colClassFor(colName);
                      if (val === null || val === undefined || val === '') {
                        return `<td class="${cls}"><span class="ws-null-pill">null</span></td>`;
                      }
                      const str = String(val);
                      const isLong = cls !== '' || str.length > 56;
                      return `<td class="${cls}${isLong ? ' ws-cell-clamp' : ''}"${isLong ? ` data-expandable-cell title="${escapeHtml(str)}"` : ''}>${escapeHtml(str)}</td>`;
                    })
                    .join('')}${hiddenCols > 0 ? `<td class="ws-list-muted">…</td>` : ''}</tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderInspector() {
    const file = getAllFilesWithFolder().find((f) => f.id === state.selectedFileId);
    if (!file) {
      canvasWrapEl?.classList.remove('is-detail-open');
      inspectorEl.classList.remove('is-open');
      inspectorEl.setAttribute('aria-hidden', 'true');
      inspectorEl.innerHTML = '';
      return;
    }

    canvasWrapEl?.classList.add('is-detail-open');
    inspectorEl.classList.add('is-open');
    inspectorEl.setAttribute('aria-hidden', 'false');

    const p = file.preview;
    const isWorkspaceFile = file.source === 'workspace';
    const runResult = state.runResults.get(file.id);
    const tableSchema = state.tableSchemas.get(file.id);
    const livePreview = state.livePreviews.get(file.id);
    const isLoadingPreview = state.loadingPreviewIds.has(file.id);
    const isNotebook = isNotebookFile(file);
    const overviewLabel = isNotebook
      ? 'Notebook'
      : p?.kind === 'query'
        ? 'Editor y Resultados'
        : p?.kind === 'table'
          ? 'Datos y Esquema'
          : 'Vista Previa';

    const isTable = !isNotebook && p?.kind === 'table';
    const hasLakeSample = Boolean(isTable && file.lakeRef);
    const isTableView = isTable && (state.detailTab === 'overview' || state.detailTab === 'sample');
    const showLive = Boolean(livePreview && !livePreview.error);
    const showSchema = Boolean(tableSchema && !tableSchema.error);
    const isSampleTab = hasLakeSample && state.detailTab === 'sample';

    const activeTableCols = isSampleTab
      ? showLive
        ? livePreview.columns
        : p?.columns || []
      : showSchema
        ? tableSchema.columns
        : p?.columns || [];
    const activeTableRows = isSampleTab
      ? showLive
        ? livePreview.rows
        : p?.rows || []
      : showSchema
        ? tableSchema.rows
        : p?.rows || [];

    inspectorEl.classList.toggle('is-single-scroll', isTableView);

    let bodyHtml = '';
    let topPrimaryActionsHtml = '';
    let createMenuItemsHtml = '';

    if (isTable && file.lakeRef) {
      topPrimaryActionsHtml += `<button type="button" class="ws-btn-primary-sm" data-open-in-notebook>▶ Consultar en Notebook</button>`;
    } else if (!isNotebook && p?.kind === 'query' && isLive) {
      const isSql = file.type === 'Query';
      const canEdit = isWorkspaceFile;
      topPrimaryActionsHtml += `<button type="button" class="ws-btn-primary-sm" data-ws-run-file>▶ ${isSql ? 'Ejecutar SQL' : 'Ejecutar Script'}</button>`;
      if (canEdit) {
        topPrimaryActionsHtml += `<button type="button" class="ws-btn-secondary-sm" data-ws-save-file>Guardar</button>`;
      }
      if (runResult?.kind === 'query' && runResult.result) {
        createMenuItemsHtml += `
          <button type="button" class="ws-top-create-item" data-export-kind="Table">Guardar Tabla</button>
          <button type="button" class="ws-top-create-item" data-export-kind="Excel">Exportar Excel (.xlsx)</button>
          <button type="button" class="ws-top-create-item" data-export-kind="Word">Exportar Word (.docx)</button>
        `;
      }
    }

    if (state.detailTab === 'details') {
      bodyHtml = `
        <div class="ws-detail-card">
          <h3 class="ws-detail-section-title">Metadatos del recurso</h3>
          <div class="ws-detail-meta-grid">
            <div class="ws-meta-cell"><span>Nombre</span><strong>${escapeHtml(file.name)}</strong></div>
            <div class="ws-meta-cell"><span>Tipo</span><strong>${escapeHtml(file.type)}</strong></div>
            <div class="ws-meta-cell"><span>Carpeta</span><strong>${escapeHtml(file.parentFolderName || 'Workspace')}</strong></div>
            <div class="ws-meta-cell"><span>Owner</span><strong>${escapeHtml(file.owner)}</strong></div>
            <div class="ws-meta-cell"><span>Actualizado</span><strong>${escapeHtml(file.relativeTime)}</strong></div>
            ${
              file.lakeRef
                ? `<div class="ws-meta-cell"><span>Vista DuckDB</span><strong>${escapeHtml(file.lakeRef.viewName)}</strong></div>
                   <div class="ws-meta-cell"><span>Particiones</span><strong>${file.lakeRef.partitions}</strong></div>
                   <div class="ws-meta-cell"><span>Registros</span><strong>${Number(file.lakeRef.totalRows || 0).toLocaleString()}</strong></div>`
                : ''
            }
          </div>
        </div>
      `;
    } else if (isLoadingPreview && !p) {
      bodyHtml = `
        <div class="ws-detail-card">
          <div class="ws-skeleton-line"></div>
          <div class="ws-skeleton-line"></div>
          <div class="ws-skeleton-line is-short"></div>
        </div>
      `;
    } else if (isNotebook) {
      bodyHtml = `<div data-notebook-mount></div>`;
    } else if (p?.kind === 'query') {
      const canEdit = isLive && isWorkspaceFile;
      let runOutputHtml = '';

      if (runResult?.error) {
        runOutputHtml = `<div class="ws-run-error">${escapeHtml(runResult.error)}</div>`;
      } else if (runResult?.kind === 'query' && runResult.result) {
        const res = runResult.result;
        runOutputHtml = `
          <div class="ws-detail-card ws-run-result">
            <div class="ws-insp-meta-row">
              <span class="ws-pill-type type-query">Resultado de la consulta</span>
              <span class="ws-insp-subtle">${res.row_count} filas · ${res.elapsed_ms} ms</span>
            </div>
            ${renderTableHtml(res.columns, res.rows, 20, { showRowNumbers: true })}
          </div>
        `;
      } else if (runResult?.kind === 'script' && runResult.result) {
        const res = runResult.result;
        const outText = [res.stdout, res.stderr].filter(Boolean).join('\n') || '(Sin salida)';
        runOutputHtml = `
          <div class="ws-detail-card ws-run-result">
            <div class="ws-insp-meta-row">
              <span class="ws-pill-type ${res.returncode === 0 ? 'type-query' : 'type-document'}">
                Exit ${res.returncode}
              </span>
              <span class="ws-insp-subtle">${res.elapsed_ms} ms</span>
            </div>
            <pre class="ws-code-block ws-code-output"><code>${escapeHtml(outText)}</code></pre>
          </div>
        `;
      }

      bodyHtml = `
        <div class="ws-detail-card">
          <div class="ws-insp-meta-row">
            <span class="ws-pill-type type-${file.type.toLowerCase()}">${p.language || file.type}</span>
            <span class="ws-insp-subtle">${escapeHtml(p.rowsReturned || '')}</span>
          </div>
          ${
            canEdit
              ? `<textarea class="ws-code-editor ws-code-editor-wide" data-ws-code-editor rows="10" spellcheck="false">${escapeHtml(p.code || '')}</textarea>`
              : `<pre class="ws-code-block"><code>${escapeHtml(p.code || '')}</code></pre>`
          }
        </div>
        ${runOutputHtml}
      `;
    } else if (p?.kind === 'table') {
      const toolbarStatusHtml = isLoadingPreview
        ? `<span class="ws-insp-subtle">Cargando ${isSampleTab ? 'muestra en DuckDB...' : 'esquema del catálogo...'}</span>`
        : isSampleTab
          ? showLive
            ? `<span class="ws-pill-type type-query">Muestra DuckDB</span>
               <span class="ws-insp-subtle">${escapeHtml(livePreview.partition)} · ${livePreview.elapsed_ms} ms</span>`
            : livePreview?.error
              ? `<span class="ws-run-error">${escapeHtml(livePreview.error)}</span>`
              : `<span class="ws-pill-type type-query">Muestra</span>`
          : showSchema
            ? `<span class="ws-pill-type type-table">Esquema (Catálogo)</span>
               <span class="ws-insp-subtle">${tableSchema.columns_count} columnas · sin cómputo</span>`
            : `<span class="ws-pill-type type-table">Esquema</span>`;

      bodyHtml = `
        <div class="ws-detail-card ws-detail-table-card">
          <div class="ws-sample-toolbar">
            <div class="ws-sample-toolbar-left">
              ${toolbarStatusHtml}
            </div>
            ${
              file.lakeRef
                ? `<div class="ws-stat-chips">
                     <span class="ws-stat-chip">${escapeHtml(file.lakeRef.viewName)}</span>
                     <span class="ws-stat-chip">${file.lakeRef.columnsCount ?? tableSchema?.columns_count ?? '—'} cols</span>
                     <span class="ws-stat-chip">${file.lakeRef.partitions} part.</span>
                     <span class="ws-stat-chip">${Number(file.lakeRef.totalRows || 0).toLocaleString()} filas</span>
                   </div>`
                : ''
            }
          </div>
          ${renderTableHtml(activeTableCols, activeTableRows, 30, { showRowNumbers: true, fullRows: true })}
        </div>
      `;
    } else {
      bodyHtml = `
        <div class="ws-detail-card">
          <div class="ws-doc-card ws-doc-card-wide">
            <div class="ws-doc-lineage">${escapeHtml(p?.sourceQuery || file.parentFolderName)}</div>
            <h4>${escapeHtml(p?.docTitle || file.name)}</h4>
            <p>${escapeHtml(p?.excerpt || 'Documento del Survey Lake listo para exportar.')}</p>
          </div>
        </div>
      `;
    }

    const createDropdownHtml = createMenuItemsHtml
      ? `
        <div class="ws-top-create-wrap" data-top-create-wrap>
          <button type="button" class="ws-btn-primary-sm ws-top-create-btn" data-top-create-trigger>
            <span>Crear</span>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6">
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>
          <div class="ws-top-create-menu" data-top-create-menu>
            ${createMenuItemsHtml}
          </div>
        </div>
      `
      : '';

    const headerActionsHtml = `
      <div class="ws-detail-header-actions">
        ${topPrimaryActionsHtml}
        ${createDropdownHtml}
        ${
          isLive && file.downloadUrl
            ? `<a class="ws-btn-secondary-sm" href="${file.downloadUrl}" download>⬇ Descargar</a>`
            : ''
        }
        ${
          isRemovableItem(file)
            ? `<button type="button" class="ws-btn-danger-sm" data-ws-delete-file>${getTrashSvg()} Eliminar</button>`
            : ''
        }
      </div>
    `;

    inspectorEl.innerHTML = `
      <div class="ws-detail-header">
        <div class="ws-detail-title-row">
          <div class="ws-detail-identity">
            <span class="ws-detail-ico type-${file.type.toLowerCase()}">${getMiniIcon(file.type)}</span>
            ${
              isRemovableItem(file)
                ? `<input type="text" class="ws-title-input ws-detail-title-input" data-rename-file-input value="${escapeHtml(file.name)}" maxlength="80" title="${escapeHtml(file.name)}" size="${Math.min(Math.max(file.name.length + 1, 10), 42)}" aria-label="Nombre del archivo" />`
                : `<h2 class="ws-detail-title" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</h2>`
            }
            <button type="button" class="ws-detail-star ${file.favorite ? 'is-fav' : ''}" data-ws-detail-fav title="Marcar favorito" aria-label="Favorito">
              ${file.favorite ? '★' : '☆'}
            </button>
            <span class="ws-pill-type type-${file.type.toLowerCase()}">${file.type}</span>
          </div>
          ${headerActionsHtml}
        </div>

        <div class="ws-detail-tabs" role="tablist">
          <button type="button" class="ws-detail-tab ${state.detailTab === 'overview' ? 'is-active' : ''}" data-detail-tab="overview">
            ${hasLakeSample ? 'Esquema' : isTable ? 'Datos' : overviewLabel}
          </button>
          ${
            hasLakeSample
              ? `<button type="button" class="ws-detail-tab ${state.detailTab === 'sample' ? 'is-active' : ''}" data-detail-tab="sample">
                   Muestra
                 </button>`
              : ''
          }
          <button type="button" class="ws-detail-tab ${state.detailTab === 'details' ? 'is-active' : ''}" data-detail-tab="details">
            Detalles
          </button>
        </div>
      </div>

      <div class="ws-detail-body">
        ${bodyHtml}
      </div>
    `;

    inspectorEl.querySelectorAll('[data-detail-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.detailTab = btn.dataset.detailTab;
        if (state.detailTab === 'sample' && isLive && file.lakeRef && !state.livePreviews.has(file.id)) {
          loadLakePreviewOnDemand(file);
        } else {
          renderInspector();
        }
      });
    });

    if (isRemovableItem(file)) {
      bindNativeTitleInput(
        inspectorEl.querySelector('[data-rename-file-input]'),
        file.name,
        (val) => handleRenameFile(file, val)
      );
    }

    const topCreateWrap = inspectorEl.querySelector('[data-top-create-wrap]');
    inspectorEl.querySelector('[data-top-create-trigger]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !topCreateWrap?.classList.contains('is-open');
      topCreateWrap?.classList.toggle('is-open', willOpen);
      if (willOpen) {
        document.addEventListener(
          'click',
          () => topCreateWrap?.classList.remove('is-open'),
          { once: true }
        );
      }
    });

    inspectorEl.querySelector('[data-ws-detail-fav]')?.addEventListener('click', async () => {
      const nextFav = !file.favorite;
      for (const f of state.folders) {
        const child = f.children.find((c) => c.id === file.id);
        if (child) child.favorite = nextFav;
      }
      if (isLive) {
        try {
          await workspaceApi.toggleFavorite(file.id);
        } catch {
          // ignore
        }
      }
      updateNavCounts();
      renderInspector();
    });

    // Mount Visual Query Notebook if this file is a Notebook
    if (isNotebook && state.detailTab === 'overview') {
      const nbMount = inspectorEl.querySelector('[data-notebook-mount]');
      if (nbMount) {
        const mountNotebook = async () => {
          await ensureAllLakeFoldersLoaded();
          if (!document.body.contains(nbMount)) return;
          const rawConfig = file.preview?.config || file.preview?.code || null;
          const cachedRun = state.runResults.get(file.id);
          renderQueryNotebook(nbMount, {
            file,
            lakeTables: getAvailableLakeTables(),
            initialConfig: rawConfig,
            initialResult: cachedRun?.result || (cachedRun?.error ? { error: cachedRun.error } : null),
            isLive,
            renderTableHtml,
            onFetchSchema: async (lakeTable) => {
              const meta = await workspaceApi.getTableMetadata(lakeTable.survey, lakeTable.table);
              return {
                columns: (meta.rows || []).map((r) => String(r[0])),
                columnMeta: meta.column_meta || {}
              };
            },
            onFetchSurveyWeight: async (survey) => {
              if (!isLive || !survey) return null;
              const data = await workspaceApi.getSurveyWeight(survey);
              return data?.weight || null;
            },
            onRunSelect: async (payload, cfg) => {
              file.preview = { kind: 'notebook', config: cfg };
              if (!isLive) {
                throw new Error('Conecta el backend FastAPI para ejecutar lake.select().');
              }
              const res = await workspaceApi.querySelect(payload);
              state.runResults.set(file.id, { kind: 'query', result: res });
              showToast(`Select ejecutado (${res.row_count} filas · ${res.elapsed_ms} ms)`);
              return res;
            },
            onRunTabulate: async (payload, cfg) => {
              file.preview = { kind: 'notebook', config: cfg };
              if (!isLive) {
                throw new Error('Conecta el backend FastAPI para ejecutar Tabulate.');
              }
              const res = await workspaceApi.queryTabulate(payload);
              state.runResults.set(file.id, { kind: 'query', result: res });
              showToast(`Tabulate ejecutado (${res.row_count} filas · ${res.elapsed_ms} ms)`);
              return res;
            },
            onRunSql: async (sql, cfg, opts = {}) => {
              if (!opts.silent) {
                file.preview = { kind: 'notebook', config: cfg };
              }
              if (!isLive) {
                const mock = {
                  columns: cfg.cells?.[0]?.columns?.length
                    ? cfg.cells[0].columns
                    : ['region', 'hogares', 'ingreso_prom'],
                  rows: [
                    ['Bogotá D.C.', '38,410', '$3,420,000'],
                    ['Antioquia', '29,180', '$2,890,500'],
                    ['Valle del Cauca', '22,905', '$2,615,000']
                  ],
                  row_count: 3,
                  elapsed_ms: 18
                };
                if (!opts.silent) state.runResults.set(file.id, { kind: 'query', result: mock });
                return mock;
              }
              const res = await workspaceApi.executeSql(sql);
              if (!opts.silent) {
                state.runResults.set(file.id, { kind: 'query', result: res });
                showToast(`Consulta ejecutada (${res.row_count} filas · ${res.elapsed_ms} ms)`);
              }
              return res;
            },
            onSaveConfig: async (cfg) => {
              file.preview = { kind: 'notebook', config: cfg };
              if (isLive && isWorkspaceFile) {
                await workspaceApi.updateFile(file.id, JSON.stringify(cfg, null, 2));
              }
              showToast(`Notebook guardado: ${file.name}`);
            },
            onExport: async (kind, cols, rows) => {
              await materializeDerivedFile(
                file.parentFolderId,
                file.name,
                kind,
                cols,
                rows,
                `${file.name} (${file.parentFolderName})`
              );
            }
          });
        };
        mountNotebook();
      }
    }

    // Open Lake Table directly inside a new Visual Query Notebook in Workspace
    inspectorEl.querySelector('[data-open-in-notebook]')?.addEventListener('click', () => {
      if (!file.lakeRef) return;
      const schemaCols =
        tableSchema && !tableSchema.error ? tableSchema.rows.map((r) => String(r[0])) : [];
      createVisualNotebook({
        name: `nb_${String(file.lakeRef.table || '').slice(0, 11)}`,
        presetSource: {
          survey: file.lakeRef.survey,
          table: file.lakeRef.table,
          viewName: file.lakeRef.viewName,
          columns: schemaCols
        }
      });
    });

    // Save edited code
    inspectorEl.querySelector('[data-ws-save-file]')?.addEventListener('click', async () => {
      const editor = inspectorEl.querySelector('[data-ws-code-editor]');
      if (!editor) return;
      try {
        const updated = await workspaceApi.updateFile(file.id, editor.value);
        syncUpdatedFile(updated);
        showToast(`Guardado: ${file.name}`);
      } catch (err) {
        showToast(`Error al guardar: ${err.message}`);
      }
    });

    // Run Query or Script
    inspectorEl.querySelector('[data-ws-run-file]')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const editor = inspectorEl.querySelector('[data-ws-code-editor]');
      const code = editor ? editor.value : file.preview?.code || '';
      btn.disabled = true;
      btn.textContent = 'Ejecutando...';
      try {
        let data;
        if (isWorkspaceFile) {
          data = await workspaceApi.runFile(file.id, code);
          if (file.preview) {
            file.preview.code = code;
            file.preview.rowsReturned = data.summary || file.preview.rowsReturned;
          }
        } else {
          const res = await workspaceApi.executeSql(code);
          data = { kind: 'query', summary: `${res.row_count} filas · ${res.elapsed_ms} ms`, result: res };
        }
        state.runResults.set(file.id, data);
        renderInspector();
        showToast(`Ejecución completada (${data.summary || 'OK'})`);
      } catch (err) {
        state.runResults.set(file.id, { error: err.message });
        renderInspector();
      }
    });

    // Export Table / Excel / Word from Query result or Table preview
    inspectorEl.querySelectorAll('[data-export-kind]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const kind = btn.dataset.exportKind;
        btn.disabled = true;
        const cols =
          runResult?.result?.columns ||
          (livePreview && !livePreview.error ? livePreview.columns : p?.columns) ||
          [];
        const rows =
          runResult?.result?.rows ||
          (livePreview && !livePreview.error ? livePreview.rows : p?.rows) ||
          [];
        await materializeDerivedFile(
          file.parentFolderId,
          file.name,
          kind,
          cols,
          rows,
          `${file.name} (${file.parentFolderName})`
        );
      });
    });

    // Explicit opt-in compute: switch to Muestra tab and preview sample rows in DuckDB
    inspectorEl.querySelector('[data-run-lake-preview]')?.addEventListener('click', () => {
      state.detailTab = 'sample';
      if (state.livePreviews.has(file.id)) {
        renderInspector();
      } else {
        loadLakePreviewOnDemand(file);
      }
    });

    // Create SQL Query directly from a Lake Table (saved into user Workspace)
    inspectorEl.querySelector('[data-create-query-from-table]')?.addEventListener('click', async () => {
      if (!file.lakeRef) return;
      const view = file.lakeRef.viewName;
      const sql = `-- Consulta generada desde ${file.lakeRef.survey}.${file.lakeRef.table}\nSELECT year, mes, COUNT(*) AS registros\nFROM ${view}\nGROUP BY year, mes\nORDER BY year DESC, mes DESC\nLIMIT 24;\n`;
      try {
        const targetFolder = await ensureTargetWorkspaceFolder(
          file.parentFolderId,
          `Consultas_${file.lakeRef.survey}`
        );
        const created = await workspaceApi.createFile(targetFolder.id, {
          name: `consulta_${file.lakeRef.table}.sql`,
          type: 'Query',
          owner: activeEmail,
          content: sql
        });
        targetFolder.children.unshift(created);
        state.activeNav = 'workspace';
        state.openFolderId = targetFolder.id;
        state.selectedFileId = created.id;
        root
          .querySelectorAll('[data-nav-id]')
          .forEach((b) => b.classList.toggle('is-active', b.dataset.navId === 'workspace'));
        renderAll();
        showToast(`Query SQL guardada en Workspace / ${targetFolder.name}: ${created.name}`);
      } catch (err) {
        showToast(`Error creando query: ${err.message}`);
      }
    });

    // Delete user-created file
    inspectorEl.querySelector('[data-ws-delete-file]')?.addEventListener('click', () => {
      handleRemoveItem(file.id, 'file');
    });
  }

  function syncUpdatedFile(updated) {
    for (const f of state.folders) {
      const idx = f.children.findIndex((c) => c.id === updated.id);
      if (idx >= 0) {
        f.children[idx] = updated;
        return;
      }
    }
  }

  function renderAll() {
    updateNavCounts();
    renderBreadcrumbs();
    renderStudioCard();
    renderStage();
    renderInspector();
  }

  // Left navigation click
  root.querySelector('[data-left-nav]').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-nav-id]');
    if (!btn) return;
    state.activeNav = btn.dataset.navId;
    state.openFolderId = null;
    state.selectedFileId = null;
    state.typeFilter = 'ALL';
    root.querySelectorAll('[data-nav-id]').forEach((b) => b.classList.toggle('is-active', b === btn));
    renderAll();
    if (state.activeNav === 'documents' || state.activeNav === 'favorites') {
      ensureViewLoaded(state.activeNav);
    }
  });

  // View mode switch (Grid / List)
  root.querySelectorAll('[data-view-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.viewMode = btn.dataset.viewMode;
      root.querySelectorAll('[data-view-mode]').forEach((b) => b.classList.toggle('is-active', b === btn));
      renderStage();
    });
  });

  // Search + CTRL+P shortcut (Databricks-style quick jump)
  searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderStage();
  });

  const onWorkspaceKeydown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
      if (!document.body.contains(root)) {
        document.removeEventListener('keydown', onWorkspaceKeydown);
        return;
      }
      e.preventDefault();
      searchInput.focus();
      searchInput.select();
    }
  };
  document.addEventListener('keydown', onWorkspaceKeydown);

  // Stage clicks (Open folder, open file inspector, toggle favorite)
  stageEl.addEventListener('click', (e) => {
    if (e.target.closest('[data-dismiss-tutorial]')) {
      state.showTutorial = false;
      renderStage();
      return;
    }

    const deleteBtn = e.target.closest('[data-delete-id]');
    if (deleteBtn) {
      e.stopPropagation();
      handleRemoveItem(deleteBtn.dataset.deleteId, deleteBtn.dataset.deleteKind);
      return;
    }

    const favBtn = e.target.closest('[data-fav-id]');
    if (favBtn) {
      e.stopPropagation();
      const id = favBtn.dataset.favId;
      const folder = state.folders.find((f) => f.id === id);
      if (folder) {
        folder.favorite = !folder.favorite;
      } else {
        for (const f of state.folders) {
          const child = f.children.find((c) => c.id === id);
          if (child) {
            child.favorite = !child.favorite;
            break;
          }
        }
      }
      if (isLive) {
        workspaceApi
          .toggleFavorite(id)
          .then((res) => {
            if (state.navCounts) {
              state.navCounts.favorites = Math.max(0, (state.navCounts.favorites || 0) + (res.favorite ? 1 : -1));
            }
            state.viewItems.favorites = null;
            updateNavCounts();
            if (state.activeNav === 'favorites') {
              ensureViewLoaded('favorites', true);
            }
          })
          .catch((err) => showToast(`Error guardando favorito: ${err.message}`));
      }
      updateNavCounts();
      renderStage();
      return;
    }

    if (e.target.closest('[data-tutorial-card]')) {
      showToast('Haz clic en "GEIH", "Catálogo" o cualquier carpeta para entrar y ver sus archivos.');
      return;
    }

    const cardOrRow = e.target.closest('[data-item-id]');
    if (!cardOrRow) return;

    const id = cardOrRow.dataset.itemId;
    const kind = cardOrRow.dataset.itemKind;

    if (kind === 'folder') {
      const targetFolder = state.folders.find((f) => f.id === id);
      const nextNav = isLakeFolder(targetFolder) ? 'survey-lake' : 'workspace';
      state.activeNav = nextNav;
      state.openFolderId = id;
      state.selectedFileId = null;
      root
        .querySelectorAll('[data-nav-id]')
        .forEach((b) => b.classList.toggle('is-active', b.dataset.navId === nextNav));
      renderAll();
      if (targetFolder && !targetFolder.loaded) {
        ensureFolderLoaded(targetFolder);
      }
    } else {
      state.selectedFileId = id;
      state.detailTab = 'overview';
      renderBreadcrumbs();
      renderStage();
      renderInspector();
      const selected = getAllFilesWithFolder().find((f) => f.id === id);
      if (selected?.lakeRef) {
        loadTableSchemaIfNeeded(selected);
      } else if (selected?.source === 'workspace' && !selected.previewLoaded) {
        loadWorkspaceFilePreviewIfNeeded(selected);
      }
    }
  });

  // Standard Excel/Databricks column-edge drag resize
  inspectorEl.addEventListener('mousedown', (e) => {
    const handle = e.target.closest('[data-col-resizer]');
    if (!handle) return;
    e.preventDefault();
    const th = handle.closest('th');
    const table = th?.closest('table');
    if (!th || !table) return;
    const colIndex = Array.from(th.parentElement.children).indexOf(th);
    const startX = e.clientX;
    const startW = th.getBoundingClientRect().width;
    handle.classList.add('is-resizing');
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMove = (ev) => {
      const nextW = Math.max(70, Math.round(startW + (ev.clientX - startX)));
      th.style.width = `${nextW}px`;
      th.style.minWidth = `${nextW}px`;
      th.style.maxWidth = `${nextW}px`;
      table.querySelectorAll('tbody tr').forEach((tr) => {
        const td = tr.children[colIndex];
        if (td) {
          td.style.width = `${nextW}px`;
          td.style.maxWidth = `${nextW}px`;
        }
      });
    };

    const onUp = () => {
      handle.classList.remove('is-resizing');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };

    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });

  // Toggle expand/collapse on clamped table cells (e.g. long survey questions)
  inspectorEl.addEventListener('click', (e) => {
    const td = e.target.closest('[data-expandable-cell]');
    if (td) td.classList.toggle('is-expanded');
  });

  // Sign out / return to Landing
  root.querySelector('[data-ws-signout]').addEventListener('click', () => actions.dispatch('sign-out'));
  root.querySelector('[data-ws-go-landing]').addEventListener('click', (e) => {
    e.preventDefault();
    actions.dispatch('sign-out');
  });

  renderAll();
  return root;
}

/* =========================================================
   LEFT NAV ICONS
   ========================================================= */
function getLeftNavSvg(icon) {
  switch (icon) {
    case 'folder':
      return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9.2a2 2 0 0 1 1.55.74L11.8 7H18.5A2.5 2.5 0 0 1 21 9.5v8A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5v-10Z"/><line x1="3" y1="10.2" x2="21" y2="10.2"/></svg>`;
    case 'database':
      return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v6c0 1.66 3.58 3 8 3s8-1.34 8-3V5"/><path d="M4 11v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6"/></svg>`;
    case 'doc':
      return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>`;
    case 'star':
      return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
    default:
      return '•';
  }
}

/* =========================================================
   LARGE AESTHETIC SVG ICONS FOR CARDS (Folder, Query, Script, Table, Excel, Word)
   ========================================================= */
function getLargeCardSvg(type) {
  switch (type) {
    case 'Folder':
      return `
        <svg class="ws-card-art" width="76" height="62" viewBox="0 0 88 72" fill="none">
          <!-- Relleno sutil celeste en el cuerpo frontal (Paleta GeoBots) -->
          <path d="M10 27H78V54C78 58.4 74.4 62 70 62H18C13.6 62 10 58.4 10 54V27Z" fill="rgba(56, 189, 248, 0.14)"/>
          <!-- Silueta lineal minimalista estilo icon folder.png -->
          <path d="M10 19C10 14.6 13.6 11 18 11H32.5C34.8 11 37 12 38.5 13.8L41.8 17.6C42.6 18.5 43.7 19 44.9 19H70C74.4 19 78 22.6 78 27V54C78 58.4 74.4 62 70 62H18C13.6 62 10 58.4 10 54V19Z" stroke="#0B1F3B" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
          <!-- Línea divisoria horizontal de la solapa -->
          <line x1="10" y1="27.5" x2="78" y2="27.5" stroke="#0B1F3B" stroke-width="3.2" stroke-linecap="round"/>
        </svg>
      `;
    case 'Notebook':
      return `
        <svg class="ws-card-art" width="74" height="64" viewBox="0 0 84 72" fill="none">
          <rect x="14" y="10" width="56" height="52" rx="9" fill="rgba(56, 189, 248, 0.08)" stroke="#0B1F3B" stroke-width="3" stroke-linejoin="round"/>
          <line x1="25" y1="10" x2="25" y2="62" stroke="#0B1F3B" stroke-width="2.4"/>
          <rect x="33" y="21" width="28" height="9" rx="4" stroke="#0B1F3B" stroke-width="2.2" fill="#FFFFFF"/>
          <rect x="33" y="36" width="28" height="9" rx="4" stroke="#38BDF8" stroke-width="2.2" fill="#FFFFFF"/>
          <line x1="33" y1="53" x2="50" y2="53" stroke="#0B1F3B" stroke-width="2.4" stroke-linecap="round" opacity="0.45"/>
        </svg>
      `;
    case 'Query':
      return `
        <svg class="ws-card-art" width="76" height="62" viewBox="0 0 88 72" fill="none">
          <path d="M12 20C12 15.6 15.6 12 20 12H68C72.4 12 76 15.6 76 20V25H12V20Z" fill="rgba(11, 31, 59, 0.06)"/>
          <rect x="12" y="12" width="64" height="48" rx="9" stroke="#0B1F3B" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
          <line x1="12" y1="25" x2="76" y2="25" stroke="#0B1F3B" stroke-width="2.6" stroke-linecap="round"/>
          <path d="M26 36L35 43L26 50" stroke="#0B1F3B" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
          <line x1="41" y1="50" x2="56" y2="50" stroke="#38BDF8" stroke-width="3" stroke-linecap="round"/>
        </svg>
      `;
    case 'Script':
      return `
        <svg class="ws-card-art" width="76" height="62" viewBox="0 0 88 72" fill="none">
          <rect x="12" y="12" width="64" height="48" rx="9" fill="rgba(11, 31, 59, 0.04)" stroke="#0B1F3B" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M33 28L23 36L33 44" stroke="#0B1F3B" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M55 28L65 36L55 44" stroke="#0B1F3B" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
          <line x1="47" y1="25" x2="41" y2="47" stroke="#38BDF8" stroke-width="3" stroke-linecap="round"/>
        </svg>
      `;
    case 'Table':
      return `
        <svg class="ws-card-art" width="76" height="62" viewBox="0 0 88 72" fill="none">
          <path d="M12 20C12 15.6 15.6 12 20 12H68C72.4 12 76 15.6 76 20V26H12V20Z" fill="rgba(11, 31, 59, 0.07)"/>
          <rect x="12" y="12" width="64" height="48" rx="9" stroke="#0B1F3B" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
          <line x1="12" y1="26" x2="76" y2="26" stroke="#0B1F3B" stroke-width="2.6" stroke-linecap="round"/>
          <line x1="12" y1="43" x2="76" y2="43" stroke="#0B1F3B" stroke-width="2.2" stroke-linecap="round" opacity="0.4"/>
          <line x1="34" y1="26" x2="34" y2="60" stroke="#0B1F3B" stroke-width="2.2" stroke-linecap="round" opacity="0.4"/>
          <line x1="56" y1="26" x2="56" y2="60" stroke="#0B1F3B" stroke-width="2.2" stroke-linecap="round" opacity="0.4"/>
        </svg>
      `;
    case 'Excel':
      return `
        <svg class="ws-card-art" width="72" height="66" viewBox="0 0 80 74" fill="none">
          <!-- Tinte esmeralda sutil en el cuerpo -->
          <path d="M18 10H48L62 24V58C62 61.3 59.3 64 56 64H24C20.7 64 18 61.3 18 58V10Z" fill="rgba(21, 128, 61, 0.08)"/>
          <!-- Hoja lineal con esquina doblada -->
          <path d="M24 10H48L62 24V58C62 61.3 59.3 64 56 64H24C20.7 64 18 61.3 18 58V16C18 12.7 20.7 10 24 10Z" stroke="#0B1F3B" stroke-width="3.1" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M48 10V21C48 22.7 49.3 24 51 24H62" stroke="#0B1F3B" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
          <!-- Celdas y X lineal limpia -->
          <path d="M29 36L41 50M41 36L29 50" stroke="#15803D" stroke-width="3.2" stroke-linecap="round"/>
          <line x1="47" y1="38" x2="53" y2="38" stroke="#0B1F3B" stroke-width="2.6" stroke-linecap="round" opacity="0.45"/>
          <line x1="47" y1="45" x2="53" y2="45" stroke="#0B1F3B" stroke-width="2.6" stroke-linecap="round" opacity="0.45"/>
          <line x1="47" y1="52" x2="53" y2="52" stroke="#0B1F3B" stroke-width="2.6" stroke-linecap="round" opacity="0.45"/>
        </svg>
      `;
    case 'Word':
      return `
        <svg class="ws-card-art" width="72" height="66" viewBox="0 0 80 74" fill="none">
          <!-- Tinte azul real sutil en el cuerpo -->
          <path d="M18 10H48L62 24V58C62 61.3 59.3 64 56 64H24C20.7 64 18 61.3 18 58V10Z" fill="rgba(30, 58, 138, 0.08)"/>
          <!-- Hoja lineal con esquina doblada -->
          <path d="M24 10H48L62 24V58C62 61.3 59.3 64 56 64H24C20.7 64 18 61.3 18 58V16C18 12.7 20.7 10 24 10Z" stroke="#0B1F3B" stroke-width="3.1" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M48 10V21C48 22.7 49.3 24 51 24H62" stroke="#0B1F3B" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
          <!-- Líneas editoriales minimalistas -->
          <line x1="28" y1="33" x2="52" y2="33" stroke="#1E3A8A" stroke-width="3.2" stroke-linecap="round"/>
          <line x1="28" y1="43" x2="52" y2="43" stroke="#0B1F3B" stroke-width="2.8" stroke-linecap="round" opacity="0.5"/>
          <line x1="28" y1="52" x2="43" y2="52" stroke="#38BDF8" stroke-width="3" stroke-linecap="round"/>
        </svg>
      `;
    default:
      return '';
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

function getMiniIcon(type) {
  switch (type) {
    case 'Folder':
      return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9.2a2 2 0 0 1 1.55.74L11.8 7H18.5A2.5 2.5 0 0 1 21 9.5v8A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5v-10Z"/><line x1="3" y1="10.2" x2="21" y2="10.2"/></svg>`;
    case 'Notebook':
      return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3" width="16" height="18" rx="2.5"/><line x1="8" y1="3" x2="8" y2="21"/><line x1="12" y1="9" x2="16" y2="9"/><line x1="12" y1="14" x2="16" y2="14"/></svg>`;
    case 'Query':
      return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><polyline points="7 10 10 13 7 16"/><line x1="12" y1="16" x2="17" y2="16"/></svg>`;
    case 'Script':
      return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="8 8 4 12 8 16"/><polyline points="16 8 20 12 16 16"/><line x1="13.5" y1="6" x2="10.5" y2="18"/></svg>`;
    case 'Table':
      return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="9" y1="10" x2="9" y2="20"/><line x1="15" y1="10" x2="15" y2="20"/></svg>`;
    case 'Excel':
      return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M9 13l6 6M15 13l-6 6"/></svg>`;
    case 'Word':
      return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>`;
    default:
      return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`;
  }
}

function buildDefaultPreview(type, name) {
  if (type === 'Query') {
    return {
      kind: 'query',
      language: 'SQL',
      code: `-- Nueva query en GeoBots Survey Lake\nSELECT region, COUNT(*) AS hogares\nFROM survey_lake.geih_2026\nGROUP BY region\nLIMIT 25;`,
      rowsReturned: 'Borrador listo para ejecutar'
    };
  }
  if (type === 'Script') {
    return {
      kind: 'query',
      language: 'Python Script',
      code: `import pandas as pd\n\ndf = survey_lake.load('geih_ingresos_2026')\nprint(df.head())`,
      rowsReturned: 'Script listo'
    };
  }
  if (type === 'Table' || type === 'Excel') {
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
    excerpt: 'Documento Word creado dentro de la carpeta, listo para vincular con tus tablas y queries.'
  };
}

function getTrashSvg() {
  return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>`;
}

function escapeHtml(str = '') {
  return str.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}
