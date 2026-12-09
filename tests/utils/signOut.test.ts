import { describe, expect, it } from 'vitest';
import { signOut } from '../../src/utils/signOut';
import {
  EMPTY_USER_DATA,
  readUserData,
  seedSignedInUser,
} from '../helpers/privateData';

describe('signOut', () => {
  it('토큰, 메모리 캐시, 저장된 캐시, 메시지 스토어, 온보딩 상태를 모두 지운다', () => {
    seedSignedInUser();

    signOut();

    expect(readUserData()).toEqual(EMPTY_USER_DATA);
  });

  it('사용자 데이터가 아닌 저장소 항목은 남겨 둔다', () => {
    seedSignedInUser();
    localStorage.setItem('TanstackQueryDevtools.open', 'false');
    sessionStorage.setItem('cache_recovery_at', '123');

    signOut();

    expect(localStorage.getItem('TanstackQueryDevtools.open')).toBe('false');
    expect(sessionStorage.getItem('cache_recovery_at')).toBe('123');
  });

  it('로그인하지 않은 상태에서 불러도 오류 없이 끝난다', () => {
    expect(() => signOut()).not.toThrow();
    expect(readUserData()).toEqual(EMPTY_USER_DATA);
  });
});
