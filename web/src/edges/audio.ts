import {
  createEngineAudioState,
  stepEngineAudio,
  type EngineAudio,
  type EngineAudioParams,
  type EngineAudioState,
} from "../core";
import type { DriveSnapshot, TrafficVehicleKind } from "../types/drive";

const SMOOTH_TIME_CONSTANT_SECS = 0.04;
const GRASS_SMOOTH_TIME_CONSTANT_SECS = 0.06;
const MUTE_TIME_CONSTANT_SECS = 0.03;
const ROAD_FILTER_CUTOFF_HZ = 170;
const GRASS_BANDPASS_DEFAULT_HZ = 360;
const GRASS_BANDPASS_Q = 1.1;
const GRASS_LOWPASS_HZ = 160;
const GRASS_LOWPASS_Q = 0.85;
const NOISE_BUFFER_SECS = 2;
const GRASS_NOISE_BUFFER_SECS = 2.5;

const PLAYER_HORN_GAIN = 0.24;
const PLAYER_HORN_ATTACK_TC_SECS = 0.007;
const PLAYER_HORN_RELEASE_TC_SECS = 0.009;
const PLAYER_HORN_LOW_HZ = 405;
const PLAYER_HORN_HIGH_HZ = 505;
const PLAYER_HORN_LOWPASS_HZ = 1100;
const PLAYER_HORN_HIGHPASS_HZ = 220;

interface TrafficHornProfile {
  readonly freqAHz: number;
  readonly freqBHz: number;
  readonly detuneHz: number;
  readonly lowpassHz: number;
  readonly lowpassQ: number;
  readonly highpassHz: number;
  readonly peakGain: number;
  readonly attackSecs: number;
  readonly releaseSecs: number;
  readonly blastDurationsSecs: readonly number[];
  readonly gapSecs: number;
}

const TRAFFIC_HORN_PROFILES: Readonly<Record<TrafficVehicleKind, TrafficHornProfile>> = {
  car: {
    freqAHz: 430,
    freqBHz: 540,
    detuneHz: 0,
    lowpassHz: 1350,
    lowpassQ: 1.3,
    highpassHz: 240,
    peakGain: 0.16,
    attackSecs: 0.014,
    releaseSecs: 0.022,
    blastDurationsSecs: [0.16, 0.16],
    gapSecs: 0.09,
  },
  lorry: {
    freqAHz: 175,
    freqBHz: 220,
    detuneHz: 0.7,
    lowpassHz: 850,
    lowpassQ: 2.1,
    highpassHz: 110,
    peakGain: 0.22,
    attackSecs: 0.032,
    releaseSecs: 0.065,
    blastDurationsSecs: [0.55],
    gapSecs: 0,
  },
  bus: {
    freqAHz: 205,
    freqBHz: 258,
    detuneHz: 0.4,
    lowpassHz: 950,
    lowpassQ: 1.6,
    highpassHz: 130,
    peakGain: 0.2,
    attackSecs: 0.026,
    releaseSecs: 0.055,
    blastDurationsSecs: [0.42],
    gapSecs: 0,
  },
};

type AudioContextConstructor = new () => AudioContext;

function resolveAudioContextCtor(): AudioContextConstructor | null {
  if (typeof window === "undefined") {
    return null;
  }
  const win = window as Window & {
    webkitAudioContext?: AudioContextConstructor;
  };
  return window.AudioContext ?? win.webkitAudioContext ?? null;
}

function createSoftClipCurve(drive = 1.8, samples = 1024): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT));
  const norm = Math.tanh(drive);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(x * drive) / norm;
  }
  return curve;
}

function createRoadNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * NOISE_BUFFER_SECS));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const channel = buffer.getChannelData(0);

  // Softly integrated (brownish) noise for warm, rumble-like tire hush.
  let last = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    last = (last + 0.08 * white) / 1.08;
    channel[i] = last * 3.0;
  }
  return buffer;
}

function createGrassNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * GRASS_NOISE_BUFFER_SECS));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const channel = buffer.getChannelData(0);

  // Textured turf buffer: crunchy brushed grit + soft earth clump thuds.
  let lp = 0;
  let thudEnv = 0;
  let thudPhase = 0;
  let samplesUntilThud = Math.floor(sampleRate * 0.09);

  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    // Slightly integrated noise gives a warm soil/grass body without harsh hiss.
    lp = (lp + 0.32 * white) / 1.32;
    const grit = white * 0.35 + lp * 1.15;

    samplesUntilThud -= 1;
    if (samplesUntilThud <= 0) {
      thudEnv = 0.65 + Math.random() * 0.35;
      thudPhase = 0;
      samplesUntilThud = Math.floor(sampleRate * (0.07 + Math.random() * 0.16));
    }

    let thud = 0;
    if (thudEnv > 0.004) {
      thud = Math.sin(thudPhase) * thudEnv * 0.7;
      thudPhase += (2 * Math.PI * 58) / sampleRate;
      thudEnv *= 0.9985;
    }

    channel[i] = Math.max(-0.95, Math.min(0.95, grit + thud));
  }
  return buffer;
}

interface AudioGraph {
  readonly ctx: AudioContext;
  readonly subOsc: OscillatorNode;
  readonly mainOsc: OscillatorNode;
  readonly harmonicOsc: OscillatorNode;
  readonly filter1: BiquadFilterNode;
  readonly filter2: BiquadFilterNode;
  readonly engineGain: GainNode;
  readonly roadSource: AudioBufferSourceNode;
  readonly roadGain: GainNode;
  readonly grassSource: AudioBufferSourceNode;
  readonly grassBandpass: BiquadFilterNode;
  readonly grassLowpass: BiquadFilterNode;
  readonly grassGain: GainNode;
  readonly playerHornOscs: readonly OscillatorNode[];
  readonly playerHornGain: GainNode;
  readonly outputGain: GainNode;
}

export class WebAudioEngineSound implements EngineAudio {
  private state: EngineAudioState = createEngineAudioState();
  private lastParams: EngineAudioParams | null = null;
  private graph: AudioGraph | null = null;
  private muted = false;
  private playerHornActive = false;
  private disposed = false;
  private listenersAttached = false;

  private readonly handleGesture = (): void => {
    this.unlock();
  };

  constructor() {
    this.attachGestureListeners();
  }

  private attachGestureListeners(): void {
    if (this.listenersAttached || typeof window === "undefined") {
      return;
    }
    this.listenersAttached = true;
    window.addEventListener("pointerdown", this.handleGesture, { passive: true, capture: true });
    window.addEventListener("click", this.handleGesture, { passive: true, capture: true });
    window.addEventListener("touchstart", this.handleGesture, { passive: true, capture: true });
    window.addEventListener("keydown", this.handleGesture, { passive: true, capture: true });
  }

  private detachGestureListeners(): void {
    if (!this.listenersAttached || typeof window === "undefined") {
      return;
    }
    this.listenersAttached = false;
    window.removeEventListener("pointerdown", this.handleGesture, { capture: true });
    window.removeEventListener("click", this.handleGesture, { capture: true });
    window.removeEventListener("touchstart", this.handleGesture, { capture: true });
    window.removeEventListener("keydown", this.handleGesture, { capture: true });
  }

  private ensureGraph(): AudioGraph | null {
    if (this.graph !== null || this.disposed) {
      return this.graph;
    }

    const AudioCtx = resolveAudioContextCtor();
    if (AudioCtx === null) {
      return null;
    }

    let ctx: AudioContext;
    try {
      ctx = new AudioCtx();
    } catch {
      return null;
    }

    const initial = this.lastParams;
    const baseFreq = initial?.baseFreqHz ?? 36;
    const harmonicFreq = initial?.harmonicFreqHz ?? baseFreq * 2.5;
    const cutoff = initial?.filterCutoffHz ?? 150;
    const engineGainValue = initial?.engineGain ?? 0.14;
    const roadGainValue = initial?.roadGain ?? 0;
    const grassGainValue = initial?.grassGain ?? 0;
    const grassCutoffValue = initial?.grassCutoffHz ?? GRASS_BANDPASS_DEFAULT_HZ;

    // Warm low triangle body + main sawtooth + inline-5 harmonic triangle (tuned into audible speaker lows).
    const subOsc = ctx.createOscillator();
    subOsc.type = "triangle";
    subOsc.frequency.value = baseFreq * 1.25;

    const mainOsc = ctx.createOscillator();
    mainOsc.type = "sawtooth";
    mainOsc.frequency.value = baseFreq * 1.5;

    const harmonicOsc = ctx.createOscillator();
    harmonicOsc.type = "triangle";
    harmonicOsc.frequency.value = harmonicFreq * 1.2;

    const subMix = ctx.createGain();
    subMix.gain.value = 0.72;

    const mainMix = ctx.createGain();
    mainMix.gain.value = 0.56;

    const harmonicMix = ctx.createGain();
    harmonicMix.gain.value = 0.34;

    const shaper = ctx.createWaveShaper();
    shaper.curve = createSoftClipCurve(2.0);
    shaper.oversample = "2x";

    // Cascaded lowpass filters for a deep, muffled yet clearly audible cabin tone.
    const filter1 = ctx.createBiquadFilter();
    filter1.type = "lowpass";
    filter1.frequency.value = cutoff * 1.45;
    filter1.Q.value = 1.4;

    const filter2 = ctx.createBiquadFilter();
    filter2.type = "lowpass";
    filter2.frequency.value = cutoff * 1.45;
    filter2.Q.value = 1.1;

    const engineGain = ctx.createGain();
    engineGain.gain.value = engineGainValue * 1.85;

    // Subtle low-passed cabin/tire road rumble.
    const roadSource = ctx.createBufferSource();
    roadSource.buffer = createRoadNoiseBuffer(ctx);
    roadSource.loop = true;

    const roadFilter = ctx.createBiquadFilter();
    roadFilter.type = "lowpass";
    roadFilter.frequency.value = ROAD_FILTER_CUTOFF_HZ;
    roadFilter.Q.value = 0.7;

    const roadGain = ctx.createGain();
    roadGain.gain.value = roadGainValue;

    // Dedicated grass/turf driving layer: resonant bandpass crunch + soft earth lowpass thuds.
    const grassSource = ctx.createBufferSource();
    grassSource.buffer = createGrassNoiseBuffer(ctx);
    grassSource.loop = true;

    const grassBandpass = ctx.createBiquadFilter();
    grassBandpass.type = "bandpass";
    grassBandpass.frequency.value = grassCutoffValue;
    grassBandpass.Q.value = GRASS_BANDPASS_Q;

    const grassBandpassMix = ctx.createGain();
    grassBandpassMix.gain.value = 0.85;

    const grassLowpass = ctx.createBiquadFilter();
    grassLowpass.type = "lowpass";
    grassLowpass.frequency.value = GRASS_LOWPASS_HZ;
    grassLowpass.Q.value = GRASS_LOWPASS_Q;

    const grassLowpassMix = ctx.createGain();
    grassLowpassMix.gain.value = 0.75;

    const grassGain = ctx.createGain();
    grassGain.gain.value = grassGainValue;

    const outputGain = ctx.createGain();
    outputGain.gain.value = this.muted ? 0 : 1;

    // Player Volvo V70 dual-tone horn (~405 Hz + 505 Hz warm sawtooth/triangle blend).
    const hornLowSaw = ctx.createOscillator();
    hornLowSaw.type = "sawtooth";
    hornLowSaw.frequency.value = PLAYER_HORN_LOW_HZ;

    const hornLowTri = ctx.createOscillator();
    hornLowTri.type = "triangle";
    hornLowTri.frequency.value = PLAYER_HORN_LOW_HZ;

    const hornHighSaw = ctx.createOscillator();
    hornHighSaw.type = "sawtooth";
    hornHighSaw.frequency.value = PLAYER_HORN_HIGH_HZ;

    const hornHighTri = ctx.createOscillator();
    hornHighTri.type = "triangle";
    hornHighTri.frequency.value = PLAYER_HORN_HIGH_HZ;

    const hornSawMix = ctx.createGain();
    hornSawMix.gain.value = 0.24;

    const hornTriMix = ctx.createGain();
    hornTriMix.gain.value = 0.28;

    const hornShaper = ctx.createWaveShaper();
    hornShaper.curve = createSoftClipCurve(1.4);
    hornShaper.oversample = "2x";

    const hornHighpass = ctx.createBiquadFilter();
    hornHighpass.type = "highpass";
    hornHighpass.frequency.value = PLAYER_HORN_HIGHPASS_HZ;
    hornHighpass.Q.value = 0.7;

    const hornLowpass = ctx.createBiquadFilter();
    hornLowpass.type = "lowpass";
    hornLowpass.frequency.value = PLAYER_HORN_LOWPASS_HZ;
    hornLowpass.Q.value = 1.6;

    const playerHornGain = ctx.createGain();
    playerHornGain.gain.value = 0;

    subOsc.connect(subMix);
    mainOsc.connect(mainMix);
    harmonicOsc.connect(harmonicMix);

    subMix.connect(shaper);
    mainMix.connect(shaper);
    harmonicMix.connect(shaper);

    shaper.connect(filter1);
    filter1.connect(filter2);
    filter2.connect(engineGain);
    engineGain.connect(outputGain);

    roadSource.connect(roadFilter);
    roadFilter.connect(roadGain);
    roadGain.connect(outputGain);

    grassSource.connect(grassBandpass);
    grassBandpass.connect(grassBandpassMix);
    grassBandpassMix.connect(grassGain);
    grassSource.connect(grassLowpass);
    grassLowpass.connect(grassLowpassMix);
    grassLowpassMix.connect(grassGain);
    grassGain.connect(outputGain);

    hornLowSaw.connect(hornSawMix);
    hornHighSaw.connect(hornSawMix);
    hornLowTri.connect(hornTriMix);
    hornHighTri.connect(hornTriMix);
    hornSawMix.connect(hornShaper);
    hornTriMix.connect(hornShaper);
    hornShaper.connect(hornHighpass);
    hornHighpass.connect(hornLowpass);
    hornLowpass.connect(playerHornGain);
    playerHornGain.connect(outputGain);

    outputGain.connect(ctx.destination);

    subOsc.start();
    mainOsc.start();
    harmonicOsc.start();
    roadSource.start();
    grassSource.start();
    hornLowSaw.start();
    hornLowTri.start();
    hornHighSaw.start();
    hornHighTri.start();

    this.graph = {
      ctx,
      subOsc,
      mainOsc,
      harmonicOsc,
      filter1,
      filter2,
      engineGain,
      roadSource,
      roadGain,
      grassSource,
      grassBandpass,
      grassLowpass,
      grassGain,
      playerHornOscs: [hornLowSaw, hornLowTri, hornHighSaw, hornHighTri],
      playerHornGain,
      outputGain,
    };

    return this.graph;
  }

  unlock(): void {
    if (this.disposed) {
      return;
    }

    const graph = this.ensureGraph();
    if (graph === null) {
      return;
    }

    if (graph.ctx.state === "suspended") {
      void graph.ctx
        .resume()
        .then(() => {
          if (graph.ctx.state === "running") {
            this.detachGestureListeners();
          }
        })
        .catch(() => {
          // Ignore resume rejections when blocked before a valid user gesture.
        });
    } else if (graph.ctx.state === "running") {
      this.detachGestureListeners();
    }
  }

  update(snapshot: DriveSnapshot, dtSecs: number): void {
    const result = stepEngineAudio(this.state, snapshot, dtSecs);
    this.state = result.state;
    this.lastParams = result.params;

    const graph = this.graph;
    if (graph === null || this.disposed) {
      return;
    }

    const now = graph.ctx.currentTime;
    const tc = SMOOTH_TIME_CONSTANT_SECS;
    const {
      baseFreqHz,
      harmonicFreqHz,
      filterCutoffHz,
      engineGain,
      roadGain,
      grassGain,
      grassCutoffHz,
    } = result.params;

    graph.subOsc.frequency.setTargetAtTime(baseFreqHz * 1.25, now, tc);
    graph.mainOsc.frequency.setTargetAtTime(baseFreqHz * 1.5, now, tc);
    graph.harmonicOsc.frequency.setTargetAtTime(harmonicFreqHz * 1.2, now, tc);
    graph.filter1.frequency.setTargetAtTime(filterCutoffHz * 1.45, now, tc);
    graph.filter2.frequency.setTargetAtTime(filterCutoffHz * 1.45, now, tc);
    graph.engineGain.gain.setTargetAtTime(engineGain * 1.85, now, tc);
    graph.roadGain.gain.setTargetAtTime(roadGain * 1.4, now, tc);

    const speedRatio = Number.isFinite(snapshot.speedMps)
      ? Math.min(1, Math.abs(snapshot.speedMps) / 20)
      : 0;
    graph.grassSource.playbackRate.setTargetAtTime(0.7 + speedRatio * 0.65, now, tc);
    graph.grassBandpass.frequency.setTargetAtTime(grassCutoffHz, now, tc);
    graph.grassLowpass.frequency.setTargetAtTime(
      GRASS_LOWPASS_HZ + speedRatio * 40 - 15,
      now,
      tc,
    );
    graph.grassGain.gain.setTargetAtTime(grassGain, now, GRASS_SMOOTH_TIME_CONSTANT_SECS);

    const playerHonking = snapshot.playerHonking === true;
    if (playerHonking !== this.playerHornActive) {
      this.playerHornActive = playerHonking;
      const hornTc = playerHonking
        ? PLAYER_HORN_ATTACK_TC_SECS
        : PLAYER_HORN_RELEASE_TC_SECS;
      graph.playerHornGain.gain.setTargetAtTime(
        playerHonking ? PLAYER_HORN_GAIN : 0,
        now,
        hornTc,
      );
    }

    const trafficHonks = snapshot.trafficHonks;
    if (
      trafficHonks !== undefined &&
      trafficHonks.length > 0 &&
      !this.muted &&
      graph.ctx.state === "running"
    ) {
      for (const event of trafficHonks) {
        this.playTrafficHonk(graph, event.kind, now);
      }
    }
  }

  private playTrafficHonk(
    graph: AudioGraph,
    kind: TrafficVehicleKind,
    startTime: number,
  ): void {
    const profile = TRAFFIC_HORN_PROFILES[kind];
    const { ctx, outputGain } = graph;

    const oscASaw = ctx.createOscillator();
    oscASaw.type = "sawtooth";
    oscASaw.frequency.value = profile.freqAHz;

    const oscBSaw = ctx.createOscillator();
    oscBSaw.type = "sawtooth";
    oscBSaw.frequency.value = profile.freqBHz + profile.detuneHz;

    const oscATri = ctx.createOscillator();
    oscATri.type = "triangle";
    oscATri.frequency.value = profile.freqAHz - profile.detuneHz * 0.5;

    const oscBTri = ctx.createOscillator();
    oscBTri.type = "triangle";
    oscBTri.frequency.value = profile.freqBHz;

    const sawMix = ctx.createGain();
    sawMix.gain.value = 0.25;

    const triMix = ctx.createGain();
    triMix.gain.value = 0.25;

    const highpass = ctx.createBiquadFilter();
    highpass.type = "highpass";
    highpass.frequency.value = profile.highpassHz;
    highpass.Q.value = 0.7;

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = "lowpass";
    lowpass.frequency.value = profile.lowpassHz;
    lowpass.Q.value = profile.lowpassQ;

    const envGain = ctx.createGain();
    envGain.gain.setValueAtTime(0, startTime);

    let cursor = startTime;
    for (let i = 0; i < profile.blastDurationsSecs.length; i++) {
      const duration = profile.blastDurationsSecs[i] ?? 0;
      const blastStart = cursor;
      const blastEnd = blastStart + duration;
      const attackEnd = Math.min(blastStart + profile.attackSecs, blastEnd);
      const releaseStart = Math.max(attackEnd, blastEnd - profile.releaseSecs);

      envGain.gain.setValueAtTime(0, blastStart);
      envGain.gain.linearRampToValueAtTime(profile.peakGain, attackEnd);
      envGain.gain.setValueAtTime(profile.peakGain, releaseStart);
      envGain.gain.linearRampToValueAtTime(0, blastEnd);

      cursor = blastEnd + profile.gapSecs;
    }

    const stopTime = cursor + 0.04;

    oscASaw.connect(sawMix);
    oscBSaw.connect(sawMix);
    oscATri.connect(triMix);
    oscBTri.connect(triMix);
    sawMix.connect(highpass);
    triMix.connect(highpass);
    highpass.connect(lowpass);
    lowpass.connect(envGain);
    envGain.connect(outputGain);

    const oscs = [oscASaw, oscBSaw, oscATri, oscBTri];
    oscASaw.onended = () => {
      for (const node of [...oscs, sawMix, triMix, highpass, lowpass, envGain]) {
        try {
          node.disconnect();
        } catch {
          // Ignore disconnect errors on already-cleaned nodes.
        }
      }
    };

    for (const osc of oscs) {
      osc.start(startTime);
      osc.stop(stopTime);
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    const graph = this.graph;
    if (graph === null || this.disposed) {
      return;
    }
    graph.outputGain.gain.setTargetAtTime(
      muted ? 0 : 1,
      graph.ctx.currentTime,
      MUTE_TIME_CONSTANT_SECS,
    );
  }

  isMuted(): boolean {
    return this.muted;
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.detachGestureListeners();

    const graph = this.graph;
    this.graph = null;
    if (graph === null) {
      return;
    }

    for (const node of [
      graph.subOsc,
      graph.mainOsc,
      graph.harmonicOsc,
      graph.roadSource,
      graph.grassSource,
      ...graph.playerHornOscs,
    ]) {
      try {
        node.stop();
      } catch {
        // Ignore if already stopped.
      }
      try {
        node.disconnect();
      } catch {
        // Ignore disconnect errors during teardown.
      }
    }

    void graph.ctx.close().catch(() => {
      // Ignore close errors during teardown.
    });
  }
}
