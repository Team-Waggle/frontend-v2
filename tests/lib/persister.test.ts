import { describe, expect, it, vi } from 'vitest';
import {
  PERSISTED_CACHE_KEY,
  clearPersistedCache,
  persister,
} from '../../src/lib/persister';

// persister는 저장 간격(1초)을 모듈 안에 기억한다.
// 다른 테스트의 저장 기록에 영향받지 않도록 새로 불러온 모듈을 쓴다.
const importFreshPersister = async () => {
  vi.resetModules();
  return import('../../src/lib/persister');
};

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

  // persister의 저장은 직렬화(await)와 setItem 사이에서 한 번 멈춘다.
  // 이 사이에 로그아웃하면, 실행 중이던 저장이 로그아웃 전 데이터를 다시 써넣는다.
  // clearPersistedCache의 마지막 재삭제가 이것을 지운다. 그 줄을 지우면 이 테스트가 실패한다.
  it('저장이 실행 중일 때 지워도, 그 저장이 다시 써넣은 로그아웃 전 데이터까지 지운다', async () => {
    const fresh = await importFreshPersister();
    const savingBeforeSignOut = fresh.persister.persistClient({
      timestamp: Date.now(),
      buster: 'test-build',
      clientState: {
        mutations: [],
        queries: [
          {
            queryKey: ['conversations'],
            queryHash: '["conversations"]',
            state: {
              data: 'SECRET-DM-FROM-USER-A',
              dataUpdateCount: 1,
              dataUpdatedAt: 0,
              error: null,
              errorUpdateCount: 0,
              errorUpdatedAt: 0,
              fetchFailureCount: 0,
              fetchFailureReason: null,
              fetchMeta: null,
              isInvalidated: false,
              status: 'success',
              fetchStatus: 'idle',
            },
          },
        ],
      },
    });

    await fresh.clearPersistedCache();
    await savingBeforeSignOut;

    expect(sessionStorage.getItem(fresh.PERSISTED_CACHE_KEY)).toBeNull();
  });
});
