// 市場の様子を受け取る（net/api.ts の viewMarket）: 会社の状態が変わっていなければサーバーは省くので、前に受け取ったものを使う
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Api } from '../src/net/api';

type V = { n: number; mine: { state: { money: number }; stateTag?: string } | null };

afterEach(() => vi.unstubAllGlobals());

/** 偽物のサーバー: 今の状態と目印。have が同じなら状態を省く */
function server(cur: { state: { money: number }; tag?: string; n: number; mine?: boolean }) {
  const urls: string[] = [];
  vi.stubGlobal('fetch', (url: string) => {
    urls.push(url);
    const same = cur.tag !== undefined && new URL(url).searchParams.get('have') === cur.tag;
    const mine = cur.mine === false ? null : { ...(cur.tag ? { stateTag: cur.tag } : {}), ...(same ? {} : { state: cur.state }) };
    return Promise.resolve(new Response(JSON.stringify({ n: cur.n, mine })));
  });
  return urls;
}

describe('市場の様子の受け取り', () => {
  it('前のものを渡すと目印を送り、状態が省かれたら前の状態を使う。変わればそのまま受け取る', async () => {
    const cur = { state: { money: 100 }, tag: 'a'.repeat(16) as string | undefined, n: 1, mine: true };
    const urls = server(cur);
    const api = new Api('https://s');
    const v1 = await api.viewMarket<V>('t', 'mk 1');
    expect(urls[0]).toBe('https://s/api/v1/market/mk%201');
    cur.n = 2;
    const v2 = await api.viewMarket<V>('t', 'mk 1', v1);
    expect(urls[1]).toBe(`https://s/api/v1/market/mk%201?have=${'a'.repeat(16)}`);
    expect([v2.n, v2.mine!.state]).toEqual([2, { money: 100 }]);
    // 続けて省かれても、同じ状態を使い続ける
    expect((await api.viewMarket<V>('t', 'mk 1', v2)).mine!.state).toEqual({ money: 100 });
    Object.assign(cur, { state: { money: 200 }, tag: 'b'.repeat(16) });
    expect((await api.viewMarket<V>('t', 'mk 1', v2)).mine!.state).toEqual({ money: 200 });
  });

  it('前のものがない・目印がない（前の版のサーバー）・会社がないときは、目印を送らない', async () => {
    const cur = { state: { money: 1 }, tag: undefined as string | undefined, n: 1, mine: true };
    const urls = server(cur);
    const api = new Api('https://s');
    const v = await api.viewMarket<V>('t', 'm', null);
    await api.viewMarket<V>('t', 'm', v);
    cur.mine = false;
    const none = await api.viewMarket<V>('t', 'm', v);
    expect(none.mine).toBeNull();
    await api.viewMarket<V>('t', 'm', none);
    expect(urls.every((u) => !u.includes('have='))).toBe(true);
  });
});
