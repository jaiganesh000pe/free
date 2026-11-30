export type AudioMode = 'none' | 'hero' | 'calm';

interface WhalePhrase {
  startFreq: number;
  peakFreq: number;
  endFreq: number;
  duration: number;
  harmonicMix: number;
}

// Slow, serene distant whale calls for deep underwater Start / About / AI soundtrack
const WHALE_PHRASES: WhalePhrase[] = [
  { startFreq: 118, peakFreq: 164, endFreq: 98, duration: 4.2, harmonicMix: 0.14 },
  { startFreq: 146, peakFreq: 192, endFreq: 122, duration: 3.8, harmonicMix: 0.12 },
  { startFreq: 96, peakFreq: 138, endFreq: 86, duration: 4.8, harmonicMix: 0.16 },
  { startFreq: 132, peakFreq: 174, endFreq: 108, duration: 4.4, harmonicMix: 0.13 },
];

// Index / Hero Open Ocean volume calibrated to ~12% of its original 0.58 max gain
const HERO_OCEAN_MAX_GAIN = 0.07;

export class AmbientAudio {
  private ctx: AudioContext | null = null;
  private desiredMode: AudioMode = 'hero';
  private activeMode: AudioMode = 'none';
  private mutedByUser = false;
  private hasUserActivation = false;
  private reducedMotion = false;
  private onStatusChange?: (playing: boolean, mode: AudioMode) => void;

  // Index / Hero Open Ocean nodes
  private oceanMasterGain: GainNode | null = null;
  private oceanNoiseSource: AudioBufferSourceNode | null = null;
  private oceanOscs: OscillatorNode[] = [];

  // Start + About + Ask AI shared deep underwater + light whale sound nodes
  private waterMasterGain: GainNode | null = null;
  private waterNoiseSource: AudioBufferSourceNode | null = null;
  private waterOscs: OscillatorNode[] = [];
  private whaleDelayA: DelayNode | null = null;
  private whaleDelayB: DelayNode | null = null;
  private whaleDelayLp: BiquadFilterNode | null = null;
  private whaleDelayFb: GainNode | null = null;
  private whaleCallTimer: number | null = null;
  private whalePhraseIdx = 0;

  constructor(onStatusChange?: (playing: boolean, mode: AudioMode) => void) {
    this.onStatusChange = onStatusChange;
    this.reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }
  }

  private emitStatus() {
    this.onStatusChange?.(this.activeMode !== 'none', this.activeMode);
  }

  private ensureContext(): AudioContext | null {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().then(() => {
        this.syncPlayback();
      });
    }
    return this.ctx;
  }

  private onVisibilityChange = () => {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (document.hidden) {
      if (this.oceanMasterGain) {
        this.oceanMasterGain.gain.cancelScheduledValues(now);
        this.oceanMasterGain.gain.setTargetAtTime(0.0001, now, 0.14);
      }
      if (this.waterMasterGain) {
        this.waterMasterGain.gain.cancelScheduledValues(now);
        this.waterMasterGain.gain.setTargetAtTime(0.0001, now, 0.14);
      }
    } else if (!this.mutedByUser) {
      if (this.activeMode === 'hero' && this.oceanMasterGain) {
        this.oceanMasterGain.gain.cancelScheduledValues(now);
        this.oceanMasterGain.gain.setTargetAtTime(HERO_OCEAN_MAX_GAIN, now, 0.65);
      }
      if (this.activeMode === 'calm' && this.waterMasterGain) {
        this.waterMasterGain.gain.cancelScheduledValues(now);
        this.waterMasterGain.gain.setTargetAtTime(0.24, now, 0.8);
      }
    }
  };

  /**
   * Unlocks Web Audio on the first valid user interaction anywhere in the page
   * and starts whichever mode matches the current scroll section.
   */
  handleUserInteraction(): boolean {
    if (this.reducedMotion) return false;
    this.hasUserActivation = true;
    const ctx = this.ensureContext();
    if (!ctx) return false;
    if (!this.mutedByUser) {
      this.syncPlayback();
    }
    return this.activeMode !== 'none';
  }

  isUnlocked(): boolean {
    return this.hasUserActivation && this.ctx?.state === 'running';
  }

  /**
   * Switches seamlessly between Index Open Ocean ('hero') and Start/About/AI
   * deep underwater lightly water + slow whale sound ('calm').
   */
  setDesiredMode(mode: AudioMode) {
    if (
      this.desiredMode === mode &&
      (this.activeMode === mode || mode === 'none' || this.mutedByUser)
    ) {
      return;
    }
    this.desiredMode = mode;
    this.syncPlayback();
  }

  private syncPlayback() {
    if (this.reducedMotion || this.mutedByUser || this.desiredMode === 'none') {
      this.stopAll();
      return;
    }

    if (!this.hasUserActivation) {
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx) return;

    if (this.desiredMode === 'hero') {
      if (this.activeMode === 'calm') {
        this.stopDeepUnderwaterWhale();
      }
      if (this.activeMode !== 'hero') {
        this.startHeroOpenOcean(ctx);
      }
    } else if (this.desiredMode === 'calm') {
      if (this.activeMode === 'hero') {
        this.stopHeroOpenOcean();
      }
      if (this.activeMode !== 'calm') {
        this.startDeepUnderwaterWhale(ctx);
      }
    }
  }

  toggle(): boolean {
    this.hasUserActivation = true;
    if (this.activeMode !== 'none') {
      this.mutedByUser = true;
      this.stopAll();
      return false;
    }
    this.mutedByUser = false;
    const ctx = this.ensureContext();
    if (!ctx) return false;
    if (this.desiredMode === 'none') {
      this.desiredMode = 'hero';
    }
    this.syncPlayback();
    return this.activeMode !== 'none';
  }

  isPlaying(): boolean {
    return this.activeMode !== 'none';
  }

  getActiveMode(): AudioMode {
    return this.activeMode;
  }

  private createOceanBrownPinkBuffer(ctx: AudioContext, seconds = 6): AudioBuffer {
    const sampleRate = ctx.sampleRate || 44100;
    const bufferLen = sampleRate * seconds;
    const buffer = ctx.createBuffer(1, bufferLen, sampleRate);
    const data = buffer.getChannelData(0);

    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let brown = 0;

    for (let i = 0; i < bufferLen; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      const pink = (b0 + b1 + b2 + white * 0.08) * 0.25;
      brown = (brown + white * 0.02) / 1.02;
      data[i] = Math.max(-1, Math.min(1, pink * 0.65 + brown * 1.45));
    }
    return buffer;
  }

  /**
   * Open Ocean waves sound for the Index / Hero page:
   * Slow deep ocean swells (~9s & ~11.5s overlapping wave cycles) + distant horizon sea wash.
   */
  private startHeroOpenOcean(ctx: AudioContext) {
    const now = ctx.currentTime;

    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(HERO_OCEAN_MAX_GAIN, now + 1.5);
    master.connect(ctx.destination);
    this.oceanMasterGain = master;

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = this.createOceanBrownPinkBuffer(ctx, 6);
    noiseSrc.loop = true;

    // 1. Deep Open-Ocean Rolling Swell (~9.2 s wave surge cycle)
    const swellLp = ctx.createBiquadFilter();
    swellLp.type = 'lowpass';
    swellLp.frequency.setValueAtTime(190, now);
    swellLp.Q.setValueAtTime(0.45, now);

    const swellGain = ctx.createGain();
    swellGain.gain.setValueAtTime(0.11, now);

    const swellLfo = ctx.createOscillator();
    swellLfo.type = 'sine';
    swellLfo.frequency.setValueAtTime(0.108, now);
    const swellFreqDepth = ctx.createGain();
    swellFreqDepth.gain.setValueAtTime(95, now);
    swellLfo.connect(swellFreqDepth);
    swellFreqDepth.connect(swellLp.frequency);

    const swellAmpDepth = ctx.createGain();
    swellAmpDepth.gain.setValueAtTime(0.065, now);
    swellLfo.connect(swellAmpDepth);
    swellAmpDepth.connect(swellGain.gain);

    noiseSrc.connect(swellLp);
    swellLp.connect(swellGain);
    swellGain.connect(master);

    // 2. Overlapping Mid Surf Wash (~11.8 s staggered cycle)
    const surfBp = ctx.createBiquadFilter();
    surfBp.type = 'bandpass';
    surfBp.frequency.setValueAtTime(420, now);
    surfBp.Q.setValueAtTime(0.42, now);

    const surfGain = ctx.createGain();
    surfGain.gain.setValueAtTime(0.048, now);

    const surfLfo = ctx.createOscillator();
    surfLfo.type = 'sine';
    surfLfo.frequency.setValueAtTime(0.085, now);
    const surfFreqDepth = ctx.createGain();
    surfFreqDepth.gain.setValueAtTime(185, now);
    surfLfo.connect(surfFreqDepth);
    surfFreqDepth.connect(surfBp.frequency);

    const surfAmpDepth = ctx.createGain();
    surfAmpDepth.gain.setValueAtTime(0.032, now);
    surfLfo.connect(surfAmpDepth);
    surfAmpDepth.connect(surfGain.gain);

    noiseSrc.connect(surfBp);
    surfBp.connect(surfGain);
    surfGain.connect(master);

    // 3. Soft Open-Sea Horizon Mist (~16 s gentle breath)
    const mistBp = ctx.createBiquadFilter();
    mistBp.type = 'bandpass';
    mistBp.frequency.setValueAtTime(1150, now);
    mistBp.Q.setValueAtTime(0.45, now);

    const mistGain = ctx.createGain();
    mistGain.gain.setValueAtTime(0.014, now);

    const mistLfo = ctx.createOscillator();
    mistLfo.type = 'sine';
    mistLfo.frequency.setValueAtTime(0.062, now);
    const mistAmpDepth = ctx.createGain();
    mistAmpDepth.gain.setValueAtTime(0.008, now);
    mistLfo.connect(mistAmpDepth);
    mistAmpDepth.connect(mistGain.gain);

    noiseSrc.connect(mistBp);
    mistBp.connect(mistGain);
    mistGain.connect(master);

    // 4. Deep ocean sub-horizon drone (68 Hz + 102 Hz)
    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.004, now);
    subGain.connect(master);

    const sub68 = ctx.createOscillator();
    sub68.type = 'sine';
    sub68.frequency.setValueAtTime(68, now);
    sub68.connect(subGain);

    const sub102 = ctx.createOscillator();
    sub102.type = 'sine';
    sub102.frequency.setValueAtTime(102, now);
    sub102.connect(subGain);

    noiseSrc.start(now);
    swellLfo.start(now);
    surfLfo.start(now);
    mistLfo.start(now);
    sub68.start(now);
    sub102.start(now);

    this.oceanNoiseSource = noiseSrc;
    this.oceanOscs = [swellLfo, surfLfo, mistLfo, sub68, sub102];
    this.activeMode = 'hero';
    this.emitStatus();
  }

  private stopHeroOpenOcean() {
    if (!this.ctx || !this.oceanMasterGain) {
      if (this.activeMode === 'hero') {
        this.activeMode = 'none';
        this.emitStatus();
      }
      return;
    }

    const now = this.ctx.currentTime;
    this.oceanMasterGain.gain.cancelScheduledValues(now);
    this.oceanMasterGain.gain.setValueAtTime(Math.max(0.0001, this.oceanMasterGain.gain.value), now);
    this.oceanMasterGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);

    const oldOscs = [...this.oceanOscs];
    const oldNoise = this.oceanNoiseSource;
    const oldMaster = this.oceanMasterGain;
    this.oceanOscs = [];
    this.oceanNoiseSource = null;
    this.oceanMasterGain = null;
    if (this.activeMode === 'hero') {
      this.activeMode = 'none';
      this.emitStatus();
    }

    window.setTimeout(() => {
      try {
        oldNoise?.stop();
        oldNoise?.disconnect();
      } catch {
        // ignore
      }
      oldOscs.forEach((o) => {
        try {
          o.stop();
          o.disconnect();
        } catch {
          // ignore
        }
      });
      try {
        oldMaster.disconnect();
      } catch {
        // ignore
      }
    }, 480);
  }

  /**
   * Shared calm, lightly deep underwater ambience with slow, smooth, slightly present
   * distant whale vocalizations across Start, About, and Ask AI pages.
   */
  private startDeepUnderwaterWhale(ctx: AudioContext) {
    const now = ctx.currentTime;
    this.whalePhraseIdx = 0;

    // Gentle, lightly submerged level (~0.24) so it stays deeply relaxing
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(0.24, now + 1.8);
    master.connect(ctx.destination);
    this.waterMasterGain = master;

    // 1. Lightly Deep Underwater Hush (submerged brown/pink water noise filtered warm & deep)
    const waterSrc = ctx.createBufferSource();
    waterSrc.buffer = this.createOceanBrownPinkBuffer(ctx, 6);
    waterSrc.loop = true;

    const deepWaterLp = ctx.createBiquadFilter();
    deepWaterLp.type = 'lowpass';
    deepWaterLp.frequency.setValueAtTime(135, now);
    deepWaterLp.Q.setValueAtTime(0.68, now);

    const deepWaterGain = ctx.createGain();
    deepWaterGain.gain.setValueAtTime(0.18, now);

    const depthDriftLfo = ctx.createOscillator();
    depthDriftLfo.type = 'sine';
    depthDriftLfo.frequency.setValueAtTime(0.065, now);
    const depthFilterDepth = ctx.createGain();
    depthFilterDepth.gain.setValueAtTime(42, now);
    depthDriftLfo.connect(depthFilterDepth);
    depthFilterDepth.connect(deepWaterLp.frequency);

    waterSrc.connect(deepWaterLp);
    deepWaterLp.connect(deepWaterGain);
    deepWaterGain.connect(master);

    // 2. Soft Mid-Depth Underwater Drift Current (~240 Hz gently pulsing)
    const currentBp = ctx.createBiquadFilter();
    currentBp.type = 'bandpass';
    currentBp.frequency.setValueAtTime(240, now);
    currentBp.Q.setValueAtTime(0.55, now);

    const currentGain = ctx.createGain();
    currentGain.gain.setValueAtTime(0.042, now);

    const currentLfo = ctx.createOscillator();
    currentLfo.type = 'sine';
    currentLfo.frequency.setValueAtTime(0.048, now);
    const currentAmpDepth = ctx.createGain();
    currentAmpDepth.gain.setValueAtTime(0.018, now);
    currentLfo.connect(currentAmpDepth);
    currentAmpDepth.connect(currentGain.gain);

    waterSrc.connect(currentBp);
    currentBp.connect(currentGain);
    currentGain.connect(master);

    // 3. Soft abyssal sub-water tone (55 Hz + 82.5 Hz pure sine)
    const subBedGain = ctx.createGain();
    subBedGain.gain.setValueAtTime(0.009, now);
    subBedGain.connect(master);

    const sub55 = ctx.createOscillator();
    sub55.type = 'sine';
    sub55.frequency.setValueAtTime(55, now);
    sub55.connect(subBedGain);

    const sub82 = ctx.createOscillator();
    sub82.type = 'sine';
    sub82.frequency.setValueAtTime(82.5, now);
    sub82.connect(subBedGain);

    // 4. Underwater Abyssal Reverb/Echo Bus for Distant Whale Resonance
    const delayA = ctx.createDelay(1.5);
    delayA.delayTime.setValueAtTime(0.54, now);
    const delayB = ctx.createDelay(1.5);
    delayB.delayTime.setValueAtTime(0.86, now);

    const echoLp = ctx.createBiquadFilter();
    echoLp.type = 'lowpass';
    echoLp.frequency.setValueAtTime(440, now);

    const echoFb = ctx.createGain();
    echoFb.gain.setValueAtTime(0.36, now);

    delayA.connect(delayB);
    delayB.connect(echoLp);
    echoLp.connect(echoFb);
    echoFb.connect(delayA);
    echoLp.connect(master);

    this.whaleDelayA = delayA;
    this.whaleDelayB = delayB;
    this.whaleDelayLp = echoLp;
    this.whaleDelayFb = echoFb;

    waterSrc.start(now);
    depthDriftLfo.start(now);
    currentLfo.start(now);
    sub55.start(now);
    sub82.start(now);

    this.waterNoiseSource = waterSrc;
    this.waterOscs = [depthDriftLfo, currentLfo, sub55, sub82];
    this.activeMode = 'calm';
    this.emitStatus();

    // Schedule first light, smooth whale call shortly after entering underwater zone
    this.scheduleNextWhaleCall(1200);
  }

  private scheduleNextWhaleCall(delayMs?: number) {
    if (this.whaleCallTimer !== null) {
      window.clearTimeout(this.whaleCallTimer);
      this.whaleCallTimer = null;
    }
    const waitMs = delayMs ?? 6600 + Math.random() * 2800;
    this.whaleCallTimer = window.setTimeout(() => {
      this.triggerLightWhaleCall();
      if (this.activeMode === 'calm') {
        this.scheduleNextWhaleCall();
      }
    }, waitMs);
  }

  private triggerLightWhaleCall() {
    if (this.activeMode !== 'calm' || !this.ctx || !this.waterMasterGain || document.hidden) {
      return;
    }

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const phrase = WHALE_PHRASES[this.whalePhraseIdx];
    this.whalePhraseIdx = (this.whalePhraseIdx + 1) % WHALE_PHRASES.length;

    const dur = phrase.duration;

    // Warm underwater filter tracking the swell of the whale call
    const callFilter = ctx.createBiquadFilter();
    callFilter.type = 'lowpass';
    callFilter.Q.setValueAtTime(1.4, now);
    callFilter.frequency.setValueAtTime(230, now);
    callFilter.frequency.linearRampToValueAtTime(390, now + dur * 0.42);
    callFilter.frequency.linearRampToValueAtTime(210, now + dur);

    // Slow, lightly-present envelope (never sudden or loud)
    const callEnv = ctx.createGain();
    callEnv.gain.setValueAtTime(0.0001, now);
    callEnv.gain.linearRampToValueAtTime(0.068, now + dur * 0.34);
    callEnv.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    // Smooth pitch-gliding whale fundamental
    const fund = ctx.createOscillator();
    fund.type = 'sine';
    fund.frequency.setValueAtTime(phrase.startFreq, now);
    fund.frequency.exponentialRampToValueAtTime(phrase.peakFreq, now + dur * 0.38);
    fund.frequency.exponentialRampToValueAtTime(phrase.endFreq, now + dur);

    // Gentle organic vocal vibrato
    const vibrato = ctx.createOscillator();
    vibrato.type = 'sine';
    vibrato.frequency.setValueAtTime(3.4, now);
    const vibDepth = ctx.createGain();
    vibDepth.gain.setValueAtTime(2.2, now);
    vibrato.connect(vibDepth);
    vibDepth.connect(fund.frequency);

    // Soft underwater harmonic partials (1.5x & 2x)
    const overtone = ctx.createOscillator();
    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(phrase.startFreq * 2, now);
    overtone.frequency.exponentialRampToValueAtTime(phrase.peakFreq * 2, now + dur * 0.38);
    overtone.frequency.exponentialRampToValueAtTime(phrase.endFreq * 2, now + dur);

    const overtoneGain = ctx.createGain();
    overtoneGain.gain.setValueAtTime(phrase.harmonicMix, now);

    fund.connect(callFilter);
    overtone.connect(overtoneGain);
    overtoneGain.connect(callFilter);

    callFilter.connect(callEnv);
    callEnv.connect(this.waterMasterGain);
    if (this.whaleDelayA) {
      callEnv.connect(this.whaleDelayA);
    }

    fund.start(now);
    overtone.start(now);
    vibrato.start(now);

    fund.stop(now + dur + 0.15);
    overtone.stop(now + dur + 0.15);
    vibrato.stop(now + dur + 0.15);
  }

  private stopDeepUnderwaterWhale() {
    if (this.whaleCallTimer !== null) {
      window.clearTimeout(this.whaleCallTimer);
      this.whaleCallTimer = null;
    }
    if (!this.ctx || !this.waterMasterGain) {
      if (this.activeMode === 'calm') {
        this.activeMode = 'none';
        this.emitStatus();
      }
      return;
    }

    const now = this.ctx.currentTime;
    this.waterMasterGain.gain.cancelScheduledValues(now);
    this.waterMasterGain.gain.setValueAtTime(Math.max(0.0001, this.waterMasterGain.gain.value), now);
    this.waterMasterGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);

    const oldNoise = this.waterNoiseSource;
    const oldOscs = [...this.waterOscs];
    const oldDelayA = this.whaleDelayA;
    const oldDelayB = this.whaleDelayB;
    const oldDelayLp = this.whaleDelayLp;
    const oldDelayFb = this.whaleDelayFb;
    const oldMaster = this.waterMasterGain;

    this.waterNoiseSource = null;
    this.waterOscs = [];
    this.whaleDelayA = null;
    this.whaleDelayB = null;
    this.whaleDelayLp = null;
    this.whaleDelayFb = null;
    this.waterMasterGain = null;

    if (this.activeMode === 'calm') {
      this.activeMode = 'none';
      this.emitStatus();
    }

    window.setTimeout(() => {
      try {
        oldNoise?.stop();
        oldNoise?.disconnect();
      } catch {
        // ignore
      }
      oldOscs.forEach((o) => {
        try {
          o.stop();
          o.disconnect();
        } catch {
          // ignore
        }
      });
      try {
        oldDelayA?.disconnect();
        oldDelayB?.disconnect();
        oldDelayLp?.disconnect();
        oldDelayFb?.disconnect();
        oldMaster.disconnect();
      } catch {
        // ignore
      }
    }, 500);
  }

  stop() {
    this.stopAll();
  }

  private stopAll() {
    this.stopHeroOpenOcean();
    this.stopDeepUnderwaterWhale();
  }

  dispose() {
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    this.stopAll();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
