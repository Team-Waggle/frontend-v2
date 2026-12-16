/**
 * 공통 무한 스크롤 훅을 가짜 IntersectionObserver로 확인한다.
 * 실제 observer처럼 관찰을 시작하면 현재 보이는지를 콜백으로 한 번 알려 준다.
 */
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useInfiniteScroll } from '../../src/hooks/useInfiniteScroll';

const observers: FakeObserver[] = [];
// sentinel이 지금 화면에 보이는지
let visible = false;

class FakeObserver {
  callback: IntersectionObserverCallback;
  options?: IntersectionObserverInit;
  targets = new Set<Element>();
  disconnected = false;

  constructor(
    callback: IntersectionObserverCallback,
    options?: IntersectionObserverInit,
  ) {
    this.callback = callback;
    this.options = options;
    observers.push(this);
  }
  observe(target: Element) {
    this.targets.add(target);
    // 실제 observer도 관찰을 시작하면 비동기로 현재 상태를 한 번 알려 준다
    queueMicrotask(() => {
      if (this.targets.has(target)) this.notify();
    });
  }
  unobserve(target: Element) {
    this.targets.delete(target);
  }
  disconnect() {
    this.disconnected = true;
    this.targets.clear();
  }
  notify() {
    const entries = [...this.targets].map(
      (target) =>
        ({ target, isIntersecting: visible }) as IntersectionObserverEntry,
    );
    if (entries.length > 0)
      this.callback(entries, this as unknown as IntersectionObserver);
  }
}

type State = {
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
};

let root: Root;
let fetchNextPage: ReturnType<typeof vi.fn<() => void>>;
let container: HTMLDivElement;
let current: State;

// 컴포넌트는 한 번만 정의해야 다시 그릴 때 새로 마운트되지 않는다
const Probe = () => {
  const { sentinelRef, rootRef } = useInfiniteScroll({
    ...current,
    fetchNextPage,
  });
  return createElement(
    'div',
    { ref: rootRef },
    createElement('div', { ref: sentinelRef }),
  );
};

const render = async (state: State) => {
  current = state;
  await act(async () => {
    root.render(createElement(Probe));
  });
};

const idle: State = {
  hasNextPage: true,
  isFetchingNextPage: false,
  isFetchNextPageError: false,
};
const live = () => observers.filter((o) => !o.disconnected);

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  observers.length = 0;
  visible = false;
  fetchNextPage = vi.fn();
  vi.stubGlobal('IntersectionObserver', FakeObserver);
  container = document.createElement('div');
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

describe('useInfiniteScroll', () => {
  it('sentinel이 보이면 다음 페이지를 한 번만 부른다', async () => {
    visible = true;
    await render(idle);
    // 다시 그려지기 전에 콜백이 또 와도 중복 요청하지 않는다
    act(() => live()[0].notify());

    expect(fetchNextPage).toHaveBeenCalledTimes(1);
  });

  it('스크롤 컨테이너를 root로 쓴다', async () => {
    await render(idle);

    expect(live()).toHaveLength(1);
    expect(live()[0].options?.root).toBe(container.firstElementChild);
  });

  it('불러온 페이지가 화면을 못 채워 sentinel이 계속 보이면 이어서 부른다', async () => {
    visible = true;
    await render(idle);
    await render({ ...idle, isFetchingNextPage: true });
    await render(idle);

    expect(fetchNextPage).toHaveBeenCalledTimes(2);
  });

  it('상태가 바뀌어도 observer를 새로 만들지 않는다', async () => {
    await render(idle);
    await render({ ...idle, isFetchingNextPage: true });
    await render(idle);

    expect(observers).toHaveLength(1);
  });

  it('보이지 않으면 부르지 않고, 스크롤해서 보이면 부른다', async () => {
    await render(idle);
    expect(fetchNextPage).not.toHaveBeenCalled();

    visible = true;
    act(() => live()[0].notify());
    expect(fetchNextPage).toHaveBeenCalledTimes(1);
  });

  it('다음 페이지 요청이 실패하면 sentinel이 계속 보여도 이어서 부르지 않는다', async () => {
    visible = true;
    await render(idle);
    await render({ ...idle, isFetchingNextPage: true });
    await render({ ...idle, isFetchNextPageError: true });

    expect(fetchNextPage).toHaveBeenCalledTimes(1);
  });

  it('실패한 뒤 사용자가 목록 끝을 다시 스크롤해 보이게 하면 다시 부른다', async () => {
    visible = true;
    await render(idle);
    await render({ ...idle, isFetchingNextPage: true });
    await render({ ...idle, isFetchNextPageError: true });

    visible = false;
    act(() => live()[0].notify());
    visible = true;
    act(() => live()[0].notify());

    expect(fetchNextPage).toHaveBeenCalledTimes(2);
  });

  it('다음 페이지가 없으면 부르지 않는다', async () => {
    visible = true;
    await render({ ...idle, hasNextPage: false });

    expect(fetchNextPage).not.toHaveBeenCalled();
  });
});
