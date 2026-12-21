# DevPulse — Personal Feed

A web dashboard that pulls developer and tech news from seven sources, one tab
each, every tab a grid of thumbnail cards. Built with **Next.js** (App Router),
**React** and **TypeScript**, deployed on Vercel, styled after Vercel's **Geist**
design system (Geist Sans/Mono, neutral grays, hairline borders) with light and
dark themes.

## Tabs

- **Hacker News**: Top, New, Best, Ask HN, Show HN, Jobs
- **Tech News**: headlines from The Verge, Ars Technica, TechCrunch, WIRED,
  Engadget, MIT Technology Review, Krebs on Security, IEEE Spectrum, Quanta and
  DEV, grouped into Top stories, AI, Security, Gadgets, Science, Startups and
  Engineering
- **Research**: newest arXiv preprints in ten fields (AI & ML, Language &
  Vision, Systems, Software, Security, Theory, Interaction, Physics & Quantum,
  Math & Stats, Bio/EE/Econ), each with an "All" view and its own categories
- **GitHub Trending**: most-starred new repos this week, by language, with
  GitHub's social-card images as thumbnails
- **Reddit**: developer and tech subreddits
- **Social**: top Bluesky posts by topic (AI, LLMs, Programming, Web Dev,
  Security, Open Source, Rust, Hardware, Space, Science)
- **Free Games**: active giveaways by store (Steam, Epic, GOG, Xbox,
  PlayStation, itch.io)

Each tab loads the first time you open it, keeps its place when you switch away,
and pulls more as you scroll. The open tab is kept in the URL hash
(`/#research`). Nothing is stored.

## How it works

Hacker News, GitHub, Bluesky, GamerPower, WIRED, Quanta and DEV send CORS headers,
so the browser calls them directly. The rest (Reddit, arXiv, the other news
feeds) go through `/api/<route>`, a catch-all Route Handler
(`app/api/[...proxy]/route.ts`) that only fetches from an allowlist. Responses are
CDN-cached for 5 minutes. If `/api` fails, the page falls back to a public CORS
relay. The label next to each tab's Refresh button shows which path answered.

Items with no image get a generated placeholder: a tinted gradient with the
site's icon, the subreddit, or the arXiv category.

## Running locally

```bash
npm install
npm run dev        # http://localhost:3000
```

`npm run build && npm start` runs the production server the same way Vercel does.

## Deploying to Vercel

Push to `main`. Vercel auto-detects Next.js — no `vercel.json`, no framework
override, no env vars. The page is served statically from the CDN and
`app/api/[...proxy]` is compiled into a serverless function.

## Project structure

- **app/layout.tsx** — root layout; wires up `next/font` and global metadata
- **app/page.tsx** — the dashboard (client component: header + panel grid)
- **app/globals.css** — the whole design system, incl. light/dark tokens
- **app/api/[...proxy]/route.ts** — the CORS proxy for Reddit + GamerPower + arXiv
- **components/Header.tsx** — the fluid-island header (clock, sync, refresh, auto)
- **components/Panel.tsx** — the reusable feed panel (paging, chips, states)
- **lib/feeds.ts** — source definitions, upstream parsers, and pager factories
- **public/favicon.ico**

## Data Sources

- [Hacker News API](https://github.com/HackerNews/API)
- [Reddit RSS](https://www.reddit.com/dev/api)
- [GitHub API](https://api.github.com)
- [GamerPower API](https://www.gamerpower.com/api)
- [arXiv API](https://info.arxiv.org/help/api/index.html)
- [Bluesky public API](https://docs.bsky.app/) (`public.api.bsky.app`, no auth)

## Notes

- Dependencies: `next` / `react` / `react-dom` and `@phosphor-icons/react`
  (latest); `typescript` pinned to the 6.x line Next supports
- No web fonts — uses the Apple system font stack (SF on Apple devices)
- Light and dark themes; respects `prefers-color-scheme` and
  `prefers-reduced-transparency`
- Not affiliated with Reddit, GamerPower, or arXiv
- Respects `prefers-reduced-motion`
- Reddit rate-limits datacenter IPs, so proxy responses are CDN-cached for 5 minutes
