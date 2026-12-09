import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';

export const PERSISTED_CACHE_KEY = 'REACT_QUERY_OFFLINE_CACHE';

// 예전 버전이 localStorage에 남긴 캐시를 지운다
localStorage.removeItem(PERSISTED_CACHE_KEY);

// 새로고침 깜빡임을 가리는 임시 장치. 근본 해결과 제거는 docs/backlog.md P2-12.
// 레이아웃 로딩 상태를 고치기 전에 지우면 깜빡임이 돌아온다.
export const persister = createAsyncStoragePersister({
  storage: sessionStorage,
  key: PERSISTED_CACHE_KEY,
});

export const clearPersistedCache = async () => {
  // 바로 페이지를 이동해도 확실히 지워지도록 동기로 먼저 지운다
  sessionStorage.removeItem(PERSISTED_CACHE_KEY);
  // removeClient() 반환 타입이 Promisable<void>라 Promise.resolve로 감싼다
  await Promise.resolve(persister.removeClient()).catch(() => {});
  // 그 사이 throttle된 저장이 다시 써넣었을 수 있어 한 번 더 지운다
  sessionStorage.removeItem(PERSISTED_CACHE_KEY);
};
