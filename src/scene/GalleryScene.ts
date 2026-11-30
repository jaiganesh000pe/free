import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { WEBIFC_PROJECTS } from '../data/projects';
import { CameraRig } from './CameraRig';
import { CharacterController } from './CharacterController';
import { CurvedGallery } from './CurvedGallery';
import { TextureManager } from './TextureManager';

export interface SceneCallbacks {
  onLoaded: () => void;
  onSelectProject: (index: number) => void;
  onOpenProject: (index: number) => void;
  onHoverProject: (index: number) => void;
  onContextLost: (lost: boolean) => void;
}

interface SmokeSpriteRecord {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  speedY: number;
  speedX: number;
  rotSpeed: number;
  uvSpeedX: number;
  uvSpeedY: number;
  baseOpacity: number;
  isGroundFog: boolean;
}

const _charPos = new THREE.Vector3();
const _charDir = new THREE.Vector3(0, 0, -1);
const _panelTarget = new THREE.Vector3();
const _pointerNdc = new THREE.Vector2();
const _camForward = new THREE.Vector3();
const _mirrorTarget = new THREE.Vector3();
const _drawSize = new THREE.Vector2();

function cubicBezierEaseOut(t: number): number {
  const x = THREE.MathUtils.clamp(t, 0, 1);
  // Approximates cubic-bezier(0.16, 1.0, 0.3, 1.0) with snappy exponential-cubic blend
  return 1 - Math.pow(1 - x, 3.6);
}

const SKY_VERT = /* glsl */ `
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAG = /* glsl */ `
  uniform vec3 uTopColor;
  uniform vec3 uBottomColor;
  varying vec3 vWorldPos;
  void main() {
    vec3 dir = normalize(vWorldPos);
    float h = pow(clamp(dir.y * 0.85 + 0.15, 0.0, 1.0), 0.78);
    vec3 col = mix(uBottomColor, uTopColor, h);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const STARS_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aOpacity;
  attribute float aSeed;
  uniform float uPixelRatio;
  varying float vOpacity;
  varying float vSeed;

  void main() {
    vOpacity = aOpacity;
    vSeed = aSeed;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(aSize * uPixelRatio * (2200.0 / max(1.0, -mvPos.z)), 1.2, 3.8);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const STARS_FRAG = /* glsl */ `
  uniform float uTime;
  varying float vOpacity;
  varying float vSeed;

  void main() {
    float d = length(gl_PointCoord - 0.5);
    if (d > 0.5) discard;
    float soft = smoothstep(0.5, 0.05, d);
    float twinkle = 0.5 + 0.5 * sin(uTime * 0.8 + vSeed);
    gl_FragColor = vec4(0.92, 0.96, 1.0, soft * vOpacity * twinkle);
  }
`;

const WATER_VERT = /* glsl */ `
  uniform float uTime;
  uniform vec2 uCharPos;
  uniform vec2 uCharDir;
  uniform float uCharSpeed;
  uniform vec4 uStepRipples[10];
  varying vec2 vWorldXZ;
  varying vec3 vWorldPos;

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    // Keep only the tight sole contact patch flat (r < 0.22) so shoes stay grounded while water splits right around feet
    vec2 rel = wp.xz - uCharPos;
    float charDist = length(rel);
    float footFlat = smoothstep(0.18, 0.56, charDist);

    // Directional flowing river wave trains (trochoidal crests + cross-eddies)
    float flow = wp.z + wp.x * 0.28;
    float w1 = pow(0.5 + 0.5 * sin(flow * 0.72 - uTime * 1.65), 1.45) * 0.022;
    float w2 = pow(0.5 + 0.5 * sin(wp.z * 0.48 - wp.x * 0.34 - uTime * 1.25), 1.35) * 0.017;
    float w3 = sin(wp.x * 0.65 + wp.z * 0.25 + uTime * 1.05) * 0.011;

    // Kelvin V-wake water-splitting wave behind and beside the walking figure
    vec2 fwd = normalize(uCharDir + vec2(0.0001, 0.0));
    vec2 side = vec2(-fwd.y, fwd.x);
    float along = dot(rel, fwd);
    float across = dot(rel, side);
    float wakeMask = smoothstep(0.65, -0.15, along) * smoothstep(-6.5, -0.4, along);
    float armOffset = 0.16 + max(0.0, -along) * 0.44;
    float armDist = abs(abs(across) - armOffset);
    float bowWake = exp(-armDist * armDist * 2.6) * sin(armDist * 9.0 - along * 5.2) * wakeMask * clamp(uCharSpeed * 0.032, 0.0, 0.045);

    // Per-footstep expanding radial gravity waves from each left/right step impact
    float stepWaves = 0.0;
    for (int i = 0; i < 10; i++) {
      vec4 drop = uStepRipples[i];
      float age = uTime - drop.z;
      if (age > 0.0 && age < 4.5 && drop.w > 0.01) {
        float r = length(wp.xz - drop.xy);
        float front = age * 2.45;
        float packetW = 0.32 + age * 0.24;
        float env = exp(-pow((r - front) / packetW, 2.0)) * exp(-age * 0.48) / (1.0 + r * 0.35);
        stepWaves += sin((r - front) * 11.5) * env * drop.w * 0.048;
      }
    }

    wp.y += (w1 + w2 + w3 - 0.018 + bowWake + stepWaves) * footFlat;

    vWorldPos = wp.xyz;
    vWorldXZ = wp.xz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const WATER_FRAG = /* glsl */ `
  uniform sampler2D uReflectionMap;
  uniform sampler2D uRippleNormal;
  uniform vec2 uResolution;
  uniform float uTime;
  uniform vec3 uWaterTint;
  uniform float uHasReflection;
  uniform float uBlurTaps;
  uniform float uBeamIntro;
  uniform vec2 uCharPos;
  uniform vec2 uCharDir;
  uniform float uCharSpeed;
  uniform vec4 uStepRipples[10];
  varying vec2 vWorldXZ;
  varying vec3 vWorldPos;

  void main() {
    // Organic downstream river current warp + 3-scale faster realistic water flow
    float streamWarp = sin(vWorldXZ.x * 0.24 + uTime * 0.75) * 0.018;
    vec2 n1 = texture2D(uRippleNormal, vWorldXZ * 0.055 + vec2(uTime * 0.022 + streamWarp, uTime * 0.036)).xy * 2.0 - 1.0;
    vec2 n2 = texture2D(uRippleNormal, vWorldXZ * 0.140 + vec2(-uTime * 0.028, uTime * 0.044 - streamWarp * 0.6)).xy * 2.0 - 1.0;
    vec2 n3 = texture2D(uRippleNormal, vWorldXZ * 0.340 + vec2(uTime * 0.035, -uTime * 0.026)).xy * 2.0 - 1.0;
    vec2 n = n1 + 0.65 * n2 + 0.35 * n3;

    // 1. Footstep radial wave normal dispersion & secondary capillary wavelets per step
    vec2 walkNormalDelta = vec2(0.0);
    float dispersionFoam = 0.0;

    for (int i = 0; i < 10; i++) {
      vec4 drop = uStepRipples[i];
      float age = uTime - drop.z;
      if (age > 0.0 && age < 4.8 && drop.w > 0.01) {
        vec2 dVec = vWorldXZ - drop.xy;
        float r = length(dVec);
        vec2 dir = r > 0.001 ? dVec / r : vec2(0.0, 1.0);

        // Primary gravity wave ring (speed 2.45 m/s)
        float front1 = age * 2.45;
        float pw1 = 0.26 + age * 0.22;
        float env1 = exp(-pow((r - front1) / pw1, 2.0)) * exp(-age * 0.45) / (1.0 + r * 0.32);
        float slope1 = cos((r - front1) * 14.5) * env1 * drop.w * 0.92;

        // Faster capillary dispersion ripples leading ahead of the main crest
        float front2 = age * 3.05;
        float pw2 = 0.18 + age * 0.16;
        float env2 = exp(-pow((r - front2) / pw2, 2.0)) * exp(-age * 0.62) / (1.0 + r * 0.4);
        float slope2 = cos((r - front2) * 26.0) * env2 * drop.w * 0.46;

        // Inner trailing rebound ring
        float front3 = max(0.0, age - 0.16) * 1.75;
        float env3 = exp(-pow((r - front3) / (0.22 + age * 0.15), 2.0)) * exp(-age * 0.58) / (1.0 + r * 0.45);
        float slope3 = cos((r - front3) * 18.0) * env3 * drop.w * 0.55;

        float totalSlope = slope1 + slope2 + slope3;
        walkNormalDelta += dir * totalSlope;

        float crest = max(0.0, sin((r - front1) * 14.5)) * env1 + max(0.0, sin((r - front2) * 26.0)) * env2 * 0.5;
        dispersionFoam += crest * drop.w * 0.36;
      }
    }

    // 2. Kelvin V-shaped water splitting wake around the walking character
    vec2 rel = vWorldXZ - uCharPos;
    vec2 fwd = normalize(uCharDir + vec2(0.0001, 0.0));
    vec2 side = vec2(-fwd.y, fwd.x);
    float along = dot(rel, fwd);
    float across = dot(rel, side);
    float speedFactor = clamp(uCharSpeed * 1.15, 0.0, 1.5);

    if (speedFactor > 0.02 && along < 0.75 && along > -6.5 && abs(across) < 3.5) {
      float wakeEnv = smoothstep(0.7, -0.1, along) * smoothstep(-6.5, -0.5, along);
      float armX = 0.15 + max(0.0, -along) * 0.44;
      float sSign = across >= 0.0 ? 1.0 : -1.0;
      float armDelta = abs(across) - armX;
      float armEnv = exp(-armDelta * armDelta * 4.5) * wakeEnv * speedFactor;

      float wakeSlope = cos(armDelta * 18.0 - uTime * 3.2) * armEnv * 0.72;
      vec2 splitDir = normalize(side * sSign - fwd * 0.44);
      walkNormalDelta += splitDir * wakeSlope;

      // Center trailing eddy churn directly behind walking heels
      float centerTrail = exp(-across * across * 11.0) * smoothstep(0.2, -0.15, along) * smoothstep(-3.2, -0.2, along) * speedFactor;
      float eddy = sin(along * 16.0 + uTime * 7.5) * cos(across * 22.0);
      walkNormalDelta += side * eddy * centerTrail * 0.38;

      dispersionFoam += (max(0.0, sin(armDelta * 18.0 - uTime * 3.2)) * armEnv * 0.32 + centerTrail * 0.18);
    }

    n += walkNormalDelta;

    vec3 V = normalize(cameraPosition - vWorldPos);
    float dist = length(cameraPosition - vWorldPos);

    // Distortion grows with distance: lively near current, stretched flowing streaks further back
    vec2 screenUV = gl_FragCoord.xy / max(uResolution, vec2(1.0));
    vec2 distort = n * 0.028 * (0.6 + 0.4 * smoothstep(2.0, 40.0, dist));
    vec2 reflUV = clamp(vec2(screenUV.x, 1.0 - screenUV.y) + distort, 0.002, 0.998);

    // Cheap 5-tap blur (or 1-tap fallback) scaling smoothly from 0.0015 (near) to 0.004 (far)
    vec3 refl = vec3(0.0);
    if (uHasReflection > 0.5) {
      if (uBlurTaps > 1.5) {
        float blurR = mix(0.0015, 0.004, smoothstep(2.0, 40.0, dist));
        refl += texture2D(uReflectionMap, reflUV).rgb;
        refl += texture2D(uReflectionMap, clamp(reflUV + vec2( blurR,  blurR), 0.002, 0.998)).rgb;
        refl += texture2D(uReflectionMap, clamp(reflUV + vec2(-blurR,  blurR), 0.002, 0.998)).rgb;
        refl += texture2D(uReflectionMap, clamp(reflUV + vec2( blurR, -blurR), 0.002, 0.998)).rgb;
        refl += texture2D(uReflectionMap, clamp(reflUV + vec2(-blurR, -blurR), 0.002, 0.998)).rgb;
        refl *= 0.2;
      } else {
        refl = texture2D(uReflectionMap, reflUV).rgb;
      }
    }

    // Physical Fresnel & bright glossy mirror colour driven by lively wave + step dispersion normals
    vec3 N = normalize(vec3(n.x * 0.72, 1.0, n.y * 0.72));
    float f = pow(1.0 - max(dot(V, N), 0.0), 3.0);

    vec3 water = uWaterTint;
    vec3 col = mix(water, refl * 0.62, 0.36 + 0.46 * f);
    col = mix(water, col, exp(-dist * 0.012));

    // Dispersed footstep crest highlights & white-water edge shimmer
    col += vec3(0.74, 0.88, 1.0) * min(0.18, dispersionFoam * 0.68);

    // Sparkle glints where normal tilt is high under the overhead beam and around moving footsteps
    float beamDist = length(vWorldXZ - vec2(3.0, -8.0));
    float beamMask = smoothstep(9.0, 0.8, beamDist);
    float tiltMag = length(n);
    float sparkle = smoothstep(0.62, 1.2, tiltMag) * beamMask * 0.18;
    float figDist = length(vWorldXZ - uCharPos);
    float figTwinkle = smoothstep(0.58, 1.2, tiltMag) * exp(-figDist * 0.45) * (0.14 + min(0.14, speedFactor * 0.10));
    col += vec3(1.0) * min(0.22, (sparkle + figTwinkle) * uBeamIntro);

    gl_FragColor = vec4(col, 1.0);
  }
`;

const BEAM_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;

  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const BEAM_FRAG = /* glsl */ `
  uniform vec3 uBeamColor;
  uniform float uBeamIntro;
  uniform float uMaxAlpha;
  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;

  void main() {
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    float facing = abs(dot(normalize(vWorldNormal), viewDir));
    float radialFalloff = smoothstep(0.06, 0.92, facing);
    float heightFactor = clamp(vUv.y, 0.0, 1.0);

    float alpha = radialFalloff * (0.25 + 0.75 * heightFactor) * uMaxAlpha;
    alpha *= smoothstep(0.0, 0.06, heightFactor) * uBeamIntro;

    gl_FragColor = vec4(uBeamColor, min(0.24, alpha));
  }
`;

const SMOKE_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SMOKE_FRAG = /* glsl */ `
  uniform sampler2D uNoiseMap;
  uniform vec2 uUvOffset;
  uniform float uOpacity;
  uniform vec3 uTint;
  varying vec2 vUv;

  void main() {
    float dist = length(vUv - 0.5) * 2.0;
    float radialMask = smoothstep(1.0, 0.18, dist);
    if (radialMask < 0.01) discard;

    vec4 tex = texture2D(uNoiseMap, vUv * 0.85 + uUvOffset);
    float alpha = tex.a * radialMask * uOpacity;
    gl_FragColor = vec4(uTint * tex.rgb, alpha);
  }
`;

const DUST_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aOpacity;
  attribute float aSpeed;
  attribute float aPhase;
  uniform float uTime;
  uniform float uPixelRatio;
  varying float vOpacity;

  void main() {
    vOpacity = aOpacity;
    vec3 p = position;
    p.y = 0.2 + mod(p.y - 0.2 + uTime * aSpeed, 24.0);
    p.x += sin(uTime * 0.45 + aPhase) * 0.32;
    p.z += cos(uTime * 0.38 + aPhase * 1.3) * 0.32;

    vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = clamp(aSize * uPixelRatio * (380.0 / max(1.0, -mvPos.z)), 1.0, 4.5);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const DUST_FRAG = /* glsl */ `
  uniform float uBeamIntro;
  varying float vOpacity;

  void main() {
    float d = length(gl_PointCoord - 0.5);
    if (d > 0.5) discard;
    float soft = smoothstep(0.5, 0.05, d);
    gl_FragColor = vec4(0.84, 0.92, 1.0, soft * vOpacity * uBeamIntro);
  }
`;

const RIPPLE_RING_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const RIPPLE_RING_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;

  void main() {
    float cycle = fract(uTime / 3.2);
    float eased = 1.0 - pow(1.0 - cycle, 3.0);
    float targetR = eased * 0.48; // normalized inside 4.6x4.6 plane -> ~2.2 world radius
    float dist = length(vUv - 0.5);

    float ring = exp(-pow((dist - targetR) * 46.0, 2.0));
    float alpha = ring * (1.0 - eased) * 0.25;
    if (alpha < 0.004) discard;

    gl_FragColor = vec4(0.81, 0.90, 1.0, alpha);
  }
`;

export class GalleryScene {
  private container: HTMLElement;
  private callbacks: SceneCallbacks;
  private isMobile: boolean;
  private isSoftwareGl: boolean;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private cameraRig: CameraRig;
  private mirrorCam = new THREE.PerspectiveCamera();
  private reflectionRT: THREE.WebGLRenderTarget;
  private textureManager: TextureManager;
  private gallery: CurvedGallery;
  private character: CharacterController;
  private raycaster = new THREE.Raycaster();

  private clock = new THREE.Clock();
  private paused = false;
  private inViewport = true;
  private disposed = false;
  private loadStartedAt = 0;
  private loaded = false;
  private revealed = false;
  private pendingReveal = false;

  private targetScrollProgress = 0;
  private scrollProgress = 0;
  private activeProjectIndex = 0;
  private focusStrength = 0;
  private hoveredProjectIndex = -1;
  private lastRaycastAt = 0;

  // Performance fallback tracking if GPU drops below 30 fps for 2 s (0.5x RT + 1-tap blur)
  private lowFpsTimer = 0;
  private usingLowResFallback = false;

  // Scene elements & shaders
  private fog: THREE.FogExp2;
  private skyMesh: THREE.Mesh | null = null;
  private starsPoints: THREE.Points | null = null;
  private waterFloorMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | null = null;
  private beamPoolMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> | null = null;
  private rippleRingMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | null = null;
  private lightBeamMesh: THREE.Mesh<THREE.CylinderGeometry, THREE.ShaderMaterial> | null = null;
  private smokeSprites: SmokeSpriteRecord[] = [];
  private dustPoints: THREE.Points | null = null;
  private keySpotLight: THREE.SpotLight | null = null;
  private rimPointLight: THREE.PointLight | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private prevCharPos = new THREE.Vector3(-1.4, 0, 1.8);
  private smoothCharSpeed = 0;

  constructor(container: HTMLElement, callbacks: SceneCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.isMobile = window.innerWidth < 768;
    this.isSoftwareGl = this.detectSoftwareWebGL();

    const width = container.clientWidth || window.innerWidth;
    const height = Math.max(1, container.clientHeight || window.innerHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.84;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2),
    );
    this.renderer.setSize(width, height);
    this.renderer.setClearColor(0x000000, 1);

    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x000000);
    // Begins at 0.05 on load and eases to 0.018 over 2400 ms
    this.fog = new THREE.FogExp2(0x04070b, 0.05);
    this.scene.fog = this.fog;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRT.texture;
    pmrem.dispose();

    this.cameraRig = new CameraRig(width / height);

    // High-resolution planar reflection render target: 1.0 on desktop, 0.75 on mobile, samples: 4
    const supportsHalfFloat =
      this.renderer.capabilities.isWebGL2 ||
      Boolean(this.renderer.extensions.get('OES_texture_half_float'));
    this.renderer.getDrawingBufferSize(_drawSize);
    const rtScale = this.isSoftwareGl ? 0.5 : this.isMobile ? 0.75 : 1.0;
    const rtW = Math.max(1, Math.floor(_drawSize.x * rtScale));
    const rtH = Math.max(1, Math.floor(_drawSize.y * rtScale));
    this.reflectionRT = new THREE.WebGLRenderTarget(rtW, rtH, {
      type: supportsHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: false,
      depthBuffer: true,
      samples: this.renderer.capabilities.isWebGL2 && !this.isSoftwareGl ? 4 : 0,
    });

    this.textureManager = new TextureManager();
    this.textureManager.setMaxAnisotropy(this.renderer.capabilities.getMaxAnisotropy());

    this.gallery = new CurvedGallery(this.isMobile);
    this.scene.add(this.gallery.group);

    this.character = new CharacterController();
    this.scene.add(this.character.root);

    this.syncCameraAndWalkFrames(width / height);

    this.raycaster.layers.set(1);

    this.setupSkyAndStars();
    this.setupWaterAndBeam();
    this.setupLighting();
    this.bindEvents();
  }

  private syncCameraAndWalkFrames(aspect: number) {
    const isPortraitOrMobile = this.isMobile || aspect < 0.85;
    const frames = this.gallery.getGalleryCameraFrames(isPortraitOrMobile);
    this.character.setGalleryFrames(frames, isPortraitOrMobile);
    this.cameraRig.setGalleryFrames(frames, aspect, isPortraitOrMobile);
  }

  private detectSoftwareWebGL(): boolean {
    try {
      const probe = document.createElement('canvas');
      const gl = probe.getContext('webgl2') || probe.getContext('webgl');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param) || '');
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    } catch {
      return false;
    }
  }

  private setupSkyAndStars() {
    // 1. Large inverted sky dome (radius 120, #05080d top -> #000000 bottom)
    const skyGeo = new THREE.SphereGeometry(120, 32, 24);
    const skyMat = new THREE.ShaderMaterial({
      uniforms: {
        uTopColor: { value: new THREE.Color(0x05080d) },
        uBottomColor: { value: new THREE.Color(0x000000) },
      },
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.scene.add(this.skyMesh);

    // 2. 600 twinkling star points in spherical shell r = 60..110
    const starCount = 600;
    const positions = new Float32Array(starCount * 3);
    const sizes = new Float32Array(starCount);
    const opacities = new Float32Array(starCount);
    const seeds = new Float32Array(starCount);

    for (let i = 0; i < starCount; i++) {
      const radius = 60 + Math.random() * 50;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(Math.random() * 0.96 + 0.02); // upper sky hemisphere above water
      positions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = radius * Math.cos(phi);
      positions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);

      sizes[i] = 0.05 + Math.random() * 0.07;
      opacities[i] = 0.25 + Math.random() * 0.45;
      seeds[i] = Math.random() * Math.PI * 2;
    }

    const starsGeo = new THREE.BufferGeometry();
    starsGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    starsGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    starsGeo.setAttribute('aOpacity', new THREE.BufferAttribute(opacities, 1));
    starsGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));

    const starsMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: this.renderer.getPixelRatio() },
      },
      vertexShader: STARS_VERT,
      fragmentShader: STARS_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.starsPoints = new THREE.Points(starsGeo, starsMat);
    this.scene.add(this.starsPoints);
  }

  private setupWaterAndBeam() {
    const rippleNormal = this.textureManager.createRippleNormalMap();
    const smokeTex = this.textureManager.createSmokeNoiseTexture();
    const poolTex = this.textureManager.createSoftGlowPoolTexture();

    this.renderer.getDrawingBufferSize(_drawSize);

    // 1. Subdivided glossy black water floor 200x200 at y = 0 with physical footstep waves & V-wake dispersion
    const waterSegs = this.isMobile ? 140 : 200;
    const floorGeo = new THREE.PlaneGeometry(200, 200, waterSegs, waterSegs);
    floorGeo.rotateX(-Math.PI / 2);

    const floorMat = new THREE.ShaderMaterial({
      uniforms: {
        uReflectionMap: { value: this.reflectionRT.texture },
        uRippleNormal: { value: rippleNormal },
        uResolution: { value: new THREE.Vector2(_drawSize.x, _drawSize.y) },
        uTime: { value: 0 },
        uWaterTint: { value: new THREE.Color(0x02060a) },
        uHasReflection: { value: 1.0 },
        uBlurTaps: { value: this.isSoftwareGl ? 1.0 : 5.0 },
        uBeamIntro: { value: 0.0 },
        uCharPos: { value: new THREE.Vector2(-1.4, 1.8) },
        uCharDir: { value: new THREE.Vector2(-0.25, -0.97) },
        uCharSpeed: { value: 0.0 },
        uStepRipples: { value: this.character.stepImpulses },
      },
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
    });

    this.waterFloorMesh = new THREE.Mesh(floorGeo, floorMat);
    this.waterFloorMesh.position.set(0, 0, 0);
    this.scene.add(this.waterFloorMesh);

    // 2. Soft additive light pool where the beam hits water: radius 5 (10x10), #cfe6ff, alpha 0.14
    const poolGeo = new THREE.PlaneGeometry(10, 10);
    poolGeo.rotateX(-Math.PI / 2);
    const poolMat = new THREE.MeshBasicMaterial({
      map: poolTex,
      color: 0xcfe6ff,
      transparent: true,
      opacity: 0.09,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.beamPoolMesh = new THREE.Mesh(poolGeo, poolMat);
    this.beamPoolMesh.position.set(3, 0.008, -8);
    this.scene.add(this.beamPoolMesh);

    // 3. Faint expanding ripple ring under figure's feet every 3.2 s
    const ringGeo = new THREE.PlaneGeometry(4.6, 4.6);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
      },
      vertexShader: RIPPLE_RING_VERT,
      fragmentShader: RIPPLE_RING_FRAG,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.rippleRingMesh = new THREE.Mesh(ringGeo, ringMat);
    this.rippleRingMesh.position.set(0, 0.014, 0);
    this.scene.add(this.rippleRingMesh);

    // 4. Taller open-ended volumetric cone beam: apex (3, 34, -8), base radius 6.8 at y = 0
    const beamGeo = new THREE.CylinderGeometry(0.18, 6.8, 34, 48, 1, true);
    const beamMat = new THREE.ShaderMaterial({
      uniforms: {
        uBeamColor: { value: new THREE.Color(0xcfe6ff) },
        uBeamIntro: { value: 0.0 },
        uMaxAlpha: { value: 0.17 },
      },
      vertexShader: BEAM_VERT,
      fragmentShader: BEAM_FRAG,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.lightBeamMesh = new THREE.Mesh(beamGeo, beamMat);
    this.lightBeamMesh.position.set(3, 17, -8);
    this.scene.add(this.lightBeamMesh);

    // 5. 34 billboard smoke sprites inside taller beam (rich layered wisps, width 6.5-13, y = 0..24)
    const smokeGeo = new THREE.PlaneGeometry(1, 1);
    const smokeTint = new THREE.Color(0xcfe6ff);

    for (let i = 0; i < 34; i++) {
      const size = 6.5 + Math.random() * 6.5;
      const baseOpacity = 0.06 + Math.random() * 0.075;
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uNoiseMap: { value: smokeTex },
          uUvOffset: { value: new THREE.Vector2(Math.random(), Math.random()) },
          uOpacity: { value: baseOpacity },
          uTint: { value: smokeTint },
        },
        vertexShader: SMOKE_VERT,
        fragmentShader: SMOKE_FRAG,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });

      const sprite = new THREE.Mesh(smokeGeo, mat);
      sprite.scale.set(size, size, 1);
      const angle = Math.random() * Math.PI * 2;
      const r = Math.random() * 5.2;
      sprite.position.set(3 + Math.cos(angle) * r, Math.random() * 24, -8 + Math.sin(angle) * r);
      this.scene.add(sprite);

      this.smokeSprites.push({
        mesh: sprite,
        speedY: 0.22 + Math.random() * 0.28,
        speedX: 0,
        rotSpeed: (Math.random() > 0.5 ? 1 : -1) * (0.012 + Math.random() * 0.018),
        uvSpeedX: (Math.random() > 0.5 ? 1 : -1) * (0.012 + Math.random() * 0.024),
        uvSpeedY: 0.012 + Math.random() * 0.024,
        baseOpacity,
        isGroundFog: false,
      });
    }

    // 6. 18 wide low water-skimming smoke & ground mist sprites (11-20 wide) across the hall
    for (let i = 0; i < 18; i++) {
      const size = 11 + Math.random() * 9;
      const baseOpacity = 0.045 + Math.random() * 0.03;
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uNoiseMap: { value: smokeTex },
          uUvOffset: { value: new THREE.Vector2(Math.random(), Math.random()) },
          uOpacity: { value: baseOpacity },
          uTint: { value: smokeTint },
        },
        vertexShader: SMOKE_VERT,
        fragmentShader: SMOKE_FRAG,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });

      const sprite = new THREE.Mesh(smokeGeo, mat);
      sprite.scale.set(size, size * 0.55, 1);
      sprite.position.set(
        -22 + i * 2.55 + (Math.random() - 0.5) * 3.5,
        0.55 + Math.random() * 1.75,
        -15 + Math.random() * 24,
      );
      this.scene.add(sprite);

      this.smokeSprites.push({
        mesh: sprite,
        speedY: 0,
        speedX: (i % 2 === 0 ? 1 : -1) * (0.10 + Math.random() * 0.08),
        rotSpeed: (Math.random() - 0.5) * 0.012,
        uvSpeedX: (i % 2 === 0 ? 1 : -1) * 0.015,
        uvSpeedY: 0.006,
        baseOpacity,
        isGroundFog: true,
      });
    }

    // 7. 400 tiny dust particles inside the taller beam (y = 0.2..24.2)
    const dustCount = 400;
    const dustPos = new Float32Array(dustCount * 3);
    const dustSize = new Float32Array(dustCount);
    const dustOpacity = new Float32Array(dustCount);
    const dustSpeed = new Float32Array(dustCount);
    const dustPhase = new Float32Array(dustCount);

    for (let i = 0; i < dustCount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const rad = Math.sqrt(Math.random()) * 5.8;
      dustPos[i * 3] = 3 + Math.cos(angle) * rad;
      dustPos[i * 3 + 1] = 0.2 + Math.random() * 24.0;
      dustPos[i * 3 + 2] = -8 + Math.sin(angle) * rad;

      dustSize[i] = 0.03 + Math.random() * 0.03;
      dustOpacity[i] = 0.2 + Math.random() * 0.4;
      dustSpeed[i] = 0.03 + Math.random() * 0.07;
      dustPhase[i] = Math.random() * Math.PI * 2;
    }

    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    dustGeo.setAttribute('aSize', new THREE.BufferAttribute(dustSize, 1));
    dustGeo.setAttribute('aOpacity', new THREE.BufferAttribute(dustOpacity, 1));
    dustGeo.setAttribute('aSpeed', new THREE.BufferAttribute(dustSpeed, 1));
    dustGeo.setAttribute('aPhase', new THREE.BufferAttribute(dustPhase, 1));

    const dustMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: this.renderer.getPixelRatio() },
        uBeamIntro: { value: 0.0 },
      },
      vertexShader: DUST_VERT,
      fragmentShader: DUST_FRAG,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.dustPoints = new THREE.Points(dustGeo, dustMat);
    this.scene.add(this.dustPoints);
  }

  private setupLighting() {
    // Ambient: #0a1018, softened intensity 0.46
    const ambient = new THREE.AmbientLight(0x0a1018, 0.46);
    this.scene.add(ambient);

    // Soft Key SpotLight: reduced intensity 18.0 for calmer night atmosphere
    const spot = new THREE.SpotLight(0xc2d5eb, 18, 76, 0.44, 1.0, 1.0);
    spot.position.set(3, 30, -8);
    spot.target.position.set(-1.4, 0, 1.8);
    this.scene.add(spot);
    this.scene.add(spot.target);
    this.keySpotLight = spot;

    // Subtle Rim PointLight behind figure: reduced intensity 3.2
    const rim = new THREE.PointLight(0x8fd8ff, 3.2, 22, 1.2);
    rim.position.set(0, 1.6, -4);
    this.scene.add(rim);
    this.rimPointLight = rim;
  }

  private activateLowResFallback() {
    if (this.usingLowResFallback) return;
    this.usingLowResFallback = true;

    // Reduce reflection RT scale to 0.5 and 5-tap blur down to 1 tap (never fall back to flat dark floor)
    this.renderer.getDrawingBufferSize(_drawSize);
    this.reflectionRT.setSize(
      Math.max(1, Math.floor(_drawSize.x * 0.5)),
      Math.max(1, Math.floor(_drawSize.y * 0.5)),
    );
    if (this.waterFloorMesh) {
      this.waterFloorMesh.material.uniforms.uBlurTaps.value = 1.0;
    }
  }

  private initAllGpuTextures() {
    if (typeof this.renderer.initTexture !== 'function') return;

    const seen = new Set<THREE.Texture>();
    const upload = (tex: THREE.Texture | null | undefined) => {
      if (!tex || seen.has(tex)) return;
      seen.add(tex);
      this.renderer.initTexture(tex);
    };

    upload(this.reflectionRT.texture);
    upload(this.envRT?.texture);
    this.textureManager.getAllTextures().forEach(upload);
    this.gallery.getAllTextures().forEach(upload);
    this.character.getAllTextures().forEach(upload);

    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.material) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (!m) continue;
        const shader = m as THREE.ShaderMaterial;
        if (shader.uniforms) {
          for (const key of Object.keys(shader.uniforms)) {
            const val = shader.uniforms[key]?.value;
            if (val instanceof THREE.Texture) {
              upload(val);
            }
          }
        }
        const basic = m as THREE.MeshBasicMaterial;
        if (basic.map) upload(basic.map);
      }
    });
  }

  async init(onProgress?: (ratio: number) => void) {
    let galleryRatio = 0;
    let charRatio = 0;
    const emit = () => {
      onProgress?.(Math.min(0.85, galleryRatio * 0.55 + charRatio * 0.3));
    };

    await Promise.all([
      this.gallery.init(this.textureManager, (r) => {
        galleryRatio = r;
        emit();
      }),
      this.character
        .load()
        .then(() => {
          charRatio = 1;
          emit();
        })
        .catch((err) => {
          console.error('Failed to load character model:', err);
          charRatio = 1;
          emit();
        }),
    ]);

    if (this.disposed) return;

    this.initAllGpuTextures();
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.cameraRig.camera);
    }
    onProgress?.(0.95);

    this.loaded = true;
    this.clock.start();

    // Render one warm-up reflection + main frame behind the loader so shaders & textures are live on GPU
    this.tick();
    onProgress?.(1);
    this.callbacks.onLoaded();

    if (this.pendingReveal) {
      this.pendingReveal = false;
      this.startReveal();
    }
  }

  startReveal() {
    if (this.disposed || this.revealed) return;
    if (!this.loaded) {
      this.pendingReveal = true;
      return;
    }
    this.revealed = true;
    this.loadStartedAt = performance.now();
    this.clock.getDelta();
    if (this.inViewport && !this.paused && !document.hidden) {
      this.renderer.setAnimationLoop(this.tick);
    }
  }

  loadBackgroundGallery(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    return this.gallery.loadBackgroundBank(this.textureManager, (tex) => {
      if (!this.disposed && typeof this.renderer.initTexture === 'function') {
        this.renderer.initTexture(tex);
      }
    });
  }

  setScrollState(progress: number, _activeProjectIndex: number, _focusStrength: number) {
    this.targetScrollProgress = THREE.MathUtils.clamp(progress, 0, 1);
  }

  private updateSyncedFocusState() {
    const p = this.scrollProgress;
    this.focusStrength =
      p <= 0.48 ? 0 : p >= 0.56 ? 1 : (p - 0.48) / (0.56 - 0.48);

    if (p < 0.51) {
      this.activeProjectIndex = 0;
      return;
    }

    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < WEBIFC_PROJECTS.length; i++) {
      const dist = Math.abs(p - WEBIFC_PROJECTS[i].scrollProgress);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    this.activeProjectIndex = bestIdx;
  }

  setInViewport(visible: boolean) {
    if (this.inViewport === visible || this.disposed) return;
    this.inViewport = visible;
    if (!visible) {
      this.renderer.setAnimationLoop(null);
    } else if (this.revealed && !this.paused && !document.hidden) {
      this.clock.getDelta();
      this.renderer.setAnimationLoop(this.tick);
    }
  }

  private bindEvents() {
    window.addEventListener('resize', this.onResize);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('click', this.onClick);
    document.addEventListener('visibilitychange', this.onVisibilityChange);

    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestored);
  }

  private onContextLost = (e: Event) => {
    e.preventDefault();
    this.paused = true;
    this.renderer.setAnimationLoop(null);
    this.callbacks.onContextLost(true);
  };

  private onContextRestored = () => {
    this.paused = false;
    this.callbacks.onContextLost(false);
    this.clock.getDelta();
    if (this.revealed && this.inViewport) {
      this.renderer.setAnimationLoop(this.tick);
    }
  };

  private onVisibilityChange = () => {
    if (document.hidden) {
      this.paused = true;
      this.renderer.setAnimationLoop(null);
    } else if (!this.disposed && this.revealed && this.inViewport) {
      this.paused = false;
      this.clock.getDelta();
      this.renderer.setAnimationLoop(this.tick);
    }
  };

  private onResize = () => {
    if (this.disposed) return;
    const width = this.container.clientWidth || window.innerWidth;
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.isMobile = width < 768;

    const aspect = width / height;
    this.cameraRig.resize(aspect);
    this.syncCameraAndWalkFrames(aspect);
    this.renderer.setSize(width, height);
    const pr = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2);
    this.renderer.setPixelRatio(pr);

    // Resize planar reflection target (1.0 desktop, 0.75 mobile, 0.5 fallback)
    this.renderer.getDrawingBufferSize(_drawSize);
    const rtScale = this.usingLowResFallback || this.isSoftwareGl ? 0.5 : this.isMobile ? 0.75 : 1.0;
    this.reflectionRT.setSize(
      Math.max(1, Math.floor(_drawSize.x * rtScale)),
      Math.max(1, Math.floor(_drawSize.y * rtScale)),
    );

    if (this.waterFloorMesh) {
      this.waterFloorMesh.material.uniforms.uResolution.value.set(_drawSize.x, _drawSize.y);
    }
    if (this.starsPoints) {
      (this.starsPoints.material as THREE.ShaderMaterial).uniforms.uPixelRatio.value = pr;
    }
    if (this.dustPoints) {
      (this.dustPoints.material as THREE.ShaderMaterial).uniforms.uPixelRatio.value = pr;
    }
  };

  private onPointerMove = (e: PointerEvent) => {
    const w = window.innerWidth || 1;
    const h = window.innerHeight || 1;
    const nx = (e.clientX / w) * 2 - 1;
    const ny = -(e.clientY / h) * 2 + 1;
    this.cameraRig.setPointer(nx, ny);

    const now = performance.now();
    if (now - this.lastRaycastAt < 50) return;
    this.lastRaycastAt = now;

    if (e.target !== this.renderer.domElement) {
      if (this.hoveredProjectIndex !== -1) {
        this.hoveredProjectIndex = -1;
        this.renderer.domElement.style.cursor = 'default';
        this.callbacks.onHoverProject(-1);
      }
      return;
    }

    _pointerNdc.set(nx, ny);
    this.raycaster.setFromCamera(_pointerNdc, this.cameraRig.camera);
    const hits = this.raycaster.intersectObjects(this.gallery.heroPanelMeshes, false);

    const hitIdx =
      hits.length > 0 && typeof hits[0].object.userData.projectIndex === 'number'
        ? (hits[0].object.userData.projectIndex as number)
        : -1;

    if (hitIdx !== this.hoveredProjectIndex) {
      this.hoveredProjectIndex = hitIdx;
      this.renderer.domElement.style.cursor = hitIdx !== -1 ? 'pointer' : 'default';
      this.callbacks.onHoverProject(hitIdx);
    }
  };

  private onClick = (e: MouseEvent) => {
    if (e.target !== this.renderer.domElement) return;
    const w = window.innerWidth || 1;
    const h = window.innerHeight || 1;
    _pointerNdc.set((e.clientX / w) * 2 - 1, -(e.clientY / h) * 2 + 1);
    this.raycaster.setFromCamera(_pointerNdc, this.cameraRig.camera);

    const hits = this.raycaster.intersectObjects(this.gallery.heroPanelMeshes, false);
    if (hits.length === 0) return;

    const hitIdx = hits[0].object.userData.projectIndex as number;
    if (typeof hitIdx !== 'number' || hitIdx < 0 || hitIdx >= WEBIFC_PROJECTS.length) return;

    if (this.focusStrength > 0.65 && hitIdx === this.activeProjectIndex) {
      this.callbacks.onOpenProject(hitIdx);
    } else {
      this.callbacks.onSelectProject(hitIdx);
    }
  };

  private renderPlanarReflection() {
    if (!this.waterFloorMesh) return;

    const mainCam = this.cameraRig.camera;
    this.mirrorCam.fov = mainCam.fov;
    this.mirrorCam.aspect = mainCam.aspect;
    this.mirrorCam.near = mainCam.near;
    this.mirrorCam.far = mainCam.far;
    this.mirrorCam.updateProjectionMatrix();

    _camForward.set(0, 0, -1).applyQuaternion(mainCam.quaternion);
    _mirrorTarget.copy(mainCam.position).addScaledVector(_camForward, 10);
    _mirrorTarget.y = -_mirrorTarget.y;

    this.mirrorCam.position.set(mainCam.position.x, -mainCam.position.y, mainCam.position.z);
    this.mirrorCam.up.set(0, 1, 0);
    this.mirrorCam.lookAt(_mirrorTarget);
    this.mirrorCam.updateMatrixWorld();

    // Hide water floor & surface overlays so only reflected world draws into reflectionRT
    this.waterFloorMesh.visible = false;
    if (this.beamPoolMesh) this.beamPoolMesh.visible = false;
    if (this.rippleRingMesh) this.rippleRingMesh.visible = false;

    this.renderer.setRenderTarget(this.reflectionRT);
    this.renderer.clear();
    this.renderer.render(this.scene, this.mirrorCam);
    this.renderer.setRenderTarget(null);

    this.waterFloorMesh.visible = true;
    if (this.beamPoolMesh) this.beamPoolMesh.visible = true;
    if (this.rippleRingMesh) this.rippleRingMesh.visible = true;
  }

  private tick = () => {
    if (this.disposed || this.paused || !this.inViewport) return;

    const dt = this.clock.getDelta();
    const safeDt = Math.min(dt, 0.05);
    const elapsed = this.clock.getElapsedTime();

    // Responsive scroll damping keeping panels, character & camera 100% synced
    this.scrollProgress = THREE.MathUtils.damp(
      this.scrollProgress,
      this.targetScrollProgress,
      18.0,
      safeDt,
    );
    this.updateSyncedFocusState();

    // Check GPU framerate fallback threshold (<30 fps continuously for 2 s -> 0.5x RT & 1-tap blur)
    if (!this.isSoftwareGl && !this.usingLowResFallback) {
      if (dt > 1 / 30) {
        this.lowFpsTimer += dt;
        if (this.lowFpsTimer >= 2.0) {
          this.activateLowResFallback();
        }
      } else {
        this.lowFpsTimer = 0;
      }
    }

    // 1. Load sequence choreography (Fog 0.05->0.018, Beam 0->1, Edge 0->1, Camera dolly z+3->z)
    const loadMs = this.loaded && this.revealed ? Math.max(0, performance.now() - this.loadStartedAt) : 0;
    const fogT = cubicBezierEaseOut(loadMs / 2400);
    const beamT = cubicBezierEaseOut((loadMs - 400) / 1800);
    const edgeT = cubicBezierEaseOut((loadMs - 600) / 1400);
    const dollyT = cubicBezierEaseOut(loadMs / 2600);

    const fogDensity = THREE.MathUtils.lerp(0.05, 0.018, fogT);
    this.fog.density = fogDensity;
    this.gallery.setAtmosphereParams(fogDensity, edgeT);
    this.cameraRig.setIntroDollyZ(THREE.MathUtils.lerp(3.0, 0.0, dollyT));

    // 2. Update gallery panels, character, and damped camera
    const aspect = this.cameraRig.camera.aspect || 1;
    const isPortraitOrMobile = this.isMobile || aspect < 0.85;

    this.gallery.getHeroPanelWorldTarget(
      this.activeProjectIndex,
      _panelTarget,
      isPortraitOrMobile,
    );

    this.gallery.update(
      safeDt,
      elapsed,
      this.activeProjectIndex,
      this.focusStrength,
      this.hoveredProjectIndex,
      isPortraitOrMobile,
    );

    this.character.update(
      safeDt,
      elapsed,
      this.scrollProgress,
      this.activeProjectIndex,
      this.focusStrength,
      _panelTarget,
    );

    this.character.getWorldPosition(_charPos);
    const charMoveDist = Math.hypot(_charPos.x - this.prevCharPos.x, _charPos.z - this.prevCharPos.z);
    const instSpeed = charMoveDist / Math.max(safeDt, 0.001);
    this.smoothCharSpeed = THREE.MathUtils.damp(this.smoothCharSpeed, instSpeed, 6.0, safeDt);
    this.prevCharPos.copy(_charPos);

    this.cameraRig.update(
      safeDt,
      this.scrollProgress,
      _charPos,
      _panelTarget,
      this.focusStrength,
      this.isMobile,
    );

    // 3. Keep lights, footstep ripple ring & atmospheric uniforms synchronized
    if (this.keySpotLight) {
      this.keySpotLight.target.position.set(_charPos.x, 0.8, _charPos.z);
    }
    if (this.rimPointLight) {
      this.rimPointLight.position.set(_charPos.x * 0.65, 1.6, _charPos.z - 2.2);
    }
    if (this.rippleRingMesh) {
      this.rippleRingMesh.position.set(_charPos.x, 0.014, _charPos.z);
      this.rippleRingMesh.material.uniforms.uTime.value = elapsed;
    }
    if (this.beamPoolMesh) {
      this.beamPoolMesh.material.opacity = 0.09 * beamT;
    }
    if (this.lightBeamMesh) {
      this.lightBeamMesh.material.uniforms.uBeamIntro.value = beamT;
    }
    if (this.starsPoints) {
      (this.starsPoints.material as THREE.ShaderMaterial).uniforms.uTime.value = elapsed;
    }
    if (this.dustPoints) {
      const dustUniforms = (this.dustPoints.material as THREE.ShaderMaterial).uniforms;
      dustUniforms.uTime.value = elapsed;
      dustUniforms.uBeamIntro.value = beamT;
    }

    // 4. Drift billboard smoke (faded in & out at both y=0 and y=24 ends) & ground fog
    for (let i = 0; i < this.smokeSprites.length; i++) {
      const s = this.smokeSprites[i];
      s.mesh.quaternion.copy(this.cameraRig.camera.quaternion);
      s.mesh.rotateZ(s.rotSpeed * elapsed);

      let heightEndFade = 1.0;
      if (!s.isGroundFog) {
        s.mesh.position.y += s.speedY * safeDt;
        if (s.mesh.position.y > 24) {
          s.mesh.position.y = 0;
        }
        const y = s.mesh.position.y;
        const fadeIn = THREE.MathUtils.smoothstep(y, 0, 3.0);
        const fadeOut = 1.0 - THREE.MathUtils.smoothstep(y, 20.0, 24.0);
        heightEndFade = fadeIn * fadeOut;
      } else {
        s.mesh.position.x += s.speedX * safeDt;
        if (s.mesh.position.x > 22) s.mesh.position.x = -22;
        if (s.mesh.position.x < -22) s.mesh.position.x = 22;
      }

      const uniforms = s.mesh.material.uniforms;
      uniforms.uUvOffset.value.x += s.uvSpeedX * safeDt;
      uniforms.uUvOffset.value.y += s.uvSpeedY * safeDt;
      uniforms.uOpacity.value = s.baseOpacity * (s.isGroundFog ? 1.0 : beamT * heightEndFade);
    }

    // 5. Update water floor physics, character walk direction & planar reflection pass
    this.character.getForwardDirection(_charDir);
    if (this.waterFloorMesh) {
      const wUniforms = this.waterFloorMesh.material.uniforms;
      wUniforms.uTime.value = elapsed;
      wUniforms.uBeamIntro.value = beamT;
      wUniforms.uCharPos.value.set(_charPos.x, _charPos.z);
      wUniforms.uCharDir.value.set(_charDir.x, _charDir.z);
      wUniforms.uCharSpeed.value = this.smoothCharSpeed;
    }

    this.renderPlanarReflection();
    this.renderer.render(this.scene, this.cameraRig.camera);
  };

  dispose() {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);

    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('click', this.onClick);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);

    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestored);

    this.gallery.dispose();
    this.character.dispose();
    this.textureManager.dispose();

    this.reflectionRT.dispose();
    this.envRT?.dispose();

    this.skyMesh?.geometry.dispose();
    (this.skyMesh?.material as THREE.Material | undefined)?.dispose();

    this.starsPoints?.geometry.dispose();
    (this.starsPoints?.material as THREE.Material | undefined)?.dispose();

    this.waterFloorMesh?.geometry.dispose();
    this.waterFloorMesh?.material.dispose();

    this.beamPoolMesh?.geometry.dispose();
    this.beamPoolMesh?.material.dispose();

    this.rippleRingMesh?.geometry.dispose();
    this.rippleRingMesh?.material.dispose();

    this.lightBeamMesh?.geometry.dispose();
    this.lightBeamMesh?.material.dispose();

    if (this.smokeSprites.length > 0) {
      this.smokeSprites[0].mesh.geometry.dispose();
      for (const s of this.smokeSprites) {
        s.mesh.material.dispose();
      }
      this.smokeSprites = [];
    }

    this.dustPoints?.geometry.dispose();
    (this.dustPoints?.material as THREE.Material | undefined)?.dispose();

    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
