import { toast } from 'sonner';
import { useMessageStore } from '../stores/messageStore';
import type { ApiErrorResponse } from '../types/api/error';

const isApiErrorResponse = (value: unknown): value is ApiErrorResponse => {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.code === 'string' && typeof v.message === 'string';
};

export const parseSendError = (body: string): ApiErrorResponse | null => {
  try {
    const parsed: unknown = JSON.parse(body);
    return isApiErrorResponse(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

// 서버 문구(`message`, `detail`)는 영어라 화면에 쓰지 않는다
// 추후 기획으로 문구 수정 예정
export const getSendErrorMessage = (error: ApiErrorResponse): string => {
  switch (error.code) {
    case 'TOO_MANY_REQUESTS':
      return '메시지를 너무 빠르게 보내고 있어요. 잠시 뒤 다시 보내 주세요.';
    // 수신자 탈퇴.
    case 'ENTITY_NOT_FOUND':
      return '메시지를 보낼 수 없는 상대예요. 탈퇴한 사용자일 수 있어요.';
    // 빈 내용, 2000자 초과, 자기 자신에게 전송
    case 'INVALID_INPUT_VALUE':
      return '메시지를 보낼 수 없어요. 내용을 확인해 주세요.';
    default:
      return '메시지를 보내지 못했어요.';
  }
};

export const handleSendErrorFrame = (body: string) => {
  const error = parseSendError(body);
  if (!error) {
    console.error('STOMP 오류 프레임 파싱 실패:', body);
    return;
  }
  // 판정 대기 메시지가 없으면 이 탭이 보낸 메시지의 오류가 아니다 (레이트 리밋 오류는 모든 탭에 온다)
  const result = useMessageStore.getState().recordSendError(Date.now());
  if (result === 'ignored') {
    console.warn('보낸 메시지가 없는데 전송 오류를 받음:', error.code);
    return;
  }
  toast.error(getSendErrorMessage(error), { id: `message-send-error-${error.code}` });
};
