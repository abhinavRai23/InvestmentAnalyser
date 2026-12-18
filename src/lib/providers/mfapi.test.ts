import { describe, it, expect, vi, afterEach } from 'vitest';
import { scoreMfapiCandidate, fetchMfapiNav } from './mfapi';

describe('MFAPI provider', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('prefers exact fund match over unrelated modifier variants like World Gold Fund', () => {
    const query = 'Kotak Gold Fund Direct Growth';
    const worldScore = scoreMfapiCandidate('Kotak World Gold Fund- Direct Plan- Growth Option', query);
    const exactScore = scoreMfapiCandidate('Kotak Gold Fund - Direct Plan - Growth', query);

    expect(exactScore).toBeGreaterThan(worldScore);
  });

  it('computes 1-day change and changePct from latest and previous NAV entries', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
      const u = String(url);
      if (u.includes('/mf/search')) {
        return new Response(
          JSON.stringify([
            { schemeCode: 133816, schemeName: 'Kotak World Gold Fund- Direct Plan- Growth Option' },
            { schemeCode: 119781, schemeName: 'Kotak Gold Fund - Direct Plan - Growth' },
          ]),
          { status: 200 }
        );
      }
      if (u.includes('/mf/119781')) {
        return new Response(
          JSON.stringify({
            data: [
              { date: '03-12-2026', nav: '50.6111' },
              { date: '02-12-2026', nav: '50.7888' },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response('Not Found', { status: 404 });
    });

    const res = await fetchMfapiNav('Kotak Gold Fund Direct Growth');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res).not.toBeNull();
    expect(res?.price).toBeCloseTo(50.6111, 4);
    expect(res?.change).toBeCloseTo(-0.1777, 4);
    expect(res?.changePct).toBeCloseTo(-0.35, 2);
  });
});
