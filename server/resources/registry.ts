class ResourceRegistry<T extends { id: string }> {
  readonly kind: string;
  #items = new Map<string, Readonly<T>>();

  constructor(kind: string) {
    this.kind = kind;
  }

  register(resource: T, { replace = false } = {}) {
    const id = String(resource?.id || "").trim();
    if (!id) throw new Error(`${this.kind} resource requires a stable id.`);
    if (this.#items.has(id) && !replace)
      throw new Error(`${this.kind} resource "${id}" is already registered.`);
    const item = Object.freeze({ ...resource, id });
    this.#items.set(id, item);
    return item;
  }

  get(id: unknown) {
    return this.#items.get(String(id)) || null;
  }

  list() {
    return [...this.#items.values()];
  }

  clear() {
    this.#items.clear();
  }
}

export { ResourceRegistry };
