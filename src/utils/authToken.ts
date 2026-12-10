import { refreshAccessToken } from '../api/refreshAccessToken';
import { useAuthStore } from '../stores/authStore';
import { signOut } from './signOut';

const TOKEN_EXPIRY_SKEW_MS = 1000;

export const isAccessTokenExpired = (accessToken: string) => {
  try {
    const [, payload] = accessToken.split('.');
    if (!payload) return true;

    const normalizedPayload = payload
      .replace(/-/g, '+')
      .replace(/_/g, '/')
      .padEnd(Math.ceil(payload.length / 4) * 4, '=');
    const decodedPayload = JSON.parse(atob(normalizedPayload)) as {
      exp?: number;
    };

    if (!decodedPayload.exp) return true;

    return decodedPayload.exp * 1000 <= Date.now() + TOKEN_EXPIRY_SKEW_MS;
  } catch {
    return true;
  }
};

export const ensureFreshAccessToken = async () => {
  const { accessToken } = useAuthStore.getState();

  if (accessToken && !isAccessTokenExpired(accessToken)) {
    return true;
  }

  try {
    await refreshAccessToken();
    return true;
  } catch {
    signOut();
    return false;
  }
};
