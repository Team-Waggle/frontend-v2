import axios, {
  AxiosHeaders,
  AxiosError,
  type AxiosResponse,
  type AxiosAdapter,
  type InternalAxiosRequestConfig,
} from 'axios';
import { describe, expect, it, vi } from 'vitest';
import axiosInstance from '../../src/api/axiosInstance';
import { refreshAccessToken } from '../../src/api/refreshAccessToken';
import { ensureFreshAccessToken } from '../../src/utils/authToken';
import { requireAuthLoader } from '../../src/loaders/routeLoaders';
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

  it('401 재시도, 앱 초기화, 로더가 동시에 요청해도 refresh는 한 번만 수행한다', async () => {
    seedSignedInUser();
    useAuthStore.getState().setAccessToken(createAccessToken(-60));

    const newToken = createAccessToken();
    let startRefresh!: () => void;
    const refreshStarted = new Promise<void>((resolve) => {
      startRefresh = resolve;
    });
    let resolveRefresh!: (
      response: AxiosResponse<{ accessToken: string }>,
    ) => void;
    const refreshResponse = new Promise<AxiosResponse<{ accessToken: string }>>(
      (resolve) => {
        resolveRefresh = resolve;
      },
    );
    const post = vi.spyOn(axios, 'post').mockImplementation(() => {
      startRefresh();
      return refreshResponse;
    });

    const request = axiosInstance.get('/users/me', {
      adapter: createAdapter(),
    });
    await refreshStarted;

    const ensureFresh = ensureFreshAccessToken();
    const requireAuth = requireAuthLoader();

    expect(post).toHaveBeenCalledTimes(1);

    resolveRefresh({
      data: { accessToken: newToken },
      status: 200,
      statusText: 'OK',
      headers: {},
      config: { headers: new AxiosHeaders() },
    });

    const [response, isFresh, authResult] = await Promise.all([
      request,
      ensureFresh,
      requireAuth,
    ]);

    expect(response.data).toEqual({ ok: true });
    expect(isFresh).toBe(true);
    expect(authResult).toBeNull();
    expect(post).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().accessToken).toBe(newToken);
  });

  it('Web Locks를 지원하면 auth-refresh 잠금 안에서 refresh를 수행한다', async () => {
    const locksDescriptor = Object.getOwnPropertyDescriptor(navigator, 'locks');
    const requestLock = vi.fn(
      (_name: string, callback: (lock: Lock) => Promise<string>) =>
        callback({} as Lock),
    );
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: { request: requestLock },
    });

    try {
      const newToken = createAccessToken();
      vi.spyOn(axios, 'post').mockResolvedValue({
        data: { accessToken: newToken },
      });

      await expect(refreshAccessToken()).resolves.toBe(newToken);

      expect(requestLock).toHaveBeenCalledOnce();
      expect(requestLock).toHaveBeenCalledWith(
        'auth-refresh',
        expect.any(Function),
      );
    } finally {
      if (locksDescriptor) {
        Object.defineProperty(navigator, 'locks', locksDescriptor);
      } else {
        Reflect.deleteProperty(navigator, 'locks');
      }
    }
  });
});
