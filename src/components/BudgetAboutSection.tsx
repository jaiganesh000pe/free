import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { Check, Mail, Phone } from 'lucide-react';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { SITE_CONFIG } from '../config/siteConfig';
import { getCardImage, loadCardManifest, warnCardImageOnce } from '../lib/cardImages';

gsap.registerPlugin(ScrollTrigger);

const FORM = {
  ENDPOINT: 'https://api.web3forms.com/submit',
  ACCESS_KEY: '772bada6-3130-4f0c-8386-8a558c0ce85d',
  SUBJECT: 'New project enquiry',
};

interface BudgetAboutSectionProps {
  sectionScrollProgress: number; // 0 -> 1 across the intake-about section
  onScrollToGallery: () => void;
}

const CARD_LABELS = [
  'Interactive Motion',
  'Direct Delivery',
  'Crafted Polish',
  'Modern Architecture',
  'Editorial Stories',
];

const INTAKE_STORAGE_KEY = 'webifc_intake_draft_v1';

interface IntakeDraft {
  step?: 0 | 1 | 2;
  allMode?: boolean;
  budget?: string;
  email?: string;
  mobile?: string;
}

function readIntakeDraft(): IntakeDraft {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.sessionStorage.getItem(INTAKE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as IntakeDraft;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function BudgetAboutSection({
  sectionScrollProgress,
  onScrollToGallery,
}: BudgetAboutSectionProps) {
  const initialDraftRef = useRef<IntakeDraft | null>(null);
  if (initialDraftRef.current === null) {
    initialDraftRef.current = readIntakeDraft();
  }
  const initialDraft = initialDraftRef.current;

  const [step, setStep] = useState<0 | 1 | 2 | 3>(() =>
    initialDraft.step === 0 || initialDraft.step === 1 || initialDraft.step === 2
      ? initialDraft.step
      : 0,
  );
  const [allMode, setAllMode] = useState(() => Boolean(initialDraft.allMode));
  const [budget, setBudget] = useState(() =>
    typeof initialDraft.budget === 'string' ? initialDraft.budget : '',
  );
  const [email, setEmail] = useState(() =>
    typeof initialDraft.email === 'string' ? initialDraft.email : '',
  );
  const [mobile, setMobile] = useState(() =>
    typeof initialDraft.mobile === 'string' ? initialDraft.mobile : '',
  );
  const [botcheck, setBotcheck] = useState('');
  const [submittedSummary, setSubmittedSummary] = useState<{
    budget: string;
    email: string;
    phone: string;
  } | null>(null);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [waUrl, setWaUrl] = useState('#');
  const [statusNote, setStatusNote] = useState('');
  const [manifestReady, setManifestReady] = useState(false);
  const [failedCards, setFailedCards] = useState<Record<number, boolean>>({});
  const [posterFailed, setPosterFailed] = useState(false);

  useEffect(() => {
    let active = true;
    void loadCardManifest().then(() => {
      if (active) setManifestReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    try {
      if (step === 3) {
        window.sessionStorage.removeItem(INTAKE_STORAGE_KEY);
        return;
      }
      window.sessionStorage.setItem(
        INTAKE_STORAGE_KEY,
        JSON.stringify({ step, allMode, budget, email, mobile }),
      );
    } catch {
      // ignore storage quota or privacy mode restrictions
    }
  }, [step, allMode, budget, email, mobile]);

  const submittingRef = useRef(false);
  const sectionRef = useRef<HTMLElement | null>(null);
  const bridgeCueRef = useRef<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const subtitleRef = useRef<HTMLParagraphElement | null>(null);
  const helperParaRef = useRef<HTMLParagraphElement | null>(null);
  const formWrapRef = useRef<HTMLFormElement | null>(null);
  const stripWrapRef = useRef<HTMLDivElement | null>(null);
  const budgetInputRef = useRef<HTMLInputElement | null>(null);
  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const mobileInputRef = useRef<HTMLInputElement | null>(null);

  // Speed-scrolling infinite card conveyor refs
  const stripTrackRef = useRef<HTMLDivElement | null>(null);
  const stripGroupRef = useRef<HTMLDivElement | null>(null);
  const offsetXRef = useRef(0);
  const boostSpeedRef = useRef(0);
  const prevScrollProgressRef = useRef(sectionScrollProgress);

  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Couple page scroll delta into card conveyor speed burst
  useEffect(() => {
    const delta = Math.abs(sectionScrollProgress - prevScrollProgressRef.current);
    prevScrollProgressRef.current = sectionScrollProgress;
    if (delta > 0.0005 && !reducedMotion) {
      boostSpeedRef.current = Math.min(860, boostSpeedRef.current + delta * 2500);
    }
  }, [sectionScrollProgress, reducedMotion]);

  // Continuous GPU speed-scrolling conveyor (paused when offscreen or hidden)
  useEffect(() => {
    if (reducedMotion) return;

    const sectionEl = sectionRef.current;
    let rafId = 0;
    let lastTime = performance.now();
    let inView = false;

    const tick = (now: number) => {
      if (!inView || document.hidden) {
        rafId = 0;
        return;
      }

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const track = stripTrackRef.current;
      const group = stripGroupRef.current;
      if (track && group) {
        const groupWidth = group.offsetWidth;
        if (groupWidth > 0) {
          const baseSpeed = 78; // px/s steady brisk card glide
          const speed = baseSpeed + boostSpeedRef.current;
          offsetXRef.current = (offsetXRef.current + speed * dt) % groupWidth;
          boostSpeedRef.current *= Math.exp(-3.4 * dt);
          if (boostSpeedRef.current < 0.5) boostSpeedRef.current = 0;

          track.style.transform = `translate3d(-${offsetXRef.current.toFixed(2)}px, 0, 0)`;
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    const startConveyor = () => {
      if (rafId !== 0 || !inView || document.hidden) return;
      lastTime = performance.now();
      rafId = requestAnimationFrame(tick);
    };

    const stopConveyor = () => {
      if (rafId !== 0) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const io = new IntersectionObserver(
      (entries) => {
        inView = entries.some((entry) => entry.isIntersecting);
        if (inView) {
          startConveyor();
        } else {
          stopConveyor();
        }
      },
      { rootMargin: '120px 0px' },
    );

    if (sectionEl) {
      io.observe(sectionEl);
    } else {
      inView = true;
      startConveyor();
    }

    const onVisibility = () => {
      if (document.hidden) stopConveyor();
      else if (inView) startConveyor();
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      stopConveyor();
      io.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [reducedMotion]);

  const triggerTypeBoost = () => {
    if (reducedMotion) return;
    boostSpeedRef.current = Math.min(620, boostSpeedRef.current + 235);
  };

  const triggerActionBurst = () => {
    if (reducedMotion) return;
    boostSpeedRef.current = 760;
  };

  const activeInputVal = allMode
    ? budget || email || mobile
    : step === 0
      ? budget
      : step === 1
        ? email
        : step === 2
          ? mobile
          : '';
  const isTyping = !allMode && step < 3 && activeInputVal.trim().length > 0;

  const validateBudget = (val: string) => val.trim().length >= 1;
  const validateEmail = (val: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val.trim());
  const validateMobile = (val: string) => {
    const trimmed = val.trim();
    if (!/^[+\d\s()-]+$/.test(trimmed)) return false;
    const digits = trimmed.replace(/\D/g, '');
    return digits.length >= 7 && digits.length <= 15;
  };

  const focusStepInput = (nextStep: 0 | 1 | 2) => {
    window.setTimeout(() => {
      if (nextStep === 0) budgetInputRef.current?.focus();
      if (nextStep === 1) emailInputRef.current?.focus();
      if (nextStep === 2) mobileInputRef.current?.focus();
    }, 60);
  };

  const goToStep = (nextStep: 0 | 1 | 2 | 3) => {
    triggerActionBurst();
    setAllMode(false);
    setStep(nextStep);
    setError('');
    if (nextStep < 3) {
      focusStepInput(nextStep as 0 | 1 | 2);
    }
  };

  const handleNextBudget = () => {
    if (!validateBudget(budget)) {
      setError('Please enter your starting budget.');
      budgetInputRef.current?.focus();
      return;
    }
    goToStep(1);
  };

  const handleNextEmail = () => {
    if (!validateEmail(email)) {
      setError('Please enter a valid email ID.');
      emailInputRef.current?.focus();
      return;
    }
    goToStep(2);
  };

  const buildWhatsAppUrl = (b: string, e: string, m: string) => {
    const summaryText = [
      `New Lead — ${SITE_CONFIG.BRAND_NAME}`,
      `Budget: ${b.trim()}`,
      `Email ID: ${e.trim()}`,
      `Mobile: ${m.trim()}`,
    ].join('\n');
    const digits = SITE_CONFIG.WHATSAPP_NUMBER.replace(/\D/g, '');
    return `https://wa.me/${digits}?text=${encodeURIComponent(summaryText)}`;
  };

  const handleSubmit = async () => {
    if (submittingRef.current || submitting) return;
    if (botcheck.trim().length > 0) return;

    const trimmedBudget = budget.trim();
    const trimmedEmail = email.trim();
    const trimmedPhone = mobile.trim();

    if (!validateBudget(trimmedBudget)) {
      setError('Please enter your budget to continue.');
      if (!allMode && step !== 0) goToStep(0);
      else budgetInputRef.current?.focus();
      return;
    }
    if (!validateEmail(trimmedEmail)) {
      setError('Please enter a valid email ID.');
      if (!allMode && step !== 1) goToStep(1);
      else emailInputRef.current?.focus();
      return;
    }
    if (!validateMobile(trimmedPhone)) {
      setError('Please enter a valid phone number (7 to 15 digits).');
      if (!allMode && step !== 2) goToStep(2);
      else mobileInputRef.current?.focus();
      return;
    }

    triggerActionBurst();
    submittingRef.current = true;
    setSubmitting(true);
    setError('');

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 15000);

    try {
      const res = await fetch(FORM.ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          access_key: FORM.ACCESS_KEY,
          subject: FORM.SUBJECT,
          from_name: 'Website enquiry',
          budget: trimmedBudget,
          email: trimmedEmail,
          phone: trimmedPhone,
          replyto: trimmedEmail,
          botcheck: '',
        }),
        signal: controller.signal,
      });

      const json = (await res.json().catch(() => null)) as
        | { success?: boolean; message?: string }
        | null;

      if (!res.ok || !json || json.success !== true) {
        console.warn('Web3Forms submission failed:', json?.message || `HTTP ${res.status}`);
        setError('Something went wrong. Please try again.');
        return;
      }

      const handoffUrl = buildWhatsAppUrl(trimmedBudget, trimmedEmail, trimmedPhone);
      setSubmittedSummary({
        budget: trimmedBudget,
        email: trimmedEmail,
        phone: trimmedPhone,
      });
      setWaUrl(handoffUrl);
      setStatusNote('Your project enquiry has been sent.');
      setBudget('');
      setEmail('');
      setMobile('');
      goToStep(3);
    } catch (err) {
      console.warn('Web3Forms submission failed:', err);
      setError('Something went wrong. Please try again.');
    } finally {
      window.clearTimeout(timeoutId);
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const onFormSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submittingRef.current || submitting) return;
    if (!allMode && step === 0) {
      handleNextBudget();
      return;
    }
    if (!allMode && step === 1) {
      handleNextEmail();
      return;
    }
    void handleSubmit();
  };

  const handleReset = () => {
    setBudget('');
    setEmail('');
    setMobile('');
    setSubmittedSummary(null);
    setError('');
    setStatusNote('');
    try {
      window.sessionStorage.removeItem(INTAKE_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
    goToStep(0);
  };

  // Synchronized GSAP ScrollTrigger entrance & lock-in from bottom of viewport to top (0 -> 1)
  useEffect(() => {
    const sectionEl = sectionRef.current;
    if (!sectionEl) return;

    const targets = [
      bridgeCueRef.current,
      titleRef.current,
      subtitleRef.current,
      helperParaRef.current,
      formWrapRef.current,
      stripWrapRef.current,
    ].filter(Boolean) as HTMLElement[];

    if (reducedMotion) {
      gsap.set(targets, { clearProps: 'all', opacity: 1, x: 0, y: 0, scale: 1 });
      return;
    }

    const heroTrackEl = document.getElementById('gallery-hero');
    const triggerEl = heroTrackEl ?? sectionEl;
    const startPos = heroTrackEl ? 'bottom bottom' : 'top bottom';
    const endPos = heroTrackEl ? 'bottom top' : 'top top';

    const ctx = gsap.context(() => {
      const tl = gsap.timeline({
        scrollTrigger: {
          trigger: triggerEl,
          start: startPos,
          end: endPos,
          scrub: true,
          invalidateOnRefresh: true,
          onUpdate: (self) => {
            if (self.progress >= 0.999) {
              if (titleRef.current) titleRef.current.style.filter = 'none';
              if (subtitleRef.current) subtitleRef.current.style.filter = 'none';
            }
          },
        },
      });

      if (bridgeCueRef.current) {
        tl.fromTo(
          bridgeCueRef.current,
          { opacity: 0, y: 18 },
          { opacity: 1, y: 0, duration: 0.55, ease: 'power2.out', force3D: true },
          0.04,
        );
      }

      if (titleRef.current) {
        tl.fromTo(
          titleRef.current,
          { opacity: 0, x: -24, y: 20, filter: 'blur(8px)' },
          { opacity: 1, x: 0, y: 0, filter: 'blur(0px)', duration: 0.62, ease: 'power2.out', force3D: true },
          0.08,
        );
      }

      if (subtitleRef.current) {
        tl.fromTo(
          subtitleRef.current,
          { opacity: 0, x: 24, y: 24, filter: 'blur(10px)' },
          { opacity: 1, x: 0, y: 0, filter: 'blur(0px)', duration: 0.64, ease: 'power2.out', force3D: true },
          0.14,
        );
      }

      if (helperParaRef.current) {
        tl.fromTo(
          helperParaRef.current,
          { opacity: 0, y: 16 },
          { opacity: 1, y: 0, duration: 0.58, ease: 'power2.out', force3D: true },
          0.18,
        );
      }

      if (formWrapRef.current) {
        tl.fromTo(
          formWrapRef.current,
          { opacity: 0, y: 28, scale: 0.985 },
          { opacity: 1, y: 0, scale: 1, duration: 0.65, ease: 'power2.out', force3D: true },
          0.2,
        );
      }

      if (stripWrapRef.current) {
        tl.fromTo(
          stripWrapRef.current,
          { opacity: 0, y: 32, scale: 0.97 },
          { opacity: 1, y: 0, scale: 1, duration: 0.68, ease: 'power2.out', force3D: true },
          0.26,
        );
      }
    }, sectionRef);

    return () => {
      ctx.revert();
    };
  }, [reducedMotion]);

  return (
    <section
      id="intake-about"
      ref={sectionRef}
      className="lead-about-shell sticky top-0 z-[25] flex h-[100dvh] min-h-[100dvh] w-full flex-col justify-center gap-8 overflow-hidden px-4 pt-20 pb-10 sm:gap-9 sm:pt-24 sm:pb-12 md:gap-10 md:px-9 md:pt-28 md:pb-14"
    >
      <div
        className="lead-bg-aura"
        aria-hidden="true"
        style={{ opacity: isTyping ? 1 : 0.75 }}
      />

      <div className="relative z-10 flex min-h-[184px] w-full shrink-0 flex-col items-center pb-5 sm:min-h-[216px] sm:pb-6 md:min-h-[248px] md:pb-8">
        {/* Top bridge cue from 3D gallery hero */}
        <div ref={bridgeCueRef} className="mx-auto flex max-w-6xl justify-center">
          <button
            type="button"
            onClick={() => {
              triggerActionBurst();
              onScrollToGallery();
            }}
            className="rounded-full border border-white/10 bg-white/[0.03] px-4 py-1.5 text-xs tracking-wide text-[#9ca3af] transition-colors duration-300 hover:border-white/25 hover:text-[#f5f6f8]"
          >
            Back to 3D Gallery
          </button>
        </div>

        {/* Headline — synchronized dual text entrance without conflicting CSS keyframes */}
        <div
          className={`lead-hero-head relative z-10 mx-auto mt-5 text-center sm:mt-6 ${
            isTyping ? 'is-typing' : ''
          }`}
        >
          <h2
            ref={titleRef}
            className="text-[clamp(24px,4vw,46px)] leading-[1.12] font-semibold tracking-[-0.025em] text-[#f5f6f8]"
            style={{ willChange: 'transform, opacity, filter' }}
          >
            Start With Any Budget.
          </h2>
          <p
            ref={subtitleRef}
            className="mt-0.5 text-[clamp(22px,3.8vw,44px)] leading-[1.15] font-normal italic tracking-[-0.02em] text-[#f5f6f8]/92"
            style={{ willChange: 'transform, opacity, filter' }}
          >
            Big Ideas, Low Budgets.
          </p>
          <p
            ref={helperParaRef}
            className="mx-auto mt-2 max-w-[35ch] text-[11px] leading-[1.45] font-normal text-[#9ca3af] sm:max-w-[50ch] sm:text-xs md:text-[13px]"
            style={{ willChange: 'transform, opacity' }}
          >
            Enter your budget, share your idea and email, and add your company or WhatsApp details below to begin.
          </p>
        </div>
      </div>

      {/* Interactive 3-step lead intake stage */}
      <form
        id="intake"
        ref={formWrapRef}
        onSubmit={onFormSubmit}
        noValidate
        aria-live="polite"
        className="relative z-10 mx-auto flex w-full max-w-[780px] flex-col items-center justify-center gap-3 md:gap-3.5"
        style={{ willChange: 'transform, opacity' }}
      >
        <input
          type="text"
          name="botcheck"
          value={botcheck}
          onChange={(e) => setBotcheck(e.target.value)}
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          className="hidden"
        />
        {/* Step 0: Budget */}
        {!allMode && step === 0 && (
          <div key="step-0" className="lead-step-enter flex w-full flex-col items-center gap-4">
            <div className="flex w-full max-w-[720px] items-center justify-center gap-3.5">
              <span
                aria-hidden="true"
                className={`grid h-10 w-10 shrink-0 place-items-center rounded-full font-mono-num text-lg font-medium transition-all duration-200 ${
                  budget.trim()
                    ? 'scale-105 bg-[#f5f6f8] text-[#070708] shadow-[0_0_20px_rgba(245,246,248,0.22)]'
                    : 'bg-[#f5f6f8]/16 text-[#070708]'
                }`}
              >
                $
              </span>
              <input
                ref={budgetInputRef}
                type="text"
                value={budget}
                onChange={(e) => {
                  setBudget(e.target.value);
                  setError('');
                  triggerTypeBoost();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleNextBudget();
                  }
                }}
                aria-label="Your budget"
                placeholder="Your budget only"
                className="lead-step-input font-mono-num"
              />
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={handleNextBudget}
                className={`min-h-10 cursor-pointer rounded-full border px-6 py-2.5 text-[13.5px] font-medium transition-all duration-300 ${
                  budget.trim()
                    ? 'scale-100 border-white/35 bg-[#23262d] text-[#f5f6f8] opacity-100 shadow-[0_0_24px_rgba(255,255,255,0.1)] hover:bg-[#2d313b]'
                    : 'scale-95 border-white/12 bg-[#16181d] text-[#f5f6f8]/70 opacity-65 hover:border-white/25 hover:opacity-100'
                }`}
              >
                Okay, next
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerActionBurst();
                  setAllMode(true);
                  setError('');
                }}
                className="min-h-9 cursor-pointer px-3 py-1.5 text-xs font-medium text-[#9ca3af] transition-colors hover:text-[#f5f6f8]"
              >
                View all 3 fields
              </button>
            </div>
          </div>
        )}

        {/* Step 1: Email ID */}
        {!allMode && step === 1 && (
          <div key="step-1" className="lead-step-enter flex w-full flex-col items-center gap-4">
            <div className="flex w-full max-w-[720px] items-center justify-center gap-3.5">
              <span
                aria-hidden="true"
                className={`inline-flex shrink-0 transition-all duration-200 ${
                  email.trim() ? 'scale-105 text-[#f5f6f8]' : 'text-[#f5f6f8]/20'
                }`}
              >
                <Mail className="h-7 w-7" strokeWidth={1.8} />
              </span>
              <input
                ref={emailInputRef}
                type="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setError('');
                  triggerTypeBoost();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleNextEmail();
                  }
                }}
                aria-label="Your email id"
                placeholder="your email id"
                className="lead-step-input"
              />
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => goToStep(0)}
                className="min-h-9 cursor-pointer px-3 py-1.5 text-xs font-medium text-[#9ca3af] transition-colors hover:text-[#f5f6f8]"
              >
                Back
              </button>
              <button
                type="button"
                onClick={handleNextEmail}
                className={`min-h-10 cursor-pointer rounded-full border px-6 py-2.5 text-[13.5px] font-medium transition-all duration-300 ${
                  email.trim()
                    ? 'scale-100 border-white/35 bg-[#23262d] text-[#f5f6f8] opacity-100 shadow-[0_0_24px_rgba(255,255,255,0.1)] hover:bg-[#2d313b]'
                    : 'scale-95 border-white/12 bg-[#16181d] text-[#f5f6f8]/70 opacity-65 hover:border-white/25 hover:opacity-100'
                }`}
              >
                Okay, next
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerActionBurst();
                  setAllMode(true);
                  setError('');
                }}
                className="min-h-9 cursor-pointer px-3 py-1.5 text-xs font-medium text-[#9ca3af] transition-colors hover:text-[#f5f6f8]"
              >
                View all 3 fields
              </button>
            </div>
          </div>
        )}

        {/* Step 2: Mobile Number */}
        {!allMode && step === 2 && (
          <div key="step-2" className="lead-step-enter flex w-full flex-col items-center gap-4">
            <div className="flex w-full max-w-[720px] items-center justify-center gap-3.5">
              <span
                aria-hidden="true"
                className={`inline-flex shrink-0 transition-all duration-200 ${
                  mobile.trim() ? 'scale-105 text-[#f5f6f8]' : 'text-[#f5f6f8]/20'
                }`}
              >
                <Phone className="h-7 w-7" strokeWidth={1.8} />
              </span>
              <input
                ref={mobileInputRef}
                type="tel"
                inputMode="tel"
                value={mobile}
                onChange={(e) => {
                  setMobile(e.target.value);
                  setError('');
                  triggerTypeBoost();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleSubmit();
                  }
                }}
                aria-label="Your mobile or WhatsApp number"
                placeholder="your mobile / WhatsApp number"
                className="lead-step-input font-mono-num"
              />
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => goToStep(1)}
                className="min-h-9 cursor-pointer px-3 py-1.5 text-xs font-medium text-[#9ca3af] transition-colors hover:text-[#f5f6f8]"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={submitting}
                className={`min-h-10 cursor-pointer rounded-full border border-[#f5f6f8] bg-[#f5f6f8] px-6 py-2.5 text-[13.5px] font-semibold text-[#070708] transition-all duration-300 hover:bg-white disabled:opacity-60 ${
                  mobile.trim() ? 'scale-100 opacity-100 shadow-[0_0_24px_rgba(255,255,255,0.2)]' : 'scale-95 opacity-80'
                }`}
              >
                {submitting ? 'Sending...' : 'Send to WhatsApp'}
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerActionBurst();
                  setAllMode(true);
                  setError('');
                }}
                className="min-h-9 cursor-pointer px-3 py-1.5 text-xs font-medium text-[#9ca3af] transition-colors hover:text-[#f5f6f8]"
              >
                View all 3 fields
              </button>
            </div>
          </div>
        )}

        {/* All 3 fields at once mode */}
        {allMode && step < 3 && (
          <div
            key="step-all"
            className="lead-step-enter w-full max-w-[640px] rounded-2xl border border-white/12 bg-[#111215] p-4 sm:p-5"
          >
            <div className="flex flex-col gap-2.5 sm:gap-3.5">
              <div className="flex flex-col gap-1">
                <label htmlFor="all-budget" className="text-xs font-medium text-[#9ca3af]">
                  Budget
                </label>
                <input
                  id="all-budget"
                  type="text"
                  value={budget}
                  onChange={(e) => {
                    setBudget(e.target.value);
                    setError('');
                    triggerTypeBoost();
                  }}
                  placeholder="Your budget only"
                  className="min-h-9 w-full rounded-[10px] border border-white/12 bg-[#181a1f] px-3 py-2 text-[14px] text-[#f5f6f8] outline-none transition-colors focus:border-white/35 sm:min-h-11 sm:px-3.5 sm:py-2.5 sm:text-[15px]"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="all-email" className="text-xs font-medium text-[#9ca3af]">
                  Email ID
                </label>
                <input
                  id="all-email"
                  type="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setError('');
                    triggerTypeBoost();
                  }}
                  placeholder="your email id"
                  className="min-h-9 w-full rounded-[10px] border border-white/12 bg-[#181a1f] px-3 py-2 text-[14px] text-[#f5f6f8] outline-none transition-colors focus:border-white/35 sm:min-h-11 sm:px-3.5 sm:py-2.5 sm:text-[15px]"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="all-mobile" className="text-xs font-medium text-[#9ca3af]">
                  Mobile / WhatsApp Number
                </label>
                <input
                  id="all-mobile"
                  type="tel"
                  value={mobile}
                  onChange={(e) => {
                    setMobile(e.target.value);
                    setError('');
                    triggerTypeBoost();
                  }}
                  placeholder="your mobile / WhatsApp number"
                  className="min-h-9 w-full rounded-[10px] border border-white/12 bg-[#181a1f] px-3 py-2 text-[14px] text-[#f5f6f8] outline-none transition-colors focus:border-white/35 sm:min-h-11 sm:px-3.5 sm:py-2.5 sm:text-[15px]"
                />
              </div>

              <div className="mt-1 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => goToStep(0)}
                  className="min-h-9 cursor-pointer px-3 py-1.5 text-xs font-medium text-[#9ca3af] transition-colors hover:text-[#f5f6f8]"
                >
                  Step-by-step view
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-10 cursor-pointer rounded-full border border-[#f5f6f8] bg-[#f5f6f8] px-6 py-2.5 text-[13.5px] font-semibold text-[#070708] transition hover:bg-white disabled:opacity-60"
                >
                  {submitting ? 'Sending...' : 'Send to WhatsApp'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Step 3: Confirmation */}
        {step === 3 && (
          <div key="step-3" className="lead-step-enter flex w-full flex-col items-center gap-4 text-center">
            <div className="lead-check-pop grid h-11 w-11 place-items-center rounded-full bg-[#f5f6f8] text-[#070708]">
              <Check className="h-5 w-5" strokeWidth={2.5} aria-hidden="true" />
            </div>
            <h3 className="text-[clamp(26px,3vw,38px)] leading-tight font-semibold tracking-tight text-[#f5f6f8]">
              Submission <span className="font-medium text-[#f5f6f8]/48">received!</span>
            </h3>
            <p className="text-sm text-[#9ca3af] md:text-[15px]">
              We&apos;ll reach out on WhatsApp &amp; email shortly.
            </p>
            <div className="font-mono-num flex flex-col items-center gap-1 text-xs text-[#9ca3af]">
              <span>
                budget: <strong className="font-medium text-[#f5f6f8]">{submittedSummary?.budget}</strong>
              </span>
              <span>
                email: <strong className="font-medium text-[#f5f6f8]">{submittedSummary?.email}</strong>
              </span>
              <span>
                mobile: <strong className="font-medium text-[#f5f6f8]">{submittedSummary?.phone}</strong>
              </span>
            </div>
            {statusNote && <p className="text-xs text-[#22c55e]">{statusNote}</p>}
            <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-10 items-center rounded-full bg-[#f5f6f8] px-6 py-2.5 text-[13.5px] font-semibold text-[#070708] transition hover:bg-white"
              >
                Open WhatsApp chat now
              </a>
              <button
                type="button"
                onClick={handleReset}
                className="min-h-10 cursor-pointer rounded-full border border-white/15 bg-[#1d1f24] px-6 py-2.5 text-[13.5px] font-medium text-[#f5f6f8] transition hover:border-white/30 hover:bg-[#272a31]"
              >
                Submit another
              </button>
            </div>
          </div>
        )}

        {error && (
          <p className="text-center text-xs text-red-400" role="alert">
            {error}
          </p>
        )}

        {step < 3 && (
          <div className="flex items-center justify-center gap-3.5 text-xs text-[#9ca3af]">
            <span className="inline-flex items-center gap-1.5" aria-hidden="true">
              {[0, 1, 2].map((dotIdx) => {
                const isActive = !allMode && step === dotIdx;
                const isDone = allMode || dotIdx < step;
                return (
                  <span
                    key={dotIdx}
                    className={`h-1.5 rounded-full transition-all duration-200 ${
                      isActive
                        ? 'w-[18px] bg-[#f5f6f8]'
                        : isDone
                          ? 'w-1.5 bg-[#f5f6f8]/60'
                          : 'w-1.5 bg-white/20'
                    }`}
                  />
                );
              })}
            </span>
            <span>
              {allMode
                ? 'All 3 fields · Budget, Email & Mobile'
                : step === 0
                  ? 'Step 1 of 3 · Budget'
                  : step === 1
                    ? 'Step 2 of 3 · Email ID'
                    : 'Step 3 of 3 · Mobile / WhatsApp'}
            </span>
          </div>
        )}
      </form>

      {/* Continuous speed-scrolling horizontal visual strip (accelerates on typing, actions & scroll; fades out on confirmation) */}
      <div
        ref={stripWrapRef}
        className="relative z-10 w-full shrink-0 pt-2 sm:pt-3"
        style={{ willChange: 'transform, opacity' }}
      >
        {!reducedMotion ? (
          <div
            className={`lead-card-strip pointer-events-none mx-auto w-full overflow-hidden transition-all duration-500 ${
              step === 3
                ? 'mt-0 max-h-0 scale-95 opacity-0'
                : 'mt-0 max-h-[180px] scale-100 opacity-100'
            }`}
            aria-hidden="true"
          >
            <div ref={stripTrackRef} className="lead-card-track h-[88px] sm:h-[120px] md:h-[168px]">
              {[0, 1, 2].map((copyIdx) => (
                <div
                  key={copyIdx}
                  ref={copyIdx === 0 ? stripGroupRef : undefined}
                  className="flex shrink-0 items-center gap-3 pr-3 sm:gap-4 sm:pr-4 md:gap-7 md:pr-7"
                >
                  {SITE_CONFIG.CARD_ITEMS.map((item, idx) => {
                    const activeSrc = manifestReady ? getCardImage(item.slotIndex) : '';
                    const showImg = Boolean(activeSrc) && !failedCards[idx];
                    return (
                      <div
                        key={`${copyIdx}-${item.id}`}
                        className={`relative h-[78px] w-[118px] shrink-0 overflow-hidden rounded-[10px] border bg-[#111215] transition-colors duration-300 sm:h-[104px] sm:w-[156px] md:h-[144px] md:w-[216px] md:rounded-[14px] ${
                          isTyping ? 'border-white/25' : 'border-white/12'
                        }`}
                      >
                        {showImg ? (
                          <img
                            src={activeSrc}
                            alt={CARD_LABELS[idx] || SITE_CONFIG.BRAND_NAME}
                            decoding="async"
                            onError={() => {
                              warnCardImageOnce('Strip card image failed to load:', activeSrc);
                              setFailedCards((prev) => ({ ...prev, [idx]: true }));
                            }}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div
                            className="flex h-full w-full items-center justify-center p-4 text-center text-xs text-[#9ca3af]"
                            style={{ backgroundColor: item.fallbackColor }}
                          >
                            {CARD_LABELS[idx]}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto mt-2 max-w-[680px] overflow-hidden rounded-[14px] border border-white/12">
            {(() => {
              const posterSrc = manifestReady ? getCardImage(SITE_CONFIG.POSTER_SLOT_INDEX) : '';
              return posterSrc && !posterFailed ? (
                <img
                  src={posterSrc}
                  alt="Web IFC showcase preview"
                  decoding="async"
                  onError={() => {
                    warnCardImageOnce('Poster image failed to load:', posterSrc);
                    setPosterFailed(true);
                  }}
                  className="aspect-video max-h-[144px] w-full object-cover"
                />
              ) : (
              <div
                className="flex aspect-video max-h-[144px] w-full items-center justify-center p-4 text-center text-xs text-[#9ca3af]"
                style={{ backgroundColor: SITE_CONFIG.POSTER_FALLBACK_COLOR }}
              >
                {SITE_CONFIG.BRAND_NAME}
              </div>
              );
            })()}
          </div>
        )}
      </div>
    </section>
  );
}
