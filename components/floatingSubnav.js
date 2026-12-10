/**
 * Componente Floating Subnav 2.5D (Capa 1)
 * Anclado sobre las ondas del "Survey Lake" en la base de la pantalla.
 * Al cambiar de pestaña actualiza el Workspace y el indicador de progreso de la tablet.
 */
export function renderFloatingSubnav(section, { actions }) {
  const { tabs, defaultActiveId } = section.props;

  const wrapper = document.createElement('div');
  wrapper.id = section.id;
  wrapper.className = 'gb-subnav-wrap';

  // Ondas vectoriales del Survey Lake (fondo de la escena inferior)
  const waves = document.createElement('div');
  waves.className = 'gb-lake-waves';
  waves.setAttribute('aria-hidden', 'true');
  waves.innerHTML = `
    <svg class="gb-lake-svg" viewBox="0 0 1440 160" preserveAspectRatio="none" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M0 78C240 24 460 120 760 64C1040 12 1260 56 1440 32V160H0V78Z" fill="var(--color-primary)" opacity="0.22"/>
      <path d="M0 102C280 56 540 132 880 76C1140 34 1320 72 1440 58V160H0V102Z" fill="var(--color-primary)" opacity="0.88"/>
      <path d="M0 124C340 84 620 148 980 102C1200 74 1350 96 1440 88V160H0V124Z" fill="var(--color-navy)"/>
    </svg>
  `;
  wrapper.appendChild(waves);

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
