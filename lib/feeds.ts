// Feed sources for the dashboard. Each source describes one tab (title,
// description, optional filter chips) and exposes:
//   start(ctx, filter) -> next()   — sets up a source and returns a pager
//   toCard(rawItem)                — maps one upstream item to the shared card
// `next()` returns the next array of items, or [] when the source is exhausted.
// These run in the browser (FeedView is a client component), so DOMParser and
// same-origin /api are both available.

export interface PillOption {
  label: string;
  value: string;
}

// A filter is a list of groups. One group renders as a single chip row; several
// render as a group row plus the selected group's chips (e.g. Research fields).
export interface FilterGroup {
  label: string;
  options: PillOption[];
}

export interface CardModel {
  href: string;
  title: string;
  img: string | null;
  // Tried in order when `img` fails to load, before the placeholder.
  imgFallbacks?: string[];
  // Shown on the generated placeholder when there's no image (or it fails).
  placeholder: { label: string; sub?: string; icon?: string | null; glyph?: string };
  excerpt?: string;
  badge?: string;
  meta: (string | false | null | undefined)[];
}

export type Pager = () => Promise<unknown[]> | unknown[];

export interface FeedCtx {
  setVia: (via: string) => void;
}

export interface Source {
  key: string;
  title: string;
  description: string;
  filters?: FilterGroup[];
  initial?: string;
  emptyMessage?: string;
  error: { href: string; label: string };
  start: (ctx: FeedCtx, filter: string | null) => Promise<Pager>;
  // Upstream payloads are heterogeneous JSON/XML shapes; each mapper knows its own.
  toCard: (raw: any) => CardModel; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export function timeAgo(unixSeconds: number): string {
  const diff = Math.floor(Date.now() / 1000) - unixSeconds;
  if (diff < 3600) return Math.max(1, Math.floor(diff / 60)) + 'm ago';
  if (diff < 86400) return Math.floor(diff / 3600) + 'h ago';
  return Math.floor(diff / 86400) + 'd ago';
}

const toUnix = (s: string | null | undefined): number => {
  const t = s ? Date.parse(s) : NaN;
  return Number.isFinite(t) ? Math.floor(t / 1000) : Math.floor(Date.now() / 1000);
};

function hostOf(url?: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

const favicon = (host: string | null) =>
  host ? 'https://www.google.com/s2/favicons?domain=' + host + '&sz=64' : null;

function stripHtml(html: string): string {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

// ── Generic RSS 2.0 / Atom parser (Reddit, tech news) ─────────────────────────

export interface FeedItem {
  title: string;
  href: string;
  time: number;
  img: string | null;
  excerpt: string;
  author: string;
  source: string;
}

function firstImg(html: string): string | null {
  const m = html.match(/<img[^>]+src=["']([^"']+)["']/i);
  return m ? m[1].replace(/&amp;/g, '&') : null;
}

export function parseFeed(xmlText: string, source: string): FeedItem[] {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  const nodes = Array.from(doc.querySelectorAll('item, entry'));
  return nodes.map((n) => {
    const kids = Array.from(n.children);
    const byName = (...names: string[]) => kids.find((k) => names.includes(k.localName));
    const text = (...names: string[]) => byName(...names)?.textContent?.trim() || '';

    const linkEl =
      kids.find((k) => k.localName === 'link' && (k.getAttribute('rel') || 'alternate') === 'alternate') ||
      byName('link');
    const href = linkEl?.getAttribute('href') || linkEl?.textContent?.trim() || '';

    const content = text('encoded', 'content', 'description', 'summary');

    let img: string | null = null;
    for (const k of kids) {
      const url = k.getAttribute('url');
      if (!url) continue;
      const type = k.getAttribute('type') || '';
      const medium = k.getAttribute('medium') || '';
      if (
        k.localName === 'thumbnail' ||
        (k.localName === 'content' && (medium === 'image' || type.startsWith('image') || /\.(jpe?g|png|webp|gif)/i.test(url))) ||
        (k.localName === 'enclosure' && type.startsWith('image'))
      ) {
        img = url;
        break;
      }
    }
    if (!img) {
      // media:group > media:content / media:thumbnail
      const nested = n.querySelector('thumbnail[url], group > content[url]');
      img = nested?.getAttribute('url') || null;
    }
    if (!img) img = firstImg(content);
    if (img && !/^https?:\/\//.test(img)) img = null;

    const authorEl = byName('author', 'creator');
    let author = (authorEl?.querySelector('name')?.textContent || authorEl?.textContent || '').trim();
    // RSS <author> is often 'email (Name)'.
    const paren = author.match(/^\S+@\S+\s*\((.+)\)$/);
    if (paren) author = paren[1];
    else if (/^\S+@\S+$/.test(author)) author = '';

    return {
      title: stripHtml(text('title')),
      href,
      time: toUnix(text('pubDate', 'published', 'updated', 'date')),
      img,
      excerpt: clip(stripHtml(content), 220),
      author,
      source
    };
  });
}

interface ArxivItem {
  title: string;
  href: string;
  time: number;
  authors: string[];
  primary: string;
  summary: string;
}

function parseArxiv(xmlText: string): ArxivItem[] {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  return Array.from(doc.querySelectorAll('entry')).map((entry) => {
    const title = (entry.querySelector('title')?.textContent || '').replace(/\s+/g, ' ').trim();
    const href = entry.querySelector('id')?.textContent || '';
    const time = toUnix(entry.querySelector('published')?.textContent);
    const authors = Array.from(entry.querySelectorAll('author > name')).map((n) => n.textContent || '');
    const primary = entry.querySelector('primary_category, category')?.getAttribute('term') || '';
    const summary = clip((entry.querySelector('summary')?.textContent || '').replace(/\s+/g, ' ').trim(), 260);
    return { title, href, time, authors, primary, summary };
  });
}

// ── Fetch helpers ─────────────────────────────────────────────────────────────

const RELAYS: ((u: string) => string)[] = [
  (u) => 'https://api.allorigins.win/raw?url=' + encodeURIComponent(u),
  (u) => 'https://corsproxy.io/?url=' + encodeURIComponent(u)
];

type Fetched = { data: any; via: string }; // eslint-disable-line @typescript-eslint/no-explicit-any

// Same-origin /api is the primary path (the Next route handler). If it isn't
// reachable, fall through to the public CORS relays. `cors` upstreams are tried
// straight from the browser first, which also dodges server-side bot blocking.
async function fetchProxied(
  apiPath: string,
  directUrl: string,
  as: 'json' | 'text' = 'json',
  cors = false
): Promise<Fetched> {
  let lastErr: unknown;
  if (cors) {
    try {
      const res = await fetch(directUrl, { signal: AbortSignal.timeout(10000) });
      if (res.ok) return { data: await res[as](), via: 'direct' };
    } catch (e) {
      lastErr = e;
    }
  }
  try {
    const res = await fetch('/api' + apiPath, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
    if (res.ok) return { data: await res[as](), via: 'server proxy' };
    lastErr = new Error('proxy HTTP ' + res.status);
  } catch (e) {
    lastErr = e;
  }
  for (const relay of RELAYS) {
    try {
      const res = await fetch(relay(directUrl), { signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return { data: await res[as](), via: 'public relay' };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('no source reachable');
}

// For CORS-enabled APIs: call directly, fall back to the server proxy.
async function fetchDirectFirst(directUrl: string, apiPath: string): Promise<Fetched> {
  try {
    const res = await fetch(directUrl, { signal: AbortSignal.timeout(10000) });
    if (res.ok) return { data: await res.json(), via: 'direct' };
  } catch {
    /* fall through */
  }
  const res = await fetch('/api' + apiPath, { cache: 'no-store' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return { data: await res.json(), via: 'server proxy' };
}

// Serves an already-fetched list 24 at a time.
function slicer<T>(list: T[], size = 24): Pager {
  let i = 0;
  return () => {
    const batch = list.slice(i, i + size);
    i += size;
    return batch;
  };
}

// ── Filter definitions ────────────────────────────────────────────────────────

const HN_LISTS: PillOption[] = [
  { label: 'Top', value: 'topstories' },
  { label: 'New', value: 'newstories' },
  { label: 'Best', value: 'beststories' },
  { label: 'Ask HN', value: 'askstories' },
  { label: 'Show HN', value: 'showstories' },
  { label: 'Jobs', value: 'jobstories' }
];

const REDDIT_SUBS: FilterGroup[] = [
  {
    label: 'Programming',
    options: [
      { label: 'All dev', value: 'programming+webdev+coding+softwareengineering' },
      { label: 'r/programming', value: 'programming' },
      { label: 'r/webdev', value: 'webdev' },
      { label: 'r/javascript', value: 'javascript' },
      { label: 'r/typescript', value: 'typescript' },
      { label: 'r/reactjs', value: 'reactjs' },
      { label: 'r/python', value: 'python' },
      { label: 'r/rust', value: 'rust' },
      { label: 'r/golang', value: 'golang' },
      { label: 'r/devops', value: 'devops' }
    ]
  },
  {
    label: 'Tech & Science',
    options: [
      { label: 'All tech', value: 'technology+gadgets+futurology' },
      { label: 'r/technology', value: 'technology' },
      { label: 'r/MachineLearning', value: 'MachineLearning' },
      { label: 'r/LocalLLaMA', value: 'LocalLLaMA' },
      { label: 'r/netsec', value: 'netsec' },
      { label: 'r/hardware', value: 'hardware' },
      { label: 'r/science', value: 'science' },
      { label: 'r/space', value: 'space' }
    ]
  }
];

const GH_LANGS: PillOption[] = [
  { label: 'All', value: '' },
  { label: 'TypeScript', value: 'typescript' },
  { label: 'JavaScript', value: 'javascript' },
  { label: 'Python', value: 'python' },
  { label: 'Rust', value: 'rust' },
  { label: 'Go', value: 'go' },
  { label: 'Java', value: 'java' },
  { label: 'C++', value: 'c++' },
  { label: 'Swift', value: 'swift' },
  { label: 'Kotlin', value: 'kotlin' }
];

// Tech news categories: each merges a few publisher RSS feeds. The ids are an
// allowlist mirrored in app/api/[...proxy]/route.ts (NEWS_FEEDS).
export const NEWS_FEEDS: Record<string, { name: string; url: string; cors?: boolean }> = {
  verge: { name: 'The Verge', url: 'https://www.theverge.com/rss/index.xml' },
  'verge-ai': { name: 'The Verge', url: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml' },
  ars: { name: 'Ars Technica', url: 'https://feeds.arstechnica.com/arstechnica/index' },
  'ars-science': { name: 'Ars Technica', url: 'https://feeds.arstechnica.com/arstechnica/science' },
  'ars-gadgets': { name: 'Ars Technica', url: 'https://feeds.arstechnica.com/arstechnica/gadgets' },
  techcrunch: { name: 'TechCrunch', url: 'https://techcrunch.com/feed/' },
  'techcrunch-ai': { name: 'TechCrunch', url: 'https://techcrunch.com/category/artificial-intelligence/feed/' },
  'techcrunch-startups': { name: 'TechCrunch', url: 'https://techcrunch.com/category/startups/feed/' },
  wired: { name: 'WIRED', url: 'https://www.wired.com/feed/rss', cors: true },
  'wired-ai': { name: 'WIRED', url: 'https://www.wired.com/feed/tag/ai/latest/rss', cors: true },
  'wired-science': { name: 'WIRED', url: 'https://www.wired.com/feed/category/science/latest/rss', cors: true },
  'wired-security': { name: 'WIRED', url: 'https://www.wired.com/feed/category/security/latest/rss', cors: true },
  'wired-gear': { name: 'WIRED', url: 'https://www.wired.com/feed/category/gear/latest/rss', cors: true },
  krebs: { name: 'Krebs on Security', url: 'https://krebsonsecurity.com/feed/' },
  engadget: { name: 'Engadget', url: 'https://www.engadget.com/rss.xml' },
  mittr: { name: 'MIT Tech Review', url: 'https://www.technologyreview.com/feed/' },
  ieee: { name: 'IEEE Spectrum', url: 'https://spectrum.ieee.org/feeds/feed.rss' },
  quanta: { name: 'Quanta', url: 'https://www.quantamagazine.org/feed/', cors: true },
  devto: { name: 'DEV', url: 'https://dev.to/feed', cors: true }
};

const NEWS_CATS: PillOption[] = [
  { label: 'Top stories', value: 'verge,ars,techcrunch,wired,engadget' },
  { label: 'AI', value: 'verge-ai,techcrunch-ai,wired-ai,mittr' },
  { label: 'Security', value: 'wired-security,krebs' },
  { label: 'Gadgets', value: 'ars-gadgets,wired-gear,engadget' },
  { label: 'Science', value: 'ars-science,wired-science,quanta' },
  { label: 'Startups', value: 'techcrunch-startups' },
  { label: 'Engineering', value: 'ieee,devto' }
];

const SOCIAL_TOPICS: PillOption[] = [
  { label: 'Technology', value: 'technology' },
  { label: 'AI', value: '#ai' },
  { label: 'LLMs', value: 'LLM' },
  { label: 'Programming', value: 'programming' },
  { label: 'Web Dev', value: '#webdev' },
  { label: 'Open Source', value: '"open source"' },
  { label: 'Security', value: 'cybersecurity' },
  { label: 'Rust', value: '#rustlang' },
  { label: 'Hardware', value: 'semiconductor' },
  { label: 'Space', value: '#space' },
  { label: 'Science', value: '#science' }
];

// arXiv taxonomy, grouped by field. The first chip of each group ORs every
// category in it; the proxy accepts a comma list.
const g = (label: string, cats: [string, string][]): FilterGroup => ({
  label,
  options: [{ label: 'All ' + label, value: cats.map((c) => c[1]).join(',') }].concat(
    cats.map(([l, v]) => ({ label: l, value: v }))
  )
});

const PAPER_GROUPS: FilterGroup[] = [
  g('AI & ML', [
    ['Artificial Intelligence', 'cs.AI'],
    ['Machine Learning', 'cs.LG'],
    ['Stat. ML', 'stat.ML'],
    ['Neural & Evolutionary', 'cs.NE'],
    ['Multiagent', 'cs.MA']
  ]),
  g('Language & Vision', [
    ['NLP / Computation & Language', 'cs.CL'],
    ['Computer Vision', 'cs.CV'],
    ['Information Retrieval', 'cs.IR'],
    ['Sound', 'cs.SD'],
    ['Multimedia', 'cs.MM']
  ]),
  g('Systems', [
    ['Distributed Computing', 'cs.DC'],
    ['Operating Systems', 'cs.OS'],
    ['Networking', 'cs.NI'],
    ['Databases', 'cs.DB'],
    ['Hardware Architecture', 'cs.AR'],
    ['Performance', 'cs.PF']
  ]),
  g('Software', [
    ['Software Engineering', 'cs.SE'],
    ['Programming Languages', 'cs.PL'],
    ['Logic in CS', 'cs.LO'],
    ['Formal Languages', 'cs.FL']
  ]),
  g('Security', [
    ['Cryptography & Security', 'cs.CR'],
    ['Computers & Society', 'cs.CY']
  ]),
  g('Theory', [
    ['Data Structures & Algorithms', 'cs.DS'],
    ['Computational Complexity', 'cs.CC'],
    ['Game Theory', 'cs.GT'],
    ['Information Theory', 'cs.IT'],
    ['Discrete Math', 'cs.DM']
  ]),
  g('Interaction', [
    ['Robotics', 'cs.RO'],
    ['Human-Computer Interaction', 'cs.HC'],
    ['Graphics', 'cs.GR'],
    ['Emerging Tech', 'cs.ET']
  ]),
  g('Physics & Quantum', [
    ['Quantum Physics', 'quant-ph'],
    ['Astrophysics', 'astro-ph'],
    ['Condensed Matter', 'cond-mat'],
    ['High Energy (Theory)', 'hep-th']
  ]),
  g('Math & Stats', [
    ['Optimization & Control', 'math.OC'],
    ['Statistics Theory', 'math.ST'],
    ['Probability', 'math.PR'],
    ['Methodology', 'stat.ME']
  ]),
  g('Bio, EE & Econ', [
    ['Quant. Methods (Bio)', 'q-bio.QM'],
    ['Neurons & Cognition', 'q-bio.NC'],
    ['Signal Processing', 'eess.SP'],
    ['Systems & Control', 'eess.SY'],
    ['Econometrics', 'econ.EM'],
    ['Quant. Finance', 'q-fin.CP']
  ])
];

const CAT_NAMES: Record<string, string> = Object.fromEntries(
  PAPER_GROUPS.flatMap((grp) => grp.options.slice(1).map((o) => [o.value, o.label]))
);

const GAME_PLATFORMS: PillOption[] = [
  { label: 'Epic + Steam', value: 'epic-games-store+steam' },
  { label: 'Steam', value: 'steam' },
  { label: 'Epic', value: 'epic-games-store' },
  { label: 'GOG', value: 'gog' },
  { label: 'Xbox', value: 'xbox-one+xbox-series-xs+xbox-360' },
  { label: 'PlayStation', value: 'ps4+ps5' },
  { label: 'Itch.io', value: 'itchio' },
  { label: 'All PC', value: 'pc' }
];

// ── Sources (one per tab) ─────────────────────────────────────────────────────

export const SOURCES: Source[] = [
  {
    key: 'hn',
    title: 'Hacker News',
    description: 'Stories from the Hacker News community.',
    filters: [{ label: 'List', options: HN_LISTS }],
    initial: 'topstories',
    error: { href: 'https://news.ycombinator.com', label: 'Open Hacker News' },
    async start(_ctx, list) {
      const idsRes = await fetch('https://hacker-news.firebaseio.com/v0/' + (list || 'topstories') + '.json');
      if (!idsRes.ok) throw new Error('HTTP ' + idsRes.status);
      const ids: number[] = await idsRes.json();
      let i = 0;
      return async () => {
        const batch = ids.slice(i, i + 24);
        i += 24;
        const items = await Promise.all(
          batch.map((id) =>
            fetch('https://hacker-news.firebaseio.com/v0/item/' + id + '.json')
              .then((r) => r.json())
              .catch(() => null)
          )
        );
        return items.filter((it) => it && !it.deleted && !it.dead);
      };
    },
    toCard: (it) => {
      const host = hostOf(it.url) || 'news.ycombinator.com';
      return {
        href: it.url || 'https://news.ycombinator.com/item?id=' + it.id,
        title: it.title || '',
        img: null,
        placeholder: { label: host, sub: 'Y Combinator', icon: favicon(host) },
        excerpt: it.text ? clip(stripHtml(it.text), 200) : undefined,
        meta: [
          (it.score || 0) + ' pts',
          it.descendants != null && it.descendants + ' comments',
          timeAgo(it.time)
        ]
      };
    }
  },
  {
    key: 'news',
    title: 'Tech News',
    description: 'Latest headlines from major technology publications, by category.',
    filters: [{ label: 'Category', options: NEWS_CATS }],
    initial: NEWS_CATS[0].value,
    error: { href: 'https://www.theverge.com/tech', label: 'Open The Verge' },
    async start(ctx, cat) {
      const ids = (cat || NEWS_CATS[0].value).split(',');
      let via = 'server proxy';
      // Show results as soon as the first feed lands plus a short grace period,
      // rather than waiting on a slow or blocked publisher.
      let grace: (() => void) | null = null;
      const graceOver = new Promise<void>((r) => (grace = r));
      const settled = await Promise.allSettled(
        ids.map((id) => {
          const f = NEWS_FEEDS[id];
          const job = fetchProxied('/news?feed=' + id, f.url, 'text', f.cors).then((r) => {
            if (r.via === 'public relay') via = r.via;
            setTimeout(() => grace?.(), 2500);
            return parseFeed(r.data, f.name);
          });
          return Promise.race([job, graceOver.then(() => Promise.reject(new Error(f.name + ' timed out')))]);
        })
      );
      const ok = settled.filter((s): s is PromiseFulfilledResult<FeedItem[]> => s.status === 'fulfilled');
      if (!ok.length) throw (settled[0] as PromiseRejectedResult).reason;
      ctx.setVia(via);
      const seen = new Set<string>();
      const all = ok
        .flatMap((s) => s.value)
        .filter((it) => it.href && !seen.has(it.href) && seen.add(it.href))
        .sort((a, b) => b.time - a.time);
      return slicer(all);
    },
    toCard: (it: FeedItem) => {
      const host = hostOf(it.href);
      return {
        href: it.href,
        title: it.title,
        img: it.img,
        placeholder: { label: it.source, sub: host || undefined, icon: favicon(host) },
        excerpt: it.excerpt,
        meta: [it.source, it.author && clip(it.author, 28), timeAgo(it.time)]
      };
    }
  },
  {
    key: 'research',
    title: 'Research',
    description: 'Newest preprints on arXiv, organized by field and category.',
    filters: PAPER_GROUPS,
    initial: PAPER_GROUPS[0].options[0].value,
    emptyMessage: 'No papers found for this category.',
    error: { href: 'https://arxiv.org/list/cs.AI/recent', label: 'Open arXiv' },
    async start(ctx, cats) {
      const list = (cats || 'cs.AI').split(',');
      const query = list.map((c) => 'cat:' + c).join('+OR+');
      const PAGE = 24;
      let start = 0;
      let exhausted = false;
      let first = true;
      return async () => {
        if (exhausted) return [];
        const r = await fetchProxied(
          `/papers?cat=${encodeURIComponent(list.join(','))}&limit=${PAGE}&start=${start}`,
          `https://export.arxiv.org/api/query?search_query=${query}&sortBy=submittedDate&sortOrder=descending&start=${start}&max_results=${PAGE}`,
          'text'
        );
        if (first) {
          ctx.setVia(r.via);
          first = false;
        }
        const papers = parseArxiv(r.data);
        start += PAGE;
        if (papers.length < PAGE) exhausted = true;
        return papers;
      };
    },
    toCard: (p: ArxivItem) => ({
      href: p.href,
      title: p.title,
      img: null,
      placeholder: {
        label: CAT_NAMES[p.primary] || CAT_NAMES[p.primary.split('.')[0]] || p.primary || 'arXiv',
        sub: p.primary,
        glyph: (p.primary.split('.')[1] || p.primary).slice(0, 4)
      },
      excerpt: p.summary,
      meta: [
        p.authors.length > 1 ? p.authors[0] + ' +' + (p.authors.length - 1) : p.authors[0] || '',
        timeAgo(p.time)
      ]
    })
  },
  {
    key: 'github',
    title: 'GitHub Trending',
    description: 'The most-starred repositories created in the last 7 days.',
    filters: [{ label: 'Language', options: GH_LANGS }],
    initial: '',
    error: { href: 'https://github.com/trending', label: 'Open GitHub Trending' },
    async start(_ctx, lang) {
      const since = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString().slice(0, 10);
      const q = 'created:>' + since + (lang ? ' language:' + lang : '');
      const url =
        'https://api.github.com/search/repositories?q=' +
        encodeURIComponent(q) +
        '&sort=stars&order=desc&per_page=24&page=';
      let page = 0;
      return async () => {
        page++;
        if (page > 5) return [];
        const res = await fetch(url + page, { headers: { Accept: 'application/vnd.github+json' } });
        if (res.status === 403 || res.status === 429) throw new Error('GitHub rate limit reached, try again in a minute');
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return (await res.json()).items || [];
      };
    },
    toCard: (repo) => ({
      href: repo.html_url,
      title: repo.full_name,
      // GitHub renders a social card for every public repo.
      img: 'https://opengraph.githubassets.com/1/' + repo.full_name,
      placeholder: { label: repo.name, sub: 'github.com', icon: repo.owner?.avatar_url },
      excerpt: repo.description ? clip(repo.description, 200) : undefined,
      meta: ['★ ' + Number(repo.stargazers_count).toLocaleString(), repo.language, timeAgo(toUnix(repo.created_at))]
    })
  },
  {
    key: 'reddit',
    title: 'Reddit',
    description: 'Hot posts from developer and technology communities.',
    filters: REDDIT_SUBS,
    initial: REDDIT_SUBS[0].options[0].value,
    error: { href: 'https://reddit.com/r/programming', label: 'Open Reddit' },
    async start(ctx, sub) {
      const s = sub || 'programming';
      const r = await fetchProxied(
        `/reddit?sub=${encodeURIComponent(s)}&limit=100`,
        `https://www.reddit.com/r/${s}/.rss?limit=100`,
        'text'
      );
      ctx.setVia(r.via);
      const items = parseFeed(r.data, 'reddit').map((it) => {
        const m = it.href.match(/\/r\/([^/]+)\//);
        return { ...it, source: m ? 'r/' + m[1] : 'reddit' };
      });
      return slicer(items);
    },
    toCard: (p: FeedItem) => ({
      href: p.href,
      title: p.title,
      img: p.img,
      placeholder: { label: p.source, sub: 'reddit.com', icon: favicon('reddit.com') },
      meta: [p.source, p.author.replace(/^\/u\//, 'u/'), timeAgo(p.time)]
    })
  },
  {
    key: 'social',
    title: 'Social',
    description: 'Live posts from Bluesky, the open twitter-style network, by topic.',
    filters: [{ label: 'Topic', options: SOCIAL_TOPICS }],
    initial: SOCIAL_TOPICS[0].value,
    emptyMessage: 'No posts found.',
    error: { href: 'https://bsky.app/search?q=technology', label: 'Open Bluesky' },
    async start(ctx, topic) {
      // Bluesky refuses anonymous cursor paging (page 2 answers 403), so take
      // the top 100 posts for the topic in one request and page client-side.
      const q = encodeURIComponent(topic || 'technology');
      const { data, via } = await fetchDirectFirst(
        'https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=' + q + '&sort=top&lang=en&limit=100',
        '/bsky?q=' + q
      );
      ctx.setVia(via);
      const posts = Array.isArray(data.posts) ? data.posts : [];
      return slicer(posts.filter((p: any) => p.record?.text)); // eslint-disable-line @typescript-eslint/no-explicit-any
    },
    toCard: (post) => {
      const a = post.author || {};
      const rkey = (post.uri || '').split('/').pop();
      const e = post.embed || {};
      const img =
        e.images?.[0]?.thumb ||
        e.media?.images?.[0]?.thumb ||
        e.external?.thumb ||
        e.media?.external?.thumb ||
        e.thumbnail ||
        null;
      return {
        href: a.handle && rkey ? `https://bsky.app/profile/${a.handle}/post/${rkey}` : 'https://bsky.app',
        title: clip(post.record?.text || '', 280),
        img,
        placeholder: { label: a.displayName || a.handle || 'Bluesky', sub: a.handle ? '@' + a.handle : undefined, icon: a.avatar },
        meta: [
          a.handle ? '@' + a.handle : '',
          (post.likeCount || 0) + ' likes',
          timeAgo(toUnix(post.record?.createdAt || post.indexedAt))
        ]
      };
    }
  },
  {
    key: 'games',
    title: 'Free Games',
    description: 'Games you can keep for free right now, by store.',
    filters: [{ label: 'Store', options: GAME_PLATFORMS }],
    initial: GAME_PLATFORMS[0].value,
    emptyMessage: 'No active giveaways right now.',
    error: { href: 'https://www.gamerpower.com/giveaways', label: 'Open GamerPower' },
    async start(ctx, platform) {
      const { data, via } = await fetchProxied(
        '/games?platform=' + platform,
        'https://www.gamerpower.com/api/filter?platform=' + platform + '&type=game&sort-by=date',
        'json',
        true
      );
      ctx.setVia(via);
      // GamerPower answers with a status object, not an array, when nothing is live.
      return slicer(Array.isArray(data) ? data : []);
    },
    toCard: (gm) => ({
      href: gm.open_giveaway_url || gm.gamerpower_url,
      title: (gm.title || '').replace(/\s*\(.*?\)\s*Giveaway$/i, '').replace(/\s*Giveaway$/i, ''),
      img: gm.image || gm.thumbnail,
      // Smaller thumbnail, then both through our own /api/img (for blockers or
      // hotlink failures on gamerpower.com).
      imgFallbacks: [gm.thumbnail, gm.image && '/api/img?u=' + encodeURIComponent(gm.image)].filter(
        (u): u is string => !!u && u !== (gm.image || gm.thumbnail)
      ),
      placeholder: { label: gm.platforms || 'Free game' },
      badge: 'Free',
      excerpt: gm.description ? clip(gm.description, 160) : undefined,
      meta: [
        gm.platforms,
        gm.worth && gm.worth !== 'N/A' && 'was ' + gm.worth,
        gm.end_date && gm.end_date !== 'N/A' && !gm.end_date.startsWith('2099') && 'ends ' + gm.end_date.slice(0, 10)
      ]
    })
  }
];
