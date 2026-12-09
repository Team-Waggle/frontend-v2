import axios from 'axios';
import { describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../../src/stores/authStore';
import { ensureFreshAccessToken } from '../../src/utils/authToken';
import {
  EMPTY_USER_DATA,
  SECRET,
  createAccessToken,
  readUserData,
  seedSignedInUser,
} from '../helpers/privateData';

// 앱을 시작할 때(새로고침 포함) 토큰을 확인하는 경로
describe('ensureFreshAccessToken', () => {
  it('토큰 갱신에 실패하면(세션 만료) 사용자 데이터를 모두 지우고 false를 돌려준다', async () => {
    seedSignedInUser();
    useAuthStore.getState().setAccessToken(createAccessToken(-60)); // 만료된 토큰
    vi.spyOn(axios, 'post').mockRejectedValue(new Error('401'));

    const result = await ensureFreshAccessToken();

    expect(result).toBe(false);
    expect(readUserData()).toEqual(EMPTY_USER_DATA);
  });

  it('토큰 갱신에 성공하면 새 토큰을 저장하고 데이터는 그대로 둔다', async () => {
    seedSignedInUser();
    useAuthStore.getState().setAccessToken(createAccessToken(-60));
    const newToken = createAccessToken();
    vi.spyOn(axios, 'post').mockResolvedValue({
      data: { accessToken: newToken },
    });

    const result = await ensureFreshAccessToken();

    expect(result).toBe(true);
    expect(useAuthStore.getState().accessToken).toBe(newToken);
    expect(JSON.stringify(readUserData().conversations)).toContain(SECRET);
  });

  it('토큰이 아직 유효하면 갱신 요청을 보내지 않는다', async () => {
    seedSignedInUser();
    const post = vi.spyOn(axios, 'post');

    const result = await ensureFreshAccessToken();

    expect(result).toBe(true);
    expect(post).not.toHaveBeenCalled();
  });
});
