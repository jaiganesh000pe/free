export type MainCategoryId =
  | 'web-development'
  | 'saas'
  | 'ai-software'
  | 'ecommerce'
  | 'ui-ux'
  | 'business-websites'
  | 'custom-software'
  | 'mobile-apps'
  | 'fintech'
  | 'healthtech'
  | 'real-estate'
  | 'edtech'
  | 'creative-portfolios';

export const MAIN_CATEGORY_IDS: readonly MainCategoryId[] = [
  'web-development',
  'saas',
  'ai-software',
  'ecommerce',
  'ui-ux',
  'business-websites',
  'custom-software',
  'mobile-apps',
  'fintech',
  'healthtech',
  'real-estate',
  'edtech',
  'creative-portfolios',
] as const;

export interface CardManifest {
  named: Partial<Record<MainCategoryId, string>>;
  pool: string[];
}

const MANIFEST_URL = '/assets/cards/manifest.json';

const DARK_CARD_PALETTE = [
  '#182438',
  '#1a2736',
  '#201e38',
  '#26212e',
  '#1e2538',
  '#192836',
  '#1b2733',
  '#1f263b',
  '#182933',
  '#192b30',
  '#25232f',
  '#1d253a',
  '#241f34',
  '#161e2e',
  '#192233',
  '#1c2033',
  '#17242d',
  '#201e30',
  '#182330',
] as const;

const CATEGORY_SET = new Set<string>(MAIN_CATEGORY_IDS);

let cachedManifest: CardManifest = { named: {}, pool: [] };
let manifestLoadPromise: Promise<CardManifest> | null = null;
let warnedOnce = false;

export function warnCardImageOnce(message: string, detail?: unknown): void {
  if (warnedOnce) return;
  warnedOnce = true;
  if (detail !== undefined) {
    console.warn(message, detail);
  } else {
    console.warn(message);
  }
}

export function resolveCategoryId(raw?: string): MainCategoryId | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  if (CATEGORY_SET.has(cleaned)) {
    return cleaned as MainCategoryId;
  }
  const normalized = cleaned.replace(/[_/]+/g, ' ').replace(/\s+/g, ' ');
  if (normalized.includes('web dev') || normalized.includes('web development')) {
    return 'web-development';
  }
  if (normalized.includes('saas')) return 'saas';
  if (normalized.includes('ai software') || normalized === 'ai') return 'ai-software';
  if (normalized.includes('ecommerce') || normalized.includes('e-commerce')) return 'ecommerce';
  if (normalized.includes('ui ux') || normalized.includes('ui-ux')) return 'ui-ux';
  if (normalized.includes('business web')) return 'business-websites';
  if (normalized.includes('custom software')) return 'custom-software';
  if (normalized.includes('mobile')) return 'mobile-apps';
  if (normalized.includes('fintech')) return 'fintech';
  if (normalized.includes('health')) return 'healthtech';
  if (normalized.includes('real estate')) return 'real-estate';
  if (normalized.includes('edtech') || normalized.includes('education')) return 'edtech';
  if (normalized.includes('portfolio')) return 'creative-portfolios';
  return null;
}

export async function loadCardManifest(): Promise<CardManifest> {
  if (manifestLoadPromise) {
    return manifestLoadPromise;
  }

  manifestLoadPromise = (async () => {
    try {
      const res = await fetch(MANIFEST_URL, { cache: 'no-cache' });
      if (!res.ok) {
        warnCardImageOnce(
          `Card manifest unavailable (${res.status}); using flat dark card surfaces.`,
        );
        manifestLoadPromise = null;
        cachedManifest = { named: {}, pool: [] };
        return cachedManifest;
      }

      const raw = (await res.json()) as {
        named?: Record<string, unknown>;
        pool?: unknown[];
        images?: unknown[];
      } | null;

      const named: Partial<Record<MainCategoryId, string>> = {};
      if (raw?.named && typeof raw.named === 'object') {
        for (const [key, val] of Object.entries(raw.named)) {
          const catId = resolveCategoryId(key);
          if (catId && typeof val === 'string' && val.trim().length > 0) {
            named[catId] = val.trim();
          }
        }
      }

      const rawPool = Array.isArray(raw?.pool)
        ? raw.pool
        : Array.isArray(raw?.images)
          ? raw.images
          : [];
      const pool = rawPool.filter(
        (item): item is string => typeof item === 'string' && item.trim().length > 0,
      );

      if (Object.keys(named).length === 0 && pool.length === 0) {
        warnCardImageOnce('Card manifest is empty; using flat dark card surfaces.');
        manifestLoadPromise = null;
      }

      cachedManifest = { named, pool };
      return cachedManifest;
    } catch (err) {
      warnCardImageOnce('Failed to load card manifest; using flat dark card surfaces.', err);
      manifestLoadPromise = null;
      cachedManifest = { named: {}, pool: [] };
      return cachedManifest;
    }
  })();

  return manifestLoadPromise;
}

export function getCardManifest(): CardManifest {
  return cachedManifest;
}

export function getPoolImages(): string[] {
  return cachedManifest.pool;
}

export function getAllWallImages(): string[] {
  const unique = new Set<string>();
  for (const url of cachedManifest.pool) {
    if (url) unique.add(url);
  }
  for (const id of MAIN_CATEGORY_IDS) {
    const url = cachedManifest.named[id];
    if (url) unique.add(url);
  }
  return Array.from(unique);
}

export function getCardImage(slotIndex: number, categoryId?: string): string {
  const { named, pool } = cachedManifest;
  const isMainSlot = slotIndex >= 0 && slotIndex < MAIN_CATEGORY_IDS.length;

  if (isMainSlot) {
    const resolvedCategory = resolveCategoryId(categoryId) ?? MAIN_CATEGORY_IDS[slotIndex];
    const namedImage = named[resolvedCategory];
    if (namedImage) {
      return namedImage;
    }

    if (pool.length === 0) {
      return '';
    }

    let poolOrder = 0;
    for (let i = 0; i < slotIndex; i++) {
      if (!named[MAIN_CATEGORY_IDS[i]]) {
        poolOrder += 1;
      }
    }
    return pool[poolOrder % pool.length];
  }

  if (pool.length === 0) {
    return '';
  }

  let mainPoolCount = 0;
  for (let i = 0; i < MAIN_CATEGORY_IDS.length; i++) {
    if (!named[MAIN_CATEGORY_IDS[i]]) {
      mainPoolCount += 1;
    }
  }

  const offset = Math.max(0, slotIndex - MAIN_CATEGORY_IDS.length);
  const poolOrder = mainPoolCount + offset;
  return pool[poolOrder % pool.length];
}

export function getCardFallbackColor(slotIndex: number): string {
  const len = DARK_CARD_PALETTE.length;
  const wrapped = ((slotIndex % len) + len) % len;
  return DARK_CARD_PALETTE[wrapped];
}
