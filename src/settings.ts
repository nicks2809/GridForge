/**
 * 사용자 환경 설정 저장소(`localStorage['gridforge.settings']`).
 * 음소거(`muted`)와 그래픽 모드(`graphics`)를 단일 키에 병합 저장해 서로 덮어쓰지 않도록 보호한다.
 */

export const SETTINGS_KEY = 'gridforge.settings';

export type GraphicsMode = 'sprite' | 'classic';

export interface AppSettings {
  muted: boolean;
  graphics: GraphicsMode;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const DEFAULT_SETTINGS: AppSettings = {
  muted: false,
  graphics: 'sprite',
};

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadSettings(storage: StorageLike | null = defaultStorage()): AppSettings {
  if (!storage) return { ...DEFAULT_SETTINGS };
  try {
    const raw = storage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return { ...DEFAULT_SETTINGS };
    const rec = parsed as Record<string, unknown>;
    const muted = rec.muted === true;
    const graphics: GraphicsMode = rec.graphics === 'classic' ? 'classic' : 'sprite';
    return { muted, graphics };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(patch: Partial<AppSettings>, storage: StorageLike | null = defaultStorage()): AppSettings {
  const current = loadSettings(storage);
  const next: AppSettings = {
    muted: patch.muted !== undefined ? patch.muted : current.muted,
    graphics: patch.graphics === 'classic' || patch.graphics === 'sprite' ? patch.graphics : current.graphics,
  };
  if (storage) {
    try {
      storage.setItem(SETTINGS_KEY, JSON.stringify(next));
    } catch {
      /* 저장 실패(시크릿 모드/용량 초과 등)는 무시하고 세션 내 상태만 유지 */
    }
  }
  return next;
}
