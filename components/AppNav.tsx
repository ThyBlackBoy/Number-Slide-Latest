'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Gamepad2, Layers, Mail, UserRound } from 'lucide-react';
import { createClient } from '@/lib/supabase';

const supabase = createClient();

type Item = {
  href: string;
  label: string;
  icon: typeof Gamepad2;
  matches: (path: string) => boolean;
};

const ITEMS: Item[] = [
  {
    href: '/',
    label: 'Play',
    icon: Gamepad2,
    matches: (p) => p === '/' || p.startsWith('/levels'),
  },
  {
    href: '/compete',
    label: 'Compete',
    icon: Layers,
    matches: (p) => p.startsWith('/compete') || p.startsWith('/leaderboard'),
  },
  {
    href: '/inbox',
    label: 'Inbox',
    icon: Mail,
    matches: (p) => p.startsWith('/inbox') || p.startsWith('/messages') || p.startsWith('/friends'),
  },
  {
    href: '/profile',
    label: 'Profile',
    icon: UserRound,
    matches: (p) => p.startsWith('/profile') || p.startsWith('/achievements'),
  },
];

export default function AppNav() {
  const pathname = usePathname();
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    let active = true;
    const load = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        if (active) setUnread(0);
        return;
      }
      const { count } = await supabase
        .from('messages')
        .select('id', { count: 'exact', head: true })
        .eq('receiver_id', user.id)
        .eq('read', false);
      if (active) setUnread(count || 0);
    };
    load();
    const timer = setInterval(load, 45000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [pathname]);

  // Auth flows and the game board are full-screen; the rail would only get in
  // the way there.
  if (pathname.startsWith('/auth') || pathname.startsWith('/admin') || pathname.startsWith('/game')) {
    return null;
  }

  return (
    <nav className="ns-nav" aria-label="Main">
      <div className="ns-nav-inner">
        {ITEMS.map(({ href, label, icon: Icon, matches }) => {
          const active = matches(pathname || '/');
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? 'page' : undefined}
              aria-label={label === 'Inbox' && unread > 0 ? `Inbox, ${unread} unread` : label}
              className={`ns-nav-item${active ? ' is-active' : ''}`}
            >
              <span className="ns-nav-icon">
                <Icon size={20} strokeWidth={2} aria-hidden="true" />
                {label === 'Inbox' && unread > 0 && (
                  <span className="ns-nav-badge" aria-hidden="true">
                    {unread > 9 ? '9+' : unread}
                  </span>
                )}
              </span>
              <span className="ns-nav-label">{label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
