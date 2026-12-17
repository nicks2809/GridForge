"""
GridForge 브랜딩 에셋 합성 도구(오프라인 개발 전용, Python 3 + Pillow + numpy).

입력(art/branding/):
- keyart.jpg  : Nano Banana 3 키 아트(탑다운 공장 전경, 1024×1024 풀블리드)
- logo_raw.jpg: Nano Banana 3 로고 엠블럼(마젠타 배경, --logo-sheet로 2×2 시트 사분면에서 추출 가능)

출력:
- art/branding/logo.png              : 크로마 키 처리한 투명 로고(512×512)
- public/favicon.ico (16/32/48)      : 파비콘
- public/favicon-32.png              : PNG 파비콘
- public/apple-touch-icon.png (180)  : 홈 화면 아이콘(어두운 배경 + 로고)
- public/og-image.png (1200×630)     : 소셜 미리보기 이미지(키 아트 + 로고 + 타이틀)
- docs/banner.png (1600×480)         : README 타이틀 배너

텍스트는 생성 모델이 아니라 시스템 폰트(Segoe UI Bold / 맑은 고딕 Bold)로 합성해 재현 가능하게 유지한다.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_atlas as ba  # noqa: E402

BRAND_DIR = REPO_ROOT / "art" / "branding"
PUBLIC_DIR = REPO_ROOT / "public"
DOCS_DIR = REPO_ROOT / "docs"

FONT_CANDIDATES_LATIN = [r"C:\Windows\Fonts\segoeuib.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"]
FONT_CANDIDATES_KO = [r"C:\Windows\Fonts\malgunbd.ttf", "/usr/share/fonts/truetype/nanum/NanumGothicBold.ttf"]

TITLE = "GridForge"
SUBTITLE = "2D 공장 자동화 시뮬레이터"
TAGLINE = "벨트 · 전력망 · 신호 회로 · 물류 드론 · 연구 트리"
VERSION = "v1.0"


def load_font(candidates: list[str], size: int) -> ImageFont.FreeTypeFont:
    for c in candidates:
        if Path(c).exists():
            return ImageFont.truetype(c, size)
    raise SystemExit(f"폰트를 찾을 수 없습니다: {candidates}")


def extract_logo(src: Image.Image) -> Image.Image:
    keyed = ba.chroma_key_magenta(src, allow_interior_holes=False)
    arr = np.asarray(keyed)
    ys, xs = np.where(arr[..., 3] > 20)
    crop = keyed.crop((int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1))
    side = max(crop.size)
    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    canvas.alpha_composite(crop, ((side - crop.width) // 2, (side - crop.height) // 2))
    return canvas.resize((512, 512), Image.Resampling.LANCZOS)


def icon_on_dark(logo: Image.Image, size: int, pad_frac: float, radius_frac: float) -> Image.Image:
    bg = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size - 1, size - 1), radius=int(size * radius_frac), fill=255)
    plate = Image.new("RGBA", (size, size), (13, 16, 21, 255))
    bg.paste(plate, (0, 0), mask)
    inner = int(size * (1 - pad_frac * 2))
    lg = logo.resize((inner, inner), Image.Resampling.LANCZOS)
    bg.alpha_composite(lg, ((size - inner) // 2, (size - inner) // 2))
    return bg


def cover(img: Image.Image, w: int, h: int, focus_y: float = 0.5) -> Image.Image:
    scale = max(w / img.width, h / img.height)
    nw, nh = int(round(img.width * scale)), int(round(img.height * scale))
    big = img.resize((nw, nh), Image.Resampling.LANCZOS)
    x0 = (nw - w) // 2
    y0 = int(round((nh - h) * focus_y))
    return big.crop((x0, y0, x0 + w, y0 + h))


def shade(img: Image.Image, strength: float) -> Image.Image:
    """가운데 띠를 어둡게(좌→우 비네팅 + 수평 중앙 감쇠) 해 텍스트 대비를 확보한다."""
    w, h = img.size
    yy = np.linspace(-1.0, 1.0, h, dtype=np.float32)[:, None]
    xx = np.linspace(0.0, 1.0, w, dtype=np.float32)[None, :]
    band = np.exp(-(yy**2) / 0.35)
    left = 1.0 - 0.55 * xx
    dark = np.clip(strength * band * (0.55 + 0.45 * left) + 0.18, 0.0, 0.92)
    rgb = np.asarray(img.convert("RGB"), dtype=np.float32)
    out = rgb * (1.0 - dark[..., None]) + np.array([9, 11, 15], dtype=np.float32) * dark[..., None]
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), "RGB").convert("RGBA")


def draw_text_block(canvas: Image.Image, logo: Image.Image, x: int, cy: int, scale: float) -> None:
    d = ImageDraw.Draw(canvas)
    logo_size = int(150 * scale)
    lg = logo.resize((logo_size, logo_size), Image.Resampling.LANCZOS)
    # 로고 그림자
    shadow = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    sh = Image.new("RGBA", lg.size, (0, 0, 0, 170))
    shadow.paste(sh, (x + 6, cy - logo_size // 2 + 8), lg)
    canvas.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(8)))
    canvas.alpha_composite(lg, (x, cy - logo_size // 2))
    tx = x + logo_size + int(34 * scale)
    f_title = load_font(FONT_CANDIDATES_LATIN, int(104 * scale))
    f_sub = load_font(FONT_CANDIDATES_KO, int(36 * scale))
    f_tag = load_font(FONT_CANDIDATES_KO, int(24 * scale))
    f_ver = load_font(FONT_CANDIDATES_LATIN, int(26 * scale))
    title_box = d.textbbox((0, 0), TITLE, font=f_title)
    th = title_box[3] - title_box[1]
    ty = cy - int(th * 0.95)
    for off, col in ((int(5 * scale), (0, 0, 0, 150)),):
        d.text((tx + off, ty + off - title_box[1]), TITLE, font=f_title, fill=col)
    d.text((tx, ty - title_box[1]), TITLE, font=f_title, fill=(243, 234, 210, 255))
    # 버전 배지
    vx = tx + (title_box[2] - title_box[0]) + int(18 * scale)
    vb = d.textbbox((0, 0), VERSION, font=f_ver)
    vw, vh = vb[2] - vb[0], vb[3] - vb[1]
    vy = ty + int(th * 0.12)
    d.rounded_rectangle((vx, vy, vx + vw + int(20 * scale), vy + vh + int(14 * scale)), radius=int(8 * scale), fill=(214, 177, 58, 255))
    d.text((vx + int(10 * scale), vy + int(7 * scale) - vb[1]), VERSION, font=f_ver, fill=(20, 22, 26, 255))
    sy = cy + int(18 * scale)
    d.text((tx + 2, sy), SUBTITLE, font=f_sub, fill=(159, 211, 200, 255))
    d.text((tx + 2, sy + int(50 * scale)), TAGLINE, font=f_tag, fill=(200, 205, 212, 230))


def main() -> None:
    ap = argparse.ArgumentParser(description="Build GridForge branding assets (favicon, OG image, README banner).")
    ap.add_argument("--keyart", type=Path, help="키 아트 원본 경로(지정 시 art/branding/keyart.jpg로 복사)")
    ap.add_argument("--logo-sheet", type=Path, help="로고가 들어 있는 2×2 시트 원본 경로")
    ap.add_argument("--logo-cell", default="br", help="로고 사분면(tl/tr/bl/br, 기본 br)")
    args = ap.parse_args()

    BRAND_DIR.mkdir(parents=True, exist_ok=True)
    DOCS_DIR.mkdir(parents=True, exist_ok=True)
    if args.keyart:
        Image.open(args.keyart).convert("RGB").save(BRAND_DIR / "keyart.jpg", "JPEG", quality=92)
    if args.logo_sheet:
        raw = ba.crop_quadrant(Image.open(args.logo_sheet).convert("RGB"), args.logo_cell)
        raw.save(BRAND_DIR / "logo_raw.jpg", "JPEG", quality=95)

    logo = extract_logo(Image.open(BRAND_DIR / "logo_raw.jpg").convert("RGB"))
    logo.save(BRAND_DIR / "logo.png", "PNG", optimize=True)

    # 파비콘: 소형은 로고를 꽉 채워 판독성 우선
    fav = logo.copy()
    fav.save(PUBLIC_DIR / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])
    fav.resize((32, 32), Image.Resampling.LANCZOS).save(PUBLIC_DIR / "favicon-32.png", "PNG", optimize=True)
    icon_on_dark(logo, 180, 0.08, 0.18).save(PUBLIC_DIR / "apple-touch-icon.png", "PNG", optimize=True)

    keyart = Image.open(BRAND_DIR / "keyart.jpg").convert("RGB")
    og = shade(cover(keyart, 1200, 630, 0.5), 0.78)
    draw_text_block(og, logo, 70, 300, 1.0)
    og.convert("RGB").save(PUBLIC_DIR / "og-image.png", "PNG", optimize=True)

    banner = shade(cover(keyart, 1600, 480, 0.5), 0.8)
    draw_text_block(banner, logo, 110, 230, 1.12)
    banner.convert("RGB").save(DOCS_DIR / "banner.png", "PNG", optimize=True)

    for p in (PUBLIC_DIR / "favicon.ico", PUBLIC_DIR / "favicon-32.png", PUBLIC_DIR / "apple-touch-icon.png", PUBLIC_DIR / "og-image.png", DOCS_DIR / "banner.png"):
        print(f"{p.relative_to(REPO_ROOT)}\t{p.stat().st_size} bytes")


if __name__ == "__main__":
    main()
