import { BUILDINGS, ITEM_IDS } from '../sim/registry';
import type { BuildingKind, Direction, ItemId } from '../sim/types';

/** 아틀라스 내 프레임 좌표 및 선택적 가동 오버레이 앵커([정규화 x, y, 반경]) */
export interface AtlasFrameSpec {
  x: number;
  y: number;
  w: number;
  h: number;
  anchor?: readonly [number, number, number];
}

export interface AtlasManifest {
  version: 1;
  image: string;
  width: number;
  height: number;
  cellSize: number;
  frames: Readonly<Record<string, AtlasFrameSpec>>;
}

export type AtlasStatus = 'idle' | 'loading' | 'ready' | 'failed';

export type OverlayFrameName =
  | 'drone'
  | 'rotor'
  | 'drill_burner'
  | 'drill_electric'
  | 'gear_assembler'
  | 'gear_electric'
  | 'glow_furnace'
  | 'glow_generator';

export type TextureFrameName = 'ground' | 'ore_iron' | 'ore_copper' | 'ore_coal' | 'depleted';

export type ToolIconFrameName = 'icon_wire' | 'icon_blueprint' | 'icon_remove';

export type BadgeFrameName = 'badge_stage1' | 'badge_stage2' | 'badge_stage3' | 'badge_stage4' | 'badge_stage5' | 'badge_stage6';

export type HudIconId = BuildingKind | ItemId | ToolIconFrameName | BadgeFrameName | 'drone';

const BUILDING_KINDS = Object.keys(BUILDINGS) as BuildingKind[];

const OVERLAY_MANIFEST_NAMES: readonly string[] = [
  'drone',
  'rotor',
  'drill_burner',
  'drill_electric',
  'gear_assembler',
  'gear_electric',
];

const TEXTURE_MANIFEST_NAMES: readonly TextureFrameName[] = ['ground', 'ore_iron', 'ore_copper', 'ore_coal', 'depleted'];

const TOOL_ICON_MANIFEST_NAMES: readonly ToolIconFrameName[] = ['icon_wire', 'icon_blueprint', 'icon_remove'];

const BADGE_MANIFEST_NAMES: readonly BadgeFrameName[] = [
  'badge_stage1',
  'badge_stage2',
  'badge_stage3',
  'badge_stage4',
  'badge_stage5',
  'badge_stage6',
];

/** 매니페스트 검증 시 반드시 존재해야 하는 프레임 키 전체 목록(52종: 건물 22·아이템 10·오버레이 6·텍스처 5·도구 3·배지 6) */
export const REQUIRED_ATLAS_FRAMES: readonly string[] = [
  ...BUILDING_KINDS,
  ...ITEM_IDS,
  ...OVERLAY_MANIFEST_NAMES,
  ...TEXTURE_MANIFEST_NAMES,
  ...TOOL_ICON_MANIFEST_NAMES,
  ...BADGE_MANIFEST_NAMES,
];

/** 방향(0..3)에 따라 본체 스프라이트 자체를 회전시켜 사전 베이크할 건물 목록 */
export const ROTATE_BODY_KINDS: ReadonlySet<BuildingKind> = new Set<BuildingKind>([
  'belt',
  'fast_belt',
  'belt_sensor',
  'splitter',
  'filter_splitter',
  'tunnel_in',
  'tunnel_out',
  'miner',
  'electric_miner',
  'assembler',
  'electric_assembler',
  'advanced_assembler',
  'logic_gate',
  'chest_sensor',
]);

/** 상하 진행 축으로 이음매 없이 타일링해야 하는 벨트형 건물 */
const TILE_EDGE_KINDS: ReadonlySet<BuildingKind> = new Set<BuildingKind>(['belt', 'fast_belt', 'belt_sensor']);

/** 런타임 밉 해상도(1×1 타일당 픽셀) */
const MIP_TILE_SIZES = [128, 64, 32] as const;
const MIP_PAD = 2;

/** HUD 합성 아이콘 시트 격자 규격(48칸: 건물 22 + 아이템 10 + 도구 3 + 배지 6 + 드론 1 = 42 사용) */
export const HUD_SHEET_COLS = 8;
export const HUD_SHEET_ROWS = 6;
const HUD_ICON_PX = 48;

const HUD_ICON_ORDER: readonly HudIconId[] = [
  ...BUILDING_KINDS,
  ...ITEM_IDS,
  ...TOOL_ICON_MANIFEST_NAMES,
  ...BADGE_MANIFEST_NAMES,
  'drone',
];

/** HUD 아이콘 격자 위치(CSS background-position 백분율) */
export interface HudIconSlot {
  col: number;
  row: number;
  posCss: string;
}

const HUD_ICON_SLOTS: Readonly<Record<HudIconId, HudIconSlot>> = (() => {
  const out = {} as Record<HudIconId, HudIconSlot>;
  for (let i = 0; i < HUD_ICON_ORDER.length; i++) {
    const id = HUD_ICON_ORDER[i]!;
    const col = i % HUD_SHEET_COLS;
    const row = Math.floor(i / HUD_SHEET_COLS);
    const px = (col / (HUD_SHEET_COLS - 1)) * 100;
    const py = (row / (HUD_SHEET_ROWS - 1)) * 100;
    out[id] = { col, row, posCss: `${px.toFixed(4)}% ${py.toFixed(4)}%` };
  }
  return out;
})();

export function hudIconSlot(id: HudIconId): HudIconSlot {
  return HUD_ICON_SLOTS[id];
}

/** 런타임 드로우용 사전 해석 프레임(핫루프 할당 없음) */
export interface SpriteRect {
  readonly canvas: HTMLCanvasElement;
  readonly sx: number;
  readonly sy: number;
  readonly sw: number;
  readonly sh: number;
  /** 북향(dir=0) 기준 오버레이 앵커 좌표(0..1) 및 반경(타일 단위) */
  readonly anchorX: number;
  readonly anchorY: number;
  readonly anchorR: number;
}

export type ManifestValidation = { ok: true; manifest: AtlasManifest } | { ok: false; error: string };

function isNonNegInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

function isPosInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v > 0;
}

/** 아틀라스 매니페스트 순수 검증(노드 단위 테스트 공용) */
export function validateAtlasManifest(raw: unknown): ManifestValidation {
  if (typeof raw !== 'object' || raw === null) return { ok: false, error: '매니페스트가 객체가 아닙니다.' };
  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1) return { ok: false, error: `지원하지 않는 아틀라스 버전: ${String(obj.version)}` };
  if (typeof obj.image !== 'string' || obj.image.trim() === '' || obj.image.includes('..')) {
    return { ok: false, error: '이미지 경로가 올바르지 않습니다.' };
  }
  if (!isPosInt(obj.width) || !isPosInt(obj.height) || !isPosInt(obj.cellSize)) {
    return { ok: false, error: 'width/height/cellSize는 양의 정수여야 합니다.' };
  }
  if (typeof obj.frames !== 'object' || obj.frames === null || Array.isArray(obj.frames)) {
    return { ok: false, error: 'frames 테이블이 누락되었습니다.' };
  }

  const width = obj.width;
  const height = obj.height;
  const framesRaw = obj.frames as Record<string, unknown>;
  const frames: Record<string, AtlasFrameSpec> = {};
  const placed: Array<{ name: string; x: number; y: number; w: number; h: number }> = [];

  for (const [name, entry] of Object.entries(framesRaw)) {
    if (typeof entry !== 'object' || entry === null) {
      return { ok: false, error: `프레임 '${name}' 형식이 올바르지 않습니다.` };
    }
    const f = entry as Record<string, unknown>;
    if (!isNonNegInt(f.x) || !isNonNegInt(f.y) || !isPosInt(f.w) || !isPosInt(f.h)) {
      return { ok: false, error: `프레임 '${name}' 좌표/크기가 정수가 아닙니다.` };
    }
    if (f.x + f.w > width || f.y + f.h > height) {
      return { ok: false, error: `프레임 '${name}' 영역이 아틀라스(${width}×${height})를 벗어납니다.` };
    }
    let anchor: readonly [number, number, number] | undefined;
    if (f.anchor !== undefined) {
      if (
        !Array.isArray(f.anchor) ||
        f.anchor.length !== 3 ||
        !f.anchor.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1)
      ) {
        return { ok: false, error: `프레임 '${name}' anchor 형식이 올바르지 않습니다.` };
      }
      anchor = [f.anchor[0] as number, f.anchor[1] as number, f.anchor[2] as number];
    }
    for (const prev of placed) {
      const overlapX = f.x < prev.x + prev.w && f.x + f.w > prev.x;
      const overlapY = f.y < prev.y + prev.h && f.y + f.h > prev.y;
      if (overlapX && overlapY) {
        return { ok: false, error: `프레임 '${name}'과 '${prev.name}' 영역이 겹칩니다.` };
      }
    }
    placed.push({ name, x: f.x, y: f.y, w: f.w, h: f.h });
    frames[name] = anchor ? { x: f.x, y: f.y, w: f.w, h: f.h, anchor } : { x: f.x, y: f.y, w: f.w, h: f.h };
  }

  for (const req of REQUIRED_ATLAS_FRAMES) {
    if (!(req in frames)) {
      return { ok: false, error: `필수 프레임 '${req}' 누락` };
    }
  }

  return {
    ok: true,
    manifest: {
      version: 1,
      image: obj.image,
      width,
      height,
      cellSize: obj.cellSize,
      frames,
    },
  };
}

/** 타일당 물리 픽셀(s * dpr)에 적합한 밉 단계(0=128px, 1=64px, 2=32px) */
export function mipIndexForPixels(tilePhysicalPx: number): 0 | 1 | 2 {
  if (tilePhysicalPx > 72) return 0;
  if (tilePhysicalPx > 36) return 1;
  return 2;
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function makeGlowCanvas(size: number, inner: string, mid: string, outer: string): HTMLCanvasElement {
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  if (!ctx) return c;
  const r = size * 0.5;
  const g = ctx.createRadialGradient(r, r, r * 0.06, r, r, r);
  g.addColorStop(0, inner);
  g.addColorStop(0.35, mid);
  g.addColorStop(0.7, outer);
  g.addColorStop(1, 'rgba(255,90,20,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return c;
}

interface MipCache {
  readonly buildings: Readonly<Record<BuildingKind, readonly [SpriteRect, SpriteRect, SpriteRect, SpriteRect]>>;
  readonly items: Readonly<Record<ItemId, SpriteRect>>;
  readonly overlays: Readonly<Record<OverlayFrameName, SpriteRect>>;
}

export interface SpriteLoadHooks {
  fetcher?: typeof fetch;
  loadImage?: (src: string) => Promise<HTMLImageElement>;
}

function defaultLoadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().then(
          () => resolve(img),
          () => resolve(img),
        );
      } else {
        resolve(img);
      }
    };
    img.onerror = () => reject(new Error(`이미지 로드 실패: ${src}`));
    img.src = src;
  });
}

/**
 * 비동기 스프라이트 아틀라스 로더 및 런타임 밉/패턴/HUD 아이콘 시트 캐시.
 * 로드 전이거나 실패하면 `ready`가 false로 유지되며, 렌더러와 HUD는 즉시 클래식 도형으로 폴백한다.
 */
export class SpriteAtlas {
  private _status: AtlasStatus = 'idle';
  private _error: string | null = null;
  private disposed = false;
  private mips: readonly [MipCache, MipCache, MipCache] | null = null;
  private _groundPattern: CanvasPattern | null = null;
  private _resourcePatterns: readonly (CanvasPattern | null)[] = [null, null, null, null];
  private _depletedPattern: CanvasPattern | null = null;
  private _hudSheetUrl: string | null = null;
  private loadPromise: Promise<boolean> | null = null;

  get status(): AtlasStatus {
    return this._status;
  }

  get ready(): boolean {
    return this._status === 'ready' && this.mips !== null;
  }

  get error(): string | null {
    return this._error;
  }

  get groundPattern(): CanvasPattern | null {
    return this._groundPattern;
  }

  get resourcePatterns(): readonly (CanvasPattern | null)[] {
    return this._resourcePatterns;
  }

  get depletedPattern(): CanvasPattern | null {
    return this._depletedPattern;
  }

  get hudSheetUrl(): string | null {
    return this._hudSheetUrl;
  }

  buildingRect(kind: BuildingKind, dir: Direction, mip: 0 | 1 | 2): SpriteRect | null {
    if (!this.mips) return null;
    return this.mips[mip].buildings[kind][dir];
  }

  itemRect(item: ItemId, mip: 0 | 1 | 2): SpriteRect | null {
    if (!this.mips) return null;
    return this.mips[mip].items[item];
  }

  overlayRect(name: OverlayFrameName, mip: 0 | 1 | 2): SpriteRect | null {
    if (!this.mips) return null;
    return this.mips[mip].overlays[name];
  }

  load(baseUrl = './', hooks: SpriteLoadHooks = {}): Promise<boolean> {
    if (this.loadPromise) return this.loadPromise;
    this._status = 'loading';
    this._error = null;
    this.loadPromise = this.runLoad(baseUrl, hooks);
    return this.loadPromise;
  }

  private async runLoad(baseUrl: string, hooks: SpriteLoadHooks): Promise<boolean> {
    const fetcher = hooks.fetcher ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    if (!fetcher) return this.fail('fetch API를 사용할 수 없습니다.');

    const prefix = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    const manifestUrl = `${prefix}assets/atlas.json`;

    let rawJson: unknown;
    try {
      const res = await fetcher(manifestUrl);
      if (!res.ok) return this.fail(`atlas.json HTTP ${res.status}`);
      rawJson = await res.json();
    } catch (err) {
      return this.fail(`atlas.json 로드 실패: ${err instanceof Error ? err.message : String(err)}`);
    }

    const valid = validateAtlasManifest(rawJson);
    if (!valid.ok) return this.fail(valid.error);
    if (this.disposed) return false;

    const manifest = valid.manifest;
    const imgUrl = `${prefix}assets/${manifest.image}`;
    let img: HTMLImageElement;
    try {
      const loader = hooks.loadImage ?? defaultLoadImage;
      img = await loader(imgUrl);
    } catch (err) {
      return this.fail(err instanceof Error ? err.message : String(err));
    }
    if (this.disposed) return false;

    if (img.naturalWidth !== manifest.width || img.naturalHeight !== manifest.height) {
      return this.fail(
        `아틀라스 크기 불일치: 이미지 ${img.naturalWidth}×${img.naturalHeight} ≠ 매니페스트 ${manifest.width}×${manifest.height}`,
      );
    }

    try {
      this.buildRuntimeCaches(img, manifest);
    } catch (err) {
      return this.fail(`아틀라스 캐시 구성 실패: ${err instanceof Error ? err.message : String(err)}`);
    }

    this._status = 'ready';
    this._error = null;
    return true;
  }

  private fail(reason: string): false {
    this._status = 'failed';
    this._error = reason;
    this.mips = null;
    return false;
  }

  private buildRuntimeCaches(img: HTMLImageElement, manifest: AtlasManifest): void {
    const glowFurnace = makeGlowCanvas(128, 'rgba(255,248,196,1)', 'rgba(255,148,54,0.92)', 'rgba(220,58,18,0.45)');
    const glowGenerator = makeGlowCanvas(128, 'rgba(255,252,210,1)', 'rgba(255,186,74,0.92)', 'rgba(230,96,24,0.45)');

    // 1. 밉 3단(128/64/32) 패딩 시트 및 회전 본체 사전 베이크
    const m0 = this.buildMipLevel(img, manifest, MIP_TILE_SIZES[0], glowFurnace, glowGenerator);
    const m1 = this.buildMipLevel(img, manifest, MIP_TILE_SIZES[1], glowFurnace, glowGenerator);
    const m2 = this.buildMipLevel(img, manifest, MIP_TILE_SIZES[2], glowFurnace, glowGenerator);
    this.mips = [m0, m1, m2];

    // 2. 지면·광맥·고갈 데칼 월드 공간 CanvasPattern(256px = 2×2 타일)
    const patCtx = makeCanvas(1, 1).getContext('2d');
    if (patCtx) {
      this._groundPattern = this.buildWorldPattern(patCtx, img, manifest.frames.ground!, 2);
      this._resourcePatterns = [
        null,
        this.buildWorldPattern(patCtx, img, manifest.frames.ore_iron!, 2),
        this.buildWorldPattern(patCtx, img, manifest.frames.ore_copper!, 2),
        this.buildWorldPattern(patCtx, img, manifest.frames.ore_coal!, 2),
      ];
      this._depletedPattern = this.buildWorldPattern(patCtx, img, manifest.frames.depleted!, 2);
    }

    // 3. HUD용 합성 아이콘 시트(48×48 × 8×6, 가동부·화구 합성 완료)
    this._hudSheetUrl = this.buildHudIconSheet(img, manifest, glowFurnace, glowGenerator);
  }

  private buildWorldPattern(
    patCtx: CanvasRenderingContext2D,
    img: HTMLImageElement,
    frame: AtlasFrameSpec,
    worldTiles: number,
  ): CanvasPattern | null {
    const tile = makeCanvas(frame.w, frame.h);
    const tctx = tile.getContext('2d');
    if (!tctx) return null;
    tctx.imageSmoothingEnabled = false;
    tctx.drawImage(img, frame.x, frame.y, frame.w, frame.h, 0, 0, frame.w, frame.h);
    const pat = patCtx.createPattern(tile, 'repeat');
    if (pat && typeof DOMMatrix !== 'undefined' && typeof pat.setTransform === 'function') {
      pat.setTransform(new DOMMatrix().scale(worldTiles / frame.w, worldTiles / frame.h));
    }
    return pat;
  }

  private buildMipLevel(
    img: HTMLImageElement,
    manifest: AtlasManifest,
    tilePx: number,
    glowFurnace: HTMLCanvasElement,
    glowGenerator: HTMLCanvasElement,
  ): MipCache {
    // 슬롯 총수: 2×2(허브 1 + 고급 조립기 회전 4) × 4칸 + 회전 1×1 13×4 + 비회전 7 + 아이템 10 + 오버레이 8 = 97칸
    const slot = tilePx + MIP_PAD * 2;
    const cols = 10;
    const rows = 11; // 110칸 중 97칸 사용(2×2를 먼저 할당해 단편화 방지)
    const sheet = makeCanvas(cols * slot, rows * slot);
    const ctx = sheet.getContext('2d');
    if (!ctx) throw new Error('오프스크린 2D 컨텍스트 생성 실패');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // 격자 점유 테이블(0 = 빈 칸)
    const occupied = new Uint8Array(cols * rows);
    const alloc = (span: 1 | 2): { x: number; y: number } => {
      for (let r = 0; r <= rows - span; r++) {
        for (let c = 0; c <= cols - span; c++) {
          let free = true;
          for (let dy = 0; dy < span && free; dy++) {
            for (let dx = 0; dx < span; dx++) {
              if (occupied[(r + dy) * cols + (c + dx)] !== 0) {
                free = false;
                break;
              }
            }
          }
          if (!free) continue;
          for (let dy = 0; dy < span; dy++) {
            for (let dx = 0; dx < span; dx++) occupied[(r + dy) * cols + (c + dx)] = 1;
          }
          return { x: c * slot + MIP_PAD, y: r * slot + MIP_PAD };
        }
      }
      throw new Error('밉 시트 슬롯 부족');
    };

    const blit = (
      source: HTMLImageElement | HTMLCanvasElement,
      sx: number,
      sy: number,
      sw: number,
      sh: number,
      span: 1 | 2,
      dir: Direction,
      extrudeFlow: boolean,
      anchor?: readonly [number, number, number],
    ): SpriteRect => {
      const dstSize = tilePx * span;
      const pos = alloc(span);
      ctx.save();
      ctx.beginPath();
      ctx.rect(pos.x, pos.y, dstSize, dstSize);
      ctx.clip();
      ctx.translate(pos.x + dstSize * 0.5, pos.y + dstSize * 0.5);
      if (dir !== 0) ctx.rotate((dir * Math.PI) / 2);
      ctx.drawImage(source, sx, sy, sw, sh, -dstSize * 0.5, -dstSize * 0.5, dstSize, dstSize);
      ctx.restore();

      // 벨트 진행 축 끝 1px를 PAD 영역에 복제해 축소/확대 시 타일 간 미세 이음매 제거
      if (extrudeFlow && MIP_PAD > 0) {
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        if ((dir & 1) === 0) {
          ctx.drawImage(sheet, pos.x, pos.y, dstSize, 1, pos.x, pos.y - MIP_PAD, dstSize, MIP_PAD);
          ctx.drawImage(sheet, pos.x, pos.y + dstSize - 1, dstSize, 1, pos.x, pos.y + dstSize, dstSize, MIP_PAD);
        } else {
          ctx.drawImage(sheet, pos.x, pos.y, 1, dstSize, pos.x - MIP_PAD, pos.y, MIP_PAD, dstSize);
          ctx.drawImage(sheet, pos.x + dstSize - 1, pos.y, 1, dstSize, pos.x + dstSize, pos.y, MIP_PAD, dstSize);
        }
        ctx.restore();
      }

      return {
        canvas: sheet,
        sx: pos.x,
        sy: pos.y,
        sw: dstSize,
        sh: dstSize,
        anchorX: anchor ? anchor[0] : 0.5,
        anchorY: anchor ? anchor[1] : 0.5,
        anchorR: anchor ? anchor[2] : 0.25,
      };
    };

    const buildings = {} as Record<BuildingKind, readonly [SpriteRect, SpriteRect, SpriteRect, SpriteRect]>;
    // 2×2 건물(허브 → 회전 대형 설비)을 먼저 배치한 뒤 1×1을 채운다
    const ordered = [...BUILDING_KINDS].sort((a, b) => BUILDINGS[b].width - BUILDINGS[a].width);
    for (const kind of ordered) {
      const f = manifest.frames[kind]!;
      const span = (BUILDINGS[kind].width >= 2 ? 2 : 1) as 1 | 2;
      const extrude = TILE_EDGE_KINDS.has(kind);
      if (ROTATE_BODY_KINDS.has(kind)) {
        buildings[kind] = [
          blit(img, f.x, f.y, f.w, f.h, span, 0, extrude, f.anchor),
          blit(img, f.x, f.y, f.w, f.h, span, 1, extrude, f.anchor),
          blit(img, f.x, f.y, f.w, f.h, span, 2, extrude, f.anchor),
          blit(img, f.x, f.y, f.w, f.h, span, 3, extrude, f.anchor),
        ];
      } else {
        const r = blit(img, f.x, f.y, f.w, f.h, span, 0, false, f.anchor);
        buildings[kind] = [r, r, r, r];
      }
    }

    const items = {} as Record<ItemId, SpriteRect>;
    for (const id of ITEM_IDS) {
      const f = manifest.frames[id]!;
      items[id] = blit(img, f.x, f.y, f.w, f.h, 1, 0, false);
    }

    const overlays = {} as Record<OverlayFrameName, SpriteRect>;
    for (const name of OVERLAY_MANIFEST_NAMES) {
      const f = manifest.frames[name]!;
      overlays[name as OverlayFrameName] = blit(img, f.x, f.y, f.w, f.h, 1, 0, false);
    }
    overlays.glow_furnace = blit(glowFurnace, 0, 0, glowFurnace.width, glowFurnace.height, 1, 0, false);
    overlays.glow_generator = blit(glowGenerator, 0, 0, glowGenerator.width, glowGenerator.height, 1, 0, false);

    return { buildings, items, overlays };
  }

  private buildHudIconSheet(
    img: HTMLImageElement,
    manifest: AtlasManifest,
    glowFurnace: HTMLCanvasElement,
    glowGenerator: HTMLCanvasElement,
  ): string | null {
    const sheet = makeCanvas(HUD_SHEET_COLS * HUD_ICON_PX, HUD_SHEET_ROWS * HUD_ICON_PX);
    const ctx = sheet.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const inset = 2;
    const drawSize = HUD_ICON_PX - inset * 2;
    const drawFrame = (name: string, x: number, y: number, w: number, h: number): void => {
      const f = manifest.frames[name];
      if (!f) return;
      ctx.drawImage(img, f.x, f.y, f.w, f.h, x, y, w, h);
    };

    for (const id of HUD_ICON_ORDER) {
      const slot = HUD_ICON_SLOTS[id];
      const ox = slot.col * HUD_ICON_PX + inset;
      const oy = slot.row * HUD_ICON_PX + inset;
      const f = manifest.frames[id];
      if (!f) continue;

      ctx.save();
      ctx.beginPath();
      ctx.rect(ox, oy, drawSize, drawSize);
      ctx.clip();
      ctx.drawImage(img, f.x, f.y, f.w, f.h, ox, oy, drawSize, drawSize);

      const ax = ox + (f.anchor ? f.anchor[0] : 0.5) * drawSize;
      const ay = oy + (f.anchor ? f.anchor[1] : 0.5) * drawSize;
      const ar = (f.anchor ? f.anchor[2] : 0.25) * drawSize;

      // 가동부·표시등 합성(툴바/인스펙터에서 빈 구멍으로 보이지 않도록)
      if (id === 'miner') {
        drawFrame('drill_burner', ax - ar, ay - ar, ar * 2, ar * 2);
      } else if (id === 'electric_miner') {
        drawFrame('drill_electric', ax - ar, ay - ar, ar * 2, ar * 2);
      } else if (id === 'assembler') {
        drawFrame('gear_assembler', ax - ar, ay - ar, ar * 2, ar * 2);
      } else if (id === 'electric_assembler' || id === 'advanced_assembler') {
        drawFrame('gear_electric', ax - ar, ay - ar, ar * 2, ar * 2);
      } else if (id === 'furnace') {
        ctx.drawImage(glowFurnace, ax - ar, ay - ar, ar * 2, ar * 2);
      } else if (id === 'generator') {
        ctx.drawImage(glowGenerator, ax - ar, ay - ar, ar * 2, ar * 2);
      } else if (id === 'belt' || id === 'fast_belt') {
        ctx.strokeStyle = id === 'fast_belt' ? '#ffd34d' : '#d6b13a';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(ox + drawSize * 0.3, oy + drawSize * 0.62);
        ctx.lineTo(ox + drawSize * 0.5, oy + drawSize * 0.42);
        ctx.lineTo(ox + drawSize * 0.7, oy + drawSize * 0.62);
        ctx.stroke();
      } else if (id === 'belt_sensor' || id === 'chest_sensor') {
        ctx.fillStyle = '#5dff9d';
        ctx.beginPath();
        ctx.arc(ax, ay, drawSize * 0.09, 0, Math.PI * 2);
        ctx.fill();
      } else if (id === 'logic_gate') {
        ctx.fillStyle = '#5dff9d';
        ctx.beginPath();
        ctx.arc(ox + drawSize * 0.5, oy + drawSize * 0.22, drawSize * 0.09, 0, Math.PI * 2);
        ctx.fill();
      } else if (id === 'drone') {
        const off = drawSize * 0.293;
        const rr = drawSize * 0.135;
        for (const [dx, dy] of [
          [-off, -off],
          [off, -off],
          [-off, off],
          [off, off],
        ] as const) {
          drawFrame('rotor', ox + drawSize * 0.5 + dx - rr, oy + drawSize * 0.5 + dy - rr, rr * 2, rr * 2);
        }
      }
      ctx.restore();
    }

    try {
      return sheet.toDataURL('image/png');
    } catch {
      return null;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.mips = null;
    this._groundPattern = null;
    this._resourcePatterns = [null, null, null, null];
    this._depletedPattern = null;
    this._hudSheetUrl = null;
  }
}
