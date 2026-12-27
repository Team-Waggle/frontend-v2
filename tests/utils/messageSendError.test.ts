import { describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import {
  getSendErrorMessage,
  handleSendErrorFrame,
  parseSendError,
} from '../../src/utils/messageSendError';
import { TEMP_ID_BASE, useMessageStore } from '../../src/stores/messageStore';
import type { MessageResponse } from '../../src/types/api/message';

const errorBody = (code: string, message = '서버 메시지') =>
  JSON.stringify({ status: 400, code, message });

const tempMessage = (id: number): MessageResponse => ({
  id,
  sender: { id: 'me', username: 'me', profileImageUrl: null, position: '' },
  receiver: { id: 'partner', username: null, profileImageUrl: null, position: '' },
  content: '안녕',
  createdAt: new Date().toISOString(),
  readAt: null,
});

const seedPendingTemp = () =>
  useMessageStore.getState().appendRealtimeMessage(tempMessage(TEMP_ID_BASE + 1));

describe('parseSendError', () => {
  it('서버 오류 형식이면 그대로 돌려준다', () => {
    expect(parseSendError(errorBody('TOO_MANY_REQUESTS'))).toEqual({
      status: 400,
      code: 'TOO_MANY_REQUESTS',
      message: '서버 메시지',
    });
  });

  it('JSON이 아니거나 형식이 다르면 null', () => {
    expect(parseSendError('not json')).toBeNull();
    expect(parseSendError('null')).toBeNull();
    expect(parseSendError(JSON.stringify({ code: 1 }))).toBeNull();
  });
});

describe('getSendErrorMessage', () => {
  it('서버가 보내는 코드마다 정해 둔 한국어 문구를 쓴다', () => {
    expect(getSendErrorMessage({ status: 429, code: 'TOO_MANY_REQUESTS', message: 'x' })).toContain(
      '잠시 뒤',
    );
    expect(
      getSendErrorMessage({ status: 404, code: 'ENTITY_NOT_FOUND', message: 'Resource not found' }),
    ).toContain('탈퇴한 사용자');
    expect(
      getSendErrorMessage({ status: 400, code: 'INVALID_INPUT_VALUE', message: 'x' }),
    ).toContain('내용을 확인');
  });

  it('모르는 코드여도 서버의 영어 문구를 그대로 띄우지 않는다', () => {
    expect(
      getSendErrorMessage({ status: 500, code: 'INTERNAL_SERVER_ERROR', message: 'Internal error' }),
    ).toBe('메시지를 보내지 못했어요.');
  });
});

describe('recordSendError', () => {
  it('판정 대기 메시지가 있으면 센다', () => {
    seedPendingTemp();

    expect(useMessageStore.getState().recordSendError(1000)).toBe('counted');
    expect(useMessageStore.getState().recordSendError(2000)).toBe('counted');

    const { sendErrorCount, lastSendErrorAt } = useMessageStore.getState();
    expect(sendErrorCount).toBe(2);
    expect(lastSendErrorAt).toBe(2000);
  });

  it('판정 대기 메시지가 없으면 세지 않는다 (다른 탭, 전송이 아닌 요청)', () => {
    expect(useMessageStore.getState().recordSendError(1000)).toBe('ignored');
    expect(useMessageStore.getState().sendErrorCount).toBe(0);
  });

  it('이미 실패로 표시한 메시지만 있으면 세지 않는다', () => {
    seedPendingTemp();
    useMessageStore.getState().markTempFailed(TEMP_ID_BASE + 1);

    expect(useMessageStore.getState().recordSendError(1000)).toBe('ignored');
  });

  it('판정 대기 메시지를 버리고 대화방을 옮기면 잠시 동안 세지 않는다', () => {
    vi.spyOn(Date, 'now').mockReturnValue(10_000);
    seedPendingTemp();
    useMessageStore.getState().clearRealtimeMessages();
    seedPendingTemp();

    expect(useMessageStore.getState().recordSendError(12_000)).toBe('quarantined');
    expect(useMessageStore.getState().recordSendError(13_000)).toBe('counted');
  });

  it('판정 대기 메시지 없이 대화방을 옮기면 격리하지 않는다', () => {
    vi.spyOn(Date, 'now').mockReturnValue(10_000);
    useMessageStore.getState().clearRealtimeMessages();
    seedPendingTemp();

    expect(useMessageStore.getState().recordSendError(10_500)).toBe('counted');
  });
});

describe('handleSendErrorFrame', () => {
  it('센 오류와 격리된 오류는 코드별 토스트를 띄운다', () => {
    const toastError = vi.spyOn(toast, 'error');
    seedPendingTemp();

    handleSendErrorFrame(errorBody('TOO_MANY_REQUESTS'));

    expect(toastError).toHaveBeenCalledWith(expect.stringContaining('잠시 뒤'), {
      id: 'message-send-error-TOO_MANY_REQUESTS',
    });
    expect(useMessageStore.getState().sendErrorCount).toBe(1);
  });

  it('무시한 오류와 형식이 다른 프레임은 토스트를 띄우지 않는다', () => {
    const toastError = vi.spyOn(toast, 'error');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});

    handleSendErrorFrame(errorBody('TOO_MANY_REQUESTS'));
    seedPendingTemp();
    handleSendErrorFrame('not json');

    expect(toastError).not.toHaveBeenCalled();
    expect(useMessageStore.getState().sendErrorCount).toBe(0);
  });
});
