import { applyThemeTokens } from './themeInjector.js';
import { validatePageData } from './validator.js';
import { ComponentRegistry } from './registry.js';
import { ActionDispatcher } from './actions.js';

import { renderNavbar } from '../components/navbar.js';
import { renderHeroSplit, updateHeroPreview } from '../components/heroSplit.js';
import { renderFloatingSubnav, setActiveSubnavTab } from '../components/floatingSubnav.js';
import { mountSignInModal } from '../components/signInModal.js';

/**
 * Motor de Renderización de GeoBots.
 * Lee el esquema JSON, aplica los tokens de diseño, valida el contrato
 * y monta dinámicamente cada sección registrada.
 */
export async function bootRenderingEngine({ dataUrl, mountSelector }) {
  const rootEl = document.querySelector(mountSelector);
  if (!rootEl) {
    throw new Error(`No se encontró el contenedor de montaje: ${mountSelector}`);
  }

  const pageResponse = await fetch(dataUrl);
  if (!pageResponse.ok) {
    throw new Error(`No se pudo cargar la estructura de datos (${dataUrl}).`);
  }
  const pageData = await pageResponse.json();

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

  // 1. Cargar e inyectar Design Tokens (paleta + fuente Consolas)
  const themeResponse = await fetch(pageData.themeRef);
  if (!themeResponse.ok) {
    throw new Error(`No se pudo cargar los tokens de tema (${pageData.themeRef}).`);
  }
  const themeTokens = await themeResponse.json();
  applyThemeTokens(themeTokens);

  // 2. Actualizar metadatos del documento
  document.title = pageData.meta.title;

  // 3. Configurar registro de componentes y bus de acciones
  const registry = new ComponentRegistry();
  registry
    .register('navbar', renderNavbar)
    .register('hero-split', renderHeroSplit)
    .register('floating-subnav', renderFloatingSubnav);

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
    const node = renderer(section, { actions, themeTokens, totalTabs });
    rootEl.appendChild(node);
  });

  // 5. Montar modal de Sign In (puente hacia Capa 2: Workspace)
  const signInController = pageData.authModal
    ? mountSignInModal(pageData.authModal, document.body)
    : null;

  // 6. Conectar acciones interactivas declaradas en el JSON
  actions.on('open-signin', () => {
    signInController?.open();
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
