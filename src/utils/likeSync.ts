// 좋아요 연타를 묶어 보낸다. 클릭은 화면만 바로 바꾸고, 대상마다 루프 하나가
// 마지막 클릭 뒤 LIKE_QUIET_MS가 지나면 서버 값과 다를 때만 요청을 1번 보낸다.
// 요청은 한 번에 하나라서 PUT과 DELETE의 처리 순서가 뒤바뀌지 않는다.
// 대기 중에 탭을 닫으면 그 클릭은 저장되지 않는다.

import type { LikeResponse } from '../types/api/like';

// 연타 중 클릭 간격(100~250ms)보다 길게, 유실 구간은 짧게
export const LIKE_QUIET_MS = 300;

type LikeState = { confirmed: boolean; desired: boolean; lastClickAt: number };

export type LikeSyncHandlers = {
  // 같은 값을 다시 넣어도 결과가 같아야 한다
  write: (liked: boolean, likeCount?: number) => void;
  like: () => Promise<LikeResponse>;
  unlike: () => Promise<LikeResponse>;
  // false(로그아웃)면 요청을 멈춘다
  isActive: () => boolean;
  onError: (error: unknown) => void;
};

const states = new Map<string, LikeState>();

export const toggleLike = (
  key: string,
  currentLiked: boolean,
  handlers: LikeSyncHandlers,
) => {
  // 화면만 바뀌고 요청이 안 나가는 일을 막는다. 로그인 모달은 화면에서 띄운다
  if (!handlers.isActive()) return;

  const running = states.get(key);
  const state = running ?? {
    confirmed: currentLiked,
    desired: currentLiked,
    lastClickAt: 0,
  };

  state.desired = !state.desired;
  state.lastClickAt = Date.now();
  handlers.write(state.desired);

  if (running) return;

  states.set(key, state);
  void runSync(key, state, handlers);
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const waitForQuiet = async (state: LikeState) => {
  for (;;) {
    const remaining = state.lastClickAt + LIKE_QUIET_MS - Date.now();
    if (remaining <= 0) return;
    await sleep(remaining);
  }
};

const likeCountOf = (response: unknown, liked: boolean) => {
  const r = response as Partial<LikeResponse> | undefined;
  return r?.liked === liked && typeof r.likeCount === 'number'
    ? r.likeCount
    : undefined;
};

const runSync = async (
  key: string,
  state: LikeState,
  { write, like, unlike, isActive, onError }: LikeSyncHandlers,
) => {
  try {
    let lastResponse: LikeResponse | undefined;

    for (;;) {
      await waitForQuiet(state);
      if (state.desired === state.confirmed || !isActive()) break;

      const target = state.desired;
      lastResponse = await (target ? like() : unlike());
      state.confirmed = target;
    }

    // 요청 중에 끝난 재조회가 요청 전 값으로 덮었을 수 있어 liked도 다시 쓴다
    if (isActive()) {
      write(state.confirmed, likeCountOf(lastResponse, state.confirmed));
    }
  } catch (error) {
    // 로그아웃으로 실패한 요청은 알리지 않는다
    if (isActive()) {
      state.desired = state.confirmed;
      write(state.confirmed);
      onError(error);
    }
  } finally {
    states.delete(key);
  }
};
