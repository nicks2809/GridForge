import { describe, expect, it } from 'vitest';
import { SETTINGS_KEY, loadSettings, saveSettings } from '../src/settings';
import type { StorageLike } from '../src/settings';

function memStorage(initial?: Record<string, string>): StorageLike & { data: Record<string, string> } {
  const data: Record<string, string> = { ...initial };
  return {
    data,
    getItem: (k) => (k in data ? data[k]! : null),
    setItem: (k, v) => {
      data[k] = v;
    },
  };
}

describe('settings', () => {
  it('빈 저장소나 null 저장소에서는 기본값(muted=false, graphics=sprite)을 반환한다', () => {
    expect(loadSettings(null)).toEqual({ muted: false, graphics: 'sprite' });
    expect(loadSettings(memStorage())).toEqual({ muted: false, graphics: 'sprite' });
  });

  it('4·5주차 레거시 {muted} 형식과 하위 호환된다', () => {
    const st = memStorage({ [SETTINGS_KEY]: JSON.stringify({ muted: true }) });
    expect(loadSettings(st)).toEqual({ muted: true, graphics: 'sprite' });
  });

  it('음소거와 그래픽 모드 저장이 서로 덮어쓰지 않고 병합된다', () => {
    const st = memStorage();
    expect(saveSettings({ graphics: 'classic' }, st)).toEqual({ muted: false, graphics: 'classic' });
    expect(saveSettings({ muted: true }, st)).toEqual({ muted: true, graphics: 'classic' });
    expect(loadSettings(st)).toEqual({ muted: true, graphics: 'classic' });
    expect(saveSettings({ graphics: 'sprite' }, st)).toEqual({ muted: true, graphics: 'sprite' });
    expect(loadSettings(st)).toEqual({ muted: true, graphics: 'sprite' });
  });

  it('손상된 JSON·잘못된 타입·알 수 없는 그래픽 값은 안전하게 기본값으로 폴백한다', () => {
    for (const bad of ['{broken', 'null', '[]', '"str"', JSON.stringify({ muted: 'yes', graphics: 'webgl' })]) {
      const st = memStorage({ [SETTINGS_KEY]: bad });
      expect(loadSettings(st)).toEqual({ muted: false, graphics: 'sprite' });
    }
  });

  it('저장소 예외(용량 초과·접근 차단)가 발생해도 예외를 던지지 않는다', () => {
    const broken: StorageLike = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(loadSettings(broken)).toEqual({ muted: false, graphics: 'sprite' });
    expect(saveSettings({ graphics: 'classic', muted: true }, broken)).toEqual({ muted: true, graphics: 'classic' });
  });
});
