import { describe, expect, it } from 'vitest';
import {
  PERSISTED_CACHE_KEY,
  clearPersistedCache,
  persister,
} from '../../src/lib/persister';

describe('persister', () => {
  it('쿼리 캐시를 localStorage가 아니라 sessionStorage에 저장한다', async () => {
    await persister.persistClient({
      timestamp: Date.now(),
      buster: 'test-build',
      clientState: { mutations: [], queries: [] },
    });

    expect(sessionStorage.getItem(PERSISTED_CACHE_KEY)).toContain('test-build');
    expect(localStorage.getItem(PERSISTED_CACHE_KEY)).toBeNull();
  });

  it('clearPersistedCache는 저장된 캐시를 지운다', async () => {
    sessionStorage.setItem(PERSISTED_CACHE_KEY, '{"clientState":{}}');

    await clearPersistedCache();

    expect(sessionStorage.getItem(PERSISTED_CACHE_KEY)).toBeNull();
  });

  it('clearPersistedCache는 기다리지 않아도 바로 지운다 (지운 직후 페이지를 이동하는 경우)', () => {
    sessionStorage.setItem(PERSISTED_CACHE_KEY, '{"clientState":{}}');

    void clearPersistedCache();

    expect(sessionStorage.getItem(PERSISTED_CACHE_KEY)).toBeNull();
  });
});
