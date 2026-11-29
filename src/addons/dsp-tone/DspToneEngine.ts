import type { IWebAudioInsert } from '../../WebAudioDriver.js';
import {
  DSP_LIMITS,
  DspToneParams,
  sanitizeDspParams,
} from './types.js';

export const DSP_RAMP_TIME_CONSTANT_SEC = 0.015;

export interface EffectiveToneValues {
  effectiveLowDb: number;
  effectiveMidDb: number;
  effectiveHighDb: number;
  maxPositiveBoostDb: number;
  preampLinear: number;
  headroomTrimDb: number;
  hpfFreqHz: number;
  lpfFreqHz: number;
  maxSafeLpfHz: number;
}

/**
 * Calcola in modo deterministico e clampato i guadagni effettivi (incluso Tilt),
 * l'attenuazione Auto-Headroom e le frequenze dei filtri HPF/LPF rispetto a Nyquist.
 *
 * Formula Tilt:
 *   effectiveLowDb  = clamp(lowDb  - tiltDb, -12, +12)
 *   effectiveHighDb = clamp(highDb + tiltDb, -12, +12)
 */
export function computeEffectiveToneValues(
  rawParams: DspToneParams,
  sampleRate: number = 48000
): EffectiveToneValues {
  const params = sanitizeDspParams(rawParams);
  const safeSampleRate =
    typeof sampleRate === 'number' && Number.isFinite(sampleRate) && sampleRate > 0
      ? sampleRate
      : 48000;

  const effectiveLowDb = Math.max(
    DSP_LIMITS.bandMinDb,
    Math.min(DSP_LIMITS.bandMaxDb, params.lowDb - params.tiltDb)
  );
  const effectiveMidDb = Math.max(
    DSP_LIMITS.bandMinDb,
    Math.min(DSP_LIMITS.bandMaxDb, params.midDb)
  );
  const effectiveHighDb = Math.max(
    DSP_LIMITS.bandMinDb,
    Math.min(DSP_LIMITS.bandMaxDb, params.highDb + params.tiltDb)
  );

  const maxPositiveBoostDb = Math.max(0, effectiveLowDb, effectiveMidDb, effectiveHighDb);
  const headroomTrimDb = params.autoHeadroom ? -maxPositiveBoostDb : 0;
  const preampLinear = params.autoHeadroom ? Math.pow(10, -maxPositiveBoostDb / 20) : 1.0;

  const maxSafeLpfHz = Math.min(22000, safeSampleRate * 0.49);
  const hpfFreqHz = params.hpfEnabled
    ? Math.max(DSP_LIMITS.hpfMinHz, Math.min(DSP_LIMITS.hpfMaxHz, params.hpfFreqHz))
    : 10;
  const lpfFreqHz = params.lpfEnabled
    ? Math.max(DSP_LIMITS.lpfMinHz, Math.min(maxSafeLpfHz, params.lpfFreqHz))
    : maxSafeLpfHz;

  return {
    effectiveLowDb,
    effectiveMidDb,
    effectiveHighDb,
    maxPositiveBoostDb,
    preampLinear,
    headroomTrimDb,
    hpfFreqHz,
    lpfFreqHz,
    maxSafeLpfHz,
  };
}

/**
 * Pianifica una rampa esponenziale morbida su AudioParam senza click su Chromium:
 * usa `cancelAndHoldAtTime(now)` se disponibile, altrimenti legge il valore corrente,
 * cancella le automazioni future e ancora il valore con `setValueAtTime` prima di `setTargetAtTime`.
 */
export function smoothParam(
  param: AudioParam,
  targetValue: number,
  now: number,
  timeConstant: number = DSP_RAMP_TIME_CONSTANT_SEC
): void {
  if (typeof targetValue !== 'number' || !Number.isFinite(targetValue)) {
    return;
  }
  const safeTarget = Object.is(targetValue, -0) ? 0 : targetValue;
  const safeNow = typeof now === 'number' && Number.isFinite(now) && now >= 0 ? now : 0;
  const safeTimeConstant =
    typeof timeConstant === 'number' && Number.isFinite(timeConstant) && timeConstant > 0
      ? timeConstant
      : DSP_RAMP_TIME_CONSTANT_SEC;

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
 * Processore digitale di tono a 3 bande + Tilt + HPF/LPF opzionali + Auto-Headroom,
 * con crossfade interno Dry/Wet per un True Bypass trasparente e privo di click.
 */
export class DspToneEngine implements IWebAudioInsert {
  public readonly input: GainNode;
  public readonly output: GainNode;

  private readonly ctx: AudioContext;
  private readonly dryGain: GainNode;
  private readonly wetGain: GainNode;
  private readonly preampTrim: GainNode;
  private readonly hpfNode: BiquadFilterNode;
  private readonly lowNode: BiquadFilterNode;
  private readonly midNode: BiquadFilterNode;
  private readonly highNode: BiquadFilterNode;
  private readonly lpfNode: BiquadFilterNode;

  private currentParams: DspToneParams;
  private disposed = false;

  constructor(ctx: AudioContext, initialParams: DspToneParams) {
    this.ctx = ctx;
    this.currentParams = sanitizeDspParams(initialParams);

    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.dryGain = ctx.createGain();
    this.wetGain = ctx.createGain();
    this.preampTrim = ctx.createGain();

    this.hpfNode = ctx.createBiquadFilter();
    this.hpfNode.type = 'highpass';
    this.hpfNode.Q.value = 0.707;

    this.lowNode = ctx.createBiquadFilter();
    this.lowNode.type = 'lowshelf';
    this.lowNode.frequency.value = 100;

    this.midNode = ctx.createBiquadFilter();
    this.midNode.type = 'peaking';
    this.midNode.frequency.value = 1000;
    this.midNode.Q.value = 0.9;

    this.highNode = ctx.createBiquadFilter();
    this.highNode.type = 'highshelf';
    this.highNode.frequency.value = 8000;

    this.lpfNode = ctx.createBiquadFilter();
    this.lpfNode.type = 'lowpass';
    this.lpfNode.Q.value = 0.707;

    // Parte in stato unitario dry all'istante di inserimento per evitare transienti,
    // poi crossfada dolcemente verso wet se bypass === false.
    this.input.gain.value = 1.0;
    this.output.gain.value = 1.0;
    this.dryGain.gain.value = 1.0;
    this.wetGain.gain.value = 0.0;

    const initialTone = computeEffectiveToneValues(this.currentParams, ctx.sampleRate);
    this.preampTrim.gain.value = initialTone.preampLinear;
    this.hpfNode.frequency.value = initialTone.hpfFreqHz;
    this.lowNode.gain.value = initialTone.effectiveLowDb;
    this.midNode.gain.value = initialTone.effectiveMidDb;
    this.highNode.gain.value = initialTone.effectiveHighDb;
    this.lpfNode.frequency.value = initialTone.lpfFreqHz;

    // Topologia parallela Dry / Wet sommata sull'uscita
    this.input.connect(this.dryGain);
    this.dryGain.connect(this.output);

    this.input.connect(this.preampTrim);
    this.preampTrim.connect(this.hpfNode);
    this.hpfNode.connect(this.lowNode);
    this.lowNode.connect(this.midNode);
    this.midNode.connect(this.highNode);
    this.highNode.connect(this.lpfNode);
    this.lpfNode.connect(this.wetGain);
    this.wetGain.connect(this.output);

    if (!this.currentParams.bypass) {
      this.applyCrossfade(false);
    }
  }

  public updateParams(nextRaw: DspToneParams): void {
    if (this.disposed) return;

    const next = sanitizeDspParams(nextRaw);
    this.currentParams = next;

    const now = this.ctx.currentTime;
    const tone = computeEffectiveToneValues(next, this.ctx.sampleRate);

    smoothParam(this.preampTrim.gain, tone.preampLinear, now);
    smoothParam(this.hpfNode.frequency, tone.hpfFreqHz, now);
    smoothParam(this.lowNode.gain, tone.effectiveLowDb, now);
    smoothParam(this.midNode.gain, tone.effectiveMidDb, now);
    smoothParam(this.highNode.gain, tone.effectiveHighDb, now);
    smoothParam(this.lpfNode.frequency, tone.lpfFreqHz, now);

    this.applyCrossfade(next.bypass, now);
  }

  private applyCrossfade(bypass: boolean, now: number = this.ctx.currentTime): void {
    const targetDry = bypass ? 1.0 : 0.0;
    const targetWet = bypass ? 0.0 : 1.0;
    smoothParam(this.dryGain.gain, targetDry, now);
    smoothParam(this.wetGain.gain, targetWet, now);
  }

  public getParams(): DspToneParams {
    return { ...this.currentParams };
  }

  public getNodes(): {
    input: GainNode;
    output: GainNode;
    dryGain: GainNode;
    wetGain: GainNode;
    preampTrim: GainNode;
    hpfNode: BiquadFilterNode;
    lowNode: BiquadFilterNode;
    midNode: BiquadFilterNode;
    highNode: BiquadFilterNode;
    lpfNode: BiquadFilterNode;
  } {
    return {
      input: this.input,
      output: this.output,
      dryGain: this.dryGain,
      wetGain: this.wetGain,
      preampTrim: this.preampTrim,
      hpfNode: this.hpfNode,
      lowNode: this.lowNode,
      midNode: this.midNode,
      highNode: this.highNode,
      lpfNode: this.lpfNode,
    };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    const rawNow = this.ctx?.currentTime;
    const safeNow = typeof rawNow === 'number' && Number.isFinite(rawNow) && rawNow >= 0 ? rawNow : 0;

    const modulatedParams: AudioParam[] = [
      this.dryGain.gain,
      this.wetGain.gain,
      this.preampTrim.gain,
      this.hpfNode.frequency,
      this.lowNode.gain,
      this.midNode.gain,
      this.highNode.gain,
      this.lpfNode.frequency,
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
      this.preampTrim,
      this.hpfNode,
      this.lowNode,
      this.midNode,
      this.highNode,
      this.lpfNode,
      this.wetGain,
      this.output,
    ];

    for (const node of nodes) {
      if (typeof node.disconnect === 'function') {
        try {
          node.disconnect();
        } catch {}
      }
    }
  }
}
