import { ArrowUp } from 'lucide-react';
import {
  FormEvent,
  forwardRef,
  KeyboardEvent,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { SITE_CONFIG } from '../config/siteConfig';
import { useSpeech } from '../hooks/useSpeech';
import { ASK_AI_VIDEO_URL } from '../utils/assetPreloader';

const CHAT_URL = import.meta.env.VITE_CHAT_URL ?? '/api/chat.php';

const FOOTER_VIDEO = {
  RATE: 0.75,
  FADE_MS: 600,
  ROOT_MARGIN: '150% 0px',
  MIN_FRAMES: 3,
} as const;

const ERROR_COPY = {
  busy: 'I am a bit busy right now. Please try again in a few seconds, or submit the enquiry form on this page and our team will contact you.',
  limit:
    'You have sent many messages in a short time. Please wait a little, or submit the enquiry form on this page.',
  other:
    'Something went wrong. Please try again, or submit the enquiry form on this page.',
} as const;

interface ChatMessage {
  id: number;
  role: 'user' | 'ai';
  text: string;
  typing?: boolean;
}

export interface AskAiFooterHandle {
  warmupVideo: () => Promise<void>;
  startAfterReveal: () => void;
}

interface AskAiFooterSectionProps {
  onJumpToSection: (sectionId: string) => void;
  onNearViewport?: () => void;
}

function waitForMinFrames(
  video: HTMLVideoElement,
  minFrames: number,
  fallbackWaitMs: number,
  onDone: () => void,
): () => void {
  let cancelled = false;
  let frameHandle: number | null = null;
  let fallbackTimer: number | null = null;

  const cleanup = () => {
    cancelled = true;
    video.removeEventListener('playing', onPlaying);
    video.removeEventListener('timeupdate', onTimeUpdate);
    if (frameHandle !== null && typeof video.cancelVideoFrameCallback === 'function') {
      video.cancelVideoFrameCallback(frameHandle);
      frameHandle = null;
    }
    if (fallbackTimer !== null) {
      window.clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
  };

  const complete = () => {
    if (cancelled) return;
    cleanup();
    onDone();
  };

  let frames = 0;
  const stepFrame = () => {
    if (cancelled) return;
    frames += 1;
    if (frames >= minFrames) {
      complete();
      return;
    }
    if (typeof video.requestVideoFrameCallback === 'function') {
      frameHandle = video.requestVideoFrameCallback(stepFrame);
    }
  };

  const onTimeUpdate = () => {
    if (cancelled) return;
    if (video.currentTime > 0.2) {
      complete();
    }
  };

  const beginCounting = () => {
    if (cancelled) return;
    if (typeof video.requestVideoFrameCallback === 'function') {
      frameHandle = video.requestVideoFrameCallback(stepFrame);
    } else if (fallbackWaitMs > 0) {
      fallbackTimer = window.setTimeout(complete, fallbackWaitMs);
    } else {
      video.addEventListener('timeupdate', onTimeUpdate);
      fallbackTimer = window.setTimeout(complete, 1800);
    }
  };

  const onPlaying = () => {
    beginCounting();
  };

  if (!video.paused && video.readyState >= 2) {
    beginCounting();
  } else {
    video.addEventListener('playing', onPlaying, { once: true });
  }

  return cleanup;
}

export const AskAiFooterSection = forwardRef<AskAiFooterHandle, AskAiFooterSectionProps>(
  function AskAiFooterSection({ onJumpToSection, onNearViewport }, ref) {
    const sectionRef = useRef<HTMLElement | null>(null);
    const chatContainerRef = useRef<HTMLDivElement | null>(null);
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const answerRef = useRef<HTMLDivElement | null>(null);
    const contentRef = useRef<HTMLDivElement | null>(null);
    const thumbRef = useRef<HTMLDivElement | null>(null);
    const inputRef = useRef<HTMLTextAreaElement | null>(null);
    const composerRef = useRef<HTMLFormElement | null>(null);

    const msgIdRef = useRef(0);
    const prevMsgCountRef = useRef(0);
    const prevLastAiTextRef = useRef('');
    const nearBottomRef = useRef(true);
    const forceScrollRef = useRef(false);
    const programmaticScrollUntilRef = useRef(0);
    const gestureOwnerRef = useRef<'chat' | 'page' | null>(null);
    const lastWheelTimeRef = useRef(0);
    const wheelResetTimerRef = useRef<number | null>(null);
    const wheelBouncedRef = useRef(false);
    const touchStartYRef = useRef(0);
    const touchLastYRef = useRef(0);
    const touchStartScrollTopRef = useRef(0);
    const touchMovedChatRef = useRef(false);
    const touchBouncedRef = useRef(false);
    const thumbRafRef = useRef<number | null>(null);
    const thumbHideTimerRef = useRef<number | null>(null);
    const bounceTimerRef = useRef<number | null>(null);
    const bounceRafRef = useRef<number | null>(null);
    const edgeFlashTimerRef = useRef<number | null>(null);
    const historyRef = useRef<Array<{ role: 'user' | 'assistant'; content: string }>>([]);
    const revealedRef = useRef(false);
    const srcAssignedRef = useRef(false);
    const warmedUpRef = useRef(false);
    const nearViewportRef = useRef(false);
    const videoRevealedRef = useRef(false);
    const mountedRef = useRef(true);
    const abortRef = useRef<AbortController | null>(null);
    const typewriterTimerRef = useRef<number | null>(null);
    const slowWaitTimerRef = useRef<number | null>(null);
    const revealCleanupRef = useRef<(() => void) | null>(null);

    const [inView, setInView] = useState(false);
    const [videoRevealed, setVideoRevealed] = useState(false);
    const [prompt, setPrompt] = useState('');
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [chatStarted, setChatStarted] = useState(false);
    const [isWaiting, setIsWaiting] = useState(false);
    const [slowWait, setSlowWait] = useState(false);
    const [bounceEdge, setBounceEdge] = useState<'top' | 'bottom' | null>(null);
    const [edgeFlash, setEdgeFlash] = useState<'top' | 'bottom' | null>(null);
    const [thumbVisible, setThumbVisible] = useState(false);
    const [showMoreBelow, setShowMoreBelow] = useState(false);
    const [hasUnreadBelow, setHasUnreadBelow] = useState(false);

    const [reducedMotion, setReducedMotion] = useState(() =>
      typeof window !== 'undefined'
        ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
        : false,
    );

    const { speakReply, cancelSpeech, unlockSpeech } = useSpeech({
      footerRef: sectionRef,
      chatContainerRef,
    });

    useEffect(() => {
      const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }, []);

    const applyPlaybackRate = useCallback((video: HTMLVideoElement) => {
      try {
        video.playbackRate = FOOTER_VIDEO.RATE;
      } catch {
        // ignore unsupported playbackRate adjustment
      }
    }, []);

    const startSoftRevealWatcher = useCallback((video: HTMLVideoElement) => {
      if (videoRevealedRef.current || revealCleanupRef.current) return;
      revealCleanupRef.current = waitForMinFrames(
        video,
        FOOTER_VIDEO.MIN_FRAMES,
        300,
        () => {
          revealCleanupRef.current = null;
          if (mountedRef.current) {
            videoRevealedRef.current = true;
            setVideoRevealed(true);
          }
        },
      );
    }, []);

    const safePlayVideo = useCallback(
      (video: HTMLVideoElement, forPlayback: boolean) => {
        if (reducedMotion || document.hidden) return;
        applyPlaybackRate(video);
        if (forPlayback) {
          startSoftRevealWatcher(video);
        }
        try {
          const playPromise = video.play();
          applyPlaybackRate(video);
          if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch(() => {});
          }
        } catch {
          // ignore autoplay rejection silently
        }
      },
      [applyPlaybackRate, reducedMotion, startSoftRevealWatcher],
    );

    const runVideoWarmup = useCallback(
      async (video: HTMLVideoElement) => {
        if (warmedUpRef.current || !mountedRef.current || document.hidden) return;
        if (video.readyState < 2) return;

        warmedUpRef.current = true;
        applyPlaybackRate(video);

        try {
          await video.play();
          applyPlaybackRate(video);
        } catch {
          return;
        }

        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            window.clearTimeout(capTimer);
            resolve();
          };
          const capTimer = window.setTimeout(finish, 1800);
          const stopWait = waitForMinFrames(video, FOOTER_VIDEO.MIN_FRAMES, 0, () => {
            stopWait();
            finish();
          });
        });

        if (!mountedRef.current) return;
        if (!nearViewportRef.current || !revealedRef.current || reducedMotion || document.hidden) {
          try {
            video.pause();
            video.currentTime = 0;
          } catch {
            // ignore seek/pause errors
          }
        }
      },
      [applyPlaybackRate, reducedMotion],
    );

    const onNearViewportRef = useRef(onNearViewport);
    onNearViewportRef.current = onNearViewport;

    const ensureVideoLoadedAndWarmed = useCallback(async () => {
      const video = videoRef.current;
      if (!video || !mountedRef.current) return;

      if (!srcAssignedRef.current) {
        video.preload = 'auto';
        video.defaultMuted = true;
        video.muted = true;
        video.playsInline = true;
        video.src = ASK_AI_VIDEO_URL;
        srcAssignedRef.current = true;
        video.load();
      }

      if (video.readyState < 2) {
        await new Promise<void>((resolve) => {
          let doneCalled = false;
          const done = () => {
            if (doneCalled) return;
            doneCalled = true;
            window.clearTimeout(timer);
            video.removeEventListener('loadeddata', done);
            video.removeEventListener('canplay', done);
            video.removeEventListener('error', done);
            resolve();
          };
          const timer = window.setTimeout(done, 5500);
          video.addEventListener('loadeddata', done);
          video.addEventListener('canplay', done);
          video.addEventListener('error', done);
        });
      }

      await runVideoWarmup(video);
    }, [runVideoWarmup]);

    useImperativeHandle(
      ref,
      () => ({
        warmupVideo: async () => {
          await ensureVideoLoadedAndWarmed();
        },
        startAfterReveal: () => {
          revealedRef.current = true;
          const video = videoRef.current;
          if (!video) return;
          if (reducedMotion) {
            setVideoRevealed(true);
            return;
          }
          if (nearViewportRef.current && !document.hidden) {
            void ensureVideoLoadedAndWarmed().then(() => {
              if (mountedRef.current && nearViewportRef.current && !document.hidden) {
                safePlayVideo(video, true);
              }
            });
          }
        },
      }),
      [ensureVideoLoadedAndWarmed, reducedMotion, safePlayVideo],
    );

    // Enforce playbackRate on loadedmetadata and playing, and handle tab visibility
    useEffect(() => {
      const video = videoRef.current;
      if (!video) return;

      const onLoadedMetadata = () => applyPlaybackRate(video);
      const onPlaying = () => applyPlaybackRate(video);

      const onVisibility = () => {
        if (document.hidden || reducedMotion) {
          video.pause();
        } else if (revealedRef.current && nearViewportRef.current && video.paused) {
          safePlayVideo(video, true);
        }
      };

      video.addEventListener('loadedmetadata', onLoadedMetadata);
      video.addEventListener('playing', onPlaying);
      document.addEventListener('visibilitychange', onVisibility);

      return () => {
        video.removeEventListener('loadedmetadata', onLoadedMetadata);
        video.removeEventListener('playing', onPlaying);
        document.removeEventListener('visibilitychange', onVisibility);
      };
    }, [applyPlaybackRate, reducedMotion, safePlayVideo]);

    // Start playing early when within 150% viewport; pause when far away
    useEffect(() => {
      const el = sectionRef.current;
      const video = videoRef.current;
      if (!el || !video) return;

      const nearObserver = new IntersectionObserver(
        (entries) => {
          const isNear = entries.some((entry) => entry.isIntersecting);
          nearViewportRef.current = isNear;
          if (isNear) {
            onNearViewportRef.current?.();
            if (revealedRef.current && !reducedMotion && !document.hidden) {
              if (!srcAssignedRef.current) {
                void ensureVideoLoadedAndWarmed().then(() => {
                  if (mountedRef.current && nearViewportRef.current && !document.hidden) {
                    safePlayVideo(video, true);
                  }
                });
              } else {
                safePlayVideo(video, true);
              }
            }
          } else {
            video.pause();
          }
        },
        { rootMargin: FOOTER_VIDEO.ROOT_MARGIN },
      );

      nearObserver.observe(el);
      return () => nearObserver.disconnect();
    }, [ensureVideoLoadedAndWarmed, reducedMotion, safePlayVideo]);

    // Trigger clean entrance reveal when scrolling into the footer
    useEffect(() => {
      const el = sectionRef.current;
      if (!el) return;
      const observer = new IntersectionObserver(
        (entries) => {
          const visible = entries.some((entry) => entry.isIntersecting);
          if (visible && document.documentElement.classList.contains('is-ready')) {
            setInView(true);
            const video = videoRef.current;
            if (video && !reducedMotion && !document.hidden && video.paused) {
              safePlayVideo(video, true);
            }
          }
        },
        { threshold: 0.02 },
      );
      observer.observe(el);
      return () => observer.disconnect();
    }, [reducedMotion, safePlayVideo]);

    // Pause background video if reduced motion is enabled
    useEffect(() => {
      const video = videoRef.current;
      if (!video) return;
      if (reducedMotion) {
        video.pause();
        setVideoRevealed(true);
      } else if (revealedRef.current && nearViewportRef.current && video.paused && !document.hidden) {
        safePlayVideo(video, true);
      }
    }, [reducedMotion, safePlayVideo]);

    // Unmount cleanup
    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
        abortRef.current?.abort();
        abortRef.current = null;
        if (typewriterTimerRef.current !== null) {
          window.clearInterval(typewriterTimerRef.current);
          typewriterTimerRef.current = null;
        }
        if (slowWaitTimerRef.current !== null) {
          window.clearTimeout(slowWaitTimerRef.current);
          slowWaitTimerRef.current = null;
        }
        if (wheelResetTimerRef.current !== null) {
          window.clearTimeout(wheelResetTimerRef.current);
          wheelResetTimerRef.current = null;
        }
        if (thumbHideTimerRef.current !== null) {
          window.clearTimeout(thumbHideTimerRef.current);
          thumbHideTimerRef.current = null;
        }
        if (bounceTimerRef.current !== null) {
          window.clearTimeout(bounceTimerRef.current);
          bounceTimerRef.current = null;
        }
        if (edgeFlashTimerRef.current !== null) {
          window.clearTimeout(edgeFlashTimerRef.current);
          edgeFlashTimerRef.current = null;
        }
        if (thumbRafRef.current !== null) {
          window.cancelAnimationFrame(thumbRafRef.current);
          thumbRafRef.current = null;
        }
        if (bounceRafRef.current !== null) {
          window.cancelAnimationFrame(bounceRafRef.current);
          bounceRafRef.current = null;
        }
        if (revealCleanupRef.current) {
          revealCleanupRef.current();
          revealCleanupRef.current = null;
        }
      };
    }, []);

    const updateThumbGeometry = useCallback(() => {
      const el = answerRef.current;
      const thumb = thumbRef.current;
      if (!el || !thumb) return;
      const { scrollTop, scrollHeight, clientHeight } = el;
      const canScroll = scrollHeight - clientHeight > 4;
      if (!canScroll || scrollHeight <= 0 || clientHeight <= 0) {
        thumb.style.display = 'none';
        return;
      }
      thumb.style.display = 'block';
      const thumbHeight = Math.min(
        clientHeight,
        Math.max(28, (clientHeight * clientHeight) / scrollHeight),
      );
      const maxScroll = Math.max(1, scrollHeight - clientHeight);
      const maxTop = Math.max(0, clientHeight - thumbHeight);
      const thumbTop = (Math.min(Math.max(0, scrollTop), maxScroll) / maxScroll) * maxTop;
      thumb.style.height = `${thumbHeight}px`;
      thumb.style.top = `${thumbTop}px`;
    }, []);

    const recomputeScrollState = useCallback(() => {
      const el = answerRef.current;
      if (!el) return;

      const { scrollTop, scrollHeight, clientHeight } = el;
      const canScroll = scrollHeight - clientHeight > 4;
      const atTop = scrollTop <= 1;
      const atBottom = scrollTop + clientHeight >= scrollHeight - 1;

      el.style.setProperty('--fade-top', canScroll && !atTop ? '22px' : '0px');
      el.style.setProperty('--fade-bottom', canScroll && !atBottom ? '22px' : '0px');

      const isProgrammatic = performance.now() < programmaticScrollUntilRef.current;
      if (!isProgrammatic) {
        nearBottomRef.current = !canScroll || scrollHeight - scrollTop - clientHeight <= 80;
      }

      if (!canScroll) {
        el.removeAttribute('data-lenis-prevent');
        setThumbVisible(false);
        setShowMoreBelow(false);
        setHasUnreadBelow(false);
      } else {
        setShowMoreBelow(!atBottom);
        if (atBottom) {
          setHasUnreadBelow(false);
        }
        if (!atTop && !atBottom) {
          el.setAttribute('data-lenis-prevent', '');
        } else if (gestureOwnerRef.current !== 'chat' && !touchMovedChatRef.current) {
          el.removeAttribute('data-lenis-prevent');
        }
      }

      updateThumbGeometry();
    }, [updateThumbGeometry]);

    const triggerEdgeBounce = useCallback(
      (edge: 'top' | 'bottom') => {
        if (reducedMotion) return;

        if (bounceTimerRef.current !== null) {
          window.clearTimeout(bounceTimerRef.current);
          bounceTimerRef.current = null;
        }
        if (bounceRafRef.current !== null) {
          window.cancelAnimationFrame(bounceRafRef.current);
          bounceRafRef.current = null;
        }
        setBounceEdge(null);
        bounceRafRef.current = window.requestAnimationFrame(() => {
          bounceRafRef.current = null;
          if (!mountedRef.current) return;
          setBounceEdge(edge);
          bounceTimerRef.current = window.setTimeout(() => {
            bounceTimerRef.current = null;
            if (mountedRef.current) setBounceEdge(null);
          }, 420);
        });

        if (edgeFlashTimerRef.current !== null) {
          window.clearTimeout(edgeFlashTimerRef.current);
          edgeFlashTimerRef.current = null;
        }
        setEdgeFlash(edge);
        edgeFlashTimerRef.current = window.setTimeout(() => {
          edgeFlashTimerRef.current = null;
          if (mountedRef.current) setEdgeFlash(null);
        }, 300);
      },
      [reducedMotion],
    );

    // Measure top nav height and track visualViewport height for mobile keyboard safety
    useEffect(() => {
      const sectionEl = sectionRef.current;
      if (!sectionEl) return;

      const updateNavHeight = () => {
        const nav = document.querySelector('header.hud-bar');
        const h = nav ? Math.round(nav.getBoundingClientRect().height) : 64;
        sectionEl.style.setProperty('--nav-h', `${h}px`);
      };

      updateNavHeight();
      const navEl = document.querySelector('header.hud-bar');
      const navResizeObserver =
        navEl && typeof ResizeObserver === 'function'
          ? new ResizeObserver(updateNavHeight)
          : null;
      if (navEl && navResizeObserver) {
        navResizeObserver.observe(navEl);
      }

      const updateViewportHeight = () => {
        const vv = window.visualViewport;
        if (vv) {
          sectionEl.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
        } else {
          sectionEl.style.removeProperty('--vvh');
        }
        recomputeScrollState();
      };

      const onWindowResize = () => {
        updateNavHeight();
        recomputeScrollState();
      };

      updateViewportHeight();
      const vv = window.visualViewport;
      if (vv) {
        vv.addEventListener('resize', updateViewportHeight);
        vv.addEventListener('scroll', updateViewportHeight);
      }
      window.addEventListener('resize', onWindowResize);

      return () => {
        navResizeObserver?.disconnect();
        if (vv) {
          vv.removeEventListener('resize', updateViewportHeight);
          vv.removeEventListener('scroll', updateViewportHeight);
        }
        window.removeEventListener('resize', onWindowResize);
      };
    }, [recomputeScrollState]);

    // Scroll hand-off listeners, ResizeObservers, and custom scrollbar RAF updates
    useEffect(() => {
      const el = answerRef.current;
      const contentEl = contentRef.current;
      if (!el) return;

      const getMetrics = () => {
        const canScroll = el.scrollHeight - el.clientHeight > 4;
        const atTop = el.scrollTop <= 1;
        const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
        return { canScroll, atTop, atBottom };
      };

      const onWheel = (e: WheelEvent) => {
        if (e.deltaY === 0) return;
        programmaticScrollUntilRef.current = 0;

        const now = performance.now();
        const isSameGesture = now - lastWheelTimeRef.current < 160;
        lastWheelTimeRef.current = now;

        if (!isSameGesture) {
          gestureOwnerRef.current = null;
          wheelBouncedRef.current = false;
        }

        if (wheelResetTimerRef.current !== null) {
          window.clearTimeout(wheelResetTimerRef.current);
        }
        wheelResetTimerRef.current = window.setTimeout(() => {
          wheelResetTimerRef.current = null;
          gestureOwnerRef.current = null;
          wheelBouncedRef.current = false;
          recomputeScrollState();
        }, 160);

        const { canScroll, atTop, atBottom } = getMetrics();
        if (!canScroll) {
          el.removeAttribute('data-lenis-prevent');
          return;
        }

        const movingUp = e.deltaY < 0;
        const movingDown = e.deltaY > 0;

        if ((movingUp && !atTop) || (movingDown && !atBottom)) {
          gestureOwnerRef.current = 'chat';
          el.setAttribute('data-lenis-prevent', '');
          return;
        }

        // At the relevant edge in the direction of the wheel
        if (isSameGesture && gestureOwnerRef.current === 'chat') {
          e.preventDefault();
          el.setAttribute('data-lenis-prevent', '');
          if (!wheelBouncedRef.current) {
            wheelBouncedRef.current = true;
            triggerEdgeBounce(movingUp ? 'top' : 'bottom');
          }
          return;
        }

        gestureOwnerRef.current = 'page';
        el.removeAttribute('data-lenis-prevent');
      };

      const onTouchStart = (e: TouchEvent) => {
        programmaticScrollUntilRef.current = 0;
        const y = e.touches[0]?.clientY ?? 0;
        touchStartYRef.current = y;
        touchLastYRef.current = y;
        touchStartScrollTopRef.current = el.scrollTop;
        touchMovedChatRef.current = false;
        touchBouncedRef.current = false;
      };

      const onTouchMove = (e: TouchEvent) => {
        const currentY = e.touches[0]?.clientY ?? touchLastYRef.current;
        const stepDy = touchLastYRef.current - currentY;
        const dy = Math.abs(stepDy) >= 0.5 ? stepDy : touchStartYRef.current - currentY;
        touchLastYRef.current = currentY;

        if (Math.abs(dy) < 0.5) return;

        const { canScroll, atTop, atBottom } = getMetrics();
        if (!canScroll) {
          el.removeAttribute('data-lenis-prevent');
          return;
        }

        const movingUp = dy < 0;
        const movingDown = dy > 0;

        if ((movingUp && atTop) || (movingDown && atBottom)) {
          el.removeAttribute('data-lenis-prevent');
          const chatDraggedThisGesture =
            touchMovedChatRef.current || Math.abs(el.scrollTop - touchStartScrollTopRef.current) > 1;
          if (chatDraggedThisGesture && !touchBouncedRef.current) {
            touchBouncedRef.current = true;
            triggerEdgeBounce(movingUp ? 'top' : 'bottom');
          }
          return;
        }

        touchMovedChatRef.current = true;
        el.setAttribute('data-lenis-prevent', '');
      };

      const onTouchEnd = () => {
        window.requestAnimationFrame(() => {
          touchMovedChatRef.current = false;
          touchBouncedRef.current = false;
          recomputeScrollState();
        });
      };

      const onScroll = () => {
        recomputeScrollState();

        const { canScroll } = getMetrics();
        if (canScroll) {
          setThumbVisible(true);
          if (thumbHideTimerRef.current !== null) {
            window.clearTimeout(thumbHideTimerRef.current);
          }
          thumbHideTimerRef.current = window.setTimeout(() => {
            thumbHideTimerRef.current = null;
            if (mountedRef.current) setThumbVisible(false);
          }, 900);
        }

        if (thumbRafRef.current !== null) {
          window.cancelAnimationFrame(thumbRafRef.current);
        }
        thumbRafRef.current = window.requestAnimationFrame(() => {
          thumbRafRef.current = null;
          updateThumbGeometry();
        });
      };

      el.addEventListener('wheel', onWheel, { passive: false });
      el.addEventListener('touchstart', onTouchStart, { passive: true });
      el.addEventListener('touchmove', onTouchMove, { passive: true });
      el.addEventListener('touchend', onTouchEnd, { passive: true });
      el.addEventListener('touchcancel', onTouchEnd, { passive: true });
      el.addEventListener('scroll', onScroll, { passive: true });

      const resizeObserver =
        typeof ResizeObserver === 'function'
          ? new ResizeObserver(() => {
              recomputeScrollState();
            })
          : null;
      if (resizeObserver) {
        resizeObserver.observe(el);
        if (contentEl) {
          resizeObserver.observe(contentEl);
        }
      }

      recomputeScrollState();

      return () => {
        el.removeEventListener('wheel', onWheel);
        el.removeEventListener('touchstart', onTouchStart);
        el.removeEventListener('touchmove', onTouchMove);
        el.removeEventListener('touchend', onTouchEnd);
        el.removeEventListener('touchcancel', onTouchEnd);
        el.removeEventListener('scroll', onScroll);
        resizeObserver?.disconnect();
      };
    }, [recomputeScrollState, triggerEdgeBounce, updateThumbGeometry]);

    // Auto-scroll answer container when near bottom or user sent a message; show unread dot when scrolled up
    useEffect(() => {
      const el = answerRef.current;
      if (!el) return;

      const isNewMessage = messages.length !== prevMsgCountRef.current;
      prevMsgCountRef.current = messages.length;

      const lastMsg = messages[messages.length - 1];
      const lastAiText = lastMsg?.role === 'ai' ? lastMsg.text : '';
      const aiReplyUpdated = lastMsg?.role === 'ai' && lastAiText !== prevLastAiTextRef.current;
      prevLastAiTextRef.current = lastAiText;

      const shouldAutoScroll = forceScrollRef.current || nearBottomRef.current;
      if (shouldAutoScroll) {
        forceScrollRef.current = false;
        nearBottomRef.current = true;
        setHasUnreadBelow(false);
        if (isNewMessage) {
          programmaticScrollUntilRef.current = performance.now() + (reducedMotion ? 0 : 450);
          el.scrollTo({
            top: el.scrollHeight,
            behavior: reducedMotion ? 'auto' : 'smooth',
          });
        } else {
          el.scrollTop = el.scrollHeight;
        }
      } else if ((isNewMessage || aiReplyUpdated) && lastMsg?.role === 'ai') {
        const canScroll = el.scrollHeight - el.clientHeight > 4;
        const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
        if (canScroll && !atBottom) {
          setHasUnreadBelow(true);
        }
      }

      recomputeScrollState();
    }, [messages, slowWait, reducedMotion, recomputeScrollState]);

    const fetchAnswer = async (
      message: string,
      signal: AbortSignal,
    ): Promise<{ ok: true; reply: string } | { ok: false; kind: 'busy' | 'limit' | 'other' }> => {
      try {
        const res = await fetch(CHAT_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message,
            history: historyRef.current.slice(-6),
          }),
          signal,
        });

        const data = (await res.json().catch(() => null)) as
          | { reply?: unknown; error?: unknown }
          | null;

        if (res.ok && data && typeof data.reply === 'string' && data.reply.trim().length > 0) {
          return { ok: true, reply: data.reply.trim() };
        }

        const errCode = data && typeof data.error === 'string' ? data.error : '';
        if (errCode === 'busy') return { ok: false, kind: 'busy' };
        if (errCode === 'limit') return { ok: false, kind: 'limit' };
        return { ok: false, kind: 'other' };
      } catch {
        return { ok: false, kind: 'other' };
      }
    };

    const handleSend = async (overrideText?: string) => {
      if (isWaiting) return;
      const raw = typeof overrideText === 'string' ? overrideText : prompt;
      const message = raw.trim().slice(0, 500);
      if (!message) return;

      unlockSpeech();
      cancelSpeech();

      forceScrollRef.current = true;
      setHasUnreadBelow(false);
      setChatStarted(true);
      setIsWaiting(true);
      setSlowWait(false);
      setPrompt('');

      const userId = ++msgIdRef.current;
      const aiId = ++msgIdRef.current;

      setMessages((prev) => [
        ...prev,
        { id: userId, role: 'user', text: message },
        { id: aiId, role: 'ai', text: '', typing: true },
      ]);

      const controller = new AbortController();
      abortRef.current = controller;
      const timeoutId = window.setTimeout(() => controller.abort(), 50000);

      if (slowWaitTimerRef.current !== null) {
        window.clearTimeout(slowWaitTimerRef.current);
      }
      slowWaitTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) {
          setSlowWait(true);
        }
      }, 6000);

      const outcome = await fetchAnswer(message, controller.signal);

      window.clearTimeout(timeoutId);
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      if (slowWaitTimerRef.current !== null) {
        window.clearTimeout(slowWaitTimerRef.current);
        slowWaitTimerRef.current = null;
      }

      if (!mountedRef.current) return;
      setSlowWait(false);

      const displayText = outcome.ok ? outcome.reply : ERROR_COPY[outcome.kind];

      if (outcome.ok) {
        historyRef.current = [
          ...historyRef.current,
          { role: 'user' as const, content: message },
          { role: 'assistant' as const, content: outcome.reply },
        ].slice(-6);
      }

      speakReply(displayText);

      if (reducedMotion || displayText.length === 0) {
        setMessages((prev) =>
          prev.map((m) => (m.id === aiId ? { ...m, text: displayText, typing: false } : m)),
        );
        setIsWaiting(false);
        inputRef.current?.focus();
        return;
      }

      if (typewriterTimerRef.current !== null) {
        window.clearInterval(typewriterTimerRef.current);
      }

      let charIdx = 0;
      typewriterTimerRef.current = window.setInterval(() => {
        if (!mountedRef.current) {
          if (typewriterTimerRef.current !== null) {
            window.clearInterval(typewriterTimerRef.current);
            typewriterTimerRef.current = null;
          }
          return;
        }
        charIdx += 1;
        const slice = displayText.slice(0, charIdx);
        setMessages((prev) =>
          prev.map((m) => (m.id === aiId ? { ...m, text: slice, typing: false } : m)),
        );
        if (charIdx >= displayText.length) {
          if (typewriterTimerRef.current !== null) {
            window.clearInterval(typewriterTimerRef.current);
            typewriterTimerRef.current = null;
          }
          setIsWaiting(false);
          inputRef.current?.focus();
        }
      }, 14);
    };

    const onFormSubmit = (e: FormEvent) => {
      e.preventDefault();
      void handleSend();
    };

    const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
        e.preventDefault();
        void handleSend();
      }
    };

    const onInputFocus = () => {
      composerRef.current?.scrollIntoView({
        block: 'nearest',
        behavior: reducedMotion ? 'auto' : 'smooth',
      });
    };

    const handleScrollToBottom = () => {
      const el = answerRef.current;
      if (!el) return;
      nearBottomRef.current = true;
      programmaticScrollUntilRef.current = performance.now() + (reducedMotion ? 0 : 450);
      setHasUnreadBelow(false);
      setShowMoreBelow(false);
      el.scrollTo({
        top: el.scrollHeight,
        behavior: reducedMotion ? 'auto' : 'smooth',
      });
    };

    const isTyping = prompt.trim().length > 0;
    const waHref = `https://wa.me/${SITE_CONFIG.WHATSAPP_NUMBER.replace(/\D/g, '')}`;

    return (
      <footer
        id="ask-ai"
        ref={sectionRef}
        className={`ask-ai-section relative flex w-full flex-col justify-between overflow-x-hidden bg-[#0a0d12] text-[#f2f2f3] ${
          inView ? 'is-entered' : ''
        } ${chatStarted ? 'is-chat-started' : ''}`}
      >
        {/* Looping background video (no scrim or overlay; normal src assigned in Tier 1 / near-viewport) */}
        <video
          ref={videoRef}
          className="stage-video pointer-events-none"
          muted
          loop
          playsInline
          preload="none"
          disablePictureInPicture
          controlsList="nodownload"
          disableRemotePlayback
          style={{
            opacity: videoRevealed ? 1 : 0,
            transition: reducedMotion
              ? 'none'
              : `opacity ${FOOTER_VIDEO.FADE_MS}ms cubic-bezier(0.16, 1, 0.3, 1)`,
            willChange: 'transform, opacity',
            backfaceVisibility: 'hidden',
          }}
        />

        {/* Compact Top Headline, Flexible Messages Area, Bottom-Pinned Composer */}
        <div className="ask-ai-stage relative z-[1] mx-auto flex w-full max-w-4xl flex-1 flex-col items-center px-4 pb-0 sm:px-6">
          <div className="mb-2 flex w-full shrink-0 flex-col items-center px-1 text-center">
            <h2 className="ask-ai-title text-center font-normal tracking-[0.0018em] text-white">
              Ask me anything. I&apos;ll answer.
            </h2>
          </div>

          <div
            ref={chatContainerRef}
            className="flex min-h-0 w-full min-w-0 max-w-[680px] flex-1 flex-col items-center"
          >

            <div className="ask-ai-answer-wrap">
              <div
                aria-hidden="true"
                className={`ask-ai-edge-flash ask-ai-edge-flash-top ${
                  edgeFlash === 'top' ? 'is-active' : ''
                }`}
              />
              <div
                aria-hidden="true"
                className={`ask-ai-edge-flash ask-ai-edge-flash-bottom ${
                  edgeFlash === 'bottom' ? 'is-active' : ''
                }`}
              />

              <div
                ref={answerRef}
                tabIndex={0}
                role="log"
                aria-live="polite"
                aria-label="Conversation"
                className="ask-ai-answer outline-none"
              >
                <div
                  ref={contentRef}
                  className={`ask-ai-content flex w-full flex-col gap-2.5 ${
                    bounceEdge === 'top'
                      ? 'is-bounce-top'
                      : bounceEdge === 'bottom'
                        ? 'is-bounce-bottom'
                        : ''
                  }`}
                >
                  {messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`ask-ai-msg bg-[#29292b]/95 text-[#e6e6e8] backdrop-blur-[26px] ${
                        msg.role === 'user'
                          ? 'self-end shadow-[inset_0_0_0_1px_rgba(244,157,112,0.28)]'
                          : 'self-start shadow-[inset_0_0_0_1px_rgba(214,228,255,0.12)]'
                      }`}
                    >
                      {msg.typing ? (
                        <span className="inline-flex flex-col gap-1.5">
                          <span className="ask-ai-dots inline-flex items-center gap-1.5 py-1" aria-label="Thinking">
                            <span />
                            <span />
                            <span />
                          </span>
                          {slowWait && (
                            <span className="text-[12.5px] text-[#e6e6e8]/80">
                              Many people are chatting right now, your answer is on the way...
                            </span>
                          )}
                        </span>
                      ) : (
                        <span className="whitespace-pre-wrap">{msg.text}</span>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div
                ref={thumbRef}
                aria-hidden="true"
                className={`ask-ai-scroll-thumb ${thumbVisible ? 'is-visible' : ''}`}
              />

              <div className={`ask-ai-more-below-wrap ${showMoreBelow ? 'is-visible' : ''}`}>
                <button
                  type="button"
                  onClick={handleScrollToBottom}
                  aria-label="Scroll to latest messages"
                  tabIndex={showMoreBelow ? 0 : -1}
                  className="ask-ai-more-below"
                >
                  <svg
                    viewBox="0 0 24 24"
                    width="14"
                    height="14"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.1"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                  {hasUnreadBelow && (
                    <span
                      aria-hidden="true"
                      className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-[#8ecbff] shadow-[0_0_8px_rgba(142,203,255,0.85)]"
                    />
                  )}
                </button>
              </div>
            </div>

            <form
              ref={composerRef}
              onSubmit={onFormSubmit}
              style={{ marginBottom: 'calc(12px + env(safe-area-inset-bottom, 0px))' }}
              className={`ask-ai-card relative mt-2 flex w-full shrink-0 items-center gap-3 rounded-[20px] bg-[#29292b]/95 px-4 py-2 shadow-[inset_0_0_0_1px_rgba(214,228,255,0.14),0_22px_60px_rgba(0,0,0,0.32)] backdrop-blur-[26px] backdrop-saturate-[112%] transition-all duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] sm:rounded-[22px] sm:px-5 sm:py-2.5 ${
                isTyping ? 'is-typing' : ''
              }`}
            >
              <textarea
                ref={inputRef}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={onKeyDown}
                onFocus={onInputFocus}
                maxLength={500}
                rows={1}
                aria-label="Ask the next question"
                placeholder="Ask the next question..."
                className="ask-ai-textarea max-h-24 min-h-[40px] flex-1 resize-none bg-transparent py-2 text-[14px] leading-snug font-normal text-[#f2f2f3] outline-none placeholder:text-[#8b8c8e] md:text-[13.5px]"
              />

              <div className="flex shrink-0 items-center justify-end gap-2">
                <button
                  type="submit"
                  disabled={isWaiting}
                  aria-label="Send"
                  className="ask-ai-send relative grid h-10 w-10 cursor-pointer place-items-center rounded-full bg-gradient-to-br from-[#eaf5ff] via-[#bfe2ff] to-[#8ecbff] text-[#091a2e] shadow-[0_0_18px_rgba(155,214,255,0.65),0_3px_12px_rgba(110,185,255,0.42)] transition-all duration-150 hover:brightness-105 active:scale-95 disabled:cursor-not-allowed disabled:opacity-55"
                >
                  <ArrowUp className="h-4 w-4" strokeWidth={2.1} aria-hidden="true" />
                </button>
              </div>
            </form>
          </div>
        </div>

        {/* Grounded Website Footer Bottom Bar */}
        <div className="relative z-[1] w-full border-t border-white/12 bg-black/35 backdrop-blur-md">
          <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-1.5 px-3 py-2 text-[11px] leading-snug text-[#9ca3af] sm:flex-row sm:items-center sm:gap-3 sm:px-5 sm:py-2.5 md:px-6">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="font-editorial text-sm leading-none italic tracking-tight text-[#f4f1ea] sm:text-base">
                WEBIFC
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] sm:gap-x-4">
              <button
                type="button"
                onClick={() => onJumpToSection('#top')}
                className="cursor-pointer transition-colors hover:text-[#f5f6f8]"
              >
                3D Gallery
              </button>
              <button
                type="button"
                onClick={() => onJumpToSection('#intake')}
                className="cursor-pointer transition-colors hover:text-[#f5f6f8]"
              >
                Start Project
              </button>
              <button
                type="button"
                onClick={() => onJumpToSection('#about')}
                className="cursor-pointer transition-colors hover:text-[#f5f6f8]"
              >
                About
              </button>
              <a
                href={waHref}
                target="_blank"
                rel="noopener noreferrer"
                className="transition-colors hover:text-[#f5f6f8]"
              >
                WhatsApp
              </a>
              <a
                href={`mailto:${SITE_CONFIG.FALLBACK_EMAIL}`}
                className="transition-colors hover:text-[#f5f6f8]"
              >
                Email
              </a>
              <span className="tabular-nums text-white/45">
                © {new Date().getFullYear()} {SITE_CONFIG.BRAND_NAME}
              </span>
            </div>
          </div>
        </div>
      </footer>
    );
  },
);
