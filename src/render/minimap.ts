import type { SimulationEngine } from '../sim/engine';
import type { BuildingKind } from '../sim/types';
import type { Camera } from './camera';

/** 미니맵 색(RGB) */
const RESOURCE_RGB: ReadonlyArray<readonly [number, number, number]> = [
  [26, 31, 39],
  [62, 79, 99],
  [110, 70, 45],
  [44, 46, 54],
];
const DEPLETED_RGB: readonly [number, number, number] = [36, 38, 44];
const WIRE_RGB: readonly [number, number, number] = [60, 150, 130];

function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const KIND_HEX: Readonly<Record<BuildingKind, string>> = {
  belt: '#c9a640',
  fast_belt: '#e0533a',
  filter_splitter: '#3fbfae',
  advanced_assembler: '#7f86e0',
  belt_sensor: '#5dd6a0',
  splitter: '#4f8fc0',
  tunnel_in: '#8a6d2a',
  tunnel_out: '#8a6d2a',
  miner: '#b89a62',
  electric_miner: '#e3cf73',
  furnace: '#ff8a3a',
  assembler: '#7fb0de',
  electric_assembler: '#7fe0ff',
  chest: '#a7834f',
  generator: '#e0663f',
  pole: '#d9c39a',
  logic_gate: '#9fd3ff',
  chest_sensor: '#7fe0c8',
  drone_port: '#c8ccff',
  provider_chest: '#ff8f6b',
  requester_chest: '#7fb2ff',
  hub: '#4fd1c0',
};

/**
 * 미니맵: 타일 1개 = 1픽셀 ImageData를 오프스크린 캔버스에 쓰고 축소/확대해 그린다.
 * HUD 주기(200ms)에만 갱신하며, ImageData·오프스크린 캔버스는 맵 크기가 바뀔 때만 다시 만든다.
 * 클릭/드래그로 카메라를 이동한다.
 */
export class Minimap {
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly off: HTMLCanvasElement;
  private offCtx: CanvasRenderingContext2D | null = null;
  private image: ImageData | null = null;
  private readonly kindRgb = new Map<BuildingKind, [number, number, number]>();
  private readonly cleanups: Array<() => void> = [];
  private readonly sizePx: number;
  private dragging = false;
  private worldW = 0;
  private worldH = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly camera: Camera,
    private readonly onNavigate: () => void,
  ) {
    this.sizePx = 168;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(this.sizePx * dpr);
    canvas.height = Math.round(this.sizePx * dpr);
    canvas.style.width = `${this.sizePx}px`;
    canvas.style.height = `${this.sizePx}px`;
    this.ctx = canvas.getContext('2d');
    this.ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.off = document.createElement('canvas');
    for (const k of Object.keys(KIND_HEX) as BuildingKind[]) this.kindRgb.set(k, hexRgb(KIND_HEX[k]));
    const down = (e: PointerEvent) => {
      this.dragging = true;
      canvas.setPointerCapture(e.pointerId);
      this.navigate(e);
    };
    const move = (e: PointerEvent) => {
      if (this.dragging) this.navigate(e);
    };
    const up = (e: PointerEvent) => {
      this.dragging = false;
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    this.cleanups.push(() => {
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
    });
  }

  dispose(): void {
    for (const c of this.cleanups) c();
    this.cleanups.length = 0;
  }

  private navigate(e: PointerEvent): void {
    if (this.worldW === 0) return;
    const rect = this.canvas.getBoundingClientRect();
    const fx = (e.clientX - rect.left) / rect.width;
    const fy = (e.clientY - rect.top) / rect.height;
    this.camera.centerOn(Math.max(0, Math.min(1, fx)) * this.worldW, Math.max(0, Math.min(1, fy)) * this.worldH);
    this.onNavigate();
  }

  update(engine: SimulationEngine): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const w = engine.world;
    if (!this.image || this.worldW !== w.width || this.worldH !== w.height) {
      this.worldW = w.width;
      this.worldH = w.height;
      this.off.width = w.width;
      this.off.height = w.height;
      this.offCtx = this.off.getContext('2d');
      this.image = this.offCtx ? this.offCtx.createImageData(w.width, w.height) : null;
    }
    const img = this.image;
    const octx = this.offCtx;
    if (!img || !octx) return;
    const data = img.data;
    const n = w.width * w.height;
    for (let i = 0; i < n; i++) {
      const code = w.resources[i] ?? 0;
      const rgb = code !== 0 && w.mined[i]! >= w.depositCap[i]! ? DEPLETED_RGB : (RESOURCE_RGB[code] ?? RESOURCE_RGB[0]!);
      const wire = w.wires[i] === 1;
      const o = i * 4;
      data[o] = wire ? WIRE_RGB[0] : rgb[0];
      data[o + 1] = wire ? WIRE_RGB[1] : rgb[1];
      data[o + 2] = wire ? WIRE_RGB[2] : rgb[2];
      data[o + 3] = 255;
    }
    for (const b of w.buildingList) {
      const rgb = this.kindRgb.get(b.kind);
      if (!rgb) continue;
      const bw = b.kind === 'hub' ? 2 : 1;
      for (let dy = 0; dy < bw; dy++) {
        for (let dx = 0; dx < bw; dx++) {
          const o = ((b.y + dy) * w.width + (b.x + dx)) * 4;
          data[o] = rgb[0];
          data[o + 1] = rgb[1];
          data[o + 2] = rgb[2];
        }
      }
    }
    for (const d of w.drones) {
      if (d.phase === 0) continue;
      const x = Math.floor(d.x);
      const y = Math.floor(d.y);
      if (x < 0 || y < 0 || x >= w.width || y >= w.height) continue;
      const o = (y * w.width + x) * 4;
      data[o] = 255;
      data[o + 1] = 255;
      data[o + 2] = 255;
    }
    octx.putImageData(img, 0, 0);
    const size = this.sizePx;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(this.off, 0, 0, size, size);
    // 카메라 뷰포트
    const cam = this.camera;
    const s = cam.scale;
    const vx = (cam.x - cam.viewW / 2 / s) / w.width;
    const vy = (cam.y - cam.viewH / 2 / s) / w.height;
    const vw = cam.viewW / s / w.width;
    const vh = cam.viewH / s / w.height;
    ctx.strokeStyle = '#ffd447';
    ctx.lineWidth = 1;
    ctx.strokeRect(vx * size + 0.5, vy * size + 0.5, vw * size, vh * size);
  }
}
