import { renderBrandLogoMarkup } from './brandLogo.js';
import { workspaceApi } from '../engine/apiClient.js';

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
    showTutorial: !isLive,
    folders: initialFolders.map((f) => ({
      ...f,
      loaded: isLive ? Boolean(f.loaded) : true,
      childrenCount: f.childrenCount ?? (f.children || []).length,
      children: (f.children || []).map((c) => ({ ...c }))
    })),
    selectedFileId: null,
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

        <!-- Tarjeta de creación contextual (Carpeta en raíz / Archivo dentro de carpeta) -->
        <div class="ws-create-card" data-studio-card></div>

        <p class="ws-privacy-note">${studio.privacyNote}</p>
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
        </div>
      </header>

      <div class="ws-canvas-body">
        <div class="ws-toast-bar" data-ws-toast aria-live="polite"></div>
        <div class="ws-content-stage" data-ws-stage></div>
      </div>
    </div>

    <!-- RIGHT INSPECTOR DRAWER -->
    <aside class="ws-inspector" data-ws-inspector aria-hidden="true"></aside>

    <!-- PLATFORM CONFIRM DIALOG -->
    <div class="ws-confirm-backdrop" data-ws-confirm-backdrop aria-hidden="true"></div>
  `;

  // DOM refs
  const studioCardEl = root.querySelector('[data-studio-card]');
  const breadcrumbsEl = root.querySelector('[data-ws-breadcrumbs]');
  const stageEl = root.querySelector('[data-ws-stage]');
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
    return state.folders.filter((f) => !isLakeFolder(f));
  }

  function getLakeFolders() {
    return state.folders.filter((f) => isLakeFolder(f));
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
      folder.children = (data.items || []).map((c) => ({ ...c }));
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
        state.folders = state.folders.filter((f) => f.id !== folder.id);
        invalidateLazyViews();
        if (state.openFolderId === folder.id) {
          state.openFolderId = null;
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

  function renderBreadcrumbs() {
    const openFolder = getOpenFolder();
    const navMeta = leftNav.find((n) => n.id === state.activeNav);

    if ((state.activeNav === 'workspace' || state.activeNav === 'survey-lake') && openFolder) {
      const rootLabel = state.activeNav === 'survey-lake' ? 'Survey Lake' : 'Workspace';
      const itemUnit = state.activeNav === 'survey-lake' ? 'tablas' : 'archivos';
      const canDeleteFolder = isRemovableItem(openFolder);
      breadcrumbsEl.innerHTML = `
        <button type="button" class="ws-back-btn" data-go-root title="Volver a ${rootLabel}">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
            <polyline points="15 18 9 12 15 6" />
          </svg>
          <span>${rootLabel}</span>
        </button>
        <span class="ws-crumb-sep">/</span>
        <span class="ws-crumb-active">${escapeHtml(openFolder.name)}</span>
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
      breadcrumbsEl.querySelector('[data-delete-open-folder]')?.addEventListener('click', () => {
        handleRemoveItem(openFolder.id, 'folder');
      });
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
    const openFolder = getOpenFolder();

    // Si estamos en la sección Survey Lake: mostrar estado del lake conectado
    if (state.activeNav === 'survey-lake') {
      const lakeFolders = getLakeFolders();
      const surveyCount = lakeFolders.filter((f) => f.source === 'lake').length;
      const totalTables =
        lakeStatus?.totalTables ??
        lakeFolders
          .filter((f) => f.source === 'lake')
          .reduce((acc, f) => acc + getFolderCount(f), 0);

      studioCardEl.innerHTML = `
        <h2 class="ws-create-title">Data Lake Conectado</h2>
        <div class="ws-lake-card-meta">
          <div class="ws-lake-path" title="${escapeHtml(lakeStatus?.lakeRoot || 'C:\\datos\\lake')}">
            ${escapeHtml(lakeStatus?.lakeRoot || 'C:\\datos\\lake')}
          </div>
          <div class="ws-lake-stats-row">
            <span><strong>${surveyCount}</strong> encuesta(s)</span>
            <span><strong>${totalTables}</strong> tablas</span>
          </div>
        </div>
      `;
      return;
    }

    // Si estamos en raíz de Workspace (sin carpeta abierta) o en carpeta no-workspace: crear Carpeta en Workspace
    if (!openFolder || isLakeFolder(openFolder)) {
      const cfg = studio.rootCreate;
      studioCardEl.innerHTML = `
        <h2 class="ws-create-title">${cfg.cardTitle}</h2>
        <form class="ws-create-form" data-create-folder-form>
          <input
            type="text"
            name="folderName"
            class="ws-create-input"
            placeholder="${cfg.placeholder}"
            autocomplete="off"
          />
          <button type="submit" class="ws-btn-coral-full">+ ${cfg.ctaLabel}</button>
        </form>
      `;

      studioCardEl.querySelector('[data-create-folder-form]').addEventListener('submit', async (e) => {
        e.preventDefault();
        const input = studioCardEl.querySelector('input[name="folderName"]');
        const name = String(input.value || '').trim() || cfg.defaultName;
        const submitBtn = studioCardEl.querySelector('button[type="submit"]');
        if (submitBtn) submitBtn.disabled = true;

        try {
          let newFolder;
          if (isLive) {
            newFolder = await workspaceApi.createFolder({ name, owner: activeEmail });
          } else {
            newFolder = {
              id: `folder-${Date.now()}`,
              name,
              type: 'Folder',
              owner: activeEmail,
              roleLabel: 'Owner',
              relativeTime: 'just now',
              favorite: false,
              description: `Carpeta de proyecto "${name}" en GeoBots Survey Lake.`,
              children: []
            };
          }
          state.folders.unshift(newFolder);
          state.activeNav = 'workspace';
          state.openFolderId = newFolder.id;
          input.value = '';
          renderAll();
          showToast(`Carpeta creada y abierta: ${newFolder.name}`);
        } catch (err) {
          showToast(`Error creando carpeta: ${err.message}`);
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
      });
      return;
    }

    // Si estamos DENTRO de una carpeta: crear Query, Script, Tabla, Excel o Word dentro de ella
    const activeTab =
      studio.folderCreateTabs.find((t) => t.id === state.createType) || studio.folderCreateTabs[0];

    studioCardEl.innerHTML = `
      <div class="ws-create-head-inline">
        <h2 class="ws-create-title">Agregar a ${openFolder.name}</h2>
      </div>
      <div class="ws-type-pills" data-create-type-pills>
        ${studio.folderCreateTabs
          .map(
            (t) => `
          <button type="button" class="ws-type-pill-btn ${t.id === state.createType ? 'is-active' : ''}" data-create-type="${t.id}">
            ${t.label}
          </button>
        `
          )
          .join('')}
      </div>
      <form class="ws-create-form" data-create-file-form>
        <input
          type="text"
          name="fileName"
          class="ws-create-input"
          placeholder="${activeTab.placeholder}"
          autocomplete="off"
        />
        <button type="submit" class="ws-btn-coral-full">+ Crear ${activeTab.label}</button>
      </form>
    `;

    studioCardEl.querySelector('[data-create-type-pills]').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-create-type]');
      if (!btn) return;
      state.createType = btn.dataset.createType;
      renderStudioCard();
    });

    studioCardEl.querySelector('[data-create-file-form]').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = studioCardEl.querySelector('input[name="fileName"]');
      const name = String(input.value || '').trim() || activeTab.defaultName;
      const submitBtn = studioCardEl.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = true;

      try {
        let newFile;
        if (isLive) {
          newFile = await workspaceApi.createFile(openFolder.id, {
            name,
            type: activeTab.id,
            owner: activeEmail
          });
        } else {
          newFile = {
            id: `file-${Date.now()}`,
            name,
            type: activeTab.id,
            owner: activeEmail,
            roleLabel: 'Owner',
            relativeTime: 'just now',
            favorite: false,
            preview: buildDefaultPreview(activeTab.id, name)
          };
        }
        openFolder.children.unshift(newFile);
        openFolder.childrenCount = openFolder.children.length;
        if (state.navCounts && ['Excel', 'Word'].includes(newFile.type)) {
          state.navCounts.documents = (state.navCounts.documents || 0) + 1;
        }
        invalidateLazyViews();
        state.selectedFileId = newFile.id;
        input.value = '';
        renderAll();
        showToast(`Archivo creado en ${openFolder.name}: ${newFile.name}`);
      } catch (err) {
        showToast(`Error creando archivo: ${err.message}`);
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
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

    if (!q) return items;
    return items.filter(
      (it) =>
        it.name.toLowerCase().includes(q) ||
        it.type.toLowerCase().includes(q) ||
        (it.parentFolderName || '').toLowerCase().includes(q)
    );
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

    const emptyGridMessage =
      !openFolder && state.activeNav === 'workspace'
        ? 'Aún no tienes carpetas en tu Workspace. Crea tu primera carpeta en el panel izquierdo o explora tus datos en Survey Lake.'
        : !openFolder && state.activeNav === 'survey-lake'
          ? 'No se detectaron encuestas en el Survey Lake. Verifica la ruta configurada (C:\\datos\\lake).'
          : 'Esta carpeta aún no tiene archivos. Usa el panel izquierdo para agregar Queries, Scripts, Tablas, Excel o Word.';

    const cardsHtml =
      items.length === 0
        ? `<div class="ws-empty-grid">${emptyGridMessage}</div>`
        : items
            .map((item) => {
              const isFolder = item.type === 'Folder';
              const itemKind = isFolder ? 'folder' : 'file';
              const removable = isRemovableItem(item);
              const subText = isFolder
                ? `${getFolderCount(item)} ${isLakeFolder(item) ? 'tablas' : 'elementos'} · ${item.relativeTime}`
                : `${item.parentFolderName || 'Survey Lake'} · ${item.relativeTime}`;

              return `
        <article
          class="ws-card ${item.id === state.selectedFileId ? 'is-selected' : ''} ${isFolder ? 'is-folder-card' : ''}"
          data-item-id="${item.id}"
          data-item-kind="${itemKind}"
        >
          <div class="ws-card-thumb ws-thumb-${item.type.toLowerCase()}">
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
            <span class="ws-card-kind-tag">${item.type}</span>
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
            })
            .join('');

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

  function renderTableHtml(columns = [], rows = [], maxCols = 8) {
    const shownCols = columns.slice(0, maxCols);
    const hiddenCols = Math.max(0, columns.length - shownCols.length);
    return `
      <div class="ws-mini-table-wrap">
        <table class="ws-mini-table">
          <thead>
            <tr>
              ${shownCols.map((c) => `<th>${escapeHtml(String(c))}</th>`).join('')}
              ${hiddenCols > 0 ? `<th>+${hiddenCols} cols</th>` : ''}
            </tr>
          </thead>
          <tbody>
            ${rows
              .slice(0, 20)
              .map(
                (r) =>
                  `<tr>${shownCols
                    .map((_, idx) => `<td>${escapeHtml(String(r[idx] ?? ''))}</td>`)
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
      inspectorEl.classList.remove('is-open');
      inspectorEl.setAttribute('aria-hidden', 'true');
      inspectorEl.innerHTML = '';
      return;
    }

    inspectorEl.classList.add('is-open');
    inspectorEl.setAttribute('aria-hidden', 'false');

    const p = file.preview;
    const isWorkspaceFile = file.source === 'workspace';
    const runResult = state.runResults.get(file.id);
    const tableSchema = state.tableSchemas.get(file.id);
    const livePreview = state.livePreviews.get(file.id);
    const isLoadingPreview = state.loadingPreviewIds.has(file.id);
    let bodyHtml = '';

    if (isLoadingPreview && !p) {
      bodyHtml = `
        <div class="ws-skeleton-line"></div>
        <div class="ws-skeleton-line"></div>
        <div class="ws-skeleton-line is-short"></div>
      `;
    } else if (p?.kind === 'query') {
      const isSql = file.type === 'Query';
      const canEdit = isLive && isWorkspaceFile;
      let runOutputHtml = '';

      if (runResult?.error) {
        runOutputHtml = `<div class="ws-run-error">${escapeHtml(runResult.error)}</div>`;
      } else if (runResult?.kind === 'query' && runResult.result) {
        const res = runResult.result;
        runOutputHtml = `
          <div class="ws-run-result">
            <div class="ws-insp-meta-row">
              <span class="ws-pill-type type-query">Resultado</span>
              <span class="ws-insp-subtle">${res.row_count} filas · ${res.elapsed_ms} ms</span>
            </div>
            ${renderTableHtml(res.columns, res.rows, 6)}
            <div class="ws-export-row">
              <button type="button" class="ws-btn-mini" data-export-kind="Table">Guardar Tabla</button>
              <button type="button" class="ws-btn-mini" data-export-kind="Excel">Exportar Excel</button>
              <button type="button" class="ws-btn-mini" data-export-kind="Word">Exportar Word</button>
            </div>
          </div>
        `;
      } else if (runResult?.kind === 'script' && runResult.result) {
        const res = runResult.result;
        const outText = [res.stdout, res.stderr].filter(Boolean).join('\n') || '(Sin salida)';
        runOutputHtml = `
          <div class="ws-run-result">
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
        <div class="ws-insp-meta-row">
          <span class="ws-pill-type type-${file.type.toLowerCase()}">${p.language || file.type}</span>
          <span class="ws-insp-subtle">${escapeHtml(p.rowsReturned || '')}</span>
        </div>
        ${
          canEdit
            ? `<textarea class="ws-code-editor" data-ws-code-editor rows="9" spellcheck="false">${escapeHtml(p.code || '')}</textarea>`
            : `<pre class="ws-code-block"><code>${escapeHtml(p.code || '')}</code></pre>`
        }
        ${
          isLive
            ? `<div class="ws-insp-actions">
                 <button type="button" class="ws-btn-primary-sm" data-ws-run-file>
                   ▶ ${isSql ? 'Ejecutar SQL' : 'Ejecutar Script'}
                 </button>
                 ${
                   canEdit
                     ? `<button type="button" class="ws-btn-secondary-sm" data-ws-save-file>Guardar</button>`
                     : ''
                 }
               </div>`
            : ''
        }
        ${runOutputHtml}
      `;
    } else if (p?.kind === 'table') {
      const showLive = livePreview && !livePreview.error;
      const showSchema = !showLive && tableSchema && !tableSchema.error;
      const activeCols = showLive
        ? livePreview.columns
        : showSchema
          ? tableSchema.columns
          : p.columns || [];
      const activeRows = showLive
        ? livePreview.rows
        : showSchema
          ? tableSchema.rows
          : p.rows || [];

      bodyHtml = `
        ${
          file.lakeRef
            ? `<div class="ws-stat-chips">
                 <span class="ws-stat-chip">Vista: ${escapeHtml(file.lakeRef.viewName)}</span>
                 <span class="ws-stat-chip">${file.lakeRef.columnsCount ?? tableSchema?.columns_count ?? '—'} cols</span>
                 <span class="ws-stat-chip">${file.lakeRef.partitions} particiones</span>
                 <span class="ws-stat-chip">${Number(file.lakeRef.totalRows || 0).toLocaleString()} filas</span>
               </div>`
            : ''
        }
        ${
          isLoadingPreview
            ? `<div class="ws-insp-subtle">Cargando ${livePreview === undefined && tableSchema ? 'muestra en DuckDB...' : 'metadata del catálogo...'}</div>`
            : showLive
              ? `<div class="ws-insp-meta-row">
                   <span class="ws-pill-type type-query">Muestra DuckDB</span>
                   <span class="ws-insp-subtle">${escapeHtml(livePreview.partition)} · ${livePreview.elapsed_ms} ms</span>
                 </div>`
              : showSchema
                ? `<div class="ws-insp-meta-row">
                     <span class="ws-pill-type type-table">Esquema (Catálogo)</span>
                     <span class="ws-insp-subtle">${tableSchema.columns_count} columnas · sin cómputo</span>
                   </div>`
                : livePreview?.error
                  ? `<div class="ws-run-error">${escapeHtml(livePreview.error)}</div>`
                  : ''
        }
        ${renderTableHtml(activeCols, activeRows, 6)}
        ${
          isLive && activeCols.length > 0
            ? `<div class="ws-export-row">
                 ${
                   file.lakeRef && !showLive
                     ? `<button type="button" class="ws-btn-primary-sm" data-run-lake-preview>▶ Ver muestra (DuckDB)</button>`
                     : ''
                 }
                 ${
                   file.lakeRef
                     ? `<button type="button" class="ws-btn-mini" data-create-query-from-table>+ Crear Query SQL</button>`
                     : ''
                 }
                 <button type="button" class="ws-btn-mini" data-export-kind="Excel">Exportar Excel</button>
                 <button type="button" class="ws-btn-mini" data-export-kind="Word">Exportar Word</button>
               </div>`
            : ''
        }
      `;
    } else {
      bodyHtml = `
        <div class="ws-doc-card">
          <div class="ws-doc-lineage">${escapeHtml(p?.sourceQuery || file.parentFolderName)}</div>
          <h4>${escapeHtml(p?.docTitle || file.name)}</h4>
          <p>${escapeHtml(p?.excerpt || 'Documento del Survey Lake listo para exportar.')}</p>
        </div>
      `;
    }

    const fileActionsHtml =
      isRemovableItem(file)
        ? `<div class="ws-insp-file-footer">
             ${
               isLive && file.downloadUrl
                 ? `<a class="ws-btn-secondary-sm" href="${file.downloadUrl}" download>⬇ Descargar</a>`
                 : ''
             }
             <button type="button" class="ws-btn-danger-sm" data-ws-delete-file>${getTrashSvg()} Eliminar</button>
           </div>`
        : '';

    inspectorEl.innerHTML = `
      <div class="ws-insp-header">
        <div class="ws-insp-title-wrap">
          <span class="ws-list-badge-ico type-${file.type.toLowerCase()}">${getMiniIcon(file.type)}</span>
          <h3 class="ws-insp-title" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</h3>
        </div>
        <button type="button" class="ws-insp-close" data-ws-close-insp aria-label="Cerrar inspector">&times;</button>
      </div>
      <div class="ws-insp-body">
        ${bodyHtml}
        ${fileActionsHtml}
        <div class="ws-insp-details">
          <div><span>Carpeta</span><strong>${escapeHtml(file.parentFolderName)}</strong></div>
          <div><span>Tipo</span><strong>${escapeHtml(file.type)}</strong></div>
          <div><span>Owner</span><strong>${escapeHtml(file.owner)}</strong></div>
          <div><span>Actualizado</span><strong>${escapeHtml(file.relativeTime)}</strong></div>
        </div>
      </div>
    `;

    inspectorEl.querySelector('[data-ws-close-insp]')?.addEventListener('click', () => {
      state.selectedFileId = null;
      renderStage();
      renderInspector();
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

    // Explicit opt-in compute: preview sample rows in DuckDB
    inspectorEl.querySelector('[data-run-lake-preview]')?.addEventListener('click', () => {
      loadLakePreviewOnDemand(file);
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

  // Search
  searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderStage();
  });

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
      return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/></svg>`;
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
        <svg class="ws-card-art" width="78" height="64" viewBox="0 0 88 72" fill="none">
          <path d="M8 18C8 13.6 11.6 10 16 10H34L41 18H72C76.4 18 80 21.6 80 26V56C80 60.4 76.4 64 72 64H16C11.6 64 8 60.4 8 56V18Z" fill="#FFFFFF" stroke="#0B1F3B" stroke-width="2.6"/>
          <path d="M8 26H80V56C80 60.4 76.4 64 72 64H16C11.6 64 8 60.4 8 56V26Z" fill="#D4F1FD" stroke="#0B1F3B" stroke-width="2.6"/>
          <rect x="20" y="38" width="28" height="5" rx="2.5" fill="#1E3A8A" opacity="0.45"/>
          <rect x="20" y="47" width="18" height="4" rx="2" fill="#38BDF8"/>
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
    case 'Script':
      return `
        <svg class="ws-card-art" width="76" height="62" viewBox="0 0 88 72" fill="none">
          <rect x="10" y="10" width="68" height="52" rx="10" fill="#FFFFFF" stroke="#0B1F3B" stroke-width="2.6"/>
          <path d="M33 28L23 36L33 44" stroke="#1E3A8A" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M55 28L65 36L55 44" stroke="#1E3A8A" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
          <line x1="47" y1="24" x2="41" y2="48" stroke="#38BDF8" stroke-width="3.2" stroke-linecap="round"/>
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
    case 'Excel':
      return `
        <svg class="ws-card-art" width="72" height="66" viewBox="0 0 80 74" fill="none">
          <path d="M18 8H50L64 22V62C64 65.3 61.3 68 58 68H18C14.7 68 12 65.3 12 62V14C12 10.7 14.7 8 18 8Z" fill="#FFFFFF" stroke="#0B1F3B" stroke-width="2.5" stroke-linejoin="round"/>
          <path d="M50 8V22H64" stroke="#0B1F3B" stroke-width="2.5" stroke-linejoin="round"/>
          <rect x="34" y="28" width="22" height="8" rx="2" fill="#DCFCE7"/>
          <rect x="34" y="40" width="22" height="8" rx="2" fill="#F3F4F6"/>
          <rect x="34" y="52" width="22" height="8" rx="2" fill="#F3F4F6"/>
          <rect x="4" y="24" width="26" height="28" rx="6" fill="#15803D" stroke="#0B1F3B" stroke-width="2.2"/>
          <text x="17" y="43" text-anchor="middle" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-weight="800" font-size="16">X</text>
        </svg>
      `;
    case 'Word':
      return `
        <svg class="ws-card-art" width="72" height="66" viewBox="0 0 80 74" fill="none">
          <path d="M18 8H50L64 22V62C64 65.3 61.3 68 58 68H18C14.7 68 12 65.3 12 62V14C12 10.7 14.7 8 18 8Z" fill="#FFFFFF" stroke="#0B1F3B" stroke-width="2.5" stroke-linejoin="round"/>
          <path d="M50 8V22H64" stroke="#0B1F3B" stroke-width="2.5" stroke-linejoin="round"/>
          <rect x="34" y="30" width="22" height="4.5" rx="2.2" fill="#CBD5E1"/>
          <rect x="34" y="40" width="20" height="4.5" rx="2.2" fill="#CBD5E1"/>
          <rect x="34" y="50" width="15" height="4.5" rx="2.2" fill="#38BDF8"/>
          <rect x="4" y="24" width="26" height="28" rx="6" fill="#1E3A8A" stroke="#0B1F3B" stroke-width="2.2"/>
          <text x="17" y="43" text-anchor="middle" fill="#FFFFFF" font-family="Plus Jakarta Sans, sans-serif" font-weight="800" font-size="15">W</text>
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
      return '📁';
    case 'Query':
      return '>_';
    case 'Script':
      return '</>';
    case 'Table':
      return '▦';
    case 'Excel':
      return 'X';
    case 'Word':
      return 'W';
    default:
      return '◇';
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
