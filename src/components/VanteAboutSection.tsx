import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { R2_BASE, VANTE_WORKS } from '../utils/assetPreloader';

export interface VanteAboutHandle {
  loadCardVideo: (index: number) => Promise<void>;
}

interface VanteAboutSectionProps {
  onJumpToSection: (sectionId: string) => void;
  onNearViewport?: () => void;
}

interface GridRect {
  x: number;
  y: number;
  w: number;
  h: number;
  vw: number;
  vh: number;
  c: number;
  r: number;
}

interface RibbonCard {
  i: number;
  title: string;
  rawUrl: string;
  v: HTMLVideoElement;
  tex: THREE.VideoTexture;
  geo: THREE.PlaneGeometry;
  mat: THREE.ShaderMaterial;
  mesh: THREE.Mesh;
  rect: GridRect | null;
  playPending: boolean;
  loadPromise: Promise<void> | null;
}

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (t: number) => t * t * (3 - 2 * t);
const out = (t: number) => 1 - (1 - t) ** 3;
const span = (p: number, a: number, b: number) => clamp((p - a) / (b - a));

export const VanteAboutSection = forwardRef<VanteAboutHandle, VanteAboutSectionProps>(
  function VanteAboutSection({ onJumpToSection, onNearViewport }, ref) {
    const trackRef = useRef<HTMLDivElement | null>(null);
    const stageRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const l1Ref = useRef<HTMLDivElement | null>(null);
    const l2Ref = useRef<HTMLDivElement | null>(null);
    const capRef = useRef<HTMLDivElement | null>(null);
    const glowRef = useRef<HTMLDivElement | null>(null);
    const crossRef = useRef<HTMLDivElement | null>(null);
    const ruleRef = useRef<HTMLDivElement | null>(null);
    const nameRef = useRef<HTMLDivElement | null>(null);
    const loadCardFnRef = useRef<((index: number) => Promise<void>) | null>(null);
    const onNearViewportRef = useRef(onNearViewport);
    onNearViewportRef.current = onNearViewport;
    const [entered, setEntered] = useState(false);

    useImperativeHandle(
      ref,
      () => ({
        loadCardVideo: async (index: number) => {
          if (loadCardFnRef.current) {
            await loadCardFnRef.current(index);
          }
        },
      }),
      [],
    );

    useEffect(() => {
      const sec = trackRef.current;
      const stageEl = stageRef.current;
      const canvas = canvasRef.current;
      if (!sec || !stageEl || !canvas) return;

      const mqReduced = window.matchMedia('(prefers-reduced-motion: reduce)');
      let reducedMotion = mqReduced.matches;
      let disposed = false;

      let renderer: THREE.WebGLRenderer | null = null;
      try {
        renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
        renderer.setClearColor(0, 0);
        renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
      } catch {
        renderer = null;
      }

      const scene = new THREE.Scene();
      const FOV = 35;
      const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 100);

      // Build ribbon rail table of 1201 points & tangents
      let PATH_L = 1;
      const SAMPLES = 1200;
      const pathP: THREE.Vector3[] = [];
      const pathT: THREE.Vector3[] = [];
      const PH0 = -1.5;
      const PH1 = Math.PI * 2 + 1.35;

      function buildPath() {
        const pts: THREE.Vector3[] = [];
        for (let i = 0; i <= 160; i++) {
          const t = i / 160;
          const ph = mix(PH0, PH1, t);
          const cs = Math.cos(ph);
          const u = 2 * t - 1;
          const depth = cs > 0 ? 7.6 + 16.4 * cs ** 0.9 : 7.6 + 2.2 * cs;
          const edge = 0.84 + 0.5 * span(0.14 - t, 0, 0.14) + 0.8 * span(t, 0.84, 1);
          pts.push(
            new THREE.Vector3(
              edge * Math.sin(ph) * depth * 0.561,
              0.5 * Math.sign(u) * Math.abs(u) ** 1.4 * depth * 0.63,
              -depth,
            ),
          );
        }
        const path = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
        path.arcLengthDivisions = 1500;
        PATH_L = path.getLength();
        pathP.length = 0;
        pathT.length = 0;
        for (let i = 0; i <= SAMPLES; i++) {
          const u = i / SAMPLES;
          pathP.push(path.getPointAt(u));
          pathT.push(path.getTangentAt(u));
        }
      }

      const at = (s: number, outPos: THREE.Vector3, outTan: THREE.Vector3) => {
        const f = clamp(s / PATH_L) * SAMPLES;
        const i = Math.min(SAMPLES - 1, Math.floor(f));
        const k = f - i;
        outPos.lerpVectors(pathP[i], pathP[i + 1], k);
        outTan.lerpVectors(pathT[i], pathT[i + 1], k).normalize();
      };

      const CARD_W = 2.1;
      const CARD_H = 1.32;
      const GAP = 0.03;
      const STEP = CARD_W + GAP;
      const NX = 28;
      const NY = 3;

      const vs =
        'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}';
      const fs = `uniform sampler2D map;uniform vec2 cover;uniform float aspect,ready,radius;varying vec2 vUv;
void main(){
  vec2 q=(abs(vUv-.5)-.5)*vec2(aspect,1.)+radius;
  float d=length(max(q,0.))+min(max(q.x,q.y),0.)-radius;
  float px=fwidth(d),a=1.-smoothstep(-px,px,d);
  if(a<.01)discard;
  vec2 uv=vUv;if(!gl_FrontFacing)uv.x=1.-uv.x;
  vec3 c=mix(vec3(.075),texture2D(map,(uv-.5)*cover+.5).rgb,ready);
  float edge=smoothstep(-.012-px,-.012,d);
  gl_FragColor=vec4(mix(c,vec3(1.),edge*.1),a);
}`;

      let shaderCompiled = false;
      const cards: RibbonCard[] = VANTE_WORKS.map(([title, path], i) => {
        const rawUrl = R2_BASE + path;
        const v = document.createElement('video');
        Object.assign(v, {
          crossOrigin: 'anonymous',
          muted: true,
          defaultMuted: true,
          loop: true,
          playsInline: true,
          preload: 'none',
        });
        v.setAttribute('playsinline', '');

        const tex = new THREE.VideoTexture(v);
        tex.colorSpace = THREE.NoColorSpace;
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = false;

        const geo = new THREE.PlaneGeometry(1, 1, NX, NY);
        const mat = new THREE.ShaderMaterial({
          vertexShader: vs,
          fragmentShader: fs,
          transparent: true,
          side: THREE.DoubleSide,
          uniforms: {
            map: { value: tex },
            cover: { value: new THREE.Vector2(1, 1) },
            aspect: { value: CARD_W / CARD_H },
            ready: { value: 0 },
            radius: { value: 0.018 },
          },
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.frustumCulled = false;
        mesh.visible = false;
        scene.add(mesh);

        const card: RibbonCard = {
          i,
          title,
          rawUrl,
          v,
          tex,
          geo,
          mat,
          mesh,
          rect: null,
          playPending: false,
          loadPromise: null,
        };
        v.addEventListener('loadeddata', () => {
          if (!v.videoWidth || !v.videoHeight) return;
          const va = v.videoWidth / v.videoHeight;
          const ca = CARD_W / CARD_H;
          mat.uniforms.cover.value.set(va > ca ? ca / va : 1, va > ca ? 1 : va / ca);
          mat.uniforms.ready.value = 1;
          tex.needsUpdate = true;
          if (renderer && !disposed) {
            if (typeof renderer.initTexture === 'function') {
              renderer.initTexture(tex);
            }
            if (!shaderCompiled) {
              shaderCompiled = true;
              const prevVis = mesh.visible;
              mesh.visible = true;
              renderer.compile(scene, camera);
              mesh.visible = prevVis;
            }
          }
        });
        v.addEventListener('error', () => {
          console.warn('Vante ribbon video failed:', rawUrl);
          mat.uniforms.ready.value = 0;
          card.playPending = false;
        });
        return card;
      });

      const GZ = 8;
      let W = 1;
      let H = 1;
      let asp = 1;
      let cols = 3;
      let rows = 2;
      let tanH = 0.3153;

      let target = 0;
      let p = 0;

      const readScroll = () => {
        const r = sec.getBoundingClientRect();
        const spanPx = Math.max(1, sec.offsetHeight - window.innerHeight);
        target = clamp(-r.top / spanPx);
      };

      const resize = () => {
        W = stageEl.clientWidth || window.innerWidth;
        H = stageEl.clientHeight || window.innerHeight;
        asp = W / Math.max(1, H);
        if (renderer) {
          renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
          renderer.setSize(W, H, false);
        }
        camera.aspect = asp;
        camera.fov = asp < 16 / 9 ? (Math.atan(0.561 / asp) * 360) / Math.PI : FOV;
        camera.updateProjectionMatrix();
        tanH = Math.tan((camera.fov * Math.PI) / 360);
        cols = asp < 0.9 ? 2 : 3;
        rows = asp < 0.9 ? 3 : 2;
        readScroll();
      };

      buildPath();
      resize();
      readScroll();

      const grid = (i: number): GridRect => {
        const vh = 2 * GZ * tanH;
        const vw = vh * asp;
        const gw = vw * (cols === 3 ? 0.74 : 0.88);
        const gap = gw * 0.017;
        const cw = (gw - gap * (cols - 1)) / cols;
        const ch = cw / (CARD_W / CARD_H);
        const gh = ch * rows + gap * 1.6 * (rows - 1);
        const c = i % cols;
        const r = Math.floor(i / cols);
        return {
          x: -gw / 2 + cw / 2 + c * (cw + gap),
          y: gh / 2 - ch / 2 - r * (ch + gap * 1.6),
          w: cw,
          h: ch,
          vw,
          vh,
          c,
          r,
        };
      };

      const op = new THREE.Vector3();
      const ot = new THREE.Vector3();
      const up = new THREE.Vector3();
      const Y = new THREE.Vector3(0, 1, 0);
      const vp = new THREE.Vector3();

      const poseRibbon = (c: RibbonCard, head: number) => {
        const pos = c.geo.attributes.position as THREE.BufferAttribute;
        const centre = head - c.i * STEP;
        for (let iy = 0; iy <= NY; iy++) {
          for (let ix = 0; ix <= NX; ix++) {
            const k = iy * (NX + 1) + ix;
            const lu = ix / NX - 0.5;
            const lv = 0.5 - iy / NY;
            at(centre + lu * CARD_W, op, ot);
            up.copy(Y).addScaledVector(ot, -Y.dot(ot)).normalize();
            vp.copy(op).addScaledVector(up, lv * CARD_H);
            pos.setXYZ(k, vp.x, vp.y, vp.z);
          }
        }
        pos.needsUpdate = true;
      };

      const poseGrid = (c: RibbonCard, q: number) => {
        const g = grid(c.i);
        const pos = c.geo.attributes.position as THREE.BufferAttribute;
        const dx = (g.c - (cols - 1) / 2) * 1.2;
        const dy = g.r < rows / 2 ? 1 : -1;
        const ox = dx * g.vw * 0.62 * (1 - q);
        const oy = dy * g.vh * (g.c === 1 ? 0.95 : 0.34) * (1 - q);
        const tilt = (1 - q) * 0.22 * (g.c - 1 || 0.5) * dy;
        const cs = Math.cos(tilt);
        const sn = Math.sin(tilt);
        for (let iy = 0; iy <= NY; iy++) {
          for (let ix = 0; ix <= NX; ix++) {
            const k = iy * (NX + 1) + ix;
            const x = (ix / NX - 0.5) * g.w;
            const y = (0.5 - iy / NY) * g.h;
            pos.setXYZ(
              k,
              g.x + ox + x * cs - y * sn,
              g.y + oy + x * sn + y * cs,
              -GZ - (1 - q) * 0.6 * Math.sin((ix / NX) * Math.PI),
            );
          }
        }
        pos.needsUpdate = true;
        c.rect = g;
      };

      const RIB_A = 0.12;
      const RIB_B = 0.72;

      const renderFrame = (renderWebGL: boolean) => {
        const pp = p;
        const rise = 1 - out(span(pp, 0, 0.12));
        const run = mix(-50, 76, span(pp, 0, 0.58));
        const introBlur = (1 - out(span(pp, 0, 0.1))) * 6;

        if (l1Ref.current) {
          l1Ref.current.style.transform = `translate3d(${run}vw,${rise * 34}vh,0)`;
          l1Ref.current.style.filter = `blur(${introBlur.toFixed(2)}px)`;
        }
        if (l2Ref.current) {
          l2Ref.current.style.transform = `translate3d(${-run}vw,${rise * 34}vh,0)`;
          l2Ref.current.style.filter = `blur(${introBlur.toFixed(2)}px)`;
        }

        const capA = 1 - span(pp, 0.52, 0.57);
        if (capRef.current) {
          capRef.current.style.opacity = String(capA);
          capRef.current.style.transform = `translate(-50%,calc(-50% + ${rise * 34}vh))`;
        }

        const intro = 1 - span(pp, 0, 0.05);
        if (crossRef.current) crossRef.current.style.opacity = String(intro);
        if (glowRef.current) glowRef.current.style.opacity = String(intro);

        if (ruleRef.current) {
          ruleRef.current.style.transform = `scaleX(${ease(span(pp, 0.78, 0.97))})`;
          ruleRef.current.style.top = '50%';
        }

        const pr = span(pp, RIB_A, RIB_B);
        const head = mix(0, PATH_L + cards.length * STEP, pr);
        for (const c of cards) {
          const s = head - c.i * STEP;
          const end = PATH_L - CARD_W;
          if (s < end) {
            c.mesh.visible = s > CARD_W;
            c.rect = null;
            if (c.mesh.visible) poseRibbon(c, head);
          } else if (c.i < cols * rows) {
            const st = mix(RIB_A, RIB_B, (end + c.i * STEP) / (PATH_L + cards.length * STEP));
            const q = out(span(pp, st, st + 0.13));
            c.mesh.visible = q > 0.001;
            if (c.mesh.visible) poseGrid(c, q);
          } else {
            c.mesh.visible = false;
            c.rect = null;
          }
        }

        if (renderWebGL && renderer) {
          renderer.render(scene, camera);
        }
      };

      const pauseAllVideos = () => {
        for (const c of cards) {
          c.playPending = false;
          if (!c.v.paused) c.v.pause();
        }
      };

      let onScreen = false;

      // Progressive per-card loader: normal src + single-frame decode + GPU upload (runs in Tier 1 idle queue or on scroll visibility)
      loadCardFnRef.current = (index: number) => {
        const c = cards[index];
        if (!c || disposed) return Promise.resolve();
        if (c.loadPromise) return c.loadPromise;

        c.loadPromise = new Promise<void>((resolve) => {
          let doneCalled = false;
          const finish = () => {
            if (doneCalled) return;
            doneCalled = true;
            window.clearTimeout(timer);
            c.v.removeEventListener('loadeddata', onReady);
            c.v.removeEventListener('canplay', onReady);
            c.v.removeEventListener('error', onError);
            resolve();
          };

          const onReady = async () => {
            if (disposed) {
              finish();
              return;
            }
            if (c.v.readyState >= 2 && !reducedMotion) {
              try {
                c.playPending = true;
                await c.v.play();
                if (!c.mesh.visible || !onScreen || document.hidden) {
                  c.v.pause();
                  c.v.currentTime = 0.05;
                }
              } catch {
                // ignore autoplay restrictions during mute warm-up
              } finally {
                c.playPending = false;
              }
            }
            finish();
          };

          const onError = () => finish();
          const timer = window.setTimeout(finish, 5000);
          c.v.addEventListener('loadeddata', onReady, { once: true });
          c.v.addEventListener('canplay', onReady, { once: true });
          c.v.addEventListener('error', onError, { once: true });
          c.v.preload = 'auto';
          c.v.src = c.rawUrl;
          c.v.load();
        });

        return c.loadPromise;
      };

      const onPointerMove = (e: PointerEvent) => {
        const nameEl = nameRef.current;
        if (!nameEl) return;
        const stageRect = stageEl.getBoundingClientRect();
        const relX = e.clientX - stageRect.left;
        const relY = e.clientY - stageRect.top;

        let hit: RibbonCard | null = null;
        if (p > 0.86) {
          const nx = relX / Math.max(1, W) - 0.5;
          const ny = 0.5 - relY / Math.max(1, H);
          for (const c of cards) {
            const g = c.rect;
            if (!g) continue;
            const x = nx * g.vw;
            const y = ny * g.vh;
            if (Math.abs(x - g.x) < g.w / 2 && Math.abs(y - g.y) < g.h / 2) {
              hit = c;
            }
          }
        }

        nameEl.style.opacity = hit ? '1' : '0';
        if (hit) {
          nameEl.textContent = hit.title;
          nameEl.style.transform = `translate(${relX + 14}px,${relY + 16}px)`;
        }
      };

      const onPointerLeave = () => {
        if (nameRef.current) nameRef.current.style.opacity = '0';
      };

      let rafId = 0;
      let lastRafTime = performance.now();

      const loop = (now: number) => {
        if (disposed || !onScreen || document.hidden) {
          rafId = 0;
          return;
        }
        const safeDt = Math.min(0.05, Math.max(0.001, (now - lastRafTime) / 1000));
        lastRafTime = now;

        if (reducedMotion) {
          p = target;
        } else {
          p = THREE.MathUtils.damp(p, target, 10.5, safeDt);
          if (Math.abs(target - p) < 0.00005) p = target;
        }

        for (const c of cards) {
          if (reducedMotion) {
            if (!c.v.paused) c.v.pause();
            c.playPending = false;
          } else if (c.mesh.visible) {
            if (!c.loadPromise && loadCardFnRef.current) {
              void loadCardFnRef.current(c.i);
            } else if (c.v.readyState >= 2 && c.v.paused && !c.playPending) {
              c.playPending = true;
              c.v
                .play()
                .catch(() => {})
                .finally(() => {
                  c.playPending = false;
                });
            }
          } else if (!c.mesh.visible && !c.v.paused) {
            c.playPending = false;
            c.v.pause();
          }
        }

        renderFrame(true);
        rafId = window.requestAnimationFrame(loop);
      };

      const startLoop = () => {
        if (disposed || rafId !== 0 || !onScreen || document.hidden) return;
        lastRafTime = performance.now();
        rafId = window.requestAnimationFrame(loop);
      };

      const stopLoop = () => {
        if (rafId !== 0) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      };

      // Boost Tier 1 priority when visitor scrolls within 150% viewport of #about
      const nearObserver = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            onNearViewportRef.current?.();
          }
        },
        { rootMargin: '150% 0px' },
      );
      nearObserver.observe(sec);

      // Keep render loop paused until IntersectionObserver sees #about
      const io = new IntersectionObserver(
        (entries) => {
          const isReady = document.documentElement.classList.contains('is-ready');
          onScreen = entries.some((entry) => entry.isIntersecting);
          if (onScreen && isReady) {
            setEntered(true);
            startLoop();
          } else if (onScreen) {
            startLoop();
          } else {
            stopLoop();
            pauseAllVideos();
          }
        },
        { threshold: 0 },
      );
      io.observe(sec);

      const onVisibilityChange = () => {
        if (document.hidden) {
          stopLoop();
          pauseAllVideos();
        } else if (onScreen) {
          startLoop();
        }
      };
      document.addEventListener('visibilitychange', onVisibilityChange);

      const onReducedMotionChange = (e: MediaQueryListEvent) => {
        reducedMotion = e.matches;
        if (reducedMotion) pauseAllVideos();
      };
      mqReduced.addEventListener('change', onReducedMotionChange);
      window.addEventListener('scroll', readScroll, { passive: true });
      window.addEventListener('resize', resize);
      stageEl.addEventListener('pointermove', onPointerMove);
      stageEl.addEventListener('pointerleave', onPointerLeave);

      return () => {
        disposed = true;
        loadCardFnRef.current = null;
        stopLoop();
        nearObserver.disconnect();
        io.disconnect();
        document.removeEventListener('visibilitychange', onVisibilityChange);
        mqReduced.removeEventListener('change', onReducedMotionChange);
        window.removeEventListener('scroll', readScroll);
        window.removeEventListener('resize', resize);
        stageEl.removeEventListener('pointermove', onPointerMove);
        stageEl.removeEventListener('pointerleave', onPointerLeave);

        for (const c of cards) {
          c.v.pause();
          c.v.removeAttribute('src');
          c.v.load();
          c.tex.dispose();
          c.geo.dispose();
          c.mat.dispose();
        }
        renderer?.dispose();
      };
    }, []);

    return (
      <section id="about" aria-label="About Web IFC" className={entered ? 'is-entered' : ''}>
        <div id="ab-track" ref={trackRef}>
          <div className="stage" id="ab-stage" ref={stageRef}>
            <h2 aria-label="Starting small">
              <div className="hl" id="ab-l1" ref={l1Ref} aria-hidden="true">
                <span>STARTING</span>
              </div>
              <div className="hl" id="ab-l2" ref={l2Ref} aria-hidden="true">
                <span>SMALL</span>
              </div>
            </h2>
            <div id="ab-cap" ref={capRef}>
              Starting small, building fresh ideas into working tools.
            </div>
            <div id="ab-glow" ref={glowRef} />
            <div id="ab-cross" ref={crossRef}>
              <i>+</i>
            </div>
            <div id="ab-rule" ref={ruleRef} />
            <canvas id="ab-gl" ref={canvasRef} />
            <footer className="bot">
              <p>
                Web IFC turns fresh ideas into websites, apps, and tools—even on a tight budget, step by step.
              </p>
              <div className="mid">
                IDEAS<s>/</s>WEBSITES<s>/</s>APPS<s>/</s>TOOLS
              </div>
              <div className="r">
                <a
                  href="#ask-ai"
                  onClick={(e) => {
                    e.preventDefault();
                    onJumpToSection('#ask-ai');
                  }}
                >
                  ASK AI
                </a>
              </div>
            </footer>
            <div id="ab-name" ref={nameRef} />
          </div>
        </div>
      </section>
    );
  },
);
