'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowClockwise } from '@phosphor-icons/react';
import ThemeToggle from './ThemeToggle';

export interface TabDef {
  key: string;
  label: string;
}

interface HeaderProps {
  tabs: TabDef[];
  active: string;
  onSelect: (key: string) => void;
  lastSync: string | null;
  autoOn: boolean;
  onRefresh: () => void;
  onToggleAuto: (on: boolean) => void;
}

function Logo() {
  return (
    <svg width="22" height="22" viewBox="0 0 76 65" aria-hidden="true">
      <path d="M37.59.25l36.95 64H.64l36.95-64z" fill="currentColor" />
    </svg>
  );
}

export default function Header({ tabs, active, onSelect, lastSync, autoOn, onRefresh, onToggleAuto }: HeaderProps) {
  const navRef = useRef<HTMLDivElement>(null);
  const [indicator, setIndicator] = useState({ left: 0, width: 0 });
  const [hover, setHover] = useState<{ left: number; width: number } | null>(null);

  // Vercel-style sliding underline under the active tab.
  useLayoutEffect(() => {
    const nav = navRef.current;
    const el = nav?.querySelector<HTMLElement>(`[data-key="${active}"]`);
    if (!nav || !el) return;
    const update = () => setIndicator({ left: el.offsetLeft, width: el.offsetWidth });
    update();
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [active]);

  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 4);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);

  return (
    <header className={'topbar' + (scrolled ? ' scrolled' : '')}>
      <div className="topbar-row">
        <div className="brand">
          <Logo />
          <span className="slash">/</span>
          <span className="wordmark">DevPulse</span>
          <span className="pill-tag">Feed</span>
        </div>
        <div className="topbar-right">
          <span className="sync">
            <span className={'live-dot' + (lastSync ? ' on' : '')} />
            {lastSync ? 'Synced ' + lastSync : 'Connecting…'}
          </span>
          <label className="switch" title="Refresh this tab every 15 minutes">
            <input type="checkbox" checked={autoOn} onChange={(e) => onToggleAuto(e.target.checked)} />
            <span className="track" aria-hidden="true" />
            <span className="switch-label">Auto</span>
          </label>
          <button className="icon-btn" onClick={onRefresh} aria-label="Refresh current tab" title="Refresh">
            <ArrowClockwise size={15} weight="bold" />
          </button>
          <ThemeToggle />
        </div>
      </div>
      <nav className="tabs" ref={navRef} role="tablist" aria-label="Sources" onMouseLeave={() => setHover(null)}>
        {hover && <span className="tab-hover" style={{ transform: `translateX(${hover.left}px)`, width: hover.width }} />}
        {tabs.map((t) => (
          <button
            key={t.key}
            data-key={t.key}
            role="tab"
            aria-selected={t.key === active}
            className={'tab' + (t.key === active ? ' active' : '')}
            onClick={() => onSelect(t.key)}
            onMouseEnter={(e) => setHover({ left: e.currentTarget.offsetLeft, width: e.currentTarget.offsetWidth })}
          >
            {t.label}
          </button>
        ))}
        <span className="tab-indicator" style={{ transform: `translateX(${indicator.left}px)`, width: indicator.width }} />
      </nav>
    </header>
  );
}
