import { create } from 'zustand';
import type { Client } from '@stomp/stompjs';
import type { MessageResponse } from '../types/api/message';
import type { TempMeta } from '../utils/tempMessages';

export const TEMP_ID_BASE = 9_000_000_000_000; // 임시 ID 범위 (서버 DB ID와 충돌 없음)
const MAX_REALTIME_MESSAGES = 200; // 메모리 누수 방지를 위한 realtime 메시지 최대 보관 수
// 대화방을 옮긴 직후 온 오류는 이전 방의 것일 수 있어 세지 않는다
const SEND_ERROR_QUARANTINE_MS = 3_000;

// quarantined: 토스트만 띄우고 세지 않음 / ignored: 이 탭이 보낸 메시지의 오류가 아님
type SendErrorRecordResult = 'counted' | 'quarantined' | 'ignored';

// 판정을 포기한 메시지는 뺀다. 그 메시지의 오류가 늦게 와서 다른 메시지의 오류로 세어지지 않게 하기 위해서다
const hasPendingTemps = (
  state: Pick<MessageStore, 'realtimeMessages' | 'failedTempIds' | 'unresolvedTempIds'>,
) =>
  state.realtimeMessages.some(
    (m) =>
      m.id >= TEMP_ID_BASE &&
      !state.failedTempIds.includes(m.id) &&
      !state.unresolvedTempIds.includes(m.id),
  );

interface PendingRetry {
  receiverId: string;
  content: string;
  tempId: number;
}

interface MessageStore {
  stompClient: Client | null;
  realtimeMessages: MessageResponse[];
  failedTempIds: number[];
  tempMeta: Record<number, TempMeta>;
  // 확정에 이미 쓴 서버 메시지 ID. 같은 내용을 다시 보냈을 때 이전 저장본으로 확정하지 않기 위해 둔다
  claimedMessageIds: number[];
  // 판정을 포기한 임시 메시지. 다음 판정에서는 빼고, 저장본이 보이면 확정은 한다
  unresolvedTempIds: number[];
  pendingRetry: PendingRetry[];
  reconnectPending: boolean;
  // 아직 판정하지 않은 전송 오류 수(K)
  sendErrorCount: number;
  lastSendErrorAt: number | null;
  sendErrorQuarantineUntil: number;

  setStompClient: (client: Client | null) => void;
  appendRealtimeMessage: (msg: MessageResponse) => void;
  addTempMessage: (msg: MessageResponse, meta: TempMeta) => void;
  clearRealtimeMessages: () => void;
  confirmTemps: (pairs: { tempId: number; messageId: number }[]) => void;
  removeFailedTemps: () => void;
  markTempFailed: (tempId: number) => void;
  markTempsFailed: (tempIds: number[]) => void;
  markTempsUnresolved: (tempIds: number[]) => void;
  unmarkTempFailed: (tempId: number) => void;
  queueRetry: (receiverId: string, content: string, tempId: number) => void;
  clearPendingRetry: () => void;
  requestReconnect: () => void;
  clearReconnectPending: () => void;
  publish: (receiverId: string, content: string) => boolean;
  recordSendError: (now: number) => SendErrorRecordResult;
  resetSendErrors: () => void;
  quarantineSendErrors: (now: number) => void;
}

const initialSendErrorState = {
  sendErrorCount: 0,
  lastSendErrorAt: null,
  sendErrorQuarantineUntil: 0,
};

export const useMessageStore = create<MessageStore>((set, get) => ({
  stompClient: null,
  realtimeMessages: [],
  failedTempIds: [],
  tempMeta: {},
  claimedMessageIds: [],
  unresolvedTempIds: [],
  pendingRetry: [],
  reconnectPending: false,
  ...initialSendErrorState,

  setStompClient: (client) => set({ stompClient: client }),

  appendRealtimeMessage: (msg) =>
    set((state) => {
      const messages = [...state.realtimeMessages, msg];
      // 오래된 메시지를 앞에서 잘라내 메모리 무한 증가 방지
      if (messages.length > MAX_REALTIME_MESSAGES) {
        messages.splice(0, messages.length - MAX_REALTIME_MESSAGES);
      }
      return { realtimeMessages: messages };
    }),

  addTempMessage: (msg, meta) => {
    get().appendRealtimeMessage(msg);
    set((state) => ({ tempMeta: { ...state.tempMeta, [msg.id]: meta } }));
  },

  clearRealtimeMessages: () =>
    set((state) => ({
      realtimeMessages: [],
      failedTempIds: [],
      tempMeta: {},
      claimedMessageIds: [],
      unresolvedTempIds: [],
      ...initialSendErrorState,
      sendErrorQuarantineUntil: hasPendingTemps(state)
        ? Date.now() + SEND_ERROR_QUARANTINE_MS
        : state.sendErrorQuarantineUntil,
    })),

  confirmTemps: (pairs) => {
    if (pairs.length === 0) return;
    set((state) => {
      const tempIds = new Set(pairs.map((p) => p.tempId));
      const tempMeta = { ...state.tempMeta };
      tempIds.forEach((id) => delete tempMeta[id]);
      return {
        realtimeMessages: state.realtimeMessages.filter((m) => !tempIds.has(m.id)),
        failedTempIds: state.failedTempIds.filter((id) => !tempIds.has(id)),
        unresolvedTempIds: state.unresolvedTempIds.filter((id) => !tempIds.has(id)),
        tempMeta,
        claimedMessageIds: [
          ...state.claimedMessageIds,
          ...pairs.map((p) => p.messageId),
        ].slice(-MAX_REALTIME_MESSAGES),
      };
    });
  },

  removeFailedTemps: () =>
    set((state) => {
      const failed = new Set(state.failedTempIds);
      const tempMeta = { ...state.tempMeta };
      failed.forEach((id) => delete tempMeta[id]);
      return {
        realtimeMessages: state.realtimeMessages.filter((m) => !failed.has(m.id)),
        failedTempIds: [],
        tempMeta,
      };
    }),

  markTempsFailed: (tempIds) =>
    set((state) => ({
      failedTempIds: [...new Set([...state.failedTempIds, ...tempIds])],
    })),

  markTempsUnresolved: (tempIds) => {
    if (tempIds.length === 0) return;
    set((state) => ({
      unresolvedTempIds: [...new Set([...state.unresolvedTempIds, ...tempIds])],
    }));
  },

  markTempFailed: (tempId) =>
    set((state) => ({
      failedTempIds: state.failedTempIds.includes(tempId)
        ? state.failedTempIds
        : [...state.failedTempIds, tempId],
    })),

  unmarkTempFailed: (tempId) =>
    set((state) => ({
      failedTempIds: state.failedTempIds.filter((id) => id !== tempId),
    })),

  queueRetry: (receiverId, content, tempId) =>
    set((state) => ({
      pendingRetry: [...state.pendingRetry, { receiverId, content, tempId }],
    })),

  clearPendingRetry: () => set({ pendingRetry: [] }),

  requestReconnect: () => set({ reconnectPending: true }),
  clearReconnectPending: () => set({ reconnectPending: false }),

  // 전송 성공 여부를 반환 — false면 호출부에서 임시 메시지를 failed로 표시
  publish: (receiverId, content) => {
    const { stompClient } = get();
    if (!stompClient?.connected) {
      console.warn('STOMP not connected');
      return false;
    }
    try {
      stompClient.publish({
        destination: '/app/message/send',
        body: JSON.stringify({ receiverId, content }),
      });
      return true;
    } catch {
      return false;
    }
  },

  recordSendError: (now) => {
    const state = get();
    if (now < state.sendErrorQuarantineUntil) return 'quarantined';
    if (!hasPendingTemps(state)) return 'ignored';
    set({ sendErrorCount: state.sendErrorCount + 1, lastSendErrorAt: now });
    return 'counted';
  },

  resetSendErrors: () => set({ sendErrorCount: 0, lastSendErrorAt: null }),

  quarantineSendErrors: (now) =>
    set({
      sendErrorCount: 0,
      lastSendErrorAt: null,
      sendErrorQuarantineUntil: now + SEND_ERROR_QUARANTINE_MS,
    }),
}));
