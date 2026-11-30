import { useCallback, useEffect, useRef, useState } from 'react';

export const VOICE = {
  ENABLED: true,
  COMPANY_NAME: 'Web IFC',
  WELCOME_TEXT: 'Welcome to Web I F C. Ask me anything about our company.',
  RATE: 0.92,
  PITCH: 1.0,
  VOLUME: 1,
  ENTER_GATE: false,
  WELCOME_AUDIO: '',
} as const;

const WELCOME_SESSION_KEY = 'webifc_footer_welcome_played';
const MAX_CHUNK_CHARS = 160;

// Module-level session tracking (works even if sessionStorage is unavailable)
let welcomePlayedInModule = false;
let globalAudioUnlocked = false;

const MALE_VOICE_RE =
  /\b(david|mark|daniel|george|alex|fred|guy|ryan|thomas|oliver|james|john|paul|michael|william|robert|richard|charles|joseph|christopher|matthew|andrew|peter|arthur|brian|eric|kevin|steve|steven|valluvar|rishi|male)\b/i;

const PREFERRED_FEMALE_TIER1 = ['aria', 'jenny', 'sonia', 'libby'];
const PREFERRED_FEMALE_TIER2 = ['google uk english female', 'google us english'];
const PREFERRED_FEMALE_TIER3 = ['samantha', 'karen', 'moira', 'tessa', 'serena', 'zira'];
const FEMALE_HINT_RE =
  /\b(female|woman|girl|natural|hazel|susan|kate|catherine|victoria|kathy|allison|ava|emma|fiona|veena|clara|olivia|michelle|molly|neerja|natasha|chloe|hannah|maisie|saffron|linda|heather|ellen|monica|laura|julie|nicole|paulina|amelie|alice|anna|maria|nora|sara|sarah)\b/i;

const TAMIL_CHAR_RE = /[\u0B80-\u0BFF]/;

function hasPlayedWelcome(): boolean {
  if (welcomePlayedInModule) return true;
  try {
    return window.sessionStorage.getItem(WELCOME_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

function markWelcomePlayed(): void {
  welcomePlayedInModule = true;
  try {
    window.sessionStorage.setItem(WELCOME_SESSION_KEY, '1');
  } catch {
    // Fallback to module variable only
  }
}

export function cleanTextForSpeech(raw: string): string {
  return raw
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\bwww\.\S+/gi, ' ')
    .replace(/[*#_`>~|]+/g, ' ')
    .replace(/(^|\s)[•◦▪▫–—-]+\s+/gm, '$1')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function splitSpeechChunks(text: string, maxLen = MAX_CHUNK_CHARS): string[] {
  const cleaned = cleanTextForSpeech(text);
  if (!cleaned) return [];

  const sentences = cleaned.split(/(?<=[.!?।])\s+/);
  const chunks: string[] = [];

  for (const sentence of sentences) {
    const trimmed = sentence.trim();
    if (!trimmed) continue;

    if (trimmed.length <= maxLen) {
      chunks.push(trimmed);
      continue;
    }

    let rest = trimmed;
    while (rest.length > maxLen) {
      const slice = rest.slice(0, maxLen);
      let breakIdx = Math.max(slice.lastIndexOf(', '), slice.lastIndexOf('; '), slice.lastIndexOf(' '));
      if (breakIdx < Math.floor(maxLen * 0.4)) {
        breakIdx = maxLen;
      }
      const part = rest.slice(0, breakIdx).trim();
      if (part) chunks.push(part);
      rest = rest.slice(breakIdx).trim();
    }
    if (rest) chunks.push(rest);
  }

  return chunks;
}

function pickEnglishFemaleVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const enVoices = voices.filter((v) => v.lang.toLowerCase().startsWith('en'));
  const nonMaleEn = enVoices.filter((v) => !MALE_VOICE_RE.test(v.name));
  const pool = nonMaleEn.length > 0 ? nonMaleEn : [];

  for (const token of PREFERRED_FEMALE_TIER1) {
    const match = pool.find((v) => v.name.toLowerCase().includes(token));
    if (match) return match;
  }

  const naturalFemale = pool.find(
    (v) => v.name.toLowerCase().includes('natural') && FEMALE_HINT_RE.test(v.name),
  );
  if (naturalFemale) return naturalFemale;

  const anyNaturalNonMale = pool.find((v) => v.name.toLowerCase().includes('natural'));
  if (anyNaturalNonMale) return anyNaturalNonMale;

  for (const token of PREFERRED_FEMALE_TIER2) {
    const match = pool.find((v) => v.name.toLowerCase().includes(token));
    if (match) return match;
  }

  for (const token of PREFERRED_FEMALE_TIER3) {
    const match = pool.find((v) => v.name.toLowerCase().includes(token));
    if (match) return match;
  }

  const hintedFemale = pool.find((v) => FEMALE_HINT_RE.test(v.name));
  if (hintedFemale) return hintedFemale;

  const defaultNonMale = pool.find((v) => v.default);
  if (defaultNonMale) return defaultNonMale;

  return pool[0] ?? null;
}

function pickTamilVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const tamilVoices = voices.filter(
    (v) =>
      v.lang.toLowerCase().startsWith('ta') ||
      v.name.toLowerCase().includes('tamil') ||
      v.name.includes('தமிழ்'),
  );
  if (tamilVoices.length === 0) return null;

  const preferred = tamilVoices.find(
    (v) =>
      v.name.toLowerCase().includes('pallavi') ||
      v.name.toLowerCase().includes('google') ||
      FEMALE_HINT_RE.test(v.name),
  );
  if (preferred) return preferred;

  const nonMale = tamilVoices.find((v) => !MALE_VOICE_RE.test(v.name));
  return nonMale ?? tamilVoices[0];
}

export interface UseSpeechOptions {
  footerRef: React.RefObject<HTMLElement | null>;
  chatContainerRef: React.RefObject<HTMLElement | null>;
}

export function useSpeech({ footerRef, chatContainerRef }: UseSpeechOptions) {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(true);
  const [isSupported, setIsSupported] = useState<boolean>(false);

  const voiceEnabledRef = useRef(voiceEnabled);
  voiceEnabledRef.current = voiceEnabled;

  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
  voicesRef.current = voices;

  const speechGenRef = useRef(0);
  const keepAliveTimerRef = useRef<number | null>(null);
  const welcomeAudioRef = useRef<HTMLAudioElement | null>(null);
  const welcomePendingRef = useRef(false);
  const chatVisibleRef = useRef(false);
  const replyActiveRef = useRef(false);
  const leaveCancelTimerRef = useRef<number | null>(null);

  const clearKeepAlive = useCallback(() => {
    if (keepAliveTimerRef.current !== null) {
      window.clearInterval(keepAliveTimerRef.current);
      keepAliveTimerRef.current = null;
    }
  }, []);

  const stopWelcomeAudioElement = useCallback(() => {
    const audio = welcomeAudioRef.current;
    if (audio) {
      try {
        audio.pause();
        audio.currentTime = 0;
      } catch {
        // ignore audio reset error
      }
      welcomeAudioRef.current = null;
    }
  }, []);

  const cancelSpeech = useCallback(() => {
    speechGenRef.current += 1;
    replyActiveRef.current = false;
    clearKeepAlive();
    stopWelcomeAudioElement();

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore cancel failure
      }
    }
  }, [clearKeepAlive, stopWelcomeAudioElement]);

  const speakUtteranceQueue = useCallback(
    (rawText: string, isReply: boolean) => {
      if (!VOICE.ENABLED || !voiceEnabledRef.current) return;
      if (!globalAudioUnlocked) return;
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

      const availableVoices =
        voicesRef.current.length > 0 ? voicesRef.current : window.speechSynthesis.getVoices();
      if (availableVoices.length === 0) return;

      const chunks = splitSpeechChunks(rawText);
      if (chunks.length === 0) return;

      cancelSpeech();
      const myGen = speechGenRef.current;
      replyActiveRef.current = isReply;

      const hasTamil = TAMIL_CHAR_RE.test(rawText);
      const tamilVoice = hasTamil ? pickTamilVoice(availableVoices) : null;
      const englishVoice = pickEnglishFemaleVoice(availableVoices);

      let index = 0;

      const finishAll = () => {
        if (speechGenRef.current !== myGen) return;
        replyActiveRef.current = false;
        clearKeepAlive();
      };

      const speakNext = () => {
        if (speechGenRef.current !== myGen || !voiceEnabledRef.current || document.hidden) {
          finishAll();
          return;
        }
        if (index >= chunks.length) {
          finishAll();
          return;
        }

        const chunkText = chunks[index++];
        const utterance = new SpeechSynthesisUtterance(chunkText);
        utterance.rate = VOICE.RATE;
        utterance.pitch = VOICE.PITCH;
        utterance.volume = VOICE.VOLUME;

        if (hasTamil && tamilVoice) {
          utterance.lang = 'ta-IN';
          utterance.voice = tamilVoice;
        } else if (englishVoice) {
          utterance.voice = englishVoice;
          utterance.lang = englishVoice.lang || 'en-US';
        } else {
          utterance.lang = 'en-US';
        }

        clearKeepAlive();
        let ended = false;

        keepAliveTimerRef.current = window.setInterval(() => {
          if (ended || speechGenRef.current !== myGen) {
            clearKeepAlive();
            return;
          }
          try {
            if (window.speechSynthesis.speaking) {
              window.speechSynthesis.pause();
              window.speechSynthesis.resume();
            }
          } catch {
            // ignore keep-alive error
          }
        }, 10000);

        utterance.onend = () => {
          ended = true;
          clearKeepAlive();
          if (speechGenRef.current === myGen) {
            speakNext();
          }
        };

        utterance.onerror = () => {
          ended = true;
          clearKeepAlive();
          if (speechGenRef.current === myGen) {
            speakNext();
          }
        };

        try {
          window.speechSynthesis.speak(utterance);
        } catch {
          finishAll();
        }
      };

      speakNext();
    },
    [cancelSpeech, clearKeepAlive],
  );

  const playWelcome = useCallback(() => {
    if (!VOICE.ENABLED || !voiceEnabledRef.current) return;
    if (!globalAudioUnlocked || !chatVisibleRef.current) return;
    if (hasPlayedWelcome() || replyActiveRef.current) return;

    welcomePendingRef.current = false;
    markWelcomePlayed();

    if (VOICE.WELCOME_AUDIO) {
      try {
        stopWelcomeAudioElement();
        const audio = new Audio(VOICE.WELCOME_AUDIO);
        audio.volume = VOICE.VOLUME;
        welcomeAudioRef.current = audio;

        const fallbackToSpeech = () => {
          if (welcomeAudioRef.current === audio) {
            welcomeAudioRef.current = null;
          }
          if (!replyActiveRef.current && voiceEnabledRef.current && !document.hidden) {
            speakUtteranceQueue(VOICE.WELCOME_TEXT, false);
          }
        };

        audio.addEventListener('error', fallbackToSpeech, { once: true });
        audio.addEventListener(
          'ended',
          () => {
            if (welcomeAudioRef.current === audio) {
              welcomeAudioRef.current = null;
            }
          },
          { once: true },
        );

        audio.play().catch(fallbackToSpeech);
        return;
      } catch {
        // Fall back to Web Speech API
      }
    }

    speakUtteranceQueue(VOICE.WELCOME_TEXT, false);
  }, [speakUtteranceQueue, stopWelcomeAudioElement]);

  const unlockSpeech = useCallback(() => {
    if (!VOICE.ENABLED) return;
    const wasUnlocked = globalAudioUnlocked;
    globalAudioUnlocked = true;

    if (!wasUnlocked && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        const silent = new SpeechSynthesisUtterance('');
        silent.volume = 0;
        window.speechSynthesis.speak(silent);
      } catch {
        // ignore iOS Safari unlock error
      }
    }

    if (welcomePendingRef.current && chatVisibleRef.current && !hasPlayedWelcome()) {
      playWelcome();
    }
  }, [playWelcome]);

  const speakReply = useCallback(
    (text: string) => {
      welcomePendingRef.current = false;
      stopWelcomeAudioElement();
      if (!VOICE.ENABLED || !voiceEnabledRef.current) return;
      if (!globalAudioUnlocked) return;
      speakUtteranceQueue(text, true);
    },
    [speakUtteranceQueue, stopWelcomeAudioElement],
  );

  const toggleVoice = useCallback(() => {
    unlockSpeech();
    setVoiceEnabled((prev) => {
      const next = !prev;
      voiceEnabledRef.current = next;
      if (!next) {
        cancelSpeech();
      }
      return next;
    });
  }, [cancelSpeech, unlockSpeech]);

  // Load voices & detect browser support
  useEffect(() => {
    if (!VOICE.ENABLED || typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setIsSupported(false);
      return;
    }

    const syncVoices = () => {
      try {
        const list = window.speechSynthesis.getVoices();
        setVoices(list);
        setIsSupported(list.length > 0);
        if (
          list.length > 0 &&
          welcomePendingRef.current &&
          globalAudioUnlocked &&
          chatVisibleRef.current &&
          !hasPlayedWelcome()
        ) {
          playWelcome();
        }
      } catch {
        setIsSupported(false);
      }
    };

    syncVoices();
    const synth = window.speechSynthesis;
    synth.addEventListener('voiceschanged', syncVoices);

    return () => {
      synth.removeEventListener('voiceschanged', syncVoices);
    };
  }, [playWelcome]);

  // First user-interaction unlock listener (pointerdown, touchend, keydown)
  useEffect(() => {
    if (!VOICE.ENABLED || typeof window === 'undefined') return;
    if (globalAudioUnlocked) return;

    const onFirstGesture = () => {
      unlockSpeech();
      window.removeEventListener('pointerdown', onFirstGesture);
      window.removeEventListener('touchend', onFirstGesture);
      window.removeEventListener('keydown', onFirstGesture);
    };

    window.addEventListener('pointerdown', onFirstGesture, { passive: true, once: true });
    window.addEventListener('touchend', onFirstGesture, { passive: true, once: true });
    window.addEventListener('keydown', onFirstGesture, { passive: true, once: true });

    return () => {
      window.removeEventListener('pointerdown', onFirstGesture);
      window.removeEventListener('touchend', onFirstGesture);
      window.removeEventListener('keydown', onFirstGesture);
    };
  }, [unlockSpeech]);

  // Observe chat container visibility for one-time welcome voice (threshold 0.35)
  useEffect(() => {
    const el = chatContainerRef.current;
    if (!el || !VOICE.ENABLED) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((e) => e.isIntersecting && e.intersectionRatio >= 0.35);
        chatVisibleRef.current = visible;
        if (visible && !hasPlayedWelcome()) {
          welcomePendingRef.current = true;
          if (globalAudioUnlocked) {
            playWelcome();
          }
        }
      },
      { threshold: [0, 0.35] },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [chatContainerRef, playWelcome]);

  // Cancel speech if footer leaves screen for > 1 second, or when tab becomes hidden, or on unmount
  useEffect(() => {
    const el = footerRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((e) => e.isIntersecting);
        if (visible) {
          if (leaveCancelTimerRef.current !== null) {
            window.clearTimeout(leaveCancelTimerRef.current);
            leaveCancelTimerRef.current = null;
          }
        } else if (leaveCancelTimerRef.current === null) {
          leaveCancelTimerRef.current = window.setTimeout(() => {
            leaveCancelTimerRef.current = null;
            cancelSpeech();
          }, 1000);
        }
      },
      { threshold: 0.01 },
    );

    const onVisibility = () => {
      if (document.hidden) {
        cancelSpeech();
      }
    };

    observer.observe(el);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      if (leaveCancelTimerRef.current !== null) {
        window.clearTimeout(leaveCancelTimerRef.current);
        leaveCancelTimerRef.current = null;
      }
      cancelSpeech();
    };
  }, [cancelSpeech, footerRef]);

  return {
    speechSupported: VOICE.ENABLED && isSupported,
    voiceEnabled,
    toggleVoice,
    speakReply,
    cancelSpeech,
    unlockSpeech,
  };
}
