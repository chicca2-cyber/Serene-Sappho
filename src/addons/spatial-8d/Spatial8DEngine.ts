import type { IWebAudioInsert } from '../../WebAudioDriver.js';
import {
  Spatial8DMode,
  Spatial8DParams,
  getSpatial8DMode,
  sanitizeSpatial8DParams,
} from './types.js';

export const SPATIAL_RAMP_TIME_CONSTANT_SEC = 0.02;
export const SPATIAL_CROSSOVER_HZ = 130;
export const SPATIAL_ITD_BASE_SEC = 0.0003;
export const SPATIAL_BASS_ANCHOR_GAIN = 0.707;
export const SPATIAL_REFL_TAP_DELAYS_SEC = [0.011, 0.017, 0.023, 0.031] as const;
export const SPATIAL_REFL_TAP_GAINS = [0.42, 0.3, 0.2, 0.13] as const;
export const SPATIAL_REFL_LPF_MAX_HZ = 4500;
export const SPATIAL_HAAS_DELAYS_SEC = [0.006, 0.014] as const;

export interface ComputedSpatial8DValues {
  intensity: number;
  mode: Spatial8DMode;
  isActive: boolean;
  dryGain: number;
  wetGain: number;
  headroomDb: number;
  preampLinear: number;
  orbitFreqHz: number;
  secondaryOrbitFreqHz: number;
  panDepth: number;
  itdBaseSec: number;
  itdDeltaSec: number;
  maxSafeHeadShadowHz: number;
  backCutoffHz: number;
  headShadowCenterHz: number;
  headShadowDepthHz: number;
  reflectionsGain: number;
  reflectionsLpfHz: number;
  layer16dGain: number;
  secondaryPanDepth: number;
}

/**
 * Calcola in modo deterministico tutti i parametri binaurali e di headroom
 * lungo l'intera escursione 0% -> 50% (8D) -> 100% (16D), clampando i filtri sotto Nyquist.
 */
export function computeSpatial8DValues(
  rawParams: Partial<Spatial8DParams> | null | undefined,
  sampleRate: number = 48000
): ComputedSpatial8DValues {
  const { intensity } = sanitizeSpatial8DParams(rawParams);
  const mode = getSpatial8DMode(intensity);
  const isActive = intensity > 0;

  const safeSampleRate =
    typeof sampleRate === 'number' && Number.isFinite(sampleRate) && sampleRate > 0
      ? sampleRate
      : 48000;

  const t8 = Math.min(1, intensity / 50);
  const t16 = Math.max(0, (intensity - 50) / 50);

  const dryGain = isActive ? 0.0 : 1.0;
  const wetGain = isActive ? 1.0 : 0.0;

  const headroomDb = isActive ? -(1.5 * t8 + 1.5 * t16) : 0;
  const preampLinear = Math.pow(10, headroomDb / 20);

  const orbitFreqHz = isActive ? 0.08 + 0.1 * t8 + 0.04 * t16 : 0.08;
  const secondaryOrbitFreqHz = orbitFreqHz * 0.63;

  const panDepth = isActive ? 0.15 + 0.57 * t8 + 0.13 * t16 : 0;
  const itdBaseSec = SPATIAL_ITD_BASE_SEC;
  const itdDeltaSec = isActive ? 0.00008 + 0.00018 * t8 + 0.00004 * t16 : 0;

  const maxSafeHeadShadowHz = Math.min(18000, safeSampleRate * 0.45);
  const backCutoffHz = isActive
    ? Math.min(maxSafeHeadShadowHz, 12000 - 6500 * t8 - 1500 * t16)
    : maxSafeHeadShadowHz;
  const headShadowCenterHz = isActive
    ? (maxSafeHeadShadowHz + backCutoffHz) / 2
    : maxSafeHeadShadowHz;
  const headShadowDepthHz = isActive
    ? (maxSafeHeadShadowHz - backCutoffHz) / 2
    : 0;

  const reflectionsGain = isActive ? 0.06 + 0.12 * t8 + 0.16 * t16 : 0;
  const reflectionsLpfHz = Math.min(SPATIAL_REFL_LPF_MAX_HZ, safeSampleRate * 0.45);

  const layer16dGain = t16 * 0.42;
  const secondaryPanDepth = t16 > 0 ? -(0.35 + 0.45 * t16) : 0;

  return {
    intensity,
    mode,
    isActive,
    dryGain,
    wetGain,
    headroomDb,
    preampLinear,
    orbitFreqHz,
    secondaryOrbitFreqHz,
    panDepth,
    itdBaseSec,
    itdDeltaSec,
    maxSafeHeadShadowHz,
    backCutoffHz,
    headShadowCenterHz,
    headShadowDepthHz,
    reflectionsGain,
    reflectionsLpfHz,
    layer16dGain,
    secondaryPanDepth,
  };
}

/**
 * Rampa esponenziale Chromium-safe su AudioParam:
 * ignora valori target non finiti, normalizza -0, now e timeConstant,
 * usa `cancelAndHoldAtTime(now)` se supportato oppure fallback ordinato.
 */
export function smoothSpatialParam(
  param: AudioParam,
  targetValue: number,
  now: number,
  timeConstant: number = SPATIAL_RAMP_TIME_CONSTANT_SEC
): void {
  if (typeof targetValue !== 'number' || !Number.isFinite(targetValue)) {
    return;
  }
  const safeTarget = Object.is(targetValue, -0) ? 0 : targetValue;
  const safeNow = typeof now === 'number' && Number.isFinite(now) && now >= 0 ? now : 0;
  const safeTimeConstant =
    typeof timeConstant === 'number' && Number.isFinite(timeConstant) && timeConstant > 0
      ? timeConstant
      : SPATIAL_RAMP_TIME_CONSTANT_SEC;

  const maybeCancelAndHold = (
    param as AudioParam & { cancelAndHoldAtTime?: (cancelTime: number) => AudioParam }
  ).cancelAndHoldAtTime;

  if (typeof maybeCancelAndHold === 'function') {
    maybeCancelAndHold.call(param, safeNow);
  } else {
    const rawCurrent = param.value;
    const safeCurrent =
      typeof rawCurrent === 'number' && Number.isFinite(rawCurrent)
        ? Object.is(rawCurrent, -0)
          ? 0
          : rawCurrent
        : safeTarget;
    param.cancelScheduledValues(safeNow);
    param.setValueAtTime(safeCurrent, safeNow);
  }

  param.setTargetAtTime(safeTarget, safeNow, safeTimeConstant);
}

/**
 * Motore di virtualizzazione spaziale binaurale 8D / 16D nativo Web Audio:
 * - True Bypass con crossfade interno Dry/Wet (0% -> dry=1.0, wet=0.0)
 * - Crossover Linkwitz-Riley 24 dB/oct in fase a 130 Hz con delay 0.3ms e gain 0.707 sui bassi
 * - Orbita 360° sincronizzata (seno su Pan/ITD, coseno a 90° su Head Shadow LPF)
 * - Early reflections feedforward su 4 tap paralleli L/R senza loop di feedback
 * - Secondo strato 16D contro-rotante con decorrelazione Haas (6 ms / 14 ms)
 */
export class Spatial8DEngine implements IWebAudioInsert {
  public readonly input: GainNode;
  public readonly output: GainNode;

  private readonly ctx: AudioContext;
  private readonly dryGain: GainNode;
  private readonly wetGain: GainNode;
  private readonly preampTrim: GainNode;
  private readonly wetMixSum: GainNode;

  // Crossover LR24 130 Hz in fase + allineamento temporale/livello bassi
  private readonly lowLp1: BiquadFilterNode;
  private readonly lowLp2: BiquadFilterNode;
  private readonly bassAlignDelay: DelayNode;
  private readonly bassAnchorGain: GainNode;
  private readonly highHp1: BiquadFilterNode;
  private readonly highHp2: BiquadFilterNode;

  // Catena binaurale primaria (8D Orbit)
  private readonly headShadowLpf: BiquadFilterNode;
  private readonly primaryPanner: StereoPannerNode;
  private readonly itdSplitter: ChannelSplitterNode;
  private readonly itdDelayL: DelayNode;
  private readonly itdDelayR: DelayNode;
  private readonly itdMerger: ChannelMergerNode;

  // Strato secondario 16D (Dual-Layer / Wide Haas)
  private readonly layer16dHp: BiquadFilterNode;
  private readonly haasSplitter: ChannelSplitterNode;
  private readonly haasDelayL: DelayNode;
  private readonly haasDelayR: DelayNode;
  private readonly haasMerger: ChannelMergerNode;
  private readonly secondaryPanner: StereoPannerNode;
  private readonly layer16dGain: GainNode;

  // Early Reflections Feedforward
  private readonly reflInput: GainNode;
  private readonly reflDelays: DelayNode[];
  private readonly reflTapGains: GainNode[];
  private readonly reflMerger: ChannelMergerNode;
  private readonly reflLpf: BiquadFilterNode;
  private readonly reflectionsGain: GainNode;

  // LFO sincronizzati Seno + Coseno (360°) & Contro-Orbita 16D
  private readonly orbitLfo: OscillatorNode;
  private readonly shadowLfo: OscillatorNode;
  private readonly secondaryLfo: OscillatorNode;
  private readonly panDepthGain: GainNode;
  private readonly itdDepthGainL: GainNode;
  private readonly itdDepthGainR: GainNode;
  private readonly headShadowDepthGain: GainNode;
  private readonly secondaryPanDepthGain: GainNode;

  private currentParams: Spatial8DParams;
  private disposed = false;

  constructor(ctx: AudioContext, initialParams: Spatial8DParams) {
    this.ctx = ctx;
    this.currentParams = sanitizeSpatial8DParams(initialParams);

    const rawNow = ctx.currentTime;
    const startAt = typeof rawNow === 'number' && Number.isFinite(rawNow) && rawNow >= 0 ? rawNow : 0;
    const initial = computeSpatial8DValues(this.currentParams, ctx.sampleRate);

    // Top-level Dry/Wet
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.dryGain = ctx.createGain();
    this.wetGain = ctx.createGain();
    this.preampTrim = ctx.createGain();
    this.wetMixSum = ctx.createGain();

    this.input.gain.value = 1.0;
    this.output.gain.value = 1.0;
    this.dryGain.gain.value = 1.0;
    this.wetGain.gain.value = 0.0;
    this.preampTrim.gain.value = initial.preampLinear;
    this.wetMixSum.gain.value = 1.0;

    // Crossover LR24 130 Hz in fase
    this.lowLp1 = ctx.createBiquadFilter();
    this.lowLp1.type = 'lowpass';
    this.lowLp1.frequency.value = SPATIAL_CROSSOVER_HZ;
    this.lowLp1.Q.value = Math.SQRT1_2;

    this.lowLp2 = ctx.createBiquadFilter();
    this.lowLp2.type = 'lowpass';
    this.lowLp2.frequency.value = SPATIAL_CROSSOVER_HZ;
    this.lowLp2.Q.value = Math.SQRT1_2;

    this.bassAlignDelay = ctx.createDelay(0.01);
    this.bassAlignDelay.delayTime.value = SPATIAL_ITD_BASE_SEC;

    this.bassAnchorGain = ctx.createGain();
    this.bassAnchorGain.gain.value = SPATIAL_BASS_ANCHOR_GAIN;

    this.highHp1 = ctx.createBiquadFilter();
    this.highHp1.type = 'highpass';
    this.highHp1.frequency.value = SPATIAL_CROSSOVER_HZ;
    this.highHp1.Q.value = Math.SQRT1_2;

    this.highHp2 = ctx.createBiquadFilter();
    this.highHp2.type = 'highpass';
    this.highHp2.frequency.value = SPATIAL_CROSSOVER_HZ;
    this.highHp2.Q.value = Math.SQRT1_2;

    // Catena binaurale primaria
    this.headShadowLpf = ctx.createBiquadFilter();
    this.headShadowLpf.type = 'lowpass';
    this.headShadowLpf.Q.value = Math.SQRT1_2;
    this.headShadowLpf.frequency.value = initial.headShadowCenterHz;

    this.primaryPanner = ctx.createStereoPanner();
    this.primaryPanner.pan.value = 0;

    this.itdSplitter = ctx.createChannelSplitter(2);
    this.itdDelayL = ctx.createDelay(0.02);
    this.itdDelayR = ctx.createDelay(0.02);
    this.itdDelayL.delayTime.value = initial.itdBaseSec;
    this.itdDelayR.delayTime.value = initial.itdBaseSec;
    this.itdMerger = ctx.createChannelMerger(2);

    // Secondo strato 16D (Dual-Layer / Wide Haas)
    this.layer16dHp = ctx.createBiquadFilter();
    this.layer16dHp.type = 'highpass';
    this.layer16dHp.frequency.value = 450;
    this.layer16dHp.Q.value = Math.SQRT1_2;

    this.haasSplitter = ctx.createChannelSplitter(2);
    this.haasDelayL = ctx.createDelay(0.05);
    this.haasDelayR = ctx.createDelay(0.05);
    this.haasDelayL.delayTime.value = SPATIAL_HAAS_DELAYS_SEC[0];
    this.haasDelayR.delayTime.value = SPATIAL_HAAS_DELAYS_SEC[1];
    this.haasMerger = ctx.createChannelMerger(2);

    this.secondaryPanner = ctx.createStereoPanner();
    this.secondaryPanner.pan.value = 0;

    this.layer16dGain = ctx.createGain();
    this.layer16dGain.gain.value = initial.layer16dGain;

    // Early Reflections feedforward (4 tap paralleli L/R senza feedback)
    this.reflInput = ctx.createGain();
    this.reflInput.gain.value = 1.0;
    this.reflDelays = SPATIAL_REFL_TAP_DELAYS_SEC.map((delaySec) => {
      const d = ctx.createDelay(0.05);
      d.delayTime.value = delaySec;
      return d;
    });
    this.reflTapGains = SPATIAL_REFL_TAP_GAINS.map((gainVal) => {
      const g = ctx.createGain();
      g.gain.value = gainVal;
      return g;
    });
    this.reflMerger = ctx.createChannelMerger(2);

    this.reflLpf = ctx.createBiquadFilter();
    this.reflLpf.type = 'lowpass';
    this.reflLpf.frequency.value = initial.reflectionsLpfHz;
    this.reflLpf.Q.value = Math.SQRT1_2;

    this.reflectionsGain = ctx.createGain();
    this.reflectionsGain.gain.value = initial.reflectionsGain;

    // LFO sincronizzati: Seno per Pan/ITD, Coseno (PeriodicWave) per Ombra Posteriore
    this.orbitLfo = ctx.createOscillator();
    this.orbitLfo.type = 'sine';
    this.orbitLfo.frequency.value = initial.orbitFreqHz;

    this.shadowLfo = ctx.createOscillator();
    const cosineWave = ctx.createPeriodicWave(
      new Float32Array([0, 1]),
      new Float32Array([0, 0])
    );
    this.shadowLfo.setPeriodicWave(cosineWave);
    this.shadowLfo.frequency.value = initial.orbitFreqHz;

    this.secondaryLfo = ctx.createOscillator();
    this.secondaryLfo.type = 'sine';
    this.secondaryLfo.frequency.value = initial.secondaryOrbitFreqHz;

    this.panDepthGain = ctx.createGain();
    this.panDepthGain.gain.value = initial.panDepth;

    this.itdDepthGainL = ctx.createGain();
    this.itdDepthGainL.gain.value = initial.itdDeltaSec;

    this.itdDepthGainR = ctx.createGain();
    this.itdDepthGainR.gain.value = -initial.itdDeltaSec;

    this.headShadowDepthGain = ctx.createGain();
    this.headShadowDepthGain.gain.value = initial.headShadowDepthHz;

    this.secondaryPanDepthGain = ctx.createGain();
    this.secondaryPanDepthGain.gain.value = initial.secondaryPanDepth;

    // --- Cablaggio Topologia Audio ---
    this.input.connect(this.dryGain);
    this.dryGain.connect(this.output);

    this.input.connect(this.preampTrim);

    // Ramo Bassi (< 130 Hz) centrato e allineato in fase/ritardo
    this.preampTrim.connect(this.lowLp1);
    this.lowLp1.connect(this.lowLp2);
    this.lowLp2.connect(this.bassAlignDelay);
    this.bassAlignDelay.connect(this.bassAnchorGain);
    this.bassAnchorGain.connect(this.wetMixSum);

    // Ramo Medio-Alti (> 130 Hz) verso motore binaurale 8D
    this.preampTrim.connect(this.highHp1);
    this.highHp1.connect(this.highHp2);

    this.highHp2.connect(this.headShadowLpf);
    this.headShadowLpf.connect(this.primaryPanner);
    this.primaryPanner.connect(this.itdSplitter);
    this.itdSplitter.connect(this.itdDelayL, 0);
    this.itdSplitter.connect(this.itdDelayR, 1);
    this.itdDelayL.connect(this.itdMerger, 0, 0);
    this.itdDelayR.connect(this.itdMerger, 0, 1);
    this.itdMerger.connect(this.wetMixSum);

    // Secondo strato 16D contro-rotante + Wide Haas
    this.highHp2.connect(this.layer16dHp);
    this.layer16dHp.connect(this.haasSplitter);
    this.haasSplitter.connect(this.haasDelayL, 0);
    this.haasSplitter.connect(this.haasDelayR, 1);
    this.haasDelayL.connect(this.haasMerger, 0, 0);
    this.haasDelayR.connect(this.haasMerger, 0, 1);
    this.haasMerger.connect(this.secondaryPanner);
    this.secondaryPanner.connect(this.layer16dGain);
    this.layer16dGain.connect(this.wetMixSum);

    // Early Reflections feedforward (L/R alternati sui 4 tap paralleli -> LPF 4.5 kHz)
    this.itdMerger.connect(this.reflInput);
    this.layer16dGain.connect(this.reflInput);
    for (let i = 0; i < this.reflDelays.length; i++) {
      const targetChannel = i % 2; // 0 = L, 1 = R
      this.reflInput.connect(this.reflDelays[i]);
      this.reflDelays[i].connect(this.reflTapGains[i]);
      this.reflTapGains[i].connect(this.reflMerger, 0, targetChannel);
    }
    this.reflMerger.connect(this.reflLpf);
    this.reflLpf.connect(this.reflectionsGain);
    this.reflectionsGain.connect(this.wetMixSum);

    this.wetMixSum.connect(this.wetGain);
    this.wetGain.connect(this.output);

    // --- Cablaggio Modulazione LFO ---
    this.orbitLfo.connect(this.panDepthGain);
    this.panDepthGain.connect(this.primaryPanner.pan);

    this.orbitLfo.connect(this.itdDepthGainL);
    this.itdDepthGainL.connect(this.itdDelayL.delayTime);

    this.orbitLfo.connect(this.itdDepthGainR);
    this.itdDepthGainR.connect(this.itdDelayR.delayTime);

    this.shadowLfo.connect(this.headShadowDepthGain);
    this.headShadowDepthGain.connect(this.headShadowLpf.frequency);

    this.secondaryLfo.connect(this.secondaryPanDepthGain);
    this.secondaryPanDepthGain.connect(this.secondaryPanner.pan);

    // Avvio sincronizzato allo stesso timestamp per blocco fase 90° Seno/Coseno
    this.orbitLfo.start(startAt);
    this.shadowLfo.start(startAt);
    this.secondaryLfo.start(startAt);

    if (initial.isActive) {
      this.applyCrossfade(true, startAt);
    }
  }

  public updateParams(nextRaw: Partial<Spatial8DParams>): void {
    if (this.disposed) return;

    const next = sanitizeSpatial8DParams(nextRaw);
    this.currentParams = next;

    const now = this.ctx.currentTime;
    const vals = computeSpatial8DValues(next, this.ctx.sampleRate);

    smoothSpatialParam(this.preampTrim.gain, vals.preampLinear, now);
    smoothSpatialParam(this.orbitLfo.frequency, vals.orbitFreqHz, now);
    smoothSpatialParam(this.shadowLfo.frequency, vals.orbitFreqHz, now);
    smoothSpatialParam(this.secondaryLfo.frequency, vals.secondaryOrbitFreqHz, now);

    smoothSpatialParam(this.panDepthGain.gain, vals.panDepth, now);
    smoothSpatialParam(this.itdDepthGainL.gain, vals.itdDeltaSec, now);
    smoothSpatialParam(this.itdDepthGainR.gain, -vals.itdDeltaSec, now);

    smoothSpatialParam(this.headShadowLpf.frequency, vals.headShadowCenterHz, now);
    smoothSpatialParam(this.headShadowDepthGain.gain, vals.headShadowDepthHz, now);

    smoothSpatialParam(this.reflectionsGain.gain, vals.reflectionsGain, now);
    smoothSpatialParam(this.layer16dGain.gain, vals.layer16dGain, now);
    smoothSpatialParam(this.secondaryPanDepthGain.gain, vals.secondaryPanDepth, now);

    this.applyCrossfade(vals.isActive, now);
  }

  private applyCrossfade(isActive: boolean, now: number = this.ctx.currentTime): void {
    smoothSpatialParam(this.dryGain.gain, isActive ? 0.0 : 1.0, now);
    smoothSpatialParam(this.wetGain.gain, isActive ? 1.0 : 0.0, now);
  }

  public getParams(): Spatial8DParams {
    return { ...this.currentParams };
  }

  public getNodes() {
    return {
      input: this.input,
      output: this.output,
      dryGain: this.dryGain,
      wetGain: this.wetGain,
      preampTrim: this.preampTrim,
      wetMixSum: this.wetMixSum,
      lowLp1: this.lowLp1,
      lowLp2: this.lowLp2,
      bassAlignDelay: this.bassAlignDelay,
      bassAnchorGain: this.bassAnchorGain,
      highHp1: this.highHp1,
      highHp2: this.highHp2,
      headShadowLpf: this.headShadowLpf,
      primaryPanner: this.primaryPanner,
      itdSplitter: this.itdSplitter,
      itdDelayL: this.itdDelayL,
      itdDelayR: this.itdDelayR,
      itdMerger: this.itdMerger,
      layer16dHp: this.layer16dHp,
      haasSplitter: this.haasSplitter,
      haasDelayL: this.haasDelayL,
      haasDelayR: this.haasDelayR,
      haasMerger: this.haasMerger,
      secondaryPanner: this.secondaryPanner,
      layer16dGain: this.layer16dGain,
      reflInput: this.reflInput,
      reflDelays: [...this.reflDelays],
      reflTapGains: [...this.reflTapGains],
      reflMerger: this.reflMerger,
      reflLpf: this.reflLpf,
      reflectionsGain: this.reflectionsGain,
      orbitLfo: this.orbitLfo,
      shadowLfo: this.shadowLfo,
      secondaryLfo: this.secondaryLfo,
      panDepthGain: this.panDepthGain,
      itdDepthGainL: this.itdDepthGainL,
      itdDepthGainR: this.itdDepthGainR,
      headShadowDepthGain: this.headShadowDepthGain,
      secondaryPanDepthGain: this.secondaryPanDepthGain,
    };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    const rawNow = this.ctx?.currentTime;
    const safeNow = typeof rawNow === 'number' && Number.isFinite(rawNow) && rawNow >= 0 ? rawNow : 0;

    const oscillators: OscillatorNode[] = [this.orbitLfo, this.shadowLfo, this.secondaryLfo];
    for (const osc of oscillators) {
      if (typeof osc?.stop === 'function') {
        try {
          osc.stop();
        } catch {}
      }
    }

    const modulatedParams: AudioParam[] = [
      this.dryGain.gain,
      this.wetGain.gain,
      this.preampTrim.gain,
      this.orbitLfo.frequency,
      this.shadowLfo.frequency,
      this.secondaryLfo.frequency,
      this.panDepthGain.gain,
      this.itdDepthGainL.gain,
      this.itdDepthGainR.gain,
      this.headShadowLpf.frequency,
      this.headShadowDepthGain.gain,
      this.reflectionsGain.gain,
      this.layer16dGain.gain,
      this.secondaryPanDepthGain.gain,
    ];

    for (const param of modulatedParams) {
      if (typeof param?.cancelScheduledValues === 'function') {
        try {
          param.cancelScheduledValues(safeNow);
        } catch {}
      }
    }

    const nodes: AudioNode[] = [
      this.input,
      this.dryGain,
      this.wetGain,
      this.preampTrim,
      this.wetMixSum,
      this.lowLp1,
      this.lowLp2,
      this.bassAlignDelay,
      this.bassAnchorGain,
      this.highHp1,
      this.highHp2,
      this.headShadowLpf,
      this.primaryPanner,
      this.itdSplitter,
      this.itdDelayL,
      this.itdDelayR,
      this.itdMerger,
      this.layer16dHp,
      this.haasSplitter,
      this.haasDelayL,
      this.haasDelayR,
      this.haasMerger,
      this.secondaryPanner,
      this.layer16dGain,
      this.reflInput,
      ...this.reflDelays,
      ...this.reflTapGains,
      this.reflMerger,
      this.reflLpf,
      this.reflectionsGain,
      this.orbitLfo,
      this.shadowLfo,
      this.secondaryLfo,
      this.panDepthGain,
      this.itdDepthGainL,
      this.itdDepthGainR,
      this.headShadowDepthGain,
      this.secondaryPanDepthGain,
      this.output,
    ];

    for (const node of nodes) {
      if (typeof node?.disconnect === 'function') {
        try {
          node.disconnect();
        } catch {}
      }
    }
  }
}
