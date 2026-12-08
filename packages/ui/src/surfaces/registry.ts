export const SURFACES = ["header", "footer", "editor", "sidebar", "tool-cards", "transcript"] as const;

export type SurfaceName = (typeof SURFACES)[number];

export interface SurfaceConflict {
  surface: SurfaceName;
  owner: string;
  refused: string[];
}

export interface SurfaceRegistry {
  claim(surface: SurfaceName, owner: string): boolean;
  release(surface: SurfaceName, owner: string): void;
  ownerOf(surface: SurfaceName): string | undefined;
  conflicts(): SurfaceConflict[];
  disable(owner: string): void;
}

export interface SurfaceOptions {
  configured?: Partial<Record<SurfaceName, string>>;
}

/**
 * One owner per surface. A configured owner wins; otherwise the first claim
 * wins, and refused claims are reported instead of silently dropped.
 */
export function createSurfaceRegistry(options: SurfaceOptions = {}): SurfaceRegistry {
  const configured = options.configured ?? {};
  const owners = new Map<SurfaceName, string>();
  const refused = new Map<SurfaceName, string[]>();

  return {
    claim(surface, owner) {
      if (!SURFACES.includes(surface)) return false;
      const configuredOwner = configured[surface];
      const current = owners.get(surface);

      if (configuredOwner && configuredOwner !== owner) {
        refused.set(surface, [...(refused.get(surface) ?? []), owner]);
        owners.set(surface, configuredOwner);
        return false;
      }
      if (current && current !== owner) {
        refused.set(surface, [...(refused.get(surface) ?? []), owner]);
        return false;
      }
      owners.set(surface, owner);
      return true;
    },

    release(surface, owner) {
      if (owners.get(surface) === owner) owners.delete(surface);
    },

    ownerOf(surface) {
      return owners.get(surface);
    },

    conflicts() {
      return [...refused.entries()].map(([surface, list]) => ({
        surface,
        owner: owners.get(surface) ?? "native",
        refused: list,
      }));
    },

    disable(owner) {
      for (const [surface, current] of owners) if (current === owner) owners.delete(surface);
    },
  };
}
