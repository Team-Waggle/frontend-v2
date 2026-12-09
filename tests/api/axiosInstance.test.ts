import axios, {
  AxiosError,
  type AxiosAdapter,
  type InternalAxiosRequestConfig,
} from 'axios';
import { describe, expect, it, vi } from 'vitest';
import axiosInstance from '../../src/api/axiosInstance';
import { useAuthStore } from '../../src/stores/authStore';
import {
  EMPTY_USER_DATA,
  SECRET,
  createAccessToken,
  readUserData,
  seedSignedInUser,
} from '../helpers/privateData';

// 첫 요청은 401, 재시도한 요청은 200으로 응답하는 가짜 서버
const createAdapter = () => {
  let calls = 0;
  const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
    calls += 1;
    if (calls === 1) {
      const response = {
        status: 401,
        statusText: 'Unauthorized',
        data: {},
        headers: {},
        config,
      };
      throw new AxiosError(
        'Unauthorized',
        'ERR_BAD_REQUEST',
        config,
        null,
        response,
      );
    }
    return {
      status: 200,
      statusText: 'OK',
      data: { ok: true },
      headers: {},
      config,
    };
  };
  return adapter;
};

// API 요청이 401을 받아 토큰을 갱신하는 경로
describe('axiosInstance 응답 인터셉터', () => {
  it('토큰 갱신에 실패하면 사용자 데이터를 모두 지운다', async () => {
    seedSignedInUser();
    vi.spyOn(axios, 'post').mockRejectedValue(new Error('refresh failed'));

    await expect(
      axiosInstance.get('/users/me', { adapter: createAdapter() }),
    ).rejects.toThrow();

    expect(readUserData()).toEqual(EMPTY_USER_DATA);
  });

  it('토큰 갱신에 성공하면 요청을 다시 보내고 데이터는 그대로 둔다', async () => {
    seedSignedInUser();
    const newToken = createAccessToken();
    vi.spyOn(axios, 'post').mockResolvedValue({
      data: { accessToken: newToken },
    });

    const response = await axiosInstance.get('/users/me', {
      adapter: createAdapter(),
    });

    expect(response.data).toEqual({ ok: true });
    expect(useAuthStore.getState().accessToken).toBe(newToken);
    expect(JSON.stringify(readUserData().conversations)).toContain(SECRET);
  });
});
