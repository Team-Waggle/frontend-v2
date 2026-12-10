// 예전 버전이 localStorage에 남겼고 지금 코드는 쓰지 않는 키.
// 오래 접속하지 않은 사용자의 브라우저에도 남아 있을 수 있으므로 앱 시작 때 지운다.
const LEGACY_LOCAL_STORAGE_KEYS = [
  // 쿼리 캐시. 지금은 sessionStorage에 저장한다 (lib/persister.ts)
  'REACT_QUERY_OFFLINE_CACHE',
  // 액세스 토큰. 2026-05-15(8145bb9)부터 메모리에만 둔다
  'auth-storage',
];

export const clearLegacyStorage = () => {
  try {
    LEGACY_LOCAL_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
  } catch {
    // 저장소 접근이 막힌 환경(일부 시크릿 모드 등)에서는 지울 것도 없다
  }
};
