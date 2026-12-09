import { afterEach, vi } from 'vitest';
import { queryClient } from '../src/lib/queryClient';
import { useAuthStore } from '../src/stores/authStore';
import { useMessageStore } from '../src/stores/messageStore';
import { useOnboardingStore } from '../src/stores/onboardingStore';

// 테스트끼리 브라우저 저장소, 쿼리 캐시, 스토어, 목(mock)을 공유하지 않게 한다
afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  queryClient.clear();
  useAuthStore.setState(useAuthStore.getInitialState(), true);
  useMessageStore.setState(useMessageStore.getInitialState(), true);
  useOnboardingStore.setState(useOnboardingStore.getInitialState(), true);
  vi.restoreAllMocks();
});
