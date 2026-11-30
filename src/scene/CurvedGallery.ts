import * as THREE from 'three';
import {
  AMBIENT_SLOT_START,
  WEBIFC_PROJECTS,
  WebifcProject,
} from '../data/projects';
import {
  getAllWallImages,
  getCardFallbackColor,
  getCardImage,
  loadCardManifest,
} from '../lib/cardImages';
import { AmbientSlotSpec, TextureManager } from './TextureManager';

export interface PanelRecord {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  edgeMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  basePos: THREE.Vector3;
  baseQuat: THREE.Quaternion;
  inwardNormal: THREE.Vector3;
  project?: WebifcProject;
  projectIndex: number; // -1 for ambient panels
  row: number;
  col: number;
  curveT: number;
  baseEdgeOpacity: number;
  currentPop: number;
  currentScale: number;
  currentBrightness: number;
}

export interface GalleryCameraFrame {
  panelCenter: THREE.Vector3;
  basePos: THREE.Vector3;
  inwardNormal: THREE.Vector3;
  tangent: THREE.Vector3;
}

const _targetPos = new THREE.Vector3();
const _offset = new THREE.Vector3();
const _p0 = new THREE.Vector3();
const _p1 = new THREE.Vector3();
const _chord = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

const PANEL_VERT = /* glsl */ `
  varying vec2 vUv;
  varying float vFogDepth;

  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vFogDepth = -mvPos.z;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const PANEL_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uHasMap;
  uniform vec3 uBaseColor;
  uniform float uBrightness;
  uniform vec2 uPanelSize;
  uniform float uRadius;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  varying vec2 vUv;
  varying float vFogDepth;

  float roundedRectSDF(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + vec2(r);
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
  }

  void main() {
    vec2 localPos = (vUv - 0.5) * uPanelSize;
    float d = roundedRectSDF(localPos, uPanelSize * 0.5, uRadius);
    float alpha = 1.0 - smoothstep(-0.008, 0.008, d);
    if (alpha < 0.01) discard;

    vec3 texCol = uHasMap > 0.5 ? texture2D(uMap, vUv).rgb : uBaseColor;
    // Calibrated panel brightness without harsh washout
    vec3 col = texCol * (0.96 * uBrightness);

    // Subtle diagonal glass sheen overlay (additive white 0.05 -> 0)
    float diag = clamp(1.0 - (vUv.x * 0.65 + (1.0 - vUv.y) * 0.65), 0.0, 1.0);
    float sheen = pow(diag, 2.2) * 0.05;
    col += vec3(sheen);

    // Subtle inner cool edge highlight inside rounded border
    float borderBand = smoothstep(-0.045, -0.006, d) * 0.08;
    col += vec3(0.56, 0.85, 1.0) * borderBand * uBrightness;

    // Exponential atmospheric depth haze matching FogExp2(0x070b12, uFogDensity)
    float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
    col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

    gl_FragColor = vec4(col, alpha);
  }
`;

const EDGE_VERT = /* glsl */ `
  varying vec2 vUv;
  varying float vFogDepth;

  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vFogDepth = -mvPos.z;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const EDGE_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform vec2 uPanelSize;
  uniform float uRadius;
  uniform float uFogDensity;
  varying vec2 vUv;
  varying float vFogDepth;

  float roundedRectSDF(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + vec2(r);
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
  }

  void main() {
    vec2 scaledSize = uPanelSize * 1.02;
    vec2 localPos = (vUv - 0.5) * scaledSize;
    float outerD = roundedRectSDF(localPos, scaledSize * 0.5, uRadius * 1.05);
    float innerD = roundedRectSDF(localPos, uPanelSize * 0.495, uRadius);

    // Outline only between inner panel boundary and outer 1.02 boundary
    float outerMask = 1.0 - smoothstep(-0.012, 0.014, outerD);
    float innerCut = smoothstep(-0.012, 0.018, innerD);
    float ring = outerMask * innerCut;
    if (ring < 0.005) discard;

    float fogAtten = exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
    gl_FragColor = vec4(uColor, ring * uOpacity * fogAtten);
  }
`;

export class CurvedGallery {
  readonly group = new THREE.Group();
  readonly ribbonCurve: THREE.CatmullRomCurve3;
  readonly panels: PanelRecord[] = [];
  readonly heroPanels: PanelRecord[] = [];
  readonly heroPanelMeshes: THREE.Mesh[] = [];

  private cols: number;
  private rows: number;
  private heroStartCol: number;
  private geometriesToDispose: THREE.BufferGeometry[] = [];
  private ambientPanels: { panel: PanelRecord; slot: number; src: string; fallbackColor: string }[] = [];
  private ambientLoadPromise: Promise<void> | null = null;
  private cursorMesh: THREE.Mesh;
  private fallbackTexture: THREE.DataTexture;
  private fogDensity = 0.018;
  private edgeIntroFactor = 1;

  constructor(isMobile: boolean) {
    this.cols = isMobile ? 28 : 32;
    this.rows = isMobile ? 5 : 6;
    this.heroStartCol = isMobile ? 11 : 13;

    this.ribbonCurve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(-42, 0, 26),
        new THREE.Vector3(-27, 0, 15.5),
        new THREE.Vector3(-15.5, 0, 3.5),
        new THREE.Vector3(-11.8, 0, -8.5),
        new THREE.Vector3(0, 0, -14.8),
        new THREE.Vector3(11.8, 0, -9.2),
        new THREE.Vector3(17.5, 0, 2.5),
      ],
      false,
      'catmullrom',
      0.5,
    );

    // 1x1 dummy texture so uMap is always bound cleanly
    this.fallbackTexture = new THREE.DataTexture(new Uint8Array([30, 32, 36, 255]), 1, 1);
    this.fallbackTexture.needsUpdate = true;

    this.cursorMesh = this.createPreviewCursorMesh();
    this.cursorMesh.visible = false;
    this.group.add(this.cursorMesh);
  }

  getAllTextures(): THREE.Texture[] {
    const out: THREE.Texture[] = [this.fallbackTexture];
    const cursorTex = (this.cursorMesh.material as THREE.MeshBasicMaterial).map;
    if (cursorTex) out.push(cursorTex);
    return out;
  }

  private createPreviewCursorMesh(): THREE.Mesh {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.beginPath();
    ctx.moveTo(14, 10);
    ctx.lineTo(14, 48);
    ctx.lineTo(24, 38);
    ctx.lineTo(32, 54);
    ctx.lineTo(38, 51);
    ctx.lineTo(30, 35);
    ctx.lineTo(44, 35);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#111111';
    ctx.stroke();

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      depthTest: false,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.32), mat);
    mesh.renderOrder = 25;
    return mesh;
  }

  setAtmosphereParams(fogDensity: number, edgeIntroFactor: number) {
    this.fogDensity = fogDensity;
    this.edgeIntroFactor = edgeIntroFactor;
  }

  async init(textureManager: TextureManager, onProgress?: (ratio: number) => void) {
    await loadCardManifest();

    let loadedHeroes = 0;
    const heroTextures = await Promise.all(
      WEBIFC_PROJECTS.map(async (p) => {
        const tex = await textureManager.loadHeroTexture(
          getCardImage(p.slotIndex, p.categoryId),
          p.fallbackColor,
        );
        loadedHeroes += 1;
        onProgress?.(loadedHeroes / WEBIFC_PROJECTS.length);
        return tex;
      }),
    );

    const sampleP0 = this.ribbonCurve.getPointAt(0);
    const sampleP1 = this.ribbonCurve.getPointAt(1 / this.cols);
    const avgChordWidth = sampleP0.distanceTo(sampleP1);
    const panelH = avgChordWidth / (16 / 9);
    const rowStepY = panelH;
    const rowStartY = 0.55 + panelH * 0.5;

    const heroRow = Math.min(2, this.rows - 1);
    const heroAssignments = new Map<string, { project: WebifcProject; projectIndex: number }>();
    const gridImages: string[][] = Array.from({ length: this.cols }, () =>
      new Array<string>(this.rows).fill(''),
    );

    WEBIFC_PROJECTS.forEach((project, idx) => {
      const col = Math.min(this.cols - 1, this.heroStartCol + idx);
      heroAssignments.set(`${col}:${heroRow}`, { project, projectIndex: idx });
      gridImages[col][heroRow] = getCardImage(project.slotIndex, project.categoryId);
    });

    const fogColor = new THREE.Color(0x070b12);
    const edgeColor = new THREE.Color(0x8fd8ff);
    const wallImages = getAllWallImages();
    const usageCounts = new Map<string, number>();
    for (const url of wallImages) {
      usageCounts.set(url, 0);
    }
    for (let c = 0; c < this.cols; c++) {
      for (let r = 0; r < this.rows; r++) {
        const heroImg = gridImages[c][r];
        if (heroImg) {
          usageCounts.set(heroImg, (usageCounts.get(heroImg) ?? 0) + 1);
        }
      }
    }

    // Deterministic PRNG so the mixed layout stays visually rich and breaks periodic stripes
    let rngState = 0x57454249;
    const nextRand = () => {
      rngState = (rngState + 0x6d2b79f5) >>> 0;
      let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    const pickMixedWallImage = (col: number, row: number): { src: string; wallIdx: number } => {
      if (wallImages.length === 0) {
        return { src: '', wallIdx: 0 };
      }

      let bestIdx = 0;
      let bestScore = Infinity;

      for (let i = 0; i < wallImages.length; i++) {
        const candidate = wallImages[i];
        let penalty = 0;

        for (let dc = -2; dc <= 2; dc++) {
          const nc = col + dc;
          if (nc < 0 || nc >= this.cols) continue;
          for (let dr = -2; dr <= 2; dr++) {
            if (dc === 0 && dr === 0) continue;
            const nr = row + dr;
            if (nr < 0 || nr >= this.rows) continue;
            if (gridImages[nc][nr] === candidate) {
              const dist = Math.max(Math.abs(dc), Math.abs(dr));
              penalty += dist === 1 ? 100000 : 1000;
            }
          }
        }

        if (col >= 3 && gridImages[col - 3][row] === candidate) penalty += 100;
        if (col + 3 < this.cols && gridImages[col + 3][row] === candidate) penalty += 100;
        if (row >= 3 && gridImages[col][row - 3] === candidate) penalty += 100;
        if (row + 3 < this.rows && gridImages[col][row + 3] === candidate) penalty += 100;

        const count = usageCounts.get(candidate) ?? 0;
        const score = penalty + count * 1.4 + nextRand() * 1.6;
        if (score < bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }

      const chosen = wallImages[bestIdx];
      usageCounts.set(chosen, (usageCounts.get(chosen) ?? 0) + 1);
      return { src: chosen, wallIdx: bestIdx };
    };

    let ambientCounter = 0;

    for (let c = 0; c < this.cols; c++) {
      const t0 = c / this.cols;
      const t1 = (c + 1) / this.cols;
      const tMid = (c + 0.5) / this.cols;

      this.ribbonCurve.getPointAt(t0, _p0);
      this.ribbonCurve.getPointAt(t1, _p1);

      _chord.copy(_p1).sub(_p0);
      const exactWidth = _chord.length() * 1.003;
      const tangent = _chord.normalize();
      const inwardNormal = new THREE.Vector3(-tangent.z, 0, tangent.x).normalize();

      const rotMat = new THREE.Matrix4().makeBasis(tangent, _up, inwardNormal);
      const baseQuat = new THREE.Quaternion().setFromRotationMatrix(rotMat);

      const midPt = _p0.clone().add(_p1).multiplyScalar(0.5);
      const colGeometry = new THREE.PlaneGeometry(exactWidth, panelH, 1, 1);
      this.geometriesToDispose.push(colGeometry);

      const panelSizeVec = new THREE.Vector2(exactWidth, panelH);

      const isLeftForeground = c <= Math.floor(this.cols * 0.38);
      const baseEdgeOpacity = isLeftForeground ? 0.7 : 0.35;

      for (let r = 0; r < this.rows; r++) {
        const key = `${c}:${r}`;
        const heroEntry = heroAssignments.get(key);
        const isHero = Boolean(heroEntry);

        const panelMat = new THREE.ShaderMaterial({
          uniforms: {
            uMap: { value: heroEntry ? heroTextures[heroEntry.projectIndex] : this.fallbackTexture },
            uHasMap: { value: heroEntry ? 1.0 : 0.0 },
            uBaseColor: { value: new THREE.Color(0x131720) },
            uBrightness: { value: 0.96 },
            uPanelSize: { value: panelSizeVec },
            uRadius: { value: 0.06 },
            uFogColor: { value: fogColor },
            uFogDensity: { value: this.fogDensity },
          },
          vertexShader: PANEL_VERT,
          fragmentShader: PANEL_FRAG,
          transparent: true,
          toneMapped: false,
        });

        const mesh = new THREE.Mesh(colGeometry, panelMat);
        const basePos = new THREE.Vector3(midPt.x, rowStartY + r * rowStepY, midPt.z);
        mesh.position.copy(basePos);
        mesh.quaternion.copy(baseQuat);

        if (isHero) {
          mesh.layers.enable(1);
          mesh.userData.projectIndex = heroEntry!.projectIndex;
        }

        this.group.add(mesh);

        const edgeMat = new THREE.ShaderMaterial({
          uniforms: {
            uColor: { value: edgeColor },
            uOpacity: { value: baseEdgeOpacity * this.edgeIntroFactor },
            uPanelSize: { value: panelSizeVec },
            uRadius: { value: 0.06 },
            uFogDensity: { value: this.fogDensity },
          },
          vertexShader: EDGE_VERT,
          fragmentShader: EDGE_FRAG,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        });

        const edgeMesh = new THREE.Mesh(colGeometry, edgeMat);
        edgeMesh.position.copy(basePos).addScaledVector(inwardNormal, 0.012);
        edgeMesh.quaternion.copy(baseQuat);
        edgeMesh.scale.setScalar(1.02);
        this.group.add(edgeMesh);

        const record: PanelRecord = {
          mesh,
          edgeMesh,
          basePos,
          baseQuat,
          inwardNormal: inwardNormal.clone(),
          project: heroEntry?.project,
          projectIndex: heroEntry ? heroEntry.projectIndex : -1,
          row: r,
          col: c,
          curveT: tMid,
          baseEdgeOpacity,
          currentPop: 0,
          currentScale: 1,
          currentBrightness: 0.96,
        };

        this.panels.push(record);
        if (isHero) {
          this.heroPanels.push(record);
        } else {
          const { src: chosenImg, wallIdx } = pickMixedWallImage(c, r);
          const chosenSlot = AMBIENT_SLOT_START + (wallImages.length > 0 ? wallIdx : ambientCounter);

          gridImages[c][r] = chosenImg;
          this.ambientPanels.push({
            panel: record,
            slot: chosenSlot,
            src: chosenImg,
            fallbackColor: getCardFallbackColor(chosenSlot),
          });
          ambientCounter += 1;
        }
      }
    }

    this.heroPanels.sort((a, b) => a.projectIndex - b.projectIndex);
    this.heroPanelMeshes.length = 0;
    for (const hero of this.heroPanels) {
      this.heroPanelMeshes.push(hero.mesh);
    }

    onProgress?.(1);
  }

  loadBackgroundBank(
    textureManager: TextureManager,
    onTextureReady?: (tex: THREE.Texture) => void,
  ): Promise<void> {
    if (this.ambientLoadPromise) {
      return this.ambientLoadPromise;
    }

    this.ambientLoadPromise = (async () => {
      await loadCardManifest();
      const uniqueSpecs = new Map<string, AmbientSlotSpec>();
      const panelsByKey = new Map<string, PanelRecord[]>();

      for (const entry of this.ambientPanels) {
        const key = entry.src || `slot:${entry.slot}`;
        if (!uniqueSpecs.has(key)) {
          uniqueSpecs.set(key, {
            slotIndex: entry.slot,
            src: entry.src,
            fallbackColor: entry.fallbackColor,
          });
        }
        const list = panelsByKey.get(key);
        if (list) {
          list.push(entry.panel);
        } else {
          panelsByKey.set(key, [entry.panel]);
        }
      }

      await textureManager.buildAmbientBank(Array.from(uniqueSpecs.values()), (loaded) => {
        for (const item of loaded) {
          onTextureReady?.(item.texture);
          const key = item.src || `slot:${item.slotIndex}`;
          const targets = panelsByKey.get(key);
          if (!targets) continue;
          for (const panel of targets) {
            panel.mesh.material.uniforms.uMap.value = item.texture;
            panel.mesh.material.uniforms.uHasMap.value = 1.0;
          }
        }
      });
    })();

    return this.ambientLoadPromise;
  }

  private getFocusParams(isPortraitOrMobile: boolean) {
    return {
      focusPopDist: isPortraitOrMobile ? 3.25 : 4.35,
      focusScaleAdd: isPortraitOrMobile ? 0.48 : 1.15,
      focusCenterY: isPortraitOrMobile ? 2.42 : 2.55,
    };
  }

  getGalleryCameraFrames(isPortraitOrMobile = false): GalleryCameraFrame[] {
    const sampleP0 = this.ribbonCurve.getPointAt(0);
    const sampleP1 = this.ribbonCurve.getPointAt(1 / this.cols);
    const avgChordWidth = sampleP0.distanceTo(sampleP1);
    const panelH = avgChordWidth / (16 / 9);
    const rowStepY = panelH;
    const rowStartY = 0.55 + panelH * 0.5;
    const heroRow = Math.min(2, this.rows - 1);
    const { focusPopDist, focusCenterY } = this.getFocusParams(isPortraitOrMobile);

    const p0 = new THREE.Vector3();
    const p1 = new THREE.Vector3();
    const chord = new THREE.Vector3();
    const frames: GalleryCameraFrame[] = [];

    for (let idx = 0; idx < WEBIFC_PROJECTS.length; idx++) {
      const col = Math.min(this.cols - 1, this.heroStartCol + idx);
      const t0 = col / this.cols;
      const t1 = (col + 1) / this.cols;
      this.ribbonCurve.getPointAt(t0, p0);
      this.ribbonCurve.getPointAt(t1, p1);

      chord.copy(p1).sub(p0);
      const tangent = chord.clone().normalize();
      const inwardNormal = new THREE.Vector3(-tangent.z, 0, tangent.x).normalize();
      const midPt = p0.clone().add(p1).multiplyScalar(0.5);

      const basePos = new THREE.Vector3(midPt.x, rowStartY + heroRow * rowStepY, midPt.z);
      const panelCenter = basePos
        .clone()
        .addScaledVector(inwardNormal, focusPopDist)
        .setY(focusCenterY);

      frames.push({
        panelCenter,
        basePos,
        inwardNormal,
        tangent,
      });
    }

    return frames;
  }

  getHeroPanelWorldTarget(
    projectIndex: number,
    out: THREE.Vector3,
    isPortraitOrMobile = false,
  ): THREE.Vector3 {
    const hero = this.heroPanels.find((p) => p.projectIndex === projectIndex);
    const { focusPopDist, focusCenterY } = this.getFocusParams(isPortraitOrMobile);
    if (!hero) return out.set(0, focusCenterY, -10);
    return out
      .copy(hero.basePos)
      .addScaledVector(hero.inwardNormal, focusPopDist)
      .setY(focusCenterY);
  }

  update(
    dt: number,
    elapsed: number,
    activeProjectIndex: number,
    focusStrength: number,
    hoveredProjectIndex: number,
    isMobile = false,
  ) {
    const safeDt = Math.min(dt, 0.05);
    let activeRecord: PanelRecord | null = null;
    const { focusPopDist, focusScaleAdd, focusCenterY } = this.getFocusParams(isMobile);

    for (let i = 0; i < this.panels.length; i++) {
      const p = this.panels[i];
      const isFocused =
        p.projectIndex !== -1 &&
        p.projectIndex === activeProjectIndex &&
        focusStrength > 0.1;
      const isHovered = p.projectIndex !== -1 && p.projectIndex === hoveredProjectIndex;

      if (isFocused) {
        activeRecord = p;
      }

      const targetPop = isFocused ? focusPopDist * focusStrength : isHovered ? 0.45 : 0;
      const targetScale = isFocused ? 1 + focusScaleAdd * focusStrength : isHovered ? 1.07 : 1;
      const targetY = isFocused
        ? THREE.MathUtils.lerp(p.basePos.y, focusCenterY, focusStrength)
        : p.basePos.y;

      const wallDimFactor = 1 - focusStrength * 0.72;
      const targetBrightness = isFocused
        ? 0.98
        : isHovered
          ? 0.92
          : 0.78 * wallDimFactor;

      p.currentPop = THREE.MathUtils.damp(p.currentPop, targetPop, 6.2, safeDt);
      p.currentScale = THREE.MathUtils.damp(p.currentScale, targetScale, 6.2, safeDt);
      p.currentBrightness = THREE.MathUtils.damp(p.currentBrightness, targetBrightness, 5.5, safeDt);

      _offset.copy(p.inwardNormal).multiplyScalar(p.currentPop);
      _targetPos.copy(p.basePos).add(_offset);
      _targetPos.y = THREE.MathUtils.damp(p.mesh.position.y, targetY, 6.2, safeDt);

      p.mesh.position.copy(_targetPos);
      p.mesh.scale.setScalar(p.currentScale);
      p.mesh.material.uniforms.uBrightness.value = p.currentBrightness;
      p.mesh.material.uniforms.uFogDensity.value = this.fogDensity;
      p.mesh.renderOrder = isFocused ? 10 : 0;

      // Sync cyan edge outline mesh
      p.edgeMesh.position.copy(_targetPos).addScaledVector(p.inwardNormal, 0.012);
      p.edgeMesh.scale.setScalar(p.currentScale * 1.02);
      const targetEdgeOpacity = isFocused
        ? 0.78
        : isHovered
          ? 0.72
          : p.baseEdgeOpacity * wallDimFactor;
      p.edgeMesh.material.uniforms.uOpacity.value = targetEdgeOpacity * this.edgeIntroFactor;
      p.edgeMesh.material.uniforms.uFogDensity.value = this.fogDensity;
      p.edgeMesh.renderOrder = isFocused ? 11 : 1;
    }

    if (activeRecord && focusStrength > 0.55) {
      this.cursorMesh.visible = true;
      const localX = Math.sin(elapsed * 0.95) * 0.85;
      const localY = Math.cos(elapsed * 1.25) * 0.36 - 0.15;
      _targetPos
        .set(localX, localY, 0.08)
        .applyQuaternion(activeRecord.baseQuat)
        .add(activeRecord.mesh.position);
      this.cursorMesh.position.copy(_targetPos);
      this.cursorMesh.quaternion.copy(activeRecord.baseQuat);
    } else {
      this.cursorMesh.visible = false;
    }
  }

  dispose() {
    for (const geo of this.geometriesToDispose) {
      geo.dispose();
    }
    this.geometriesToDispose = [];
    this.fallbackTexture.dispose();
    this.cursorMesh.geometry.dispose();
    (this.cursorMesh.material as THREE.MeshBasicMaterial).map?.dispose();
    (this.cursorMesh.material as THREE.Material).dispose();
    for (const p of this.panels) {
      p.mesh.material.dispose();
      p.edgeMesh.material.dispose();
    }
  }
}
