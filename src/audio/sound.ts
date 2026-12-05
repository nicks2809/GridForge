/**
 * Web Audio 효과음(합성음, 외부 에셋 없음).
 * - AudioContext는 첫 사용자 제스처(pointerdown/keydown)에서 지연 생성하고, suspended 상태면 resume()한다(자동 재생 정책).
 * - 파라미터 램프는 setValueAtTime으로 앵커링하고, exponentialRamp에는 0을 넘기지 않는다.
 * - 재생이 끝난 노드는 onended에서 disconnect한다.
 * - 음소거 설정은 localStorage(`gridforge.settings`)에 저장한다.
 */
export type SoundName = 'place' | 'remove' | 'error' | 'research' | 'explore' | 'toggle';

const SETTINGS_KEY = 'gridforge.settings';
/** 같은 효과음 최소 재생 간격(드래그 연속 배치 시 과밀 방지) */
const MIN_INTERVAL_MS = 45;

interface Tone {
  freq: number;
  to?: number;
  dur: number;
  type: OscillatorType;
  gain: number;
  delay?: number;
}

const SOUNDS: Readonly<Record<SoundName, readonly Tone[]>> = {
  place: [{ freq: 520, to: 680, dur: 0.06, type: 'triangle', gain: 0.12 }],
  remove: [{ freq: 360, to: 200, dur: 0.08, type: 'triangle', gain: 0.12 }],
  error: [
    { freq: 180, dur: 0.09, type: 'square', gain: 0.06 },
    { freq: 140, dur: 0.12, type: 'square', gain: 0.06, delay: 0.1 },
  ],
  research: [
    { freq: 523, dur: 0.12, type: 'sine', gain: 0.14 },
    { freq: 659, dur: 0.12, type: 'sine', gain: 0.14, delay: 0.12 },
    { freq: 784, dur: 0.22, type: 'sine', gain: 0.14, delay: 0.24 },
  ],
  explore: [{ freq: 300, to: 900, dur: 0.35, type: 'sine', gain: 0.1 }],
  toggle: [{ freq: 880, dur: 0.05, type: 'sine', gain: 0.08 }],
};

export class SoundFx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private mutedFlag = false;
  private readonly last = new Map<SoundName, number>();
  private readonly cleanups: Array<() => void> = [];

  constructor() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed === 'object' && parsed !== null) {
          this.mutedFlag = (parsed as { muted?: unknown }).muted === true;
        }
      }
    } catch {
      this.mutedFlag = false;
    }
    const unlock = (): void => this.unlock();
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
    this.cleanups.push(() => {
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
    });
  }

  get muted(): boolean {
    return this.mutedFlag;
  }

  /** 오디오 상태(검증·디버그용) */
  get state(): string {
    return this.ctx ? this.ctx.state : 'uninitialized';
  }

  setMuted(on: boolean): void {
    this.mutedFlag = on;
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ muted: on }));
    } catch {
      /* 저장 실패는 무시(설정은 세션 내 유지) */
    }
  }

  /** 사용자 제스처에서 호출: 컨텍스트 생성 및 resume */
  private unlock(): void {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.8;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  play(name: SoundName): void {
    if (this.mutedFlag) return;
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master || ctx.state !== 'running') return;
    const nowMs = performance.now();
    if (nowMs - (this.last.get(name) ?? -Infinity) < MIN_INTERVAL_MS) return;
    this.last.set(name, nowMs);
    const t0 = ctx.currentTime;
    for (const tone of SOUNDS[name]) {
      const start = t0 + (tone.delay ?? 0);
      const end = start + tone.dur;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = tone.type;
      osc.frequency.setValueAtTime(tone.freq, start);
      if (tone.to !== undefined) osc.frequency.exponentialRampToValueAtTime(tone.to, end);
      g.gain.setValueAtTime(0.0001, start);
      g.gain.exponentialRampToValueAtTime(tone.gain, start + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, end);
      osc.connect(g);
      g.connect(master);
      osc.onended = () => {
        osc.disconnect();
        g.disconnect();
      };
      osc.start(start);
      osc.stop(end + 0.02);
    }
  }

  dispose(): void {
    for (const c of this.cleanups) c();
    this.cleanups.length = 0;
    if (this.ctx) void this.ctx.close();
    this.ctx = null;
    this.master = null;
  }
}
