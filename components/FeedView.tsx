'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowClockwise, ArrowUpRight, WarningCircle } from '@phosphor-icons/react';
import type { CardModel, Pager, Source } from '../lib/feeds';

type Status = 'idle' | 'loading' | 'ready' | 'empty' | 'error';

// Deterministic hue per string, so each placeholder gets a stable gradient.
function hue(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % 360;
}

function Placeholder({ card }: { card: CardModel }) {
  const [iconOk, setIconOk] = useState(true);
  const h = hue(card.placeholder.label);
  return (
    <div className="ph" style={{ '--h1': h, '--h2': (h + 48) % 360 } as React.CSSProperties}>
      <div className="ph-grid" />
      <div className="ph-inner">
        {card.placeholder.icon && iconOk ? (
          <img className="ph-icon" src={card.placeholder.icon} alt="" loading="lazy" onError={() => setIconOk(false)} />
        ) : (
          <span className={'ph-letter' + (card.placeholder.glyph ? ' ph-glyph' : '')}>
            {card.placeholder.glyph || (card.placeholder.label || '?').replace(/^r\//, '')[0].toUpperCase()}
          </span>
        )}
        <span className="ph-label">{card.placeholder.label}</span>
        {card.placeholder.sub && <span className="ph-sub">{card.placeholder.sub}</span>}
      </div>
    </div>
  );
}

function Thumb({ card }: { card: CardModel }) {
  const sources = [card.img, ...(card.imgFallbacks || [])].filter(Boolean) as string[];
  const [attempt, setAttempt] = useState(0);
  const src = sources[attempt];
  return (
    <div className="thumb">
      {src ? (
        <img key={src} src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setAttempt((a) => a + 1)} />
      ) : (
        <Placeholder card={card} />
      )}
      {card.badge && <span className="badge">{card.badge}</span>}
    </div>
  );
}

function Card({ card }: { card: CardModel }) {
  const meta = card.meta.filter(Boolean) as string[];
  return (
    <a className="card" href={card.href} target="_blank" rel="noopener noreferrer">
      <Thumb card={card} />
      <div className="card-body">
        <h3 className="card-title">{card.title}</h3>
        {card.excerpt && <p className="card-excerpt">{card.excerpt}</p>}
        <div className="card-meta">
          {meta.map((t, i) => (
            <span key={i}>{t}</span>
          ))}
        </div>
      </div>
    </a>
  );
}

function SkeletonCard() {
  return (
    <div className="card skeleton-card" aria-hidden="true">
      <div className="thumb sk" />
      <div className="card-body">
        <div className="sk sk-line" style={{ width: '90%' }} />
        <div className="sk sk-line" style={{ width: '65%' }} />
        <div className="sk sk-line sk-small" style={{ width: '40%' }} />
      </div>
    </div>
  );
}

interface Props {
  source: Source;
  active: boolean;
  refreshToken: number;
  onSync: () => void;
}

export default function FeedView({ source, active, refreshToken, onSync }: Props) {
  const [cards, setCards] = useState<CardModel[]>([]);
  const [status, setStatus] = useState<Status>('idle');
  const [errMsg, setErrMsg] = useState('');
  const [via, setVia] = useState<string | null>(null);
  const [filter, setFilter] = useState<string | null>(source.initial ?? null);
  const [group, setGroup] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);

  const sentinelRef = useRef<HTMLDivElement>(null);
  const pagerRef = useRef<Pager | null>(null);
  const doneRef = useRef(false);
  const busyRef = useRef(false);
  const countRef = useRef(0);
  const reqRef = useRef(0);
  const seenRef = useRef(new Set<string>());

  const loadMore = useCallback(
    async (first: boolean, myReq: number) => {
      if (busyRef.current || doneRef.current || myReq !== reqRef.current || !pagerRef.current) return;
      busyRef.current = true;
      if (!first) setLoadingMore(true);
      let batch: unknown[];
      try {
        batch = await pagerRef.current();
      } catch (e) {
        // A newer request owns the shared state now.
        if (myReq !== reqRef.current) return;
        busyRef.current = false;
        setLoadingMore(false);
        if (first) throw e;
        setMoreFailed(true);
        return;
      }
      if (myReq !== reqRef.current) return;
      busyRef.current = false;
      setLoadingMore(false);
      if (batch.length) {
        const mapped = batch
          .map(source.toCard)
          .filter((c) => /^https?:\/\//i.test(c.href || '') && c.title && !seenRef.current.has(c.href) && seenRef.current.add(c.href));
        countRef.current += mapped.length;
        setCards((prev) => prev.concat(mapped));
        setStatus(countRef.current ? 'ready' : 'loading');
        // A batch that was all duplicates: keep going.
        if (!mapped.length) await loadMore(first, myReq);
      } else {
        doneRef.current = true;
        setStatus(countRef.current ? 'ready' : 'empty');
      }
    },
    [source]
  );

  const reload = useCallback(
    async (f: string | null) => {
      const myReq = ++reqRef.current;
      busyRef.current = false;
      doneRef.current = false;
      countRef.current = 0;
      pagerRef.current = null;
      seenRef.current = new Set();
      setCards([]);
      setVia(null);
      setErrMsg('');
      setLoadingMore(false);
      setMoreFailed(false);
      setStatus('loading');
      try {
        const ctx = { setVia: (v: string) => myReq === reqRef.current && setVia(v) };
        const next = await source.start(ctx, f);
        if (myReq !== reqRef.current) return;
        pagerRef.current = next;
        await loadMore(true, myReq);
        if (myReq === reqRef.current) onSync();
      } catch (e) {
        if (myReq === reqRef.current) {
          setErrMsg((e as Error).message);
          setStatus('error');
        }
      }
    },
    [source, loadMore, onSync]
  );

  // Load lazily: the first time the tab is shown, then whenever filter changes
  // or a global refresh is requested while it's visible.
  const loadedKey = useRef<string | null>(null);
  useEffect(() => {
    if (!active) return;
    const key = filter + '|' + refreshToken;
    if (loadedKey.current === key) return;
    loadedKey.current = key;
    reload(filter);
  }, [active, filter, refreshToken, reload]);

  // Infinite scroll against the viewport.
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || !active) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && !moreFailed) loadMore(false, reqRef.current);
      },
      { rootMargin: '800px 0px' }
    );
    io.observe(sentinel);
    return () => io.disconnect();
  }, [loadMore, active, status, moreFailed]);

  // Top up when the page is too short to scroll.
  useEffect(() => {
    if (!active || status !== 'ready' || moreFailed || doneRef.current || busyRef.current) return;
    if (document.documentElement.scrollHeight <= window.innerHeight + 200) loadMore(false, reqRef.current);
  }, [cards, status, active, loadMore, moreFailed]);

  const groups = source.filters || [];
  const multi = groups.length > 1;
  const visibleOptions = groups.length ? groups[multi ? group : 0].options : [];

  return (
    <section hidden={!active} aria-label={source.title}>
      <div className="page-head">
        <div>
          <h1>{source.title}</h1>
          <p className="page-desc">{source.description}</p>
        </div>
        <div className="page-actions">
          {via && <span className="via">via {via}</span>}
          <button className="btn btn-secondary" onClick={() => reload(filter)} aria-label={'Refresh ' + source.title}>
            <ArrowClockwise size={14} weight="bold" className={status === 'loading' ? 'spin' : ''} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {groups.length > 0 && (
        <div className="filters">
          {multi && (
            <div className="segmented" role="tablist" aria-label="Field">
              {groups.map((g, i) => (
                <button
                  key={g.label}
                  role="tab"
                  aria-selected={i === group}
                  className={'seg' + (i === group ? ' active' : '')}
                  onClick={() => {
                    setGroup(i);
                    setFilter(g.options[0].value);
                  }}
                >
                  {g.label}
                </button>
              ))}
            </div>
          )}
          <div className="chips">
            {visibleOptions.map((opt) => (
              <button
                key={opt.value + opt.label}
                className={'chip' + (opt.value === filter ? ' active' : '')}
                onClick={() => setFilter(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {status === 'error' && (
        <div className="notice">
          <WarningCircle size={18} weight="fill" />
          <div>
            <strong>Couldn&apos;t load {source.title}.</strong>
            <span className="notice-detail">{errMsg}</span>
          </div>
          <div className="notice-actions">
            <button className="btn btn-secondary" onClick={() => reload(filter)}>
              Try again
            </button>
            <a className="btn btn-ghost" href={source.error.href} target="_blank" rel="noopener noreferrer">
              {source.error.label}
              <ArrowUpRight size={12} weight="bold" />
            </a>
          </div>
        </div>
      )}

      {status === 'empty' && <div className="empty">{source.emptyMessage || 'Nothing to show.'}</div>}

      <div className="grid">
        {cards.map((c) => (
          <Card key={c.href} card={c} />
        ))}
        {(status === 'loading' || status === 'idle') && Array.from({ length: 12 }).map((_, i) => <SkeletonCard key={i} />)}
        {loadingMore && Array.from({ length: 4 }).map((_, i) => <SkeletonCard key={'m' + i} />)}
      </div>

      {moreFailed && (
        <div className="end">
          Couldn&apos;t load more.{' '}
          <button
            className="btn btn-secondary"
            onClick={() => {
              setMoreFailed(false);
              loadMore(false, reqRef.current);
            }}
          >
            Try again
          </button>
        </div>
      )}
      {status === 'ready' && doneRef.current && <div className="end">You&apos;re all caught up.</div>}
      <div className="sentinel" ref={sentinelRef} aria-hidden="true" />
    </section>
  );
}
