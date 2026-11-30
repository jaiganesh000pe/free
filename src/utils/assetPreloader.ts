import { SITE_CONFIG } from '../config/siteConfig';
import { WEBIFC_PROJECTS } from '../data/projects';
import { getCardImage, loadCardManifest } from '../lib/cardImages';
import { createIdleQueue, decodeImageWithPriority, IdleQueueController } from '../lib/idleQueue';

export const R2_BASE = 'https://pub-86dc5b5484314368ac5436a674b0d919.r2.dev/';

export const VANTE_WORKS: readonly [string, string][] = [
  ['Any Budget Entry', 'designs/roadster-3d-car-landing.mp4'],
  ['Built for New Ideas', 'aaaf/living-portrait-hero.mp4'],
  ['Direct WhatsApp Reply', 'aaaf/oraciteslArea.mp4'],
  ['Working Websites', 'aaaf/medusa-jellyfish-hero.mp4'],
  ['Apps & Digital Tools', 'designs/ink-reveal-hover.mp4'],
  ['No Agency Bloat', 'designs/space-voyage-video.mp4'],
  ['Scale Step by Step', 'designs/helion-dispatch-landing.mp4'],
  ['Web IFC Studio', 'designs/honey-bee-melli-landing.mp4'],
];

export const ASK_AI_VIDEO_URL =
  'https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/hf_20260813_115057_94c3699b-0fd1-4124-bcf3-3626bb8c1f77.mp4';

export const ASSETS = {
  aboveFoldFonts: [
    '400 16px "Cormorant Garamond"',
    'italic 400 16px "Cormorant Garamond"',
    '400 16px "Plus Jakarta Sans"',
    '500 16px "Plus Jakarta Sans"',
    '600 16px "Plus Jakarta Sans"',
  ],
  deferredFonts: [
    '400 16px "Inter Tight"',
    '400 16px "JetBrains Mono"',
    '400 16px "IBM Plex Mono"',
  ],
  videos: [
    ...VANTE_WORKS.map(([, path]) => R2_BASE + path),
    ASK_AI_VIDEO_URL,
  ],
} as const;

export interface Tier0PreloadOptions {
  onProgress: (percent: number) => void;
  initHero3D: (onStepProgress: (ratio: number) => void) => Promise<void>;
  getHeroVideo?: () => HTMLVideoElement | null;
}

export interface Tier1TargetHandles {
  loadAmbientGallery: () => Promise<void>;
  loadVanteCard: (index: number) => Promise<void>;
  warmupFooterVideo: () => Promise<void>;
}

const TIER0_WEIGHTS = {
  fonts: 10,
  hero3d: 45,
  heroVideo: 25,
  aboveFoldImages: 10,
  settle: 10,
} as const;

const FONT_CAP_MS = 1500;
const TIER0_HARD_CAP_MS = 5000;

export function isConstrainedDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = navigator as Navigator & { deviceMemory?: number };
  const lowMem = typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 4;
  return lowMem || window.innerWidth <= 760;
}

async function preloadAboveFoldFonts(onRatio: (ratio: number) => void): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) {
    onRatio(1);
    return;
  }

  let done = 0;
  const descriptors = ASSETS.aboveFoldFonts;
  const total = Math.max(1, descriptors.length);

  const loadAll = Promise.all(
    descriptors.map(async (descriptor) => {
      try {
        await document.fonts.load(descriptor);
      } catch (err) {
        console.warn('Above-the-fold font failed to load:', descriptor, err);
      } finally {
        done += 1;
        onRatio(Math.min(1, done / total));
      }
    }),
  ).then(() => undefined);

  const cap = new Promise<void>((resolve) => {
    window.setTimeout(resolve, FONT_CAP_MS);
  });

  await Promise.race([loadAll, cap]);
  onRatio(1);
}

async function waitForHeroVideoCanPlay(
  video: HTMLVideoElement | null,
  onRatio: (ratio: number) => void,
): Promise<void> {
  if (!video) {
    onRatio(1);
    return;
  }

  video.preload = 'auto';
  if (video.readyState >= 3) {
    onRatio(1);
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeEventListener('canplay', onCanPlay);
      video.removeEventListener('error', onError);
      onRatio(1);
      resolve();
    };
    const onCanPlay = () => finish();
    const onError = () => {
      console.warn('Hero video failed to buffer for canplay:', video.currentSrc || video.src);
      finish();
    };
    const timer = window.setTimeout(finish, 3500);
    video.addEventListener('canplay', onCanPlay);
    video.addEventListener('error', onError);
    if (video.src) {
      video.load();
    }
  });
}

async function decodeAboveFoldImages(onRatio: (ratio: number) => void): Promise<void> {
  await loadCardManifest();

  const uniqueUrls = new Set<string>();
  for (const project of WEBIFC_PROJECTS) {
    const src = getCardImage(project.slotIndex, project.categoryId);
    if (src) {
      uniqueUrls.add(src);
    }
  }

  const domAboveFold =
    typeof document !== 'undefined'
      ? Array.from(document.querySelectorAll<HTMLImageElement>('#gallery-hero img, img[data-above-fold]'))
      : [];
  for (const img of domAboveFold) {
    const src = img.currentSrc || img.src;
    if (src) {
      uniqueUrls.add(src);
    }
  }

  const list = Array.from(uniqueUrls);
  if (list.length === 0) {
    onRatio(1);
    return;
  }

  let done = 0;
  await Promise.all(
    list.map((src) =>
      decodeImageWithPriority(src, 'high').finally(() => {
        done += 1;
        onRatio(Math.min(1, done / list.length));
      }),
    ),
  );
  onRatio(1);
}

async function settleTwoFrames(onRatio: (ratio: number) => void): Promise<void> {
  await new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => {
      onRatio(0.5);
      window.requestAnimationFrame(() => {
        onRatio(1);
        resolve();
      });
    });
  });
}

export async function runTier0Preload(options: Tier0PreloadOptions): Promise<void> {
  let rFonts = 0;
  let rHero3d = 0;
  let rHeroVideo = 0;
  let rImages = 0;
  let rSettle = 0;
  let timedOut = false;

  const emit = () => {
    if (timedOut) return;
    const pct =
      rFonts * TIER0_WEIGHTS.fonts +
      rHero3d * TIER0_WEIGHTS.hero3d +
      rHeroVideo * TIER0_WEIGHTS.heroVideo +
      rImages * TIER0_WEIGHTS.aboveFoldImages +
      rSettle * TIER0_WEIGHTS.settle;
    options.onProgress(Math.min(100, Math.max(0, pct)));
  };

  const heroVideoEl =
    options.getHeroVideo?.() ??
    (typeof document !== 'undefined'
      ? document.querySelector<HTMLVideoElement>('#gallery-hero video')
      : null);

  const workPromise = (async () => {
    await Promise.all([
      preloadAboveFoldFonts((r) => {
        rFonts = r;
        emit();
      }).catch((err) => {
        console.warn('Tier 0 font step warning:', err);
        rFonts = 1;
        emit();
      }),

      options
        .initHero3D((r) => {
          rHero3d = r;
          emit();
        })
        .catch((err) => {
          console.warn('Tier 0 hero 3D step warning:', err);
          rHero3d = 1;
          emit();
        }),

      waitForHeroVideoCanPlay(heroVideoEl, (r) => {
        rHeroVideo = r;
        emit();
      }).catch((err) => {
        console.warn('Tier 0 hero video step warning:', err);
        rHeroVideo = 1;
        emit();
      }),

      decodeAboveFoldImages((r) => {
        rImages = r;
        emit();
      }).catch((err) => {
        console.warn('Tier 0 above-the-fold images step warning:', err);
        rImages = 1;
        emit();
      }),
    ]);

    if (timedOut) return;

    await settleTwoFrames((r) => {
      rSettle = r;
      emit();
    });
  })();

  const capPromise = new Promise<void>((resolve) => {
    window.setTimeout(() => {
      timedOut = true;
      options.onProgress(100);
      resolve();
    }, TIER0_HARD_CAP_MS);
  });

  await Promise.race([workPromise, capPromise]);
  options.onProgress(100);
}

export function createTier1BackgroundLoader(targets: Tier1TargetHandles): IdleQueueController {
  const queue = createIdleQueue();

  // 1. Background curved gallery wall textures (bg-01..bg-96) loaded after first screen
  queue.enqueue({
    id: 'ambient-gallery-cards',
    run: () => targets.loadAmbientGallery(),
  });

  // 2. Deferred typography used in lower sections
  for (const descriptor of ASSETS.deferredFonts) {
    queue.enqueue({
      id: `font-${descriptor}`,
      run: async () => {
        if (typeof document === 'undefined' || !document.fonts) return;
        try {
          await document.fonts.load(descriptor);
        } catch (err) {
          console.warn('Tier 1 font load skipped:', descriptor, err);
        }
      },
    });
  }

  // 3. Below-the-fold card strip & poster images decoded at low priority
  queue.enqueue({
    id: `image-${SITE_CONFIG.POSTER_CARD_ID}`,
    run: async () => {
      await loadCardManifest();
      const src = getCardImage(SITE_CONFIG.POSTER_SLOT_INDEX);
      if (src) {
        await decodeImageWithPriority(src, 'low');
      }
    },
  });

  for (const item of SITE_CONFIG.CARD_ITEMS) {
    queue.enqueue({
      id: `image-${item.id}`,
      run: async () => {
        await loadCardManifest();
        const src = getCardImage(item.slotIndex);
        if (src) {
          await decodeImageWithPriority(src, 'low');
        }
      },
    });
  }

  // 4. Vante 3D ribbon videos loaded one at a time via normal src (no blobs)
  for (let i = 0; i < VANTE_WORKS.length; i++) {
    queue.enqueue({
      id: `vante-video-${i}`,
      run: () => targets.loadVanteCard(i),
    });
  }

  // 5. Ask AI footer background video warmed via normal src (no blobs)
  queue.enqueue({
    id: 'askai-footer-video',
    run: () => targets.warmupFooterVideo(),
  });

  return queue;
}
