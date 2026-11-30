import * as THREE from 'three';
import { getCardImage, warnCardImageOnce } from '../lib/cardImages';

export interface AmbientSlotSpec {
  slotIndex: number;
  src?: string;
  fallbackColor: string;
}

export interface LoadedAmbientSlot {
  slotIndex: number;
  src: string;
  texture: THREE.Texture;
}

export class TextureManager {
  private cache = new Map<string, THREE.Texture>();
  private inFlight = new Map<string, Promise<THREE.Texture>>();
  private variantTextures: THREE.Texture[] = [];
  private maxAnisotropy = 4;
  private disposed = false;

  setMaxAnisotropy(anisotropy: number) {
    this.maxAnisotropy = Math.min(Math.max(1, anisotropy), 16);
  }

  getAllTextures(): THREE.Texture[] {
    return [...this.cache.values(), ...this.variantTextures];
  }

  loadHeroTexture(src: string, fallbackColor = '#1b2436'): Promise<THREE.Texture> {
    if (!src) {
      warnCardImageOnce('Missing card image in manifest; using matching dark card color.');
      const flatKey = `flat:${fallbackColor}`;
      const existingFlat = this.cache.get(flatKey);
      if (existingFlat) {
        return Promise.resolve(existingFlat);
      }
      const flat = this.createFlatCardTexture(fallbackColor);
      this.cache.set(flatKey, flat);
      return Promise.resolve(flat);
    }

    const existing = this.cache.get(src);
    if (existing) {
      return Promise.resolve(existing);
    }

    const pending = this.inFlight.get(src);
    if (pending) {
      return pending;
    }

    const promise = (async () => {
      const img = await this.loadHTMLImage(src);

      if (this.disposed) {
        return this.createFlatCardTexture(fallbackColor);
      }

      if (!img) {
        warnCardImageOnce('Card texture failed to load, using matching card color:', src);
        const flatKey = `flat:${fallbackColor}`;
        const existingFlat = this.cache.get(flatKey);
        if (existingFlat) {
          return existingFlat;
        }
        const fallback = this.createFlatCardTexture(fallbackColor);
        this.cache.set(flatKey, fallback);
        return fallback;
      }

      const tex = new THREE.Texture(img);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = this.maxAnisotropy;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.needsUpdate = true;
      this.cache.set(src, tex);
      return tex;
    })().finally(() => {
      this.inFlight.delete(src);
    });

    this.inFlight.set(src, promise);
    return promise;
  }

  /**
   * Loads background gallery textures for the provided slots in batches of 16,
   * deduplicating repeated image paths so shared pins reuse cached GPU textures.
   */
  async buildAmbientBank(
    slots: AmbientSlotSpec[],
    onBatchLoaded?: (loaded: LoadedAmbientSlot[]) => void,
  ): Promise<THREE.Texture[]> {
    const bank: THREE.Texture[] = [];
    const batchSize = 16;

    for (let i = 0; i < slots.length; i += batchSize) {
      if (this.disposed) return [];
      const slice = slots.slice(i, i + batchSize);
      const loaded = await Promise.all(
        slice.map(async (item) => {
          const src = item.src ?? getCardImage(item.slotIndex);
          const texture = await this.loadHeroTexture(src, item.fallbackColor);
          return { slotIndex: item.slotIndex, src, texture };
        }),
      );
      if (this.disposed) return [];
      for (const entry of loaded) {
        bank.push(entry.texture);
      }
      onBatchLoaded?.(loaded);
    }

    return bank;
  }

  /**
   * Generates a 512x512 tileable fractal value-noise texture (grey, soft cloud density)
   * on a 2D canvas for drifting volumetric smoke & ground fog.
   */
  createSmokeNoiseTexture(): THREE.CanvasTexture {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const imgData = ctx.createImageData(size, size);
    const data = imgData.data;

    const hash = (ix: number, iy: number, period: number, seed: number) => {
      const wx = ((ix % period) + period) % period;
      const wy = ((iy % period) + period) % period;
      const n = Math.sin(wx * 127.1 + wy * 311.7 + seed * 74.7) * 43758.5453123;
      return n - Math.floor(n);
    };

    const valueNoise = (x: number, y: number, freq: number, seed: number) => {
      const fx = x * freq;
      const fy = y * freq;
      const ix = Math.floor(fx);
      const iy = Math.floor(fy);
      const tx = fx - ix;
      const ty = fy - iy;
      const ux = tx * tx * (3 - 2 * tx);
      const uy = ty * ty * (3 - 2 * ty);

      const a = hash(ix, iy, freq, seed);
      const b = hash(ix + 1, iy, freq, seed);
      const c = hash(ix, iy + 1, freq, seed);
      const d = hash(ix + 1, iy + 1, freq, seed);
      return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
    };

    for (let py = 0; py < size; py++) {
      const ny = py / size;
      for (let px = 0; px < size; px++) {
        const nx = px / size;
        let fbm = 0;
        let amp = 0.5;
        let freq = 4;
        for (let oct = 0; oct < 5; oct++) {
          fbm += valueNoise(nx, ny, freq, oct + 1) * amp;
          freq *= 2;
          amp *= 0.5;
        }

        const smoke = Math.max(0, Math.min(1, (fbm - 0.18) / 0.72));
        const val = Math.round(170 + smoke * 85);
        const alpha = Math.round(Math.pow(smoke, 1.35) * 255);
        const idx = (py * size + px) * 4;
        data[idx] = val;
        data[idx + 1] = val;
        data[idx + 2] = Math.min(255, val + 6);
        data[idx + 3] = alpha;
      }
    }

    ctx.putImageData(imgData, 0, 0);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    this.variantTextures.push(tex);
    return tex;
  }

  /**
   * Generates a 512x512 tileable ripple normal map as the sum of 8 sine-wave
   * directions (wavelengths 14, 23, 31, 44, 59, 77, 101, 133 px, random angles
   * and phases) with finite-difference normals, strength 2.5, and anisotropy 8.
   */
  createRippleNormalMap(): THREE.CanvasTexture {
    const size = 512;
    const heights = new Float32Array(size * size);
    const wavelengths = [14, 23, 31, 44, 59, 77, 101, 133];

    const waves = wavelengths.map((wl) => {
      const angle = Math.random() * Math.PI * 2;
      const phase = Math.random() * Math.PI * 2;
      const cycles = size / wl;
      let kx = Math.round(cycles * Math.cos(angle));
      let ky = Math.round(cycles * Math.sin(angle));
      if (kx === 0 && ky === 0) kx = Math.max(1, Math.round(cycles));
      const amp = Math.pow(wl / 133, 0.55);
      return { kx, ky, phase, amp };
    });

    const twoPiOverSize = (Math.PI * 2) / size;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let h = 0;
        for (let w = 0; w < waves.length; w++) {
          const wave = waves[w];
          h +=
            Math.sin((x * wave.kx + y * wave.ky) * twoPiOverSize + wave.phase) *
            wave.amp;
        }
        heights[y * size + x] = h;
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const imgData = ctx.createImageData(size, size);
    const data = imgData.data;
    const strength = 2.5;

    for (let y = 0; y < size; y++) {
      const yPrev = (y - 1 + size) % size;
      const yNext = (y + 1) % size;
      for (let x = 0; x < size; x++) {
        const xPrev = (x - 1 + size) % size;
        const xNext = (x + 1) % size;

        const dX = (heights[y * size + xNext] - heights[y * size + xPrev]) * strength;
        const dY = (heights[yNext * size + x] - heights[yPrev * size + x]) * strength;

        let nx = -dX;
        let ny = -dY;
        let nz = 1.0;
        const invLen = 1 / Math.hypot(nx, ny, nz);
        nx *= invLen;
        ny *= invLen;
        nz *= invLen;

        const idx = (y * size + x) * 4;
        data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
        data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        data[idx + 3] = 255;
      }
    }

    ctx.putImageData(imgData, 0, 0);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = Math.min(8, this.maxAnisotropy);
    tex.needsUpdate = true;
    this.variantTextures.push(tex);
    return tex;
  }

  /**
   * Soft additive #cfe6ff light pool with no hard edge.
   */
  createSoftGlowPoolTexture(): THREE.CanvasTexture {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const cx = size * 0.5;
    const grad = ctx.createRadialGradient(cx, cx, 0, cx, cx, cx);
    grad.addColorStop(0.0, 'rgba(207, 230, 255, 1.0)');
    grad.addColorStop(0.35, 'rgba(207, 230, 255, 0.55)');
    grad.addColorStop(0.7, 'rgba(207, 230, 255, 0.14)');
    grad.addColorStop(1.0, 'rgba(207, 230, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    this.variantTextures.push(tex);
    return tex;
  }

  private createFlatCardTexture(colorHex: string): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 36;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = colorHex || '#1b2436';
    ctx.fillRect(0, 0, 64, 36);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.maxAnisotropy;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
  }

  private loadHTMLImage(src: string): Promise<HTMLImageElement | null> {
    if (!src) return Promise.resolve(null);
    return new Promise((resolve) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        if (typeof img.decode === 'function') {
          img
            .decode()
            .catch(() => {})
            .finally(() => resolve(img));
        } else {
          resolve(img);
        }
      };
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  dispose() {
    this.disposed = true;
    this.cache.forEach((tex) => tex.dispose());
    this.cache.clear();
    this.variantTextures.forEach((tex) => tex.dispose());
    this.variantTextures = [];
  }
}
