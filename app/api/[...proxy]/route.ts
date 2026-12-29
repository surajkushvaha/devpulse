// The one server-side proxy, for upstreams that send no CORS headers.
// Every route builds its upstream URL from an allowlist or a scrubbed value,
// so this is never an open proxy.
//
// Routes: /api/reddit?sub=   /api/games?platform=   /api/papers?cat=&start=&limit=
//         /api/bsky?q=   /api/news?feed=   /api/img?u= (gamerpower art only)

import { NEWS_FEEDS } from '../../../lib/feeds';

export const dynamic = 'force-dynamic';

const UA = 'devpulse-dashboard/3.0';

const clamp = (v: string | null, fallback: number): number => {
  const n = parseInt(v ?? '', 10);
  return Number.isFinite(n) && n > 0 && n <= 100 ? n : fallback;
};

const clampStart = (v: string | null): number => {
  const n = parseInt(v ?? '', 10);
  return Number.isFinite(n) && n >= 0 && n <= 2000 ? n : 0;
};

type Route = (q: URLSearchParams) => { urls: string[]; type: string; binary?: boolean } | null;

const XML = 'application/xml; charset=utf-8';
const JSON_T = 'application/json; charset=utf-8';

const ROUTES: Record<string, Route> = {
  reddit: (q) => {
    // Multi-sub listings join names with '+'.
    const sub = (q.get('sub') || 'programming').replace(/[^a-z0-9_+]/gi, '').slice(0, 120) || 'programming';
    const limit = clamp(q.get('limit'), 50);
    return {
      urls: [
        `https://www.reddit.com/r/${sub}/.rss?limit=${limit}`,
        `https://old.reddit.com/r/${sub}/.rss?limit=${limit}`
      ],
      type: XML
    };
  },
  games: (q) => ({
    urls: [
      'https://www.gamerpower.com/api/filter?platform=' +
        (q.get('platform') || 'epic-games-store+steam').replace(/[^a-z0-9.+-]/gi, '') +
        '&type=game&sort-by=date'
    ],
    type: JSON_T
  }),
  papers: (q) => {
    // Comma list of arXiv categories ('cs.AI', 'quant-ph', 'q-bio.NC'), OR'd together.
    const cats = (q.get('cat') || 'cs.AI')
      .split(',')
      .map((c) => c.replace(/[^a-z0-9.-]/gi, ''))
      .filter(Boolean)
      .slice(0, 8);
    const query = (cats.length ? cats : ['cs.AI']).map((c) => 'cat:' + c).join('+OR+');
    return {
      urls: [
        'https://export.arxiv.org/api/query?search_query=' +
          query +
          '&sortBy=submittedDate&sortOrder=descending&start=' +
          clampStart(q.get('start')) +
          '&max_results=' +
          clamp(q.get('limit'), 24)
      ],
      type: 'application/atom+xml; charset=utf-8'
    };
  },
  bsky: (q) => {
    // public.api.bsky.app refuses searchPosts; api.bsky.app serves it, but
    // only the first page to anonymous callers, hence limit=100 and no cursor.
    const term = (q.get('q') || 'technology').slice(0, 80);
    return {
      urls: ['https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=' + encodeURIComponent(term) + '&sort=top&lang=en&limit=100'],
      type: JSON_T
    };
  },
  img: (q) => {
    // Image fallback for game art only: https URLs on gamerpower.com.
    try {
      const u = new URL(q.get('u') || '');
      if (u.origin !== 'https://www.gamerpower.com' || !/^\/offers\//.test(u.pathname)) return null;
      return { urls: [u.origin + u.pathname], type: 'image', binary: true };
    } catch {
      return null;
    }
  },
  news: (q) => {
    const id = q.get('feed') || '';
    const feed = Object.hasOwn(NEWS_FEEDS, id) ? NEWS_FEEDS[id] : null;
    return feed ? { urls: [feed.url], type: XML } : null;
  }
};

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

// Reads the body, or returns null as soon as it passes the limit.
async function readCapped(res: Response, limit: number): Promise<Blob | null> {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  const reader = res.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new Blob(chunks);
}

export async function GET(req: Request, { params }: { params: Promise<{ proxy: string[] }> }) {
  const { proxy } = await params;
  const key = proxy.join('/');
  // Own keys only: '/api/constructor' must not reach Object.prototype.
  const target = Object.hasOwn(ROUTES, key) ? ROUTES[key](new URL(req.url).searchParams) : null;

  if (!target) {
    return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }

  let lastErr = 'no upstream';
  for (const url of target.urls) {
    try {
      const upstream = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: '*/*' },
        cache: 'no-store',
        // An image must come from the allowlisted host itself, not a redirect.
        redirect: target.binary ? 'error' : 'follow',
        signal: AbortSignal.timeout(12000)
      });
      if (!upstream.ok) {
        lastErr = 'Upstream returned HTTP ' + upstream.status;
        continue;
      }
      if (target.binary) {
        const ct = upstream.headers.get('content-type') || '';
        // Bitmaps only: an SVG served from our origin could run scripts.
        if (!/^image\/(jpeg|png|webp|gif|avif)\b/.test(ct)) {
          lastErr = 'Upstream did not return an image';
          continue;
        }
        const image = await readCapped(upstream, MAX_IMAGE_BYTES);
        if (!image) {
          lastErr = 'Upstream image is too large';
          continue;
        }
        return new Response(image, {
          status: 200,
          headers: { 'Content-Type': ct, 'Cache-Control': 's-maxage=86400, stale-while-revalidate=604800' }
        });
      }
      const body = await upstream.text();
      return new Response(body, {
        status: 200,
        headers: {
          'Content-Type': target.type,
          'Cache-Control': 's-maxage=300, stale-while-revalidate=600'
        }
      });
    } catch (err) {
      lastErr = (err as Error).message;
    }
  }
  return new Response(JSON.stringify({ error: lastErr }), {
    status: 502,
    headers: { 'Content-Type': JSON_T }
  });
}
