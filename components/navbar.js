import { renderBrandLogoMarkup } from './brandLogo.js';

/**
 * Componente Navbar (Capa 1)
 * Inspirado en drive frotend.png, alimentado 100% desde landing.data.json.
 */
export function renderNavbar(section, { actions }) {
  const { brand, navItems, actions: navActions } = section.props;

  const header = document.createElement('header');
  header.id = section.id;
  header.className = 'gb-navbar';

  const container = document.createElement('div');
  container.className = 'gb-navbar-inner';

  // Left: Brand + Navigation links
  const left = document.createElement('div');
  left.className = 'gb-navbar-left';

  const brandLink = document.createElement('a');
  brandLink.className = 'gb-brand';
  brandLink.href = brand.href;
  brandLink.innerHTML = renderBrandLogoMarkup({ size: 'md' });
  left.appendChild(brandLink);

  const nav = document.createElement('nav');
  nav.className = 'gb-nav-links';
  nav.setAttribute('aria-label', 'Navegación principal');

  navItems.forEach((item) => {
    if (item.children && item.children.length > 0) {
      const dropdown = document.createElement('div');
      dropdown.className = 'gb-dropdown';

      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'gb-nav-item gb-dropdown-trigger';
      trigger.setAttribute('aria-expanded', 'false');
      trigger.innerHTML = `
        <span>${item.label}</span>
        <svg class="gb-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="6 9 12 15 18 9"></polyline>
        </svg>
      `;

      const menu = document.createElement('div');
      menu.className = 'gb-dropdown-menu';

      item.children.forEach((child) => {
        const link = document.createElement('a');
        link.href = child.href;
        link.className = 'gb-dropdown-item';
        link.innerHTML = `
          <span class="gb-dropdown-title">${child.label}</span>
          ${child.description ? `<span class="gb-dropdown-desc">${child.description}</span>` : ''}
        `;
        link.addEventListener('click', (e) => {
          e.preventDefault();
          dropdown.classList.remove('is-open');
          trigger.setAttribute('aria-expanded', 'false');
          actions.dispatch('navigate', { target: child.href });
        });
        menu.appendChild(link);
      });

      trigger.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = dropdown.classList.toggle('is-open');
        trigger.setAttribute('aria-expanded', String(isOpen));
      });

      document.addEventListener('click', () => {
        dropdown.classList.remove('is-open');
        trigger.setAttribute('aria-expanded', 'false');
      });

      dropdown.appendChild(trigger);
      dropdown.appendChild(menu);
      nav.appendChild(dropdown);
    } else {
      const link = document.createElement('a');
      link.className = 'gb-nav-item';
      link.href = item.href || '#';
      link.textContent = item.label;
      link.addEventListener('click', (e) => {
        if (item.href?.startsWith('#')) {
          e.preventDefault();
          actions.dispatch('navigate', { target: item.href });
        }
      });
      nav.appendChild(link);
    }
  });

  left.appendChild(nav);

  // Right: Actions
  const right = document.createElement('div');
  right.className = 'gb-navbar-actions';

  navActions.forEach((act) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.actionId = act.id;

    if (act.variant === 'icon') {
      btn.className = 'gb-icon-btn';
      btn.title = act.label;
      btn.setAttribute('aria-label', act.label);
      btn.innerHTML = `
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/>
          <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z"/>
        </svg>
      `;
    } else if (act.variant === 'outline') {
      btn.className = 'gb-btn gb-btn-outline';
      btn.textContent = act.label;
    } else {
      btn.className = 'gb-btn gb-btn-primary';
      btn.textContent = act.label;
    }

    btn.addEventListener('click', () => {
      actions.dispatch(act.actionType, { target: act.target, source: act.id });
    });

    right.appendChild(btn);
  });

  container.appendChild(left);
  container.appendChild(right);
  header.appendChild(container);
  return header;
}
