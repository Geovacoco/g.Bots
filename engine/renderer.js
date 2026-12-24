import { applyThemeTokens } from './themeInjector.js';
import { validatePageData } from './validator.js';
import { ComponentRegistry } from './registry.js';
import { ActionDispatcher } from './actions.js';

import { renderNavbar } from '../components/navbar.js';
import { renderHeroSplit, updateHeroPreview } from '../components/heroSplit.js';
import { renderFloatingSubnav, setActiveSubnavTab } from '../components/floatingSubnav.js';
import { mountSignInModal } from '../components/signInModal.js';
import { renderWorkspaceShell } from '../components/workspaceShell.js';

const SESSION_KEY = 'geobots_session_user';

/**
 * Motor de Renderización Multi-Capa de GeoBots (Capa 1: Landing ↔ Capa 2: Workspace).
 * Enruta por hash (#/ o #/workspace), carga el esquema JSON correspondiente,
 * inyecta los tokens de diseño y monta las secciones registradas.
 */
export async function bootRenderingEngine({ routes, mountSelector }) {
  const rootEl = document.querySelector(mountSelector);
  if (!rootEl) {
    throw new Error(`No se encontró el contenedor de montaje: ${mountSelector}`);
  }

  let activeModal = null;
  let currentLayer = null;

  function resolveTargetLayer() {
    const path = window.location.pathname || '/';
    const hash = window.location.hash || '';
    if (path.startsWith('/workspace')) {
      return 'workspace';
    }
    // Redirect legacy #/workspace URLs cleanly to /workspace
    if (/^#(?:\/?workspace|top\/workspace)(?:\/.*)?$/i.test(hash)) {
      window.history.replaceState(null, '', '/workspace');
      return 'workspace';
    }
    return 'landing';
  }

  function navigateTo(pathname) {
    if (window.location.pathname !== pathname || window.location.hash) {
      window.history.pushState(null, '', pathname);
    }
    renderCurrentLayer().catch((err) => console.error('[GeoBots Engine]', err));
  }

  async function renderCurrentLayer({ force = false } = {}) {
    const targetLayer = resolveTargetLayer();
    if (!force && targetLayer === currentLayer) {
      if (window.location.hash === '#top') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      return;
    }
    currentLayer = targetLayer;

    if (activeModal) {
      activeModal.destroy();
      activeModal = null;
    }

    const isWorkspaceRoute = targetLayer === 'workspace';
    const dataUrl = isWorkspaceRoute ? routes.workspace : routes.landing;
    const sessionUser = getStoredSession();

    let pageData = null;
    let backendConnected = false;

    try {
      const pageResponse = await fetch(dataUrl);
      if (pageResponse.ok) {
        pageData = await pageResponse.json();
        backendConnected = isWorkspaceRoute && dataUrl.startsWith('/api/');
      }
    } catch {
      pageData = null;
    }

    if (!pageData && isWorkspaceRoute && routes.workspaceFallback) {
      const fallbackResp = await fetch(routes.workspaceFallback);
      if (!fallbackResp.ok) {
        throw new Error(`No se pudo cargar la estructura de datos (${routes.workspaceFallback}).`);
      }
      pageData = await fallbackResp.json();
      backendConnected = false;
    }

    if (!pageData) {
      throw new Error(`No se pudo cargar la estructura de datos (${dataUrl}).`);
    }

    const validation = validatePageData(pageData);
    if (!validation.valid) {
      rootEl.innerHTML = `
        <div class="engine-error">
          <h2>Error de validación en PageSchema</h2>
          <ul>${validation.errors.map((e) => `<li>${e}</li>`).join('')}</ul>
        </div>
      `;
      return;
    }

    // 1. Cargar e inyectar Design Tokens
    const themeUrl = String(pageData.themeRef || '/data/theme.tokens.json').replace(/^\.\//, '/');
    const themeResponse = await fetch(themeUrl);
    if (!themeResponse.ok) {
      throw new Error(`No se pudo cargar los tokens de tema (${pageData.themeRef}).`);
    }
    const themeTokens = await themeResponse.json();
    applyThemeTokens(themeTokens);

    // 2. Actualizar metadatos y clase de capa en body
    document.title = pageData.meta.title;
    document.body.dataset.layer = pageData.meta.layer;

    // 3. Configurar registro de componentes y bus de acciones
    const registry = new ComponentRegistry();
    registry
      .register('navbar', renderNavbar)
      .register('hero-split', renderHeroSplit)
      .register('floating-subnav', renderFloatingSubnav)
      .register('workspace-shell', renderWorkspaceShell);

    const actions = new ActionDispatcher();

    // 4. Montar secciones en el orden declarado por el JSON
    rootEl.innerHTML = '';
    const heroSection = pageData.sections.find((s) => s.type === 'hero-split');
    const subnavSection = pageData.sections.find((s) => s.type === 'floating-subnav');
    const totalTabs = subnavSection?.props?.tabs?.length || 6;

    pageData.sections.forEach((section) => {
      const renderer = registry.resolve(section.type);
      if (!renderer) {
        console.warn(`[GeoBots Engine] Tipo no registrado: ${section.type}`);
        return;
      }
      const node = renderer(section, { actions, themeTokens, totalTabs, sessionUser, backendConnected });
      rootEl.appendChild(node);
    });

    // 5. Montar modal de Sign In en Capa 1 (puente hacia Capa 2)
    if (pageData.authModal) {
      activeModal = mountSignInModal(pageData.authModal, document.body, {
        onSignIn: ({ email }) => {
          saveStoredSession({ email });
          navigateTo('/workspace');
        }
      });
    }

    // 6. Conectar acciones interactivas
    actions.on('open-signin', () => {
      activeModal?.open();
    });

    actions.on('sign-out', () => {
      clearStoredSession();
      navigateTo('/');
    });

    actions.on('select-tab', ({ target }) => {
      if (!subnavSection || !heroSection) return;
      const tabIndex = subnavSection.props.tabs.findIndex((t) => t.id === target);
      const tab = subnavSection.props.tabs[tabIndex];
      if (!tab) return;

      setActiveSubnavTab(subnavSection.id, tab.id);

      if (tab.previewOverride) {
        const mergedPreview = {
          ...heroSection.props.visualPreview,
          ...tab.previewOverride,
          topRightCard: {
            ...heroSection.props.visualPreview.topRightCard,
            ...(tab.previewOverride.topRightCard || {})
          },
          bottomCard: {
            ...heroSection.props.visualPreview.bottomCard,
            ...(tab.previewOverride.bottomCard || {})
          }
        };
        updateHeroPreview(heroSection.id, mergedPreview, {
          activeDotIndex: tabIndex,
          totalDots: totalTabs
        });
      }
    });

    actions.on('navigate', ({ target }) => {
      if (target?.startsWith('#')) {
        const el = document.querySelector(target);
        el?.scrollIntoView({ behavior: 'smooth' });
      }
    });
  }

  window.addEventListener('popstate', () => {
    renderCurrentLayer().catch((err) => console.error('[GeoBots Engine]', err));
  });

  window.addEventListener('hashchange', () => {
    renderCurrentLayer().catch((err) => console.error('[GeoBots Engine]', err));
  });

  await renderCurrentLayer({ force: true });
}

function getStoredSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveStoredSession(user) {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(user));
  } catch {
    // ignore storage errors
  }
}

function clearStoredSession() {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore storage errors
  }
}
