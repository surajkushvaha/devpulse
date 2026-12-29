'use client';

import { useCallback, useEffect, useState } from 'react';
import Header from '../components/Header';
import FeedView from '../components/FeedView';
import { SOURCES } from '../lib/feeds';

const TABS = SOURCES.map((s) => ({ key: s.key, label: s.title }));
const isTab = (k: string) => SOURCES.some((s) => s.key === k);

export default function Home() {
  const [active, setActive] = useState(SOURCES[0].key);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [autoOn, setAutoOn] = useState(false);
  const [tokens, setTokens] = useState<Record<string, number>>({});

  // The tab lives in the URL hash so it survives reloads and can be linked.
  useEffect(() => {
    const fromHash = () => {
      const k = window.location.hash.slice(1);
      if (isTab(k)) setActive(k);
    };
    fromHash();
    window.addEventListener('hashchange', fromHash);
    return () => window.removeEventListener('hashchange', fromHash);
  }, []);

  const select = useCallback((k: string) => {
    setActive(k);
    history.replaceState(null, '', '#' + k);
    window.scrollTo({ top: 0 });
  }, []);

  const syncNow = useCallback(() => {
    setLastSync(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
  }, []);

  const refresh = useCallback(() => {
    setTokens((t) => ({ ...t, [active]: (t[active] || 0) + 1 }));
  }, [active]);

  useEffect(() => {
    if (!autoOn) return;
    const id = setInterval(refresh, 15 * 60 * 1000);
    return () => clearInterval(id);
  }, [autoOn, refresh]);

  return (
    <>
      <Header
        tabs={TABS}
        active={active}
        onSelect={select}
        lastSync={lastSync}
        autoOn={autoOn}
        onRefresh={refresh}
        onToggleAuto={setAutoOn}
      />
      <main className="container">
        {SOURCES.map((src) => (
          <FeedView
            key={src.key}
            source={src}
            active={src.key === active}
            refreshToken={tokens[src.key] || 0}
            onSync={syncNow}
          />
        ))}
      </main>
      <footer className="container footer">
        <span>
          Your reading isn&apos;t stored. Site icons come from Google, and a public relay is used if a source can&apos;t be
          reached.
        </span>
        <span>
          Hacker News, GitHub and Bluesky are called from your browser; Reddit, news feeds, GamerPower and arXiv go
          through <code>/api</code>. Not affiliated with any source.
        </span>
      </footer>
    </>
  );
}
