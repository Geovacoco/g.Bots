const ALLOWED_SECTION_TYPES = new Set(['navbar', 'hero-split', 'floating-subnav', 'workspace-shell']);

/**
 * Valida en tiempo de ejecución que el JSON de entrada cumpla
 * el contrato definido en schema/page.schema.json.
 */
export function validatePageData(data) {
  const errors = [];

  if (!data || typeof data !== 'object') {
    return { valid: false, errors: ['El documento raíz debe ser un objeto JSON.'] };
  }

  if (!data.meta?.id || !data.meta?.title || !data.meta?.layer) {
    errors.push('Faltan campos obligatorios en "meta" (id, title, layer).');
  }

  if (!data.themeRef || typeof data.themeRef !== 'string') {
    errors.push('Falta "themeRef" con la ruta al archivo de tokens.');
  }

  if (!Array.isArray(data.sections) || data.sections.length === 0) {
    errors.push('"sections" debe ser un arreglo con al menos una sección.');
  } else {
    data.sections.forEach((sec, idx) => {
      if (!sec.id) errors.push(`Sección #${idx} no tiene "id".`);
      if (!ALLOWED_SECTION_TYPES.has(sec.type)) {
        errors.push(`Sección "${sec.id || idx}" tiene un tipo no soportado: "${sec.type}".`);
      }
      if (!sec.props || typeof sec.props !== 'object') {
        errors.push(`Sección "${sec.id || idx}" requiere un objeto "props".`);
      }
    });
  }

  return { valid: errors.length === 0, errors };
}
