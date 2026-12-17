import { BUILDINGS } from './registry';
import { DX, DY } from './types';
import type { BuildingEntity } from './types';

/**
 * 건물 풋프린트(점유 영역)·출력 포트 규칙(헤드리스, 할당 없음).
 *
 * - n×n 정사각 건물의 출력 포트 = 정면 가장자리의 앞-왼쪽 칸 바로 바깥.
 *   N `(x, y−1)` · E `(x+n, y)` · S `(x+n−1, y+n)` · W `(x−1, y+n−1)`.
 *   1×1에서는 기존 정면 규칙(정면 타일, 출처 = 자기 칸)과 동일하다.
 * - 출처 칸(`fromX/fromY`) = 포트에 인접한 점유 칸. 합류 중재(입력 측 판정)와 벨트 정면 입력 거부 판정에 사용한다.
 */
export interface PortScratch {
  /** 출력 포트 칸(아이템이 들어갈 칸) */
  x: number;
  y: number;
  /** 포트에 인접한 자기 점유 칸 */
  fromX: number;
  fromY: number;
}

/** 출력 포트를 out에 기록한다(반환값 = out). */
export function outputPort(b: BuildingEntity, out: PortScratch): PortScratch {
  const n = BUILDINGS[b.kind].width;
  if (n === 1) {
    out.fromX = b.x;
    out.fromY = b.y;
  } else {
    const m = n - 1;
    switch (b.dir) {
      case 0:
        out.fromX = b.x;
        out.fromY = b.y;
        break;
      case 1:
        out.fromX = b.x + m;
        out.fromY = b.y;
        break;
      case 2:
        out.fromX = b.x + m;
        out.fromY = b.y + m;
        break;
      default:
        out.fromX = b.x;
        out.fromY = b.y + m;
        break;
    }
  }
  out.x = out.fromX + DX[b.dir]!;
  out.y = out.fromY + DY[b.dir]!;
  return out;
}

/** 건물이 (x, y) 칸을 점유하는지 */
export function occupiesTile(b: BuildingEntity, x: number, y: number): boolean {
  const spec = BUILDINGS[b.kind];
  return x >= b.x && y >= b.y && x < b.x + spec.width && y < b.y + spec.height;
}
