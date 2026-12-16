import { describe, expect, it } from 'vitest';
import {
  isHistoryCovering,
  judgeSendFailures,
  reconcileTemps,
  type PendingTemp,
} from '../../src/utils/tempMessages';
import { TEMP_ID_BASE, useMessageStore } from '../../src/stores/messageStore';
import type { MessageResponse } from '../../src/types/api/message';

const ME = 'me';
const PARTNER = 'partner';

const temp = (n: number, content: string, sentAt: number, baselineId = 100): PendingTemp => ({
  id: TEMP_ID_BASE + n,
  senderId: ME,
  content,
  meta: { partnerId: PARTNER, sentAt, baselineId },
});

const server = (
  id: number,
  content: string,
  { from = ME, to = PARTNER }: { from?: string; to?: string } = {},
): MessageResponse => ({
  id,
  sender: { id: from, username: from, profileImageUrl: null, position: '' },
  receiver: { id: to, username: to, profileImageUrl: null, position: '' },
  content,
  createdAt: '2026-12-16T00:00:00Z',
  readAt: null,
});

describe('reconcileTemps', () => {
  it('내가 이 상대에게 보낸, 내용이 같은, 기준 ID보다 큰 기록만 저장본으로 본다', () => {
    const { confirmed, missing } = reconcileTemps(
      [temp(1, '안녕', 1000)],
      [
        server(90, '안녕'), // 보내기 전부터 있던 메시지
        server(101, '안녕', { from: PARTNER, to: ME }), // 상대가 보낸 메시지
        server(102, '안녕', { to: 'other' }), // 다른 상대에게 보낸 메시지
        server(103, '안녕하세요'),
      ],
      new Set(),
    );

    expect(confirmed).toEqual([]);
    expect(missing.map((t) => t.id)).toEqual([TEMP_ID_BASE + 1]);
  });

  it('같은 내용을 여러 번 보내면 기록 하나는 임시 메시지 하나만 확정한다', () => {
    const { confirmed, missing } = reconcileTemps(
      [temp(1, 'ㅇㅇ', 1000), temp(2, 'ㅇㅇ', 1001), temp(3, 'ㅇㅇ', 1002)],
      [server(101, 'ㅇㅇ'), server(102, 'ㅇㅇ')],
      new Set(),
    );

    expect(confirmed).toHaveLength(2);
    expect(missing).toHaveLength(1);
  });

  it('이미 다른 임시 메시지를 확정하는 데 쓴 기록은 다시 쓰지 않는다', () => {
    const { confirmed } = reconcileTemps(
      [temp(2, 'ㅇㅇ', 2000)],
      [server(101, 'ㅇㅇ')],
      new Set([101]),
    );

    expect(confirmed).toEqual([]);
  });

  it('같은 내용이면 늦게 보낸 임시 메시지에 큰 ID부터 짝짓고, 결과는 보낸 순서로 돌려준다', () => {
    const { confirmed } = reconcileTemps(
      [temp(1, 'ㅇㅇ', 1000), temp(2, 'ㅇㅇ', 2000)],
      [server(101, 'ㅇㅇ'), server(102, 'ㅇㅇ')],
      new Set(),
    );

    expect(confirmed).toEqual([
      { tempId: TEMP_ID_BASE + 1, messageId: 101 },
      { tempId: TEMP_ID_BASE + 2, messageId: 102 },
    ]);
  });

  it('앞 메시지가 실패하고 뒤 메시지가 저장되면, 빠진 것은 앞 메시지로 남는다', () => {
    // 1번(오류 전 전송)은 거절, 2번(오류 뒤 전송)은 저장됨
    const { missing } = reconcileTemps(
      [temp(1, 'ㅇㅇ', 1000), temp(2, 'ㅇㅇ', 3000)],
      [server(101, 'ㅇㅇ')],
      new Set(),
    );

    expect(missing.map((t) => t.id)).toEqual([TEMP_ID_BASE + 1]);
    expect(judgeSendFailures({ missing, errorCount: 1, lastErrorAt: 2000 })).toEqual({
      type: 'fail',
      tempIds: [TEMP_ID_BASE + 1],
    });
  });
});

describe('judgeSendFailures', () => {
  const missing = [temp(1, 'a', 1000), temp(2, 'b', 2000), temp(3, 'c', 5000)];

  it('오류가 없으면 판정하지 않는다', () => {
    expect(judgeSendFailures({ missing, errorCount: 0, lastErrorAt: null })).toEqual({
      type: 'idle',
    });
  });

  it('오류보다 먼저 보낸 빠진 메시지 수가 오류 수와 같으면 그 메시지들이 실패다', () => {
    expect(
      judgeSendFailures({ missing, errorCount: 2, lastErrorAt: 3000 }),
    ).toEqual({ type: 'fail', tempIds: [TEMP_ID_BASE + 1, TEMP_ID_BASE + 2] });
  });

  it('빠진 메시지가 오류보다 많으면 저장이 느린 메시지가 있으니 기다린다', () => {
    expect(judgeSendFailures({ missing, errorCount: 1, lastErrorAt: 3000 })).toEqual({
      type: 'wait',
    });
  });

  it('빠진 메시지가 오류보다 적으면 표시하지 않고 판정을 멈춘다', () => {
    expect(judgeSendFailures({ missing, errorCount: 3, lastErrorAt: 3000 })).toEqual({
      type: 'give-up',
    });
    expect(judgeSendFailures({ missing: [], errorCount: 1, lastErrorAt: 3000 })).toEqual({
      type: 'give-up',
    });
  });
});

describe('isHistoryCovering', () => {
  it('최신 메시지가 없으면 덮지 않는다', () => {
    expect(
      isHistoryCovering({ hasNewest: false, hasOlder: false, oldestId: 1, baselineId: 100 }),
    ).toBe(false);
  });

  it('더 이전 페이지가 없으면 덮는다', () => {
    expect(
      isHistoryCovering({ hasNewest: true, hasOlder: false, oldestId: undefined, baselineId: 0 }),
    ).toBe(true);
  });

  it('더 이전 페이지가 있으면 가장 오래된 기록이 기준 ID 이하일 때만 덮는다', () => {
    expect(
      isHistoryCovering({ hasNewest: true, hasOlder: true, oldestId: 100, baselineId: 100 }),
    ).toBe(true);
    expect(
      isHistoryCovering({ hasNewest: true, hasOlder: true, oldestId: 101, baselineId: 100 }),
    ).toBe(false);
  });
});

describe('messageStore 임시 메시지 확정, 실패 표시', () => {
  const add = (n: number) =>
    useMessageStore.getState().addTempMessage(
      { ...server(TEMP_ID_BASE + n, `m${n}`) },
      { partnerId: PARTNER, sentAt: n, baselineId: 0 },
    );

  it('확정한 임시 메시지만 지우고 쓴 서버 ID를 기억한다', () => {
    add(1);
    add(2);

    useMessageStore.getState().confirmTemps([{ tempId: TEMP_ID_BASE + 1, messageId: 101 }]);

    const state = useMessageStore.getState();
    expect(state.realtimeMessages.map((m) => m.id)).toEqual([TEMP_ID_BASE + 2]);
    expect(Object.keys(state.tempMeta)).toEqual([String(TEMP_ID_BASE + 2)]);
    expect(state.claimedMessageIds).toEqual([101]);
  });

  it('실패 표시는 여러 개를 한 번에, 중복 없이 한다', () => {
    add(1);
    add(2);
    useMessageStore.getState().markTempFailed(TEMP_ID_BASE + 1);

    useMessageStore.getState().markTempsFailed([TEMP_ID_BASE + 1, TEMP_ID_BASE + 2]);

    expect(useMessageStore.getState().failedTempIds).toEqual([
      TEMP_ID_BASE + 1,
      TEMP_ID_BASE + 2,
    ]);
  });

  it('대화방을 옮기면 임시 메시지 정보와 오류 수를 모두 지운다', () => {
    add(1);
    useMessageStore.getState().confirmTemps([{ tempId: TEMP_ID_BASE + 1, messageId: 101 }]);
    add(2);
    useMessageStore.getState().recordSendError(10);

    useMessageStore.getState().clearRealtimeMessages();

    const state = useMessageStore.getState();
    expect(state.tempMeta).toEqual({});
    expect(state.claimedMessageIds).toEqual([]);
    expect(state.sendErrorCount).toBe(0);
    expect(state.lastSendErrorAt).toBeNull();
  });
});
