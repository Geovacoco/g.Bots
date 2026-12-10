import { renderBrandLogoMarkup } from './brandLogo.js';

/**
 * Modal de Sign In (puente entre Capa 1: Landing y Capa 2: Workspace).
 */
export function mountSignInModal(config, mountTarget, { onSignIn } = {}) {
  const backdrop = document.createElement('div');
  backdrop.className = 'gb-modal-backdrop';
  backdrop.setAttribute('aria-hidden', 'true');

  backdrop.innerHTML = `
    <div class="gb-modal" role="dialog" aria-modal="true" aria-labelledby="gb-modal-title">
      <button type="button" class="gb-modal-close" aria-label="Cerrar">&times;</button>
      <div class="gb-modal-header">
        <div class="gb-modal-logo-wrap">${renderBrandLogoMarkup({ size: 'md' })}</div>
        <h2 id="gb-modal-title">${config.title}</h2>
        <p>${config.subtitle}</p>
      </div>
      <form class="gb-modal-form">
        <label class="gb-field">
          <span>${config.emailLabel || 'Correo electrónico'}</span>
          <input type="email" name="email" required placeholder="${config.emailPlaceholder || 'usuario@geobots.io'}" />
        </label>
        <label class="gb-field">
          <span>${config.passwordLabel || 'Contraseña'}</span>
          <input type="password" name="password" required placeholder="••••••••" />
        </label>
        <button type="submit" class="gb-btn gb-btn-primary gb-btn-full">${config.submitLabel}</button>
        <div class="gb-modal-status" aria-live="polite"></div>
      </form>
    </div>
  `;

  const closeBtn = backdrop.querySelector('.gb-modal-close');
  const form = backdrop.querySelector('.gb-modal-form');
  const statusEl = backdrop.querySelector('.gb-modal-status');

  function open() {
    statusEl.textContent = '';
    backdrop.classList.add('is-open');
    backdrop.setAttribute('aria-hidden', 'false');
    backdrop.querySelector('input[type="email"]')?.focus();
  }

  function close() {
    backdrop.classList.remove('is-open');
    backdrop.setAttribute('aria-hidden', 'true');
  }

  closeBtn.addEventListener('click', close);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && backdrop.classList.contains('is-open')) {
      close();
    }
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const email = String(new FormData(form).get('email') || '').trim();
    statusEl.textContent = `Abriendo Workspace para ${email}...`;
    setTimeout(() => {
      close();
      onSignIn?.({ email });
    }, 180);
  });

  mountTarget.appendChild(backdrop);
  return {
    open,
    close,
    destroy: () => backdrop.remove()
  };
}
