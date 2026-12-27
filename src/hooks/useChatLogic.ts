import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { InfiniteData } from '@tanstack/react-query';
import { useLocation } from 'react-router';
import { toast } from 'sonner';

import { useGetConversations, useGetMessages, useGetMessagesAfter, useReadConversation } from './useMessage';
import { useGetUserDetail, useGetUserMe } from './useUser';
import { TEMP_ID_BASE, useMessageStore } from '../stores/messageStore';
import type { ConversationResponse, CursorResponse, MessageResponse } from '../types/api/message';
import { formatKstHhMm, formatKstYyyyMmDd } from '../utils/kst-time';
import {
  isHistoryCovering,
  judgeSendFailures,
  reconcileTemps,
  type PendingTemp,
} from '../utils/tempMessages';
import { trackEvent } from '../lib/ga';

const HISTORY_REFETCH_DELAY_MS = 800;
// 판정이 나지 않을 때 기록을 다시 받는 간격. 다 쓰면 판정을 멈춘다
const JUDGE_REFETCH_DELAYS_MS = [800, 1_500, 3_000];

const clearTimer = (ref: { current: ReturnType<typeof setTimeout> | null }) => {
  if (ref.current) clearTimeout(ref.current);
  ref.current = null;
};

export interface BubbleGroup {
  isMine: boolean;
  contents: string[];
  time: string;
  profileImageUrl?: string | null;
  key: number;
  messageIds: number[];
  isTemp: boolean;
  isFailed: boolean;
}

export interface GroupedMessages {
  date: string;
  bubbleGroups: BubbleGroup[];
}

/**
 * ChatArea와 ModalChatView의 공통 채팅 로직을 담당
 * @param partnerId
 * @param highlight
 */
export const useChatLogic = (partnerId: string, highlight?: string | null) => {
  const queryClient = useQueryClient();
  const { data: me } = useGetUserMe();
  const { data: partnerDetail } = useGetUserDetail(partnerId);
  const location = useLocation();
  const locationState = location.state as {
    username?: string;
    position?: string;
    profileImageUrl?: string;
  } | null;

  const scrollRef = useRef<HTMLDivElement>(null);
  const prevScrollHeightRef = useRef(0);
  const initialScrollDoneRef = useRef(false);
  const highlightHandledRef = useRef<string | null>(null);
  const tempIdCounterRef = useRef(0);
  const lastSentAtRef = useRef(0);
  const isAtBottomRef = useRef(true);

  const [inputValue, setInputValue] = useState('');

  const { realtimeMessages, failedTempIds, addTempMessage, markTempFailed, queueRetry, publish, requestReconnect } =
    useMessageStore();
  const { mutate: readConversation } = useReadConversation();

  // highlight가 있으면 해당 messageId 기준으로 BEFORE 방향 첫 페이지를 시작
  const highlightCursor = useMemo(() => {
    if (!highlight) return null;
    const id = parseInt(highlight, 10);
    return isNaN(id) ? null : id;
  }, [highlight]);

  const {
    data: historyData,
    dataUpdatedAt: historyUpdatedAt,
    errorUpdatedAt: historyErrorUpdatedAt,
    fetchPreviousPage,
    hasPreviousPage,
    isFetchingPreviousPage,
  } = useGetMessages(
    partnerId,
    highlightCursor !== null ? highlightCursor + 1 : undefined,
  );

  // highlight 모드에서 커서 이후(newer) 메시지를 채우기 위한 AFTER 방향 쿼리
  const {
    data: highlightAfterMessages,
    dataUpdatedAt: afterUpdatedAt,
    fetchNextPage: fetchNextAfterPage,
    hasNextPage: hasNextAfterPage,
    isFetchingNextPage: isFetchingNextAfterPage,
  } = useGetMessagesAfter(partnerId, highlightCursor);

  const { data: conversationsData } = useGetConversations();

  // REST 히스토리 평탄화 + 시간순 정렬 (BEFORE 방향: 페이지·항목 모두 역순)
  const historyMessages: MessageResponse[] = useMemo(() => {
    const pages = historyData?.pages ?? [];
    return [...pages].reverse().flatMap((page) => [...page.data].reverse());
  }, [historyData]);

  // AFTER 방향 메시지 평탄화 (AFTER 방향: 오래된 순 정렬 그대로)
  const afterMessages: MessageResponse[] = useMemo(() => {
    const pages = highlightAfterMessages?.pages ?? [];
    return pages.flatMap((page) => page.data);
  }, [highlightAfterMessages]);

  // highlight 모드면 AFTER 방향을 끝까지 불러와야 최신 메시지가 있다
  const hasNewestHistory =
    highlightCursor !== null
      ? !!highlightAfterMessages && !hasNextAfterPage
      : !!historyData?.pageParams.includes(undefined);
  // highlight 모드면 두 쿼리가 모두 갱신돼야 하므로 이른 쪽을 쓴다
  const historyFetchedAt =
    highlightCursor !== null ? Math.min(historyUpdatedAt, afterUpdatedAt) : historyUpdatedAt;

  const sendErrorCount = useMessageStore((state) => state.sendErrorCount);
  const lastSendErrorAt = useMessageStore((state) => state.lastSendErrorAt);
  const judgeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const judgeAttemptRef = useRef(0);
  const judgedErrorAtRef = useRef<number | null>(null);

  // 기록이 갱신될 때마다 임시 메시지를 확정하고, 전송 오류가 있으면 실패한 메시지를 판정한다
  useEffect(() => {
    const store = useMessageStore.getState();
    const failed = new Set(store.failedTempIds);
    const pendingTemps: PendingTemp[] = store.realtimeMessages.flatMap((m) => {
      const meta = store.tempMeta[m.id];
      if (m.id < TEMP_ID_BASE || failed.has(m.id) || meta?.partnerId !== partnerId) return [];
      return [{ id: m.id, senderId: String(m.sender.id), content: m.content, meta }];
    });
    const serverMessages = [...historyMessages, ...afterMessages];
    const { confirmed, missing } = reconcileTemps(
      pendingTemps,
      serverMessages,
      new Set(store.claimedMessageIds),
    );
    store.confirmTemps(confirmed);

    if (sendErrorCount === 0 || lastSendErrorAt === null) {
      clearTimer(judgeTimerRef);
      judgeAttemptRef.current = 0;
      judgedErrorAtRef.current = null;
      return;
    }
    if (judgedErrorAtRef.current !== lastSendErrorAt) {
      judgedErrorAtRef.current = lastSendErrorAt;
      judgeAttemptRef.current = 0;
      clearTimer(judgeTimerRef);
    }

    // 포기한 메시지를 계속 세면 이후 실패를 판정하지 못한다
    const unresolved = new Set(store.unresolvedTempIds);
    const judgeable = missing.filter((t) => !unresolved.has(t.id));
    const beforeError = judgeable.filter((t) => t.meta.sentAt <= lastSendErrorAt);
    const oldestId = serverMessages.reduce<number | undefined>(
      (min, m) => (min === undefined || m.id < min ? m.id : min),
      undefined,
    );
    const covered = beforeError.every((t) =>
      isHistoryCovering({
        hasNewest: hasNewestHistory,
        hasOlder: !!hasPreviousPage,
        oldestId,
        baselineId: t.meta.baselineId,
      }),
    );
    // 오류가 온 뒤에 받은 기록으로만 판정한다
    const verdict =
      covered && historyFetchedAt > lastSendErrorAt
        ? judgeSendFailures({
            missing: judgeable,
            errorCount: sendErrorCount,
            lastErrorAt: lastSendErrorAt,
          })
        : ({ type: 'wait' } as const);

    const finish = (unresolvedIds: number[]) => {
      clearTimer(judgeTimerRef);
      judgeAttemptRef.current = 0;
      store.resetSendErrors();
      store.markTempsUnresolved(unresolvedIds);
      if (unresolvedIds.length > 0) {
        toast.error('전송 결과를 확인하지 못했어요. 새로고침해 주세요.', {
          id: 'message-send-unresolved',
        });
      }
    };

    if (verdict.type === 'fail') {
      store.markTempsFailed(verdict.tempIds);
      finish([]);
    } else if (verdict.type === 'give-up') {
      finish(beforeError.map((t) => t.id));
    } else if (verdict.type === 'wait' && !judgeTimerRef.current) {
      const delay = JUDGE_REFETCH_DELAYS_MS[judgeAttemptRef.current];
      if (delay === undefined) {
        finish(beforeError.map((t) => t.id));
        return;
      }
      judgeAttemptRef.current += 1;
      judgeTimerRef.current = setTimeout(() => {
        judgeTimerRef.current = null;
        queryClient.invalidateQueries({ queryKey: ['messages', partnerId] });
      }, delay);
    }
  }, [
    historyMessages,
    afterMessages,
    historyFetchedAt,
    historyErrorUpdatedAt,
    hasNewestHistory,
    hasPreviousPage,
    sendErrorCount,
    lastSendErrorAt,
    partnerId,
    queryClient,
  ]);

  // 판정 대기 메시지를 두고 대화방을 떠나면, 그 오류가 늦게 와도 다음 방에서 세지 않는다
  useEffect(() => {
    return () => {
      clearTimer(judgeTimerRef);
      judgeAttemptRef.current = 0;
      judgedErrorAtRef.current = null;
      const store = useMessageStore.getState();
      const failed = new Set(store.failedTempIds);
      const hasPending = store.realtimeMessages.some(
        (m) => store.tempMeta[m.id]?.partnerId === partnerId && !failed.has(m.id),
      );
      if (hasPending) store.quarantineSendErrors(Date.now());
    };
  }, [partnerId]);

  // messageId 기준 deduplication + 현재 파트너 메시지만 포함
  const allMessages: MessageResponse[] = useMemo(() => {
    const map = new Map<number, MessageResponse>();
    const partnerIdStr = String(partnerId);
    const relevantRealtime = realtimeMessages.filter(
      (m) =>
        String(m.sender.id) === partnerIdStr ||
        String(m.receiver.id) === partnerIdStr,
    );
    const realtimeToInclude = hasNextAfterPage
      ? relevantRealtime.filter((m) => m.id >= TEMP_ID_BASE)
      : relevantRealtime;
    [...historyMessages, ...afterMessages, ...realtimeToInclude].forEach((m) =>
      map.set(m.id, m),
    );
    return [...map.values()].sort((a, b) => a.id - b.id);
  }, [historyMessages, afterMessages, realtimeMessages, partnerId, hasNextAfterPage]);

  // 파트너 정보
  const partnerInfo = useMemo(() => {
    const fromConversations = conversationsData?.pages
      .flatMap((p) => p.data)
      .find((c) => c.partner.id === partnerId)?.partner;
    if (fromConversations) return fromConversations;
    const fromMessages =
      allMessages.find((m) => m.sender.id === partnerId && m.sender.username)?.sender ??
      allMessages.find((m) => m.receiver.id === partnerId && m.receiver.username)?.receiver ??
      null;
    if (fromMessages) return fromMessages;
    if (locationState?.username) {
      return {
        id: partnerId,
        username: locationState.username,
        position: locationState.position ?? null,
        profileImageUrl: locationState.profileImageUrl ?? null,
      };
    }
    if (partnerDetail) {
      return {
        id: partnerDetail.id,
        username: partnerDetail.username,
        position: partnerDetail.position ?? null,
        profileImageUrl: partnerDetail.profileImageUrl ?? null,
      };
    }
    return null;
  }, [conversationsData, allMessages, partnerId, locationState, partnerDetail]);

  // 날짜별 그룹핑 / 같은 발신자, 같은 시각 연속 메시지를 하나의 버블로 묶기
  const groupedMessages: GroupedMessages[] = useMemo(() => {
    const dateGroups: { date: string; messages: MessageResponse[] }[] = [];
    allMessages.forEach((msg) => {
      const date = formatKstYyyyMmDd(msg.createdAt);
      const last = dateGroups[dateGroups.length - 1];
      if (last?.date === date) {
        last.messages.push(msg);
      } else {
        dateGroups.push({ date, messages: [msg] });
      }
    });

    const failed = new Set(failedTempIds);
    return dateGroups.map(({ date, messages }) => {
      const bubbleGroups: BubbleGroup[] = [];
      messages.forEach((msg) => {
        const isMine = msg.sender.id === me?.id;
        const time = formatKstHhMm(msg.createdAt);
        const isTemp = msg.id >= TEMP_ID_BASE;
        const isFailed = failed.has(msg.id);
        const last = bubbleGroups[bubbleGroups.length - 1];
        if (last && last.isMine === isMine && last.time === time && last.isFailed === isFailed) {
          last.contents.push(msg.content);
          last.messageIds.push(msg.id);
          if (isTemp) last.isTemp = true;
        } else {
          bubbleGroups.push({
            isMine,
            contents: [msg.content],
            time,
            profileImageUrl: msg.sender.profileImageUrl,
            key: msg.id,
            messageIds: [msg.id],
            isTemp,
            isFailed,
          });
        }
      });
      return { date, bubbleGroups };
    });
  }, [allMessages, failedTempIds, me?.id]);

  // 스크롤 감지 → 바닥 여부 기록 + 위로 올리면 과거 로드 + 내리면 이후 로드
  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    isAtBottomRef.current = distFromBottom < 100;

    if (el.scrollTop < 50 && hasPreviousPage && !isFetchingPreviousPage) {
      prevScrollHeightRef.current = el.scrollHeight;
      fetchPreviousPage();
    }

    // highlight 모드에서 아래로 스크롤 시 커서 이후 메시지 추가 로드
    if (distFromBottom < 50 && hasNextAfterPage && !isFetchingNextAfterPage) {
      fetchNextAfterPage();
    }
  };

  // overflow-anchor: none 상태에서 로딩 스피너 출현/소멸 시 viewport 보정 (날짜 깜빡임 방지)
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || prevScrollHeightRef.current === 0) return;
    const diff = el.scrollHeight - prevScrollHeightRef.current;
    if (diff > 0) {
      el.scrollTop += diff;
      prevScrollHeightRef.current = el.scrollHeight;
    }
  }, [isFetchingPreviousPage]);

  // 과거 메시지 로드 후 스크롤 위치 보존
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || prevScrollHeightRef.current === 0) return;
    const diff = el.scrollHeight - prevScrollHeightRef.current;
    el.scrollTop += diff;
    prevScrollHeightRef.current = 0;
  }, [historyData]);

  const lastMessageId = allMessages[allMessages.length - 1]?.id;

  // 첫 로드 / 새 메시지 수신·전송 시 최하단 스크롤 (highlight 있으면 해당 메시지로 이동)
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || allMessages.length === 0) return;

    if (highlight && highlightHandledRef.current !== highlight) {
      const target = document.getElementById(`msg-${highlight}`);
      if (target) {
        target.scrollIntoView({ block: 'center' });
        highlightHandledRef.current = highlight;
        initialScrollDoneRef.current = true;
        return;
      }
    }

    if (!initialScrollDoneRef.current) {
      el.scrollTop = el.scrollHeight;
      initialScrollDoneRef.current = true;
    } else if (isAtBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [lastMessageId, highlight]);

  // 대화방 입장 시 읽음 처리
  useEffect(() => {
    const timer = setTimeout(() => readConversation(partnerId), 200);
    return () => clearTimeout(timer);
  }, [partnerId, readConversation]);

  // partnerId 변경 시 스크롤·하이라이트 플래그 초기화
  useEffect(() => {
    initialScrollDoneRef.current = false;
    highlightHandledRef.current = null;
    isAtBottomRef.current = true;
  }, [partnerId]);

  // 대화방을 떠날 때 messages 캐시 제거 → 재입장 시 항상 최신부터 fetch
  useEffect(() => {
    return () => {
      queryClient.removeQueries({ queryKey: ['messages', partnerId] });
    };
  }, [partnerId, queryClient]);

  const handleSend = () => {
    const now = Date.now();
    if (now - lastSentAtRef.current < 100) return;

    const content = inputValue.trim();
    if (!content) return;

    lastSentAtRef.current = now;
    setInputValue('');

    const tempId = TEMP_ID_BASE + (++tempIdCounterRef.current);
    const createdAt = new Date().toISOString();

    // 전송 즉시 임시 메시지로 화면에 표시
    if (me) {
      const baselineId = allMessages.reduce(
        (max, m) => (m.id < TEMP_ID_BASE && m.id > max ? m.id : max),
        0,
      );
      addTempMessage({
        id: tempId,
        sender: {
          id: me.id,
          username: me.username,
          profileImageUrl: me.profileImageUrl,
          position: me.position,
        },
        receiver: { id: partnerId, username: null, profileImageUrl: null, position: '' },
        content,
        createdAt: createdAt,
        readAt: null,
      }, { partnerId, sentAt: now, baselineId });

      // 대화 목록 낙관적 업데이트
      const updatedLastMessage = { id: tempId, content, createdAt: createdAt };
      const conversationsCache = queryClient.getQueryData<InfiniteData<CursorResponse<ConversationResponse>>>(['conversations', undefined]);
      const exists = conversationsCache?.pages.some((page) =>
        page.data.some((conv) => String(conv.partner.id) === String(partnerId)),
      );

      if (exists) {
        queryClient.setQueryData<InfiniteData<CursorResponse<ConversationResponse>>>(
          ['conversations', undefined],
          (old) => {
            if (!old) return old;
            return {
              ...old,
              pages: old.pages.map((page) => ({
                ...page,
                data: page.data.map((conv) =>
                  String(conv.partner.id) === String(partnerId)
                    ? { ...conv, lastMessage: updatedLastMessage }
                    : conv,
                ),
              })),
            };
          },
        );
      } else if (partnerInfo && conversationsCache) {
        const newConversation: ConversationResponse = {
          partner: {
            id: partnerInfo.id,
            username: partnerInfo.username,
            profileImageUrl: partnerInfo.profileImageUrl,
            position: partnerInfo.position ?? '',
          },
          unreadCount: 0,
          lastReadMessageId: null,
          lastMessage: updatedLastMessage,
        };
        queryClient.setQueryData<InfiniteData<CursorResponse<ConversationResponse>>>(
          ['conversations', undefined],
          (old) => {
            if (!old) return old;
            return {
              ...old,
              pages: old.pages.map((page, idx) =>
                idx === 0 ? { ...page, data: [newConversation, ...page.data] } : page,
              ),
            };
          },
        );
      }
    }

    const sent = publish(partnerId, content);
    if (!sent) {
      markTempFailed(tempId);
      queueRetry(partnerId, content, tempId);
      requestReconnect();
      return;
    }

    trackEvent({ action: 'send_message' });

    prevScrollHeightRef.current = 0;

    // 서버 저장 완료 후 히스토리 및 대화 목록 갱신
    setTimeout(() => {
      queryClient.invalidateQueries({ queryKey: ['messages', partnerId] });
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
    }, HISTORY_REFETCH_DELAY_MS);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return {
    scrollRef,
    isFetchingPreviousPage,
    isFetchingNextPage: isFetchingNextAfterPage,
    hasNextPage: hasNextAfterPage,
    partnerInfo,
    groupedMessages,
    inputValue,
    setInputValue,
    handleScroll,
    handleSend,
    handleKeyDown,
  };
};
