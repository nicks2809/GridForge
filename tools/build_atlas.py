"""
GridForge 스프라이트 정규화 및 아틀라스 패킹 도구(오프라인 개발 전용, Python 3 + Pillow + numpy).

역할:
1. (--raw-manifest) Nano Banana 3 원본 JPEG(단일 1:1 또는 2×2 시트)를 마젠타(#FF00FF) 가장자리 인식 크로마 키 +
   디스필(또는 풀블리드 텍스처의 이음매 제거 블렌딩)로 처리해 art/sprites/<name>.png(256×256 RGBA)로 저장.
2. (--from-sprites 또는 정규화 직후) art/sprites/*.png를 고정 1024×1280 아틀라스(public/assets/atlas.png +
   public/assets/atlas.json)로 결정론적 패킹하고 가동 오버레이 앵커 좌표를 자동 측정·기록한다.
   6주차 46프레임(1024×1024 영역)의 좌표는 고정하고, 7주차 프레임은 하단 256px 행(y = 1024)에 추가한다.
"""

from __future__ import annotations

import argparse
import json
import math
from collections import deque
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parent.parent
SPRITES_DIR = REPO_ROOT / "art" / "sprites"
OUT_DIR = REPO_ROOT / "public" / "assets"

ATLAS_WIDTH = 1024
ATLAS_HEIGHT = 1280
CELL_SIZE = 128
SPRITE_NORM_SIZE = 256

# 풀블리드 이음매 없는 타일 텍스처(크로마 키 생략)
SEAMLESS_TEXTURES = frozenset({"ground", "ore_iron", "ore_copper", "ore_coal"})
# 상하 타일링 스프라이트(수직 트림 금지)
VERTICAL_TILE_SPRITES = frozenset({"belt", "belt_sensor", "fast_belt"})
# 내부에도 투명 마젠타 구멍이 존재해야 하는 스프라이트(외부 플러드필 외 내부 구멍도 키잉)
INTERIOR_HOLES_SPRITES = frozenset(
    {"depleted", "drone", "rotor", "gear", "gear_assembler", "gear_electric", "copper_cable", "pole", "icon_remove", "icon_wire", "advanced_circuit"}
)
# 마젠타/보라 계열 색이 전혀 없는 스프라이트(미세 크랙·가장자리 전역 디스필 적용)
FULL_DESPILL_SPRITES = frozenset({"depleted"})

# 256×256 블록 7종(2×2 타일 또는 대형 텍스처)
BLOCKS_256: list[tuple[str, int, int]] = [
    ("ground", 0, 0),
    ("ore_iron", 256, 0),
    ("ore_copper", 512, 0),
    ("ore_coal", 768, 0),
    ("hub", 0, 256),
    ("depleted", 256, 256),
    # 7주차: 2×2 고급 조립기(하단 확장 행)
    ("advanced_assembler", 0, 1024),
]

# 7주차 128×128 셀(하단 확장 행 y = 1024..1279, x = 256..1023 의 6×2 = 12칸 중 앞에서부터 사용)
CELLS_128_W7: list[str] = [
    "fast_belt",
    "filter_splitter",
    "advanced_circuit",
    "grid_core",
    "badge_stage6",
]

# 128×128 셀 40종 (행 2~3의 우측 8칸 + 행 4~7의 32칸 = 정확히 40칸 -> 1024×1024 100% 패킹)
CELLS_128_ORDER: list[str] = [
    # 건물 본체 18종 (hub 제외)
    "belt",
    "belt_sensor",
    "splitter",
    "tunnel_in",
    "tunnel_out",
    "miner",
    "electric_miner",
    "furnace",
    "assembler",
    "electric_assembler",
    "chest",
    "generator",
    "pole",
    "logic_gate",
    "chest_sensor",
    "drone_port",
    "provider_chest",
    "requester_chest",
    # 드론 및 가동 오버레이 6종
    "drone",
    "rotor",
    "drill_burner",
    "drill_electric",
    "gear_assembler",
    "gear_electric",
    # 아이템 8종
    "iron_ore",
    "copper_ore",
    "coal",
    "iron_plate",
    "copper_plate",
    "gear",
    "copper_cable",
    "circuit",
    # 도구 아이콘 3종
    "icon_wire",
    "icon_blueprint",
    "icon_remove",
    # 목표 단계 배지 5종
    "badge_stage1",
    "badge_stage2",
    "badge_stage3",
    "badge_stage4",
    "badge_stage5",
]

# 가동 오버레이 앵커 자동 계측 대상(기본 폴백 좌표 [ax, ay, radius])
OVERLAY_ANCHOR_DEFAULTS: dict[str, tuple[float, float, float]] = {
    "miner": (0.5, 0.54, 0.25),
    "electric_miner": (0.5, 0.52, 0.25),
    "assembler": (0.5, 0.50, 0.27),
    "electric_assembler": (0.5, 0.50, 0.27),
    "furnace": (0.5, 0.55, 0.21),
    "generator": (0.5, 0.56, 0.20),
    "chest_sensor": (0.5, 0.53, 0.08),
    "advanced_assembler": (0.5, 0.5, 0.22),
}


def cell_positions_128() -> list[tuple[int, int]]:
    pos: list[tuple[int, int]] = []
    for row in (2, 3):
        for col in range(4, 8):
            pos.append((col * CELL_SIZE, row * CELL_SIZE))
    for row in range(4, 8):
        for col in range(8):
            pos.append((col * CELL_SIZE, row * CELL_SIZE))
    assert len(pos) == len(CELLS_128_ORDER), f"Slot mismatch: {len(pos)} vs {len(CELLS_128_ORDER)}"
    return pos


def cell_positions_128_w7() -> list[tuple[int, int]]:
    pos: list[tuple[int, int]] = []
    for row in (8, 9):
        for col in range(2, 8):
            pos.append((col * CELL_SIZE, row * CELL_SIZE))
    assert len(CELLS_128_W7) <= len(pos), f"W7 slot overflow: {len(CELLS_128_W7)} > {len(pos)}"
    return pos[: len(CELLS_128_W7)]


def make_seamless_tile(img: Image.Image, blend_frac: float = 0.14) -> Image.Image:
    """오프셋 + 코사인 페더 블렌딩으로 사방 이음매를 제거한다(중앙부는 원본 디테일 100% 유지)."""
    rgb = np.asarray(img.convert("RGB"), dtype=np.float32)
    h, w, _ = rgb.shape
    shifted = np.roll(np.roll(rgb, h // 2, axis=0), w // 2, axis=1)

    # 경계(0..margin, size-margin..size)에서만 shifted와 부드럽게 합성 -> 반대쪽 경계가 동일 픽셀이 된다
    def edge_weight(n: int) -> np.ndarray:
        m = max(4, int(n * blend_frac))
        w1 = np.ones(n, dtype=np.float32)
        t = np.linspace(0.0, 1.0, m, dtype=np.float32)
        ramp = 0.5 - 0.5 * np.cos(t * math.pi)
        w1[:m] = ramp
        w1[-m:] = ramp[::-1]
        return w1

    wx = edge_weight(w)[None, :, None]
    wy = edge_weight(h)[:, None, None]
    keep = wx * wy  # 중앙 = 1 (원본), 테두리 = 0 (shifted)
    out = rgb * keep + shifted * (1.0 - keep)
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), "RGB").convert("RGBA")


def chroma_key_magenta(img: Image.Image, allow_interior_holes: bool, full_despill: bool = False) -> Image.Image:
    """
    마젠타(#FF00FF) 크로마 키(외부 연결 성분 + 경계 5px 소프트 알파 + VFX 마젠타 디스필).
    보라색/붉은색 내부 피사체가 오키잉되지 않도록 순수 마젠타 근처(R,B 높고 G 낮고 |R-B| 작음)만 배경 씨드로 사용한다.
    """
    rgb = np.asarray(img.convert("RGB"), dtype=np.float32)
    h, w, _ = rgb.shape
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    mag = np.minimum(r, b) - g
    rb_diff = np.abs(r - b)

    # 확실한 마젠타 씨드
    strong_mag = (mag > 115.0) & (r > 150.0) & (b > 150.0) & (g < 125.0) & (rb_diff < 90.0)

    if allow_interior_holes:
        bg_core = strong_mag
    else:
        # 4개 테두리에서 연결된 마젠타 성분만 외부 배경으로 채택
        bg_core = np.zeros((h, w), dtype=bool)
        q: deque[tuple[int, int]] = deque()
        for x in range(w):
            for y in (0, h - 1):
                if strong_mag[y, x] and not bg_core[y, x]:
                    bg_core[y, x] = True
                    q.append((y, x))
        for y in range(h):
            for x in (0, w - 1):
                if strong_mag[y, x] and not bg_core[y, x]:
                    bg_core[y, x] = True
                    q.append((y, x))
        while q:
            cy, cx = q.popleft()
            if cy > 0 and strong_mag[cy - 1, cx] and not bg_core[cy - 1, cx]:
                bg_core[cy - 1, cx] = True
                q.append((cy - 1, cx))
            if cy + 1 < h and strong_mag[cy + 1, cx] and not bg_core[cy + 1, cx]:
                bg_core[cy + 1, cx] = True
                q.append((cy + 1, cx))
            if cx > 0 and strong_mag[cy, cx - 1] and not bg_core[cy, cx - 1]:
                bg_core[cy, cx - 1] = True
                q.append((cy, cx - 1))
            if cx + 1 < w and strong_mag[cy, cx + 1] and not bg_core[cy, cx + 1]:
                bg_core[cy, cx + 1] = True
                q.append((cy, cx + 1))

    # 배경에서 5px 이내 경계 밴드만 소프트 알파 및 디스필 적용(full_despill 대상은 전체)
    if full_despill:
        near_bg = np.ones((h, w), dtype=bool)
    else:
        near_bg = bg_core.copy()
        for _ in range(5):
            d = near_bg.copy()
            d[1:, :] |= near_bg[:-1, :]
            d[:-1, :] |= near_bg[1:, :]
            d[:, 1:] |= near_bg[:, :-1]
            d[:, :-1] |= near_bg[:, 1:]
            near_bg = d

    hi = 145.0 if full_despill else 165.0
    lo = 35.0 if full_despill else 48.0
    soft_alpha = np.clip((hi - mag) / (hi - lo), 0.0, 1.0)
    alpha = np.where(bg_core, 0.0, np.where(near_bg, soft_alpha, 1.0))

    # VFX 마젠타 디스필: 경계 픽셀에서 R과 B가 동시에 G보다 과도하게 튀는 마젠타 성분만 정확히 차감
    spill_mask = near_bg & (alpha > 0.0) & (mag > 8.0) & (rb_diff < 95.0)
    excess = np.maximum(0.0, mag - 8.0)
    out_r = np.where(spill_mask, np.maximum(0.0, r - excess), r)
    out_b = np.where(spill_mask, np.maximum(0.0, b - excess), b)
    out = np.dstack([out_r, g, out_b, alpha * 255.0])
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), "RGBA")


def crop_quadrant(img: Image.Image, cell: str) -> Image.Image:
    """2×2 시트에서 tl/tr/bl/br 사분면을 안전하게 자른다."""
    w, h = img.size
    hw, hh = w // 2, h // 2
    boxes = {
        "tl": (0, 0, hw, hh),
        "tr": (hw, 0, w, hh),
        "bl": (0, hh, hw, h),
        "br": (hw, hh, w, h),
    }
    if cell not in boxes:
        raise ValueError(f"Unknown 2x2 cell '{cell}' (expected tl/tr/bl/br)")
    return img.crop(boxes[cell])


def normalize_sprite(rgba: Image.Image, name: str) -> Image.Image:
    """
    256×256 RGBA로 정규화한다.
    - seamless 텍스처: 그대로 256×256 리사이즈
    - belt/belt_sensor: 상하 밀착 유지(원본 비율 그대로 256×256 리사이즈)
    - 일반 스프라이트: 불투명 경계 기준으로 중앙 정렬(원본 여백 보존, 과도하게 작은 아이콘만 적절히 확대)
    """
    if name in SEAMLESS_TEXTURES or name in VERTICAL_TILE_SPRITES:
        return rgba.resize((SPRITE_NORM_SIZE, SPRITE_NORM_SIZE), Image.Resampling.LANCZOS)

    arr = np.asarray(rgba)
    ys, xs = np.where(arr[..., 3] > 20)
    if len(xs) == 0:
        return rgba.resize((SPRITE_NORM_SIZE, SPRITE_NORM_SIZE), Image.Resampling.LANCZOS)

    x0, y0, x1, y1 = int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1
    bw, bh = x1 - x0, y1 - y0
    crop = rgba.crop((x0, y0, x1, y1))

    # 종류별 목표 채움 비율(1×1 풋프린트 일관성 유지)
    if name in ("hub", "advanced_assembler"):
        fill = 0.94
    elif name == "pole":
        fill = 0.62
    elif name in ("chest", "provider_chest", "requester_chest"):
        fill = 0.84
    elif name == "chest_sensor":
        fill = 0.86
    elif name == "depleted":
        fill = 0.98
    elif name.startswith("badge_") or name.startswith("icon_") or name in ("drone", "rotor", "drill_burner", "drill_electric", "gear_assembler", "gear_electric"):
        fill = 0.88
    elif name in ("iron_ore", "copper_ore", "coal", "iron_plate", "copper_plate", "gear", "copper_cable", "circuit", "advanced_circuit", "grid_core"):
        fill = 0.86
    else:
        fill = 0.91

    target = int(round(SPRITE_NORM_SIZE * fill))
    scale = target / max(bw, bh)
    nw = max(1, int(round(bw * scale)))
    nh = max(1, int(round(bh * scale)))
    resized = crop.resize((nw, nh), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (SPRITE_NORM_SIZE, SPRITE_NORM_SIZE), (0, 0, 0, 0))
    canvas.alpha_composite(resized, ((SPRITE_NORM_SIZE - nw) // 2, (SPRITE_NORM_SIZE - nh) // 2))
    return canvas


def detect_dark_socket_anchor(rgba: Image.Image, name: str) -> list[float] | None:
    """빈 어두운 소켓(드릴/기어/화구/램프) 중심과 반경을 자동 계측해 [ax, ay, radius]로 반환한다."""
    if name not in OVERLAY_ANCHOR_DEFAULTS:
        return None
    default = OVERLAY_ANCHOR_DEFAULTS[name]
    arr = np.asarray(rgba, dtype=np.float32)
    h, w, _ = arr.shape
    lum = 0.299 * arr[..., 0] + 0.587 * arr[..., 1] + 0.114 * arr[..., 2]
    opaque = arr[..., 3] > 200
    # 중앙 영역 내부의 어두운 픽셀(소켓) 탐색
    if name == "chest_sensor":
        y_lo, y_hi = int(h * 0.48), int(h * 0.85)
        x_lo, x_hi = int(w * 0.36), int(w * 0.64)
    else:
        y_lo, y_hi = int(h * 0.24), int(h * 0.84)
        x_lo, x_hi = int(w * 0.22), int(w * 0.78)
    mask = np.zeros((h, w), dtype=bool)
    mask[y_lo:y_hi, x_lo:x_hi] = True
    dark = opaque & mask & (lum < 34.0)

    # 가장 큰 연결 성분을 소켓으로 선택
    visited = np.zeros((h, w), dtype=bool)
    best_pts: list[tuple[int, int]] = []
    ys, xs = np.where(dark)
    for sy, sx in zip(ys.tolist(), xs.tolist()):
        if visited[sy, sx]:
            continue
        pts: list[tuple[int, int]] = []
        q: deque[tuple[int, int]] = deque([(sy, sx)])
        visited[sy, sx] = True
        while q:
            cy, cx = q.popleft()
            pts.append((cy, cx))
            for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                if 0 <= ny < h and 0 <= nx < w and dark[ny, nx] and not visited[ny, nx]:
                    visited[ny, nx] = True
                    q.append((ny, nx))
        if len(pts) > len(best_pts):
            best_pts = pts

    min_area = 20 if name == "chest_sensor" else int(h * w * 0.03)
    if len(best_pts) < min_area:
        return [round(default[0], 3), round(default[1], 3), round(default[2], 3)]

    py = np.array([p[0] for p in best_pts], dtype=np.float32)
    px = np.array([p[1] for p in best_pts], dtype=np.float32)
    ax = float(px.mean() / w)
    ay = float(py.mean() / h)
    # 소켓 실제 반경보다 살짝 넓게(회전 드릴/기어가 테두리 안쪽에 알맞게 맞물리도록)
    raw_r = math.sqrt(len(best_pts) / math.pi) / w
    if name in ("miner", "electric_miner"):
        r = max(0.21, min(0.29, raw_r * 1.18))
    elif name in ("assembler", "electric_assembler"):
        r = max(0.24, min(0.32, raw_r * 1.24))
    elif name == "advanced_assembler":
        r = max(0.18, min(0.26, raw_r * 1.1))
    elif name in ("furnace", "generator"):
        r = max(0.16, min(0.26, raw_r * 1.12))
    else:
        r = default[2]
    return [round(ax, 3), round(ay, 3), round(r, 3)]


def process_raw_manifest(manifest_path: Path) -> int:
    """
    raw-manifest.json 형식:
    {
      "furnace": "C:/.../furnace.jpg",
      "splitter": { "path": "C:/.../sheet1.jpg", "cell": "tl" }
    }
    """
    data: dict[str, Any] = json.loads(manifest_path.read_text(encoding="utf-8"))
    SPRITES_DIR.mkdir(parents=True, exist_ok=True)
    cache: dict[str, Image.Image] = {}
    count = 0
    for name, spec in sorted(data.items()):
        if isinstance(spec, str):
            path_str, cell = spec, None
        else:
            path_str, cell = spec["path"], spec.get("cell")
        if path_str not in cache:
            cache[path_str] = Image.open(path_str)
        src = cache[path_str]
        if cell:
            src = crop_quadrant(src, cell)
        if name in SEAMLESS_TEXTURES:
            processed = make_seamless_tile(src)
        else:
            processed = chroma_key_magenta(
                src,
                allow_interior_holes=(name in INTERIOR_HOLES_SPRITES),
                full_despill=(name in FULL_DESPILL_SPRITES),
            )
        norm = normalize_sprite(processed, name)
        norm.save(SPRITES_DIR / f"{name}.png", "PNG", optimize=True)
        count += 1
    return count


def pack_atlas(allow_partial: bool) -> dict[str, Any]:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    atlas = Image.new("RGBA", (ATLAS_WIDTH, ATLAS_HEIGHT), (0, 0, 0, 0))
    frames: dict[str, dict[str, Any]] = {}
    missing: list[str] = []

    def place(name: str, x: int, y: int, size: int) -> None:
        fp = SPRITES_DIR / f"{name}.png"
        if not fp.exists():
            missing.append(name)
            return
        im = Image.open(fp).convert("RGBA")
        anchor = detect_dark_socket_anchor(im, name)
        tile = im if im.size == (size, size) else im.resize((size, size), Image.Resampling.LANCZOS)
        atlas.paste(tile, (x, y))
        entry: dict[str, Any] = {"x": x, "y": y, "w": size, "h": size}
        if anchor is not None:
            entry["anchor"] = anchor
        frames[name] = entry

    for name, x, y in BLOCKS_256:
        place(name, x, y, 256)
    for name, (x, y) in zip(CELLS_128_ORDER, cell_positions_128()):
        place(name, x, y, CELL_SIZE)
    for name, (x, y) in zip(CELLS_128_W7, cell_positions_128_w7()):
        place(name, x, y, CELL_SIZE)

    if missing and not allow_partial:
        raise SystemExit(f"Missing {len(missing)} required sprites in {SPRITES_DIR}: {', '.join(missing)}")

    atlas_path = OUT_DIR / "atlas.png"
    atlas.save(atlas_path, "PNG", optimize=True)

    manifest = {
        "version": 1,
        "image": "atlas.png",
        "width": ATLAS_WIDTH,
        "height": ATLAS_HEIGHT,
        "cellSize": CELL_SIZE,
        "frames": frames,
    }
    json_path = OUT_DIR / "atlas.json"
    json_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return {
        "atlas": str(atlas_path),
        "bytes": atlas_path.stat().st_size,
        "frames": len(frames),
        "missing": missing,
    }


def main() -> None:
    ap = argparse.ArgumentParser(description="Build GridForge sprite atlas from raw Nano Banana images or art/sprites/.")
    ap.add_argument("--raw-manifest", type=Path, help="JSON mapping sprite name -> image path or {path, cell}")
    ap.add_argument("--from-sprites", action="store_true", help="Pack directly from art/sprites/*.png")
    ap.add_argument("--allow-partial", action="store_true", help="Allow missing sprites (local dev preview only)")
    args = ap.parse_args()

    if args.raw_manifest:
        n = process_raw_manifest(args.raw_manifest)
        print(f"Processed {n} sprites -> {SPRITES_DIR}")
    elif not args.from_sprites:
        ap.error("Specify --raw-manifest <file> or --from-sprites")

    info = pack_atlas(allow_partial=args.allow_partial)
    print(json.dumps(info, ensure_ascii=False))


if __name__ == "__main__":
    main()
