# GridForge 아트 디렉션 & Nano Banana 3 프롬프트 기록

> 6주차에 고정한 스타일로 7주차 신규 설비(고속 벨트·필터 분배기·2×2 고급 조립기)·아이템·배지·브랜딩을 추가했다. 후속 에셋도 이 문서를 기준 사양으로 사용한다.

## 1. 고정 아트 디렉션 (Style Lock)
- **투영**: 정사영 90° 완전 탑다운(`Strict top-down orthographic view, no perspective, no isometric angle, no visible side walls`).
- **조명**: 좌상단 광원, 은은한 베벨과 소프트 AO.
- **표면 스타일**: 핸드 페인트 산업 일러스트 — 어두운 차콜 강철 리벳 테두리, 명확한 실루엣, 32×32 px 축소 시에도 형태가 판독되는 굵직한 조형.
- **스타일 기준 이미지**: `art/sprites/furnace.png` (원본 Nano Banana 3 스타일 프로브).
- **출력 규격 & 크로마 키**: Nano Banana 3는 1024×1024 불투명 JPEG를 출력하므로, 스프라이트·아이콘·배지·데칼은 균일한 순수 마젠타(`#FF00FF`) 배경으로 생성한 뒤 `tools/build_atlas.py`에서 가장자리 인식 크로마 키 + 디스필 처리로 투명 PNG(`art/sprites/*.png`, 256×256)로 정규화한다. 지면·광맥 타일 4종(`ground`, `ore_iron`, `ore_copper`, `ore_coal`)은 마젠타 없는 풀블리드 텍스처로 생성 후 주기적 오프셋 블렌딩으로 이음매를 제거한다.
- **방향 및 풋프린트 규칙**:
  - 회전 설비의 정면(출력/진행 방향)은 이미지 **상단(북쪽)**을 향한다.
  - 1×1 건물은 중앙 정렬, 캔버스의 약 90% 정사각 풋프린트(상자류 82%, 재고 센서 78%, 전신주 55%).
  - 벨트/벨트 센서는 상·하단 캔버스 끝까지 밀착(수직 타일링), 좌·우만 마젠타 여백.
  - 가동 오버레이 분리 대상(`miner`, `electric_miner`, `assembler`, `electric_assembler`, `furnace`, `generator`, `drone`)은 가동부 소켓/화구/로터 링을 **어둡고 비어 있는 상태**로 생성하고 회전·발광 레이어를 별도 프레임으로 합성한다.

### 공통 프롬프트 접미사
```text
Strict top-down orthographic view (camera looking straight down at 90 degrees), no perspective, no isometric angle, no visible side walls. Polished hand-painted industrial game sprite in exactly the same rendering style as the reference furnace sprite: same outline weight, riveted dark charcoal-steel trim, subtle bevels, soft ambient occlusion, light coming from the top-left. Bold chunky shapes with moderate detail so it stays readable at 32x32 pixels. Background: perfectly flat uniform pure magenta #FF00FF from edge to edge, no gradient, no texture, no vignette, no drop shadow on the background. No text, no letters, no numbers, no labels, no UI, no border frame. Square 1:1 image.
```

## 2. 팔레트 기준 (`renderer.ts` HEX 동기화)
| 구분 | 기준 HEX |
| :--- | :--- |
| 지면 / 광맥 | 지면 `#1a1f27`~`#1c222b`, 철 `#3e4f63`/`#7d93ab`, 구리 `#5a3b28`/`#c9783f`, 석탄 `#22242a`/`#4b4f58` |
| 운송 | 벨트 `#2b2f36`/`#4a515c`, 분배기 `#3b6a8f`, 지하 벨트 `#5c4a24`, 벨트 센서 `#2e6b5e` |
| 채굴·생산 | 채굴기 `#6b5b3e`/`#a8925f`, 전기 채굴기 `#6f6232`/`#e3cf73`, 용광로 `#5b3a33`/`#ff8a3a`, 조립기 `#34506b`/`#9fc1de`, 전기 조립기 `#2f5a6e`/`#8fe0ff` |
| 전력·저장 | 발전기 `#5a2f26`/`#ffb347`, 전신주 `#8a7556`/`#d9c39a`, 상자 `#6e5332`/`#a7834f`, 허브 `#1f5e57`/`#4fd1c0` |
| 회로·드론 | 게이트 `#283a4f`/`#9fd3ff`, 재고 센서 `#2a4a5c`/`#7fe0c8`, 드론 포트 `#3b3f5c`/`#c8ccff`, 공급 상자 `#7a3b32`/`#ff8f6b`, 요청 상자 `#2f4f7a`/`#7fb2ff`, 드론 `#e8ecff` |
| 아이템 10종 | 철광석 `#8fa6bf`, 구리광석 `#d9844a`, 석탄 `#3a3a40`, 철판 `#d3dce6`, 구리판 `#f2a65e`, 톱니바퀴 `#a9b4be`, 구리선 `#e8913f`, 회로 `#4caf6a`, 고급 회로 `#6a5be0`, 그리드 코어 `#3fe0c8` |
| 7주차 설비 | 고속 벨트 레일 `#e0533a`/`#c2482f`·쉐브론 `#ffd34d`, 필터 분배기 `#2f6f78`/`#3fbfae`, 고급 조립기 `#3a3f6b`/`#7ff0ff` |

## 3. 에셋 목록 (총 52 프레임 — 1024×1280 아틀라스)
- **256×256 타일/대형 블록 (7종)**: `ground`, `ore_iron`, `ore_copper`, `ore_coal`, `hub`(2×2), `depleted`, `advanced_assembler`(2×2, 7주차, y = 1024)
- **128×128 건물 본체 (18종)**: `belt`, `belt_sensor`, `splitter`, `tunnel_in`, `tunnel_out`, `miner`, `electric_miner`, `furnace`, `assembler`, `electric_assembler`, `chest`, `generator`, `pole`, `logic_gate`, `chest_sensor`, `drone_port`, `provider_chest`, `requester_chest`
- **128×128 드론·가동 오버레이 (6종)**: `drone`, `rotor`, `drill_burner`, `drill_electric`, `gear_assembler`, `gear_electric`
- **128×128 아이템 (8종)**: `iron_ore`, `copper_ore`, `coal`, `iron_plate`, `copper_plate`, `gear`, `copper_cable`, `circuit`
- **128×128 도구 아이콘 (3종)**: `icon_wire`, `icon_blueprint`, `icon_remove`
- **128×128 목표 단계 배지 (5종)**: `badge_stage1`, `badge_stage2`, `badge_stage3`, `badge_stage4`, `badge_stage5`
- **7주차 128×128 (5종, 하단 확장 행)**: `fast_belt`, `filter_splitter`, `advanced_circuit`, `grid_core`, `badge_stage6`
- 6주차 46프레임의 아틀라스 좌표는 고정(1024×1024 영역)이며, 신규 프레임은 하단 256px 행(y = 1024..1279)에만 추가한다. 행의 남은 128 셀 7칸은 후속 확장용 여유.

## 4. 7주차 Nano Banana 3 편집 프롬프트 (참조 이미지 기반 일관 편집)
모든 스프라이트는 `furnace.png`(스타일 프로브)와 형제 스프라이트를 참조 이미지로 함께 제공하고, 위 공통 접미사를 붙여 생성했다.
| 에셋 | 참조 | 핵심 지시 |
| :--- | :--- | :--- |
| `fast_belt` | `belt.png` | 참조 벨트의 고속 변형. 상·하단 끝까지 밀착(수직 타일링), 폭 약 82%, 빨간·주황 강철 레일(`#e0533a`) + 노란 경고 줄, 더 촘촘한 슬랫, 화살표 없음 |
| `filter_splitter` | `splitter.png` | 분배기의 형제. 하단 입구 + 좌·우·**상단** 출구, 중앙 청록(`#3fbfae`) 발광 메시 필터 드럼 + 위를 가리키는 마름모 게이트, 본체 `#2f6f78` |
| `advanced_assembler` | `electric_assembler.png`, `hub.png` | 2×2 대형 설비(캔버스 94%), 남색 강철(`#3a3f6b`) + 청록 에너지 도관(`#7ff0ff`), 모서리 콘덴서 4개, **중앙 빈 원형 소켓(지름 약 45%)**, **상단 가장자리 왼쪽 절반에 노란 쉐브론 출력 슈트**(게임 내 출력 포트 = 정면 앞-왼쪽 칸과 일치) |
| 2×2 시트 `sheet_items_w7` | `circuit.png`, `badge_stage5.png` | tl `advanced_circuit`(보라·파랑 PCB + 금테 프로세서), tr `grid_core`(육각 강철 케이스 + 청록 발광 결정), bl `badge_stage6`(동일 황동 메달 + 번개 톱니 엠블럼), br 로고 엠블럼(글자 없음, 3×3 청록 타일 + 황금 모루·톱니, 16px 판독성) |
| 키 아트 `art/branding/keyart.jpg` | 기존 건물 4종 | 탑다운 공장 전경 풀블리드, 가운데 가로 띠(높이 약 40%)는 타이틀 합성을 위해 한산하게, 텍스트·로고 없음 |

## 5. 브랜딩 합성 (`tools/build_branding.py`)
- 텍스트는 생성 모델이 아닌 시스템 폰트(Segoe UI Bold · 맑은 고딕 Bold)로 합성해 재현 가능하게 유지한다.
- 출력: `public/favicon.ico`(16/32/48), `public/favicon-32.png`, `public/apple-touch-icon.png`(180), `public/og-image.png`(1200×630), `docs/banner.png`(1600×480), `art/branding/logo.png`(투명 512).

## 6. 아틀라스·브랜딩 재빌드 명령
```bash
# art/sprites/*.png 에서 public/assets/atlas.png + atlas.json 재패킹
py tools/build_atlas.py --from-sprites

# 원본 생성 이미지/2×2 시트 매니페스트에서 크로마 키 + 정규화 + 패킹 일괄 실행
py tools/build_atlas.py --raw-manifest <path/to/raw-manifest.json>

# art/branding/(keyart.jpg, logo_raw.jpg)에서 파비콘·OG 이미지·README 배너 재합성
py tools/build_branding.py
```
