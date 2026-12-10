/**
 * Registro desacoplado de componentes: mapea cada `section.type`
 * del JSON a su función renderizadora correspondiente.
 */
export class ComponentRegistry {
  constructor() {
    this.map = new Map();
  }

  register(type, renderFn) {
    this.map.set(type, renderFn);
    return this;
  }

  resolve(type) {
    return this.map.get(type) || null;
  }
}
