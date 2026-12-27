import type { MessageResponse } from '../types/api/message';

export interface TempMeta {
  partnerId: string;
  // 웹 시계. 오류가 온 시각(웹 시계)과만 비교한다
  sentAt: number;
  // 보낼 때 화면에 있던 가장 큰 서버 메시지 ID. 이보다 큰 ID만 이 메시지의 저장본일 수 있다
  baselineId: number;
}

export interface PendingTemp {
  id: number;
  senderId: string;
  content: string;
  meta: TempMeta;
}

export interface ReconcileResult {
  confirmed: { tempId: number; messageId: number }[];
  missing: PendingTemp[];
}

/**
 * 서버 기록 메시지 하나로 임시 메시지 하나만 확정한다.
 * 같은 내용이 여러 개면 늦게 보낸 것부터 큰 ID와 짝짓는다. 오래된 것부터 짝지으면 앞 메시지가 실패하고
 * 뒤 메시지가 저장됐을 때 저장된 쪽이 빠진 것으로 남는다.
 * 서버 S4(`clientMessageId`)가 생기면 이 함수와 `judgeSendFailures`를 ID 비교로 바꾼다.
 */
export const reconcileTemps = (
  temps: PendingTemp[],
  serverMessages: MessageResponse[],
  claimedIds: ReadonlySet<number>,
): ReconcileResult => {
  const used = new Set(claimedIds);
  const candidates = [...serverMessages].sort((a, b) => b.id - a.id);
  const ordered = [...temps].sort((a, b) => b.meta.sentAt - a.meta.sentAt || b.id - a.id);

  const confirmed: ReconcileResult['confirmed'] = [];
  const missing: PendingTemp[] = [];
  ordered.forEach((temp) => {
    const match = candidates.find(
      (m) =>
        !used.has(m.id) &&
        m.id > temp.meta.baselineId &&
        String(m.sender.id) === temp.senderId &&
        String(m.receiver.id) === temp.meta.partnerId &&
        m.content === temp.content,
    );
    if (match) {
      used.add(match.id);
      confirmed.push({ tempId: temp.id, messageId: match.id });
    } else {
      missing.push(temp);
    }
  });
  // 보낸 순서로 돌려준다
  return { confirmed: confirmed.reverse(), missing: missing.reverse() };
};

export type SendFailureVerdict =
  | { type: 'idle' }
  | { type: 'fail'; tempIds: number[] }
  // 저장이 느린 메시지가 있다. 다시 받아 본다
  | { type: 'wait' }
  // 다른 탭의 오류 등으로 오류 수가 부풀었다. 빠진 수는 줄기만 하므로 다시 받아도 판정할 수 없다
  | { type: 'give-up' };

/**
 * 오류보다 먼저 보냈는데 기록에 없는 메시지 수(U)가 오류 수(K)와 같을 때만 실패로 판정한다.
 * 저장이 느린 메시지가 잠깐이라도 "전송 실패"로 보이지 않게 하기 위해서다.
 */
export const judgeSendFailures = ({
  missing,
  errorCount,
  lastErrorAt,
}: {
  missing: PendingTemp[];
  errorCount: number;
  lastErrorAt: number | null;
}): SendFailureVerdict => {
  if (errorCount === 0 || lastErrorAt === null) return { type: 'idle' };
  const candidates = missing.filter((t) => t.meta.sentAt <= lastErrorAt);
  if (candidates.length === errorCount) {
    return { type: 'fail', tempIds: candidates.map((t) => t.id) };
  }
  if (candidates.length > errorCount) return { type: 'wait' };
  return { type: 'give-up' };
};

// 기록에 최신 메시지가 있고, 이전 페이지가 남았다면 가장 오래된 기록이 기준 ID 이하여야 판정할 수 있다
export const isHistoryCovering = ({
  hasNewest,
  hasOlder,
  oldestId,
  baselineId,
}: {
  hasNewest: boolean;
  hasOlder: boolean;
  oldestId: number | undefined;
  baselineId: number;
}) => {
  if (!hasNewest) return false;
  if (!hasOlder) return true;
  return oldestId !== undefined && oldestId <= baselineId;
};
