import axios from 'axios';
import { BASE_URL, REFRESH_TOKEN_URL } from '../constants/endpoint';
import { useAuthStore } from '../stores/authStore';

let refreshPromise: Promise<string> | null = null;

const requestRefresh = async () => {
  const { data } = await axios.post<{ accessToken: string }>(
    `${BASE_URL}${REFRESH_TOKEN_URL}`,
    {},
    { withCredentials: true },
  );
  useAuthStore.getState().setAccessToken(data.accessToken);
  return data.accessToken;
};

const requestRefreshWithLock = async (): Promise<string> => {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return await navigator.locks.request('auth-refresh', requestRefresh);
  }

  return await requestRefresh();
};

export const refreshAccessToken = () => {
  if (!refreshPromise) {
    refreshPromise = requestRefreshWithLock().finally(() => {
      refreshPromise = null;
    });
  }

  return refreshPromise;
};
