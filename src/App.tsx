import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import { Component, ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { AmbientAudio } from './audio/AmbientAudio';
import { AskAiFooterHandle, AskAiFooterSection } from './components/AskAiFooterSection';
import { BudgetAboutSection } from './components/BudgetAboutSection';
import { HudOverlay } from './components/HudOverlay';
import { ProjectOverlay } from './components/ProjectOverlay';
import { VanteAboutHandle, VanteAboutSection } from './components/VanteAboutSection';
import { WEBIFC_PROJECTS, WebifcProject } from './data/projects';
import { GalleryScene } from './scene/GalleryScene';
import { getCardImage, warnCardImageOnce } from './lib/cardImages';
import { IdleQueueController } from './lib/idleQueue';
import { finishLoader, registerLoaderHooks, setLoaderProgress } from './lib/loaderBridge';
import { createTier1BackgroundLoader, runTier0Preload } from './utils/assetPreloader';

gsap.registerPlugin(ScrollTrigger);

function computeFocusState(progress: number): { activeIndex: number; focusStrength: number } {
  const focusStrength =
    progress <= 0.48
      ? 0
      : progress >= 0.56
        ? 1
        : (progress - 0.48) / (0.56 - 0.48);

  if (progress < 0.51) {
    return { activeIndex: 0, focusStrength };
  }

  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < WEBIFC_PROJECTS.length; i++) {
    const dist = Math.abs(progress - WEBIFC_PROJECTS[i].scrollProgress);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return { activeIndex: bestIdx, focusStrength };
}

interface ErrorBoundaryState {
  hasError: boolean;
}

class AppErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen w-full flex-col items-center justify-center bg-black px-6 text-center text-[#f4f1ea]">
          <p className="font-editorial text-4xl italic">WEBIFC</p>
          <p className="mt-3 text-sm text-[#f4f1ea]/70">
            Reloading the showcase view...
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-5 cursor-pointer rounded-full border border-white/20 px-5 py-2 text-xs text-[#f4f1ea] hover:border-white/45"
          >
            Reload page
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const scrollTrackRef = useRef<HTMLElement | null>(null);
  const sceneRef = useRef<GalleryScene | null>(null);
  const lenisRef = useRef<Lenis | null>(null);
  const audioRef = useRef<AmbientAudio | null>(null);
  const vanteRef = useRef<VanteAboutHandle | null>(null);
  const askAiRef = useRef<AskAiFooterHandle | null>(null);
  const tier1QueueRef = useRef<IdleQueueController | null>(null);

  const [siteVisible, setSiteVisible] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);

  const [contextLost, setContextLost] = useState(false);
  const [scrollProgress, setScrollProgress] = useState(0);
  const [activeProjectIndex, setActiveProjectIndex] = useState(0);
  const [focusStrength, setFocusStrength] = useState(0);
  const [inAboutSection, setInAboutSection] = useState(false);
  const [aboutProgress, setAboutProgress] = useState(0);
  const [indexOverride, setIndexOverride] = useState<boolean | null>(null);
  const [soundOn, setSoundOn] = useState(false);
  const [modalProject, setModalProject] = useState<WebifcProject | null>(null);
  const [contextLostImgFailed, setContextLostImgFailed] = useState<Record<string, boolean>>({});
  const inHeroAudioZoneRef = useRef(true);
  const lastScrollProgressRef = useRef(0);
  const lastActiveIndexRef = useRef(0);
  const lastFocusStrengthRef = useRef(0);
  const lastInAboutRef = useRef(false);
  const lastAboutProgressRef = useRef(0);

  const syncAudioMode = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.setDesiredMode(inHeroAudioZoneRef.current ? 'hero' : 'calm');
  }, []);

  const scrollToProject = useCallback((idx: number) => {
    const project = WEBIFC_PROJECTS[idx];
    const track = scrollTrackRef.current;
    if (!project || !track) return;

    const trackTop = track.getBoundingClientRect().top + window.scrollY;
    const trackSpan = Math.max(1, track.offsetHeight - window.innerHeight);
    const targetY = trackTop + project.scrollProgress * trackSpan;

    if (lenisRef.current) {
      lenisRef.current.scrollTo(targetY, { duration: 1.35 });
    } else {
      window.scrollTo({ top: targetY, behavior: 'smooth' });
    }
  }, []);

  const jumpToSection = useCallback((sectionId: string) => {
    if (sectionId === '#top') {
      if (lenisRef.current) {
        lenisRef.current.scrollTo(0, { duration: 1.35 });
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      return;
    }

    if (sectionId === '#intake' || sectionId === '#intake-about') {
      const track = scrollTrackRef.current;
      const targetY = track ? track.offsetTop + track.offsetHeight : 0;
      if (lenisRef.current) {
        lenisRef.current.scrollTo(targetY, { duration: 1.25 });
      } else {
        window.scrollTo({ top: targetY, behavior: 'smooth' });
      }
      return;
    }

    const targetEl = document.querySelector(sectionId);
    if (!targetEl) return;

    const scrollOffset = sectionId === '#ask-ai' || sectionId === '#about' ? 0 : -76;
    if (lenisRef.current) {
      lenisRef.current.scrollTo(targetEl as HTMLElement, { offset: scrollOffset, duration: 1.25 });
    } else {
      targetEl.scrollIntoView({ behavior: 'smooth' });
    }
  }, []);

  useEffect(() => {
    const mount = canvasMountRef.current;
    const track = scrollTrackRef.current;
    if (!mount || !track) return;

    let cancelled = false;
    if ('scrollRestoration' in history) {
      history.scrollRestoration = 'manual';
    }
    window.scrollTo(0, 0);
    document.documentElement.classList.add('is-loading');
    document.documentElement.classList.remove('is-ready');

    audioRef.current = new AmbientAudio((playing) => {
      setSoundOn(playing);
    });

    const galleryScene = new GalleryScene(mount, {
      onLoaded: () => {},
      onSelectProject: (idx) => scrollToProject(idx),
      onOpenProject: (idx) => {
        const proj = WEBIFC_PROJECTS[idx];
        if (proj) setModalProject(proj);
      },
      onHoverProject: () => {},
      onContextLost: (lost) => setContextLost(lost),
    });
    sceneRef.current = galleryScene;

    // Smooth Lenis + GSAP ScrollTrigger synchronization (stopped until loader reveal)
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const lenis = new Lenis({
      lerp: prefersReducedMotion ? 1 : 0.075,
      wheelMultiplier: 0.88,
      smoothWheel: !prefersReducedMotion,
      syncTouch: true,
    });
    lenis.stop();
    lenisRef.current = lenis;

    const updateAboutSectionState = () => {
      const aboutEl = document.getElementById('intake-about');
      if (!aboutEl) return;
      const rect = aboutEl.getBoundingClientRect();
      const vh = window.innerHeight || 1;
      const inAbout = rect.top <= vh * 0.92;
      const rawProgress = (vh - rect.top) / Math.max(1, rect.height);
      const clampedProgress = Math.min(1, Math.max(0, rawProgress));

      if (inAbout !== lastInAboutRef.current) {
        lastInAboutRef.current = inAbout;
        setInAboutSection(inAbout);
      }
      if (
        Math.abs(clampedProgress - lastAboutProgressRef.current) >= 0.004 ||
        (clampedProgress === 0 && lastAboutProgressRef.current !== 0) ||
        (clampedProgress === 1 && lastAboutProgressRef.current !== 1)
      ) {
        lastAboutProgressRef.current = clampedProgress;
        setAboutProgress(clampedProgress);
      }
      galleryScene.setInViewport(rect.top > 1);

      inHeroAudioZoneRef.current = !inAbout;
      syncAudioMode();
    };

    lenis.on('scroll', () => {
      ScrollTrigger.update();
      updateAboutSectionState();
    });

    const tickLenis = (time: number) => {
      lenis.raf(time * 1000);
    };
    gsap.ticker.add(tickLenis);
    gsap.ticker.lagSmoothing(0);

    const trigger = ScrollTrigger.create({
      trigger: track,
      start: 'top top',
      end: 'bottom bottom',
      scrub: true,
      onUpdate: (self) => {
        const p = self.progress;
        const { activeIndex, focusStrength: strength } = computeFocusState(p);
        galleryScene.setScrollState(p, activeIndex, strength);

        if (
          Math.abs(p - lastScrollProgressRef.current) >= 0.004 ||
          (p === 0 && lastScrollProgressRef.current !== 0) ||
          (p === 1 && lastScrollProgressRef.current !== 1)
        ) {
          lastScrollProgressRef.current = p;
          setScrollProgress(p);
        }
        if (activeIndex !== lastActiveIndexRef.current) {
          lastActiveIndexRef.current = activeIndex;
          setActiveProjectIndex(activeIndex);
        }
        if (
          Math.abs(strength - lastFocusStrengthRef.current) >= 0.008 ||
          (strength === 0 && lastFocusStrengthRef.current !== 0) ||
          (strength === 1 && lastFocusStrengthRef.current !== 1)
        ) {
          lastFocusStrengthRef.current = strength;
          setFocusStrength(strength);
        }
      },
    });

    const indexLayerEl = document.querySelector<HTMLElement>('.hud-index-layer');
    let transitionTl: gsap.core.Timeline | null = null;

    if (indexLayerEl || mount) {
      transitionTl = gsap.timeline({
        scrollTrigger: {
          trigger: track,
          start: 'bottom bottom',
          end: 'bottom top',
          scrub: true,
          invalidateOnRefresh: true,
          onUpdate: (self) => {
            if (indexLayerEl) {
              indexLayerEl.style.visibility = self.progress >= 0.48 ? 'hidden' : 'visible';
            }
          },
        },
      });

      if (indexLayerEl) {
        transitionTl.to(
          indexLayerEl,
          {
            opacity: 0,
            y: prefersReducedMotion ? 0 : -36,
            duration: 0.42,
            ease: 'power2.out',
            force3D: true,
          },
          0,
        );
      }

      if (mount) {
        transitionTl.to(
          mount,
          {
            opacity: 0.18,
            y: prefersReducedMotion ? 0 : -32,
            duration: 0.9,
            ease: 'none',
            force3D: true,
          },
          0,
        );
      }
    }

    updateAboutSectionState();
    window.addEventListener('resize', updateAboutSectionState);

    const removeUnlockListeners = () => {
      window.removeEventListener('pointerdown', onFirstUserGesture);
      window.removeEventListener('click', onFirstUserGesture);
      window.removeEventListener('keydown', onFirstUserGesture);
      window.removeEventListener('touchend', onFirstUserGesture);
    };

    const onFirstUserGesture = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest('[data-sound-toggle="true"]')) {
        return;
      }
      if (audioRef.current) {
        audioRef.current.handleUserInteraction();
        syncAudioMode();
        if (audioRef.current.isUnlocked()) {
          removeUnlockListeners();
        }
      }
    };
    window.addEventListener('pointerdown', onFirstUserGesture, { passive: true });
    window.addEventListener('click', onFirstUserGesture, { passive: true });
    window.addEventListener('keydown', onFirstUserGesture, { passive: true });
    window.addEventListener('touchend', onFirstUserGesture, { passive: true });

    // Tier 1 idle queue loads background gallery cards, below-the-fold fonts, images & videos sequentially after reveal
    const tier1Queue = createTier1BackgroundLoader({
      loadAmbientGallery: () => galleryScene.loadBackgroundGallery(),
      loadVanteCard: (index) =>
        vanteRef.current ? vanteRef.current.loadCardVideo(index) : Promise.resolve(),
      warmupFooterVideo: () =>
        askAiRef.current ? askAiRef.current.warmupVideo() : Promise.resolve(),
    });
    tier1QueueRef.current = tier1Queue;

    // Hook into index.html vanilla #loader reveal phases
    registerLoaderHooks({
      onBeforeFade: () => {
        if (cancelled) return;
        window.scrollTo(0, 0);
        lenis.start();
        lenis.resize();
        ScrollTrigger.refresh();
        setSiteVisible(true);
        void galleryScene.loadBackgroundGallery();
      },
      onAfterFade: () => {
        if (cancelled) return;
        setIsLoaded(true);
        galleryScene.startReveal();
        askAiRef.current?.startAfterReveal();
        tier1Queue.start();
      },
    });

    void runTier0Preload({
      onProgress: (pct) => {
        if (!cancelled) {
          setLoaderProgress(pct);
        }
      },
      initHero3D: (onStepProgress) => galleryScene.init(onStepProgress),
    }).then(async () => {
      if (cancelled) return;
      await finishLoader();
    });

    return () => {
      cancelled = true;
      tier1Queue.dispose();
      tier1QueueRef.current = null;
      document.documentElement.classList.remove('is-loading');
      removeUnlockListeners();
      window.removeEventListener('resize', updateAboutSectionState);
      transitionTl?.scrollTrigger?.kill();
      transitionTl?.kill();
      trigger.kill();
      gsap.ticker.remove(tickLenis);
      lenis.destroy();
      lenisRef.current = null;
      galleryScene.dispose();
      sceneRef.current = null;
      audioRef.current?.dispose();
      audioRef.current = null;
    };
  }, [scrollToProject, syncAudioMode]);

  // Pause Lenis background scroll while fullscreen Step Inside modal is open
  useEffect(() => {
    const lenis = lenisRef.current;
    if (!lenis) return;
    if (modalProject) {
      lenis.stop();
    } else if (siteVisible) {
      lenis.start();
    }
  }, [modalProject, siteVisible]);

  const isDesktop = typeof window !== 'undefined' ? window.innerWidth >= 768 : true;
  const indexOpen =
    indexOverride !== null ? indexOverride : isDesktop && focusStrength > 0.65;

  const handleToggleIndex = () => {
    setIndexOverride((prev) => (prev !== null ? !prev : !indexOpen));
  };

  const handleToggleSound = () => {
    if (!audioRef.current) return;
    syncAudioMode();
    const active = audioRef.current.toggle();
    setSoundOn(active);
  };

  const handleStepInside = (project: WebifcProject) => {
    setModalProject(project);
  };

  const handleOverlayNavigate = (project: WebifcProject) => {
    setModalProject(project);
    const idx = WEBIFC_PROJECTS.findIndex((p) => p.id === project.id);
    if (idx !== -1) {
      scrollToProject(idx);
    }
  };

  return (
    <div
      id="top"
      className="relative bg-black text-[#f4f1ea]"
      style={{
        visibility: siteVisible ? 'visible' : 'hidden',
        opacity: siteVisible ? 1 : 0,
      }}
    >
      {/* Dedicated fixed WebGL viewport container */}
      <div
        ref={canvasMountRef}
        className="fixed inset-0 z-10 h-screen w-screen overflow-hidden"
        style={{ willChange: 'transform, opacity' }}
        aria-hidden="true"
      />

      {/* Graceful WebGL fallback if GPU context is lost or unavailable */}
      {contextLost && (
        <div className="relative z-40 overflow-y-auto bg-black px-6 py-12">
          <div className="mx-auto max-w-5xl">
            <h1 className="font-editorial text-4xl italic text-[#f4f1ea]">WEBIFC</h1>
            <p className="mt-2 text-sm text-[#f4f1ea]/70">
              Selected interactive engineering works.
            </p>
            <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-2">
              {WEBIFC_PROJECTS.map((project) => {
                const activeSrc = getCardImage(project.slotIndex, project.categoryId);
                const showImg = Boolean(activeSrc) && !contextLostImgFailed[project.id];
                return (
                  <button
                    key={project.id}
                    type="button"
                    onClick={() => setModalProject(project)}
                    className="group border border-white/15 bg-[#0e0e10] text-left transition-colors hover:border-white/35"
                  >
                    {showImg ? (
                      <img
                        src={activeSrc}
                        alt={project.title}
                        decoding="async"
                        onError={() => {
                          warnCardImageOnce('Context-lost card image failed to load:', activeSrc);
                          setContextLostImgFailed((prev) => ({ ...prev, [project.id]: true }));
                        }}
                        className="aspect-video w-full object-cover"
                      />
                    ) : (
                      <div
                        className="flex aspect-video w-full items-center justify-center p-6 text-center"
                        style={{ backgroundColor: project.fallbackColor }}
                      >
                        <span className="font-editorial text-2xl text-[#f4f1ea]">
                          {project.title}
                        </span>
                      </div>
                    )}
                    <div className="p-5">
                      <p className="tabular-nums text-xs text-[#f4f1ea]/60">
                        {project.indexLabel} · {project.category}
                      </p>
                      <p className="font-editorial mt-1 text-2xl text-[#f4f1ea]">
                        {project.title}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
            </div>
          </div>
        )}

        {/* Unified Editorial DOM HUD across Hero Gallery & About/Intake */}
        <HudOverlay
          scrollProgress={scrollProgress}
          activeProjectIndex={activeProjectIndex}
          focusStrength={focusStrength}
          inAboutSection={inAboutSection}
          indexOpen={indexOpen}
          soundOn={soundOn}
          isLoaded={isLoaded}
          onToggleIndex={handleToggleIndex}
          onToggleSound={handleToggleSound}
          onSelectProject={scrollToProject}
          onStepInside={handleStepInside}
          onJumpToSection={jumpToSection}
        />

        {/* Fullscreen Step Inside Overlay */}
        <ProjectOverlay
          project={modalProject}
          onClose={() => setModalProject(null)}
          onNavigate={handleOverlayNavigate}
        />

        {/* Hero Section: Scrollable timeline track driving 13-website 3D curved gallery */}
        <section
          id="gallery-hero"
          ref={scrollTrackRef}
          className="relative z-0 h-[1050vh] w-full"
          aria-label="Gallery scroll timeline"
        />

        {/* Budget-First Lead Intake Section */}
        <BudgetAboutSection
          sectionScrollProgress={aboutProgress}
          onScrollToGallery={() => jumpToSection('#top')}
        />

      {/* Vante 3D Ribbon About Section */}
      <VanteAboutSection
        ref={vanteRef}
        onJumpToSection={jumpToSection}
        onNearViewport={() => tier1QueueRef.current?.prioritize('vante-')}
      />

      {/* Continuous Looping-Video Ask AI Hero & Website Footer */}
      <AskAiFooterSection
        ref={askAiRef}
        onJumpToSection={jumpToSection}
        onNearViewport={() => tier1QueueRef.current?.prioritize('askai-')}
      />
    </div>
  );
}

export function WrappedApp() {
  return (
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  );
}
