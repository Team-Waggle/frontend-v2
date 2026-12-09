import { describe, expect, it, vi } from 'vitest';
import { clearLegacyStorage } from '../../src/utils/legacyStorage';

describe('clearLegacyStorage', () => {
  it('예전 버전이 남긴 쿼리 캐시와 액세스 토큰 키를 지운다', () => {
    localStorage.setItem('REACT_QUERY_OFFLINE_CACHE', '{"clientState":{}}');
    localStorage.setItem('auth-storage', '{"state":{"accessToken":"old"}}');

    clearLegacyStorage();

    expect(localStorage.getItem('REACT_QUERY_OFFLINE_CACHE')).toBeNull();
    expect(localStorage.getItem('auth-storage')).toBeNull();
  });

  it('다른 키는 남겨 둔다', () => {
    localStorage.setItem('TanstackQueryDevtools.open', 'false');

    clearLegacyStorage();

    expect(localStorage.getItem('TanstackQueryDevtools.open')).toBe('false');
  });

  it('저장소 접근이 막혀 있어도 오류를 던지지 않는다', () => {
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('SecurityError');
    });

    expect(() => clearLegacyStorage()).not.toThrow();
  });
});
