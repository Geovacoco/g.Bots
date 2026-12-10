/**
 * Inyecta los design tokens (colores, tipografía, radios y sombras)
 * directamente como CSS Custom Properties en :root.
 */
export function applyThemeTokens(tokens) {
  const root = document.documentElement;

  if (tokens?.colors) {
    Object.entries(tokens.colors).forEach(([key, value]) => {
      root.style.setProperty(`--color-${camelToKebab(key)}`, value);
    });
  }

  if (tokens?.typography?.googleFontsUrl) {
    injectFontStylesheet(tokens.typography.googleFontsUrl);
  }

  if (tokens?.typography?.fontUi) {
    root.style.setProperty('--font-ui', tokens.typography.fontUi);
    root.style.setProperty('--font-base', tokens.typography.fontUi);
  } else if (tokens?.typography?.fontFamily) {
    root.style.setProperty('--font-ui', tokens.typography.fontFamily);
    root.style.setProperty('--font-base', tokens.typography.fontFamily);
  }

  if (tokens?.typography?.fontMono) {
    root.style.setProperty('--font-mono', tokens.typography.fontMono);
  }

  if (tokens?.typography?.scale) {
    Object.entries(tokens.typography.scale).forEach(([key, value]) => {
      root.style.setProperty(`--text-${camelToKebab(key)}`, value);
    });
  }

  if (tokens?.radii) {
    Object.entries(tokens.radii).forEach(([key, value]) => {
      root.style.setProperty(`--radius-${camelToKebab(key)}`, value);
    });
  }

  if (tokens?.shadows) {
    Object.entries(tokens.shadows).forEach(([key, value]) => {
      root.style.setProperty(`--shadow-${camelToKebab(key)}`, value);
    });
  }
}

function injectFontStylesheet(href) {
  if (document.querySelector(`link[data-gb-font="${href}"]`)) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  link.dataset.gbFont = href;
  document.head.appendChild(link);
}

function camelToKebab(str) {
  return str.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}
