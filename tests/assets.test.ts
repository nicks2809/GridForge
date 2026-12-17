import { describe, expect, it } from 'vitest';
import atlasJsonRaw from '../public/assets/atlas.json?raw';
import atlasPngInline from '../public/assets/atlas.png?inline';
import { BUILDINGS, ITEM_IDS } from '../src/sim/registry';
import {
  HUD_SHEET_COLS,
  HUD_SHEET_ROWS,
  REQUIRED_ATLAS_FRAMES,
  SpriteAtlas,
  hudIconSlot,
  mipIndexForPixels,
  validateAtlasManifest,
} from '../src/render/assets';
import type { BuildingKind, ItemId } from '../src/sim/types';

function makeValidManifest(): Record<string, unknown> {
  const frames: Record<string, { x: number; y: number; w: number; h: number; anchor?: [number, number, number] }> = {};
  REQUIRED_ATLAS_FRAMES.forEach((name, idx) => {
    const col = idx % 8;
    const row = Math.floor(idx / 8);
    frames[name] = { x: col * 128, y: row * 128, w: 128, h: 128 };
  });
  frames.miner!.anchor = [0.5, 0.55, 0.24];
  return {
    version: 1,
    image: 'atlas.png',
    width: 1024,
    height: 1024,
    cellSize: 128,
    frames,
  };
}

describe('assets manifest & loader', () => {
  it('필수 프레임 목록은 모든 건물(22)·아이템(10)·오버레이·텍스처·아이콘·배지(6)를 중복 없이 포함한다', () => {
    const unique = new Set(REQUIRED_ATLAS_FRAMES);
    expect(unique.size).toBe(REQUIRED_ATLAS_FRAMES.length);
    expect(unique.size).toBe(52);
    for (const kind of Object.keys(BUILDINGS) as BuildingKind[]) expect(unique.has(kind)).toBe(true);
    for (const item of ITEM_IDS) expect(unique.has(item)).toBe(true);
    for (const extra of [
      'drone',
      'rotor',
      'drill_burner',
      'drill_electric',
      'gear_assembler',
      'gear_electric',
      'ground',
      'ore_iron',
      'ore_copper',
      'ore_coal',
      'depleted',
      'icon_wire',
      'icon_blueprint',
      'icon_remove',
      'badge_stage1',
      'badge_stage2',
      'badge_stage3',
      'badge_stage4',
      'badge_stage5',
      'badge_stage6',
    ]) {
      expect(unique.has(extra)).toBe(true);
    }
  });

  it('유효한 매니페스트를 통과시키고 결함 매니페스트를 거부한다', () => {
    const valid = makeValidManifest();
    expect(validateAtlasManifest(valid).ok).toBe(true);

    // 버전 오류
    expect(validateAtlasManifest({ ...valid, version: 2 }).ok).toBe(false);
    // 경로 순회 거부
    expect(validateAtlasManifest({ ...valid, image: '../secret.png' }).ok).toBe(false);
    // 필수 프레임 누락
    const missingFrames = { ...(valid.frames as Record<string, unknown>) };
    delete missingFrames.chest_sensor;
    expect(validateAtlasManifest({ ...valid, frames: missingFrames }).ok).toBe(false);
    // 범위 초과
    const oobFrames = { ...(valid.frames as Record<string, unknown>), belt: { x: 960, y: 0, w: 128, h: 128 } };
    expect(validateAtlasManifest({ ...valid, frames: oobFrames }).ok).toBe(false);
    // 프레임 겹침
    const overlapFrames = { ...(valid.frames as Record<string, unknown>), belt: { x: 0, y: 0, w: 128, h: 128 }, splitter: { x: 64, y: 0, w: 128, h: 128 } };
    expect(validateAtlasManifest({ ...valid, frames: overlapFrames }).ok).toBe(false);
    // 잘못된 앵커
    const badAnchor = { ...(valid.frames as Record<string, unknown>), miner: { x: 0, y: 0, w: 128, h: 128, anchor: [1.5, 0.5, 0.2] } };
    expect(validateAtlasManifest({ ...valid, frames: badAnchor }).ok).toBe(false);
  });

  it('밉 단계 선택과 HUD 아이콘 슬롯이 격자 범위 안에서 중복 없이 매핑된다', () => {
    expect(mipIndexForPixels(120)).toBe(0);
    expect(mipIndexForPixels(56)).toBe(1);
    expect(mipIndexForPixels(28)).toBe(2);

    const seen = new Set<string>();
    const ids = [
      ...(Object.keys(BUILDINGS) as BuildingKind[]),
      ...(ITEM_IDS as readonly ItemId[]),
      'icon_wire' as const,
      'icon_blueprint' as const,
      'icon_remove' as const,
      'badge_stage1' as const,
      'badge_stage2' as const,
      'badge_stage3' as const,
      'badge_stage4' as const,
      'badge_stage5' as const,
      'badge_stage6' as const,
      'drone' as const,
    ];
    for (const id of ids) {
      const slot = hudIconSlot(id);
      expect(slot.col).toBeGreaterThanOrEqual(0);
      expect(slot.col).toBeLessThan(HUD_SHEET_COLS);
      expect(slot.row).toBeGreaterThanOrEqual(0);
      expect(slot.row).toBeLessThan(HUD_SHEET_ROWS);
      const key = `${slot.col},${slot.row}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
  });

  it('fetch 실패·404·손상 JSON 시 예외 없이 failed 상태로 전환하고 클래식 폴백이 가능하다', async () => {
    const a1 = new SpriteAtlas();
    const ok1 = await a1.load('./', {
      fetcher: async () => {
        throw new Error('offline');
      },
    });
    expect(ok1).toBe(false);
    expect(a1.status).toBe('failed');
    expect(a1.ready).toBe(false);

    const a2 = new SpriteAtlas();
    const ok2 = await a2.load('./', {
      fetcher: async () => new Response('not found', { status: 404 }),
    });
    expect(ok2).toBe(false);
    expect(a2.status).toBe('failed');

    const a3 = new SpriteAtlas();
    const ok3 = await a3.load('./', {
      fetcher: async () => new Response('{broken', { status: 200 }),
    });
    expect(ok3).toBe(false);
    expect(a3.status).toBe('failed');

    const a4 = new SpriteAtlas();
    const ok4 = await a4.load('./', {
      fetcher: async () => new Response(JSON.stringify({ version: 1, image: 'atlas.png', width: 1024, height: 1024, cellSize: 128, frames: {} }), { status: 200 }),
    });
    expect(ok4).toBe(false);
    expect(a4.status).toBe('failed');
  });

  it('저장소의 public/assets/atlas.json과 atlas.png(IHDR 크기)가 매니페스트 계약과 일치한다', () => {
    const jsonRaw = JSON.parse(atlasJsonRaw) as unknown;
    const res = validateAtlasManifest(jsonRaw);
    expect(res.ok, res.ok ? '' : res.error).toBe(true);
    if (!res.ok) return;

    const b64 = atlasPngInline.split(',')[1] ?? '';
    const bin = atob(b64.slice(0, 64));
    const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
    const view = new DataView(bytes.buffer);
    // PNG 시그니처 + IHDR 청크 폭/높이 검증
    expect(Array.from(bytes.slice(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!)).toBe('IHDR');
    expect(view.getUint32(16, false)).toBe(res.manifest.width);
    expect(view.getUint32(20, false)).toBe(res.manifest.height);
    // 7주차 확장: 1024×1280, 2×2 고급 조립기는 256 블록, 6주차 프레임 좌표는 1024×1024 영역 안에 고정
    expect([res.manifest.width, res.manifest.height]).toEqual([1024, 1280]);
    expect(res.manifest.frames.advanced_assembler).toMatchObject({ w: 256, h: 256 });
    expect(res.manifest.frames.hub).toMatchObject({ x: 0, y: 256, w: 256, h: 256 });
    for (const k of ['fast_belt', 'filter_splitter', 'advanced_circuit', 'grid_core', 'badge_stage6']) {
      expect(res.manifest.frames[k]!.y).toBeGreaterThanOrEqual(1024);
    }
  });
});
