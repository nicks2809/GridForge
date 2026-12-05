/**
 * 2D 카메라. (x, y)는 화면 중앙에 위치한 월드 좌표(타일 단위).
 * 핫루프 객체 생성을 피하기 위해 좌표 변환 결과는 호출자가 넘긴 out 객체에 기록한다.
 */
export const BASE_TILE_PX = 28;
export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 3.0;

export interface MutablePoint {
  x: number;
  y: number;
}

export class Camera {
  x = 0;
  y = 0;
  zoom = 1;
  viewW = 1;
  viewH = 1;

  constructor(
    private worldW: number,
    private worldH: number,
  ) {
    this.x = worldW / 2;
    this.y = worldH / 2;
  }

  /** 새 맵 크기 반영(맵 크기 옵션 변경 시) */
  setWorldSize(w: number, h: number): void {
    this.worldW = w;
    this.worldH = h;
    this.clamp();
  }

  /** 타일당 CSS 픽셀 */
  get scale(): number {
    return BASE_TILE_PX * this.zoom;
  }

  setViewport(w: number, h: number): void {
    this.viewW = Math.max(1, w);
    this.viewH = Math.max(1, h);
    this.clamp();
  }

  centerOn(wx: number, wy: number): void {
    this.x = wx;
    this.y = wy;
    this.clamp();
  }

  screenToWorld(sx: number, sy: number, out: MutablePoint): MutablePoint {
    const s = this.scale;
    out.x = (sx - this.viewW / 2) / s + this.x;
    out.y = (sy - this.viewH / 2) / s + this.y;
    return out;
  }

  screenToTile(sx: number, sy: number, out: MutablePoint): MutablePoint {
    this.screenToWorld(sx, sy, out);
    out.x = Math.floor(out.x);
    out.y = Math.floor(out.y);
    return out;
  }

  worldToScreen(wx: number, wy: number, out: MutablePoint): MutablePoint {
    const s = this.scale;
    out.x = (wx - this.x) * s + this.viewW / 2;
    out.y = (wy - this.y) * s + this.viewH / 2;
    return out;
  }

  /** CSS 픽셀 단위 이동 */
  panBy(dxPx: number, dyPx: number): void {
    const s = this.scale;
    this.x += dxPx / s;
    this.y += dyPx / s;
    this.clamp();
  }

  /** 커서 아래 월드 지점을 고정한 채 줌 */
  zoomAt(factor: number, sx: number, sy: number): void {
    const s0 = this.scale;
    const wx = (sx - this.viewW / 2) / s0 + this.x;
    const wy = (sy - this.viewH / 2) / s0 + this.y;
    this.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, this.zoom * factor));
    const s1 = this.scale;
    this.x = wx - (sx - this.viewW / 2) / s1;
    this.y = wy - (sy - this.viewH / 2) / s1;
    this.clamp();
  }

  private clamp(): void {
    const margin = 4;
    this.x = Math.min(this.worldW + margin, Math.max(-margin, this.x));
    this.y = Math.min(this.worldH + margin, Math.max(-margin, this.y));
  }
}
