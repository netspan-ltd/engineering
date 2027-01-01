export class FakeRegistry {
  #registry;

  constructor(registry = {}) {
    this.#registry = structuredClone(registry);
  }

  snapshot() {
    return structuredClone(this.#registry);
  }

  #perform(effect) {
    if (effect.type === 'verify') {
      for (const { name, version, integrity } of effect.artifacts) {
        if (this.#registry[name]?.versions[version] !== integrity) {
          return { code: 'E_INTEGRITY_MISMATCH' };
        }
      }
      return true;
    }

    const { name, version, integrity } = effect;
    let entry = this.#registry[name];
    if (effect.type === 'publish') {
      if (!entry) {
        entry = { versions: {}, distTags: {} };
        this.#registry[name] = entry;
      }
      const existing = entry.versions[version];
      if (existing !== undefined) {
        return existing === integrity ? false : { code: 'E_INTEGRITY_MISMATCH' };
      }
      entry.versions[version] = integrity;
      return true;
    }

    if (effect.type === 'promote') {
      const { distTag, expectedVersion } = effect;
      if ((entry?.distTags[distTag] ?? null) !== expectedVersion) {
        return { code: 'E_CONCURRENT_CHANGE' };
      }
      if (entry?.versions[version] !== integrity) return { code: 'E_INTEGRITY_MISMATCH' };
      entry.distTags[distTag] = version;
      return true;
    }

    throw new TypeError(`Unknown registry effect ${effect.type}`);
  }

  // A single fault per apply. `fail` interrupts after acknowledging the Nth write of `effect`
  // type; `lost-ack` interrupts after the write but before acknowledging it. `move-dist-tag`
  // moves the named package's tag to a published version immediately before its promotion.
  apply(effects, fault) {
    const applied = [];
    let writes = 0;
    for (const effect of effects) {
      if (
        fault?.kind === 'move-dist-tag' &&
        effect.type === 'promote' &&
        effect.name === fault.name &&
        effect.distTag === fault.distTag
      ) {
        const entry = this.#registry[fault.name];
        if (!Object.hasOwn(entry.versions, fault.version)) {
          throw new Error(`Cannot move ${fault.distTag} to an absent version`);
        }
        entry.distTags[fault.distTag] = fault.version;
      }

      const result = this.#perform(effect);
      if (typeof result === 'object') return { status: 'refused', applied, ...result };
      if (!result) continue;

      if (effect.type === fault?.effect) writes += 1;
      const interrupted = effect.type === fault?.effect && writes === fault.after;
      if (!interrupted || fault.kind !== 'lost-ack') applied.push(effect);
      if (interrupted) return { status: 'interrupted', applied };
    }
    return { status: 'complete', applied };
  }
}
