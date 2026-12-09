import { queryClient } from '../lib/queryClient';
import { clearPersistedCache } from '../lib/persister';
import { useAuthStore } from '../stores/authStore';
import { useMessageStore } from '../stores/messageStore';
import { useOnboardingStore } from '../stores/onboardingStore';

// 로그아웃할 때 이 사용자의 데이터를 모두 지운다.
// 정상 로그아웃, 탈퇴, 토큰 갱신 실패 등 모든 로그아웃 경로가 이 함수만 부른다.
// axios 인터셉터처럼 React 밖에서도 부르므로 훅을 쓰지 않는다.
// 화면 이동은 호출하는 쪽에서 한다.
export const signOut = () => {
  // 토큰. STOMP 연결은 토큰이 null이 되면 App에서 끊긴다
  useAuthStore.getState().logout();

  // 메모리 캐시와 sessionStorage에 저장된 캐시
  queryClient.clear();
  void clearPersistedCache();

  // 실시간 메시지, 실패 표시, 재전송 대기열
  const messageStore = useMessageStore.getState();
  messageStore.clearRealtimeMessages();
  messageStore.clearPendingRetry();
  messageStore.clearReconnectPending();

  // 온보딩 진행 상태 (sessionStorage)
  useOnboardingStore.getState().setPendingTermsAfterProfileCreation(false);
};
