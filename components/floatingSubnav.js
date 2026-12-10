/**
 * Componente Floating Subnav (Capa 1)
 * Barra flotante en forma de píldora inferior que permite alternar
 * las vistas del mockup del Hero de forma declarativa.
 */
export function renderFloatingSubnav(section, { actions }) {
  const { tabs, defaultActiveId } = section.props;

  const wrapper = document.createElement('div');
  wrapper.id = section.id;
  wrapper.className = 'gb-subnav-wrap';

  const pill = document.createElement('nav');
  pill.className = 'gb-subnav-pill';
  pill.setAttribute('aria-label', 'Capacidades de GeoBots');
  pill.dataset.subnavId = section.id;

  tabs.forEach((tab) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `gb-subnav-tab ${tab.id === defaultActiveId ? 'is-active' : ''}`;
    btn.dataset.tabId = tab.id;
    btn.textContent = tab.label;

    btn.addEventListener('click', () => {
      actions.dispatch('select-tab', { target: tab.id });
    });

    pill.appendChild(btn);
  });

  wrapper.appendChild(pill);
  return wrapper;
}

export function setActiveSubnavTab(sectionId, activeTabId) {
  const pill = document.querySelector(`[data-subnav-id="${sectionId}"]`);
  if (!pill) return;

  pill.querySelectorAll('.gb-subnav-tab').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.tabId === activeTabId);
  });
}
