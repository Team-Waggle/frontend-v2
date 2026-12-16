import { queryClient } from '../../src/lib/queryClient';
import { PERSISTED_CACHE_KEY } from '../../src/lib/persister';
import { useAuthStore } from '../../src/stores/authStore';
import { useMessageStore } from '../../src/stores/messageStore';
import { useOnboardingStore } from '../../src/stores/onboardingStore';
import type { MessageResponse } from '../../src/types/api/message';

export const SECRET = 'SECRET-DM-FROM-USER-A';

// 만료되지 않은 가짜 액세스 토큰 (서명은 검사하지 않는다)
export const createAccessToken = (expiresInSec = 3600) => {
  const encode = (value: object) =>
    btoa(JSON.stringify(value))
      .replace(/=+$/, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
  return `${encode({ alg: 'none' })}.${encode({ exp: Math.floor(Date.now() / 1000) + expiresInSec })}.sig`;
};

// 로그인한 사용자 A의 데이터를 앱 곳곳에 넣어 둔다
export const seedSignedInUser = () => {
  useAuthStore.getState().setAccessToken(createAccessToken());

  queryClient.setQueryData(['me'], { id: 'user-a', username: '사용자A' });
  queryClient.setQueryData(['conversations'], {
    data: [{ lastMessage: SECRET }],
  });
  sessionStorage.setItem(
    PERSISTED_CACHE_KEY,
    JSON.stringify({ lastMessage: SECRET }),
  );

  const messageStore = useMessageStore.getState();
  messageStore.appendRealtimeMessage({
    id: 1,
    content: SECRET,
  } as MessageResponse);
  messageStore.addTempMessage(
    { id: 9_000_000_000_002, content: SECRET } as MessageResponse,
    { partnerId: 'user-b', sentAt: 1, baselineId: 0 },
  );
  messageStore.confirmTemps([{ tempId: 9_000_000_000_003, messageId: 2 }]);
  messageStore.recordSendError(1);
  messageStore.markTempsUnresolved([9_000_000_000_002]);
  messageStore.queueRetry('user-b', SECRET, 9_000_000_000_001);
  messageStore.markTempFailed(9_000_000_000_001);
  messageStore.requestReconnect();

  useOnboardingStore.getState().setPendingTermsAfterProfileCreation(true);
};

// 사용자 A의 데이터가 어디에도 남지 않았는지 확인할 때 쓴다
export const readUserData = () => {
  const messageStore = useMessageStore.getState();
  return {
    accessToken: useAuthStore.getState().accessToken,
    me: queryClient.getQueryData(['me']),
    conversations: queryClient.getQueryData(['conversations']),
    persistedCache: sessionStorage.getItem(PERSISTED_CACHE_KEY),
    realtimeMessages: messageStore.realtimeMessages,
    failedTempIds: messageStore.failedTempIds,
    tempMeta: messageStore.tempMeta,
    claimedMessageIds: messageStore.claimedMessageIds,
    unresolvedTempIds: messageStore.unresolvedTempIds,
    sendErrorCount: messageStore.sendErrorCount,
    pendingRetry: messageStore.pendingRetry,
    reconnectPending: messageStore.reconnectPending,
    isPendingTerms:
      useOnboardingStore.getState().isPendingTermsAfterProfileCreation,
  };
};

export const EMPTY_USER_DATA = {
  accessToken: null,
  me: undefined,
  conversations: undefined,
  persistedCache: null,
  realtimeMessages: [],
  failedTempIds: [],
  tempMeta: {},
  claimedMessageIds: [],
  unresolvedTempIds: [],
  sendErrorCount: 0,
  pendingRetry: [],
  reconnectPending: false,
  isPendingTerms: false,
};
