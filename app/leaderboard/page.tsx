'use client';

import { useEffect, useState, useRef } from 'react';
import { useVisiblePolling } from '@/lib/useVisiblePolling';
import { createClient } from '@/lib/supabase';
import Link from 'next/link';
import { Trophy, Calendar, Crown, UserPlus, Award, ChevronLeft, MessageCircle } from 'lucide-react';

type Tab = 'daily' | 'alltime';

function lagosDate(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
}

function nameOf(row: any): string {
  const p = row.profiles;
  if (Array.isArray(p)) return p[0]?.username || 'Player';
  return p?.username || 'Player';
}

function levelOf(row: any): number {
  const p = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
  return Math.max(1, Number(p?.level) || 1);
}

const RANK_TITLES = ['Legendary', 'Elite', 'Champion'];

function getRankBadgeClass(i: number): string {
  const base = 'shrink-0 w-9 h-9 rounded-full flex items-center justify-center font-extrabold text-sm shadow-sm ';
  if (i === 0) return base + 'bg-[var(--amber)] text-[var(--cocoa)]';
  if (i === 1) return base + 'bg-[var(--silver)] text-[var(--cocoa)]';
  if (i === 2) return base + 'bg-[var(--bronze)] text-white';
  return base + 'bg-[var(--ivory-2)] text-[var(--muted)]';
}

function rankClassName(i: number): string {
  return i < 3 ? 'ns-rank-' + (i + 1) : '';
}

function bgClassName(mine: boolean, i: number): string {
  if (mine) return 'bg-[var(--amber)]/5';
  if (i === 0) return 'bg-gradient-to-r from-[var(--amber)]/10 to-transparent';
  return '';
}

export default function LeaderboardPage() {
  const [pageOffset, setPageOffset] = useState(0);
  const generation = useRef(0);
  const [tab, setTab] = useState<Tab>('daily');
  const [scores, setScores] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [label, setLabel] = useState('');
  const [error, setError] = useState('');
  const [me, setMe] = useState<string | null>(null);
  const [myName, setMyName] = useState('Someone');
  const [links, setLinks] = useState<Record<string, { id: string; status: 'friends' | 'sent' | 'incoming' }>>({});
  const [adding, setAdding] = useState<string | null>(null);
  const [identities, setIdentities] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const supabase = createClient();

  const loadLinks = async (userId: string) => {
    const [ships, older] = await Promise.all([
      supabase.from('friendships').select('id, user_id, friend_id, status').or('user_id.eq.' + userId + ',friend_id.eq.' + userId),
      supabase.from('friends').select('id, user_id, friend_id, status').or('user_id.eq.' + userId + ',friend_id.eq.' + userId),
    ]);
    if (ships.error && older.error) return;
    const next: Record<string, { id: string; status: 'friends' | 'sent' | 'incoming' }> = {};
    [...(ships.data || []), ...(older.data || [])].forEach((row: any) => {
      const otherId = row.user_id === userId ? row.friend_id : row.user_id;
      const raw = String(row.status || '').toLowerCase();
      if (!otherId || raw === 'rejected') return;
      const status = raw === 'accepted'
        ? 'friends'
        : row.user_id === userId
          ? 'sent'
          : 'incoming';
      const current = next[otherId];
      if (!current || status === 'friends' || (status === 'incoming' && current.status === 'sent')) {
        next[otherId] = { id: row.id, status };
      }
    });
    setLinks(next);
  };

  useEffect(() => {
    generation.current += 1;
    setLoading(true);
    setScores([]);
    return () => { generation.current += 1; };
  }, [tab, pageOffset]);

  useVisiblePolling(async () => {
    const current = generation.current;
    try {
      const { data: auth } = await supabase.auth.getUser();
      if (current !== generation.current) return;
      const userId = auth.user?.id || null;
      setMe(userId);
      if (userId) {
        const { data: profile } = await supabase.from('profiles').select('username').eq('id', userId).single();
        if (current !== generation.current) return;
        if (profile?.username) setMyName(profile.username);
        await loadLinks(userId);
      } else setLinks({});
      const response = await fetch('/api/leaderboard?board=' + tab + '&offset=' + pageOffset, { signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error('Leaderboard unavailable');
      const rows = await response.json();
      if (current !== generation.current) return;
      setLabel(tab === 'daily' ? 'Today ' + lagosDate() + ' - updates while people play - resets at midnight, Lagos' : 'All time - best score kept for each player');
      setIdentities(Object.fromEntries(rows.filter((r: any) => r.title).map((r: any) => [r.user_id, r.title])));
      setScores(rows);
      setError('');
    } catch (error) {
      if (current === generation.current) setError('The leaderboard could not load. Retrying shortly.');
      throw error;
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }, 10000, true, tab + ':' + pageOffset);

  const addPlayer = async (row: any) => {
    if (!me || !row.user_id || row.user_id === me) return;
    const existing = links[row.user_id];
    if (existing?.status === 'friends' || existing?.status === 'sent') return;
    setAdding(row.user_id);
    setNote('');
    if (existing?.status === 'incoming') {
      const { data: accepted, error } = await supabase.from('friendships').update({ status: 'accepted' }).eq('id', existing.id).select('id');
      if (error || !accepted?.length) setNote('Could not add them yet.');
      else {
        await supabase.from('notifications').insert({
          user_id: row.user_id,
          type: 'friend_accepted',
          title: 'Friend Request Accepted',
          body: myName + ' accepted your friend request',
          from_user_id: me,
        });
        setLinks((prev) => ({ ...prev, [row.user_id]: { id: existing.id, status: 'friends' } }));
        setNote('You and ' + nameOf(row) + ' are friends.');
      }
      setAdding(null);
      return;
    }
    const { data, error } = await supabase
      .from('friendships')
      .insert({ user_id: me, friend_id: row.user_id, status: 'pending' })
      .select('id')
      .single();
    if (error) {
      setNote(error.message.includes('unique') ? 'Request already sent.' : 'Could not send the request.');
    } else {
      await supabase.from('notifications').insert({
        user_id: row.user_id,
        type: 'friend_request',
        title: 'New Friend Request',
        body: myName + ' sent you a friend request',
        from_user_id: me,
      });
      setLinks((prev) => ({ ...prev, [row.user_id]: { id: data?.id || '', status: 'sent' } }));
      setNote('Request sent to ' + nameOf(row) + '. You can message them from Friends.');
    }
    setAdding(null);
  };

  const tabs = [
    { id: 'daily' as Tab, label: 'Daily Top', icon: Calendar },
    { id: 'alltime' as Tab, label: 'All-Time', icon: Crown },
  ];

  return (
    <div className="ns-stage min-h-screen pb-24">
      <div className="max-w-md mx-auto px-4 pt-4">
        <div className="flex items-center justify-between mb-6">
          <Link href="/" className="text-[var(--muted)] text-sm font-semibold flex items-center gap-1">
            <ChevronLeft size={20} />
            Back to Game
          </Link>
          <Link href="/messages" className="w-10 h-10 rounded-full bg-[var(--card)]/80 flex items-center justify-center shadow-sm">
            <MessageCircle size={20} className="text-[var(--cocoa)]" />
          </Link>
        </div>
        <div className="mt-4 mb-2 flex items-end justify-between gap-3">
          <h1 className="font-display text-3xl font-extrabold text-[var(--cocoa)] flex items-center gap-2">
            <Trophy className="text-[var(--amber)]" /> Leaderboard
          </h1>
          <span className="mb-1 inline-flex items-center gap-1.5 rounded-full bg-[var(--card)]/80 px-2.5 py-1 text-[11px] font-bold text-[var(--muted)] shadow-sm">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--emerald)]" /> Live
          </span>
        </div>
        <p className={(!me || note) ? 'text-sm text-[var(--muted)] mb-2' : 'text-sm text-[var(--muted)] mb-5'}>
          {label}
        </p>
        {!me && (
          <p className="text-sm text-[var(--muted)] mb-4">
            <Link href="/auth/login" className="font-semibold underline">Sign in</Link> to add players from this board.
          </p>
        )}
        {note && <p className="text-sm font-semibold text-[var(--cocoa)] mb-4">{note}</p>}
        <div className="flex bg-[var(--card)]/75 rounded-full p-1 mb-6 shadow">
          {tabs.map((t) => (
            <button key={t.id} onClick={() => { setPageOffset(0); setTab(t.id); }} className={'flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-full text-sm font-semibold transition ' + (tab === t.id ? 'bg-[var(--cocoa)] text-white shadow' : 'text-[var(--cocoa)]')}>
              <t.icon size={16} />
              {t.label}
            </button>
          ))}
        </div>
        <div className="card-elevated overflow-hidden">
          {loading && scores.length === 0 ? (
            <div className="p-8 text-center text-[var(--muted)]">Loading...</div>
          ) : error ? (
            <div className="p-8 text-center text-[var(--muted)]">{error}</div>
          ) : scores.length === 0 ? (
            <div className="p-8 text-center text-[var(--muted)]">No scores yet. Sign in, play, and your score shows up here while you play.</div>
          ) : (
            <div className="divide-y divide-[var(--border)]">
              {scores.map((s, index) => {
                const i = pageOffset + index;
                const mine = !!me && s.user_id === me;
                const rankCls = rankClassName(i);
                const bgCls = bgClassName(mine, i);
                const rankLabel = 'Rank ' + (i + 1) + ': ' + nameOf(s);
                return (
                  <div key={s.user_id || i} className={'ns-rank-row ' + rankCls + ' flex items-center gap-3 px-3 py-4 ' + bgCls}>
                    {i < 3 ? (
                      <div className="ns-rank-avatar" aria-label={rankLabel}>
                        <span className="ns-rank-orbit" aria-hidden="true" />
                        {i === 0 && <Crown size={16} className="ns-rank-crown" aria-hidden="true" />}
                        <span className="ns-rank-initial" aria-hidden="true">{Array.from(nameOf(s))[0]?.toUpperCase()}</span>
                        <span className="ns-rank-number" aria-hidden="true">{i + 1}</span>
                      </div>
                    ) : (
                      <div className={getRankBadgeClass(i)}>{i + 1}</div>
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1 flex-wrap">
                        <div className="max-w-full font-bold text-[var(--cocoa)] truncate">{nameOf(s)}</div>
                        <span className="shrink-0 rounded-full bg-[var(--ivory-2)] px-2 py-0.5 text-[10px] font-bold text-[var(--muted)]">Lv {levelOf(s)}</span>
                        {mine && <span className="shrink-0 rounded-full bg-[var(--cocoa)] px-2 py-0.5 text-[10px] font-bold text-[var(--amber)]">You</span>}
                      </div>
                      {i < 3 && <div className="ns-rank-label">{RANK_TITLES[i]}</div>}
                      {identities[s.user_id] && <div className="flex items-center gap-1 text-xs font-semibold text-[var(--amber-dim)] mt-1"><Award size={13} className="shrink-0"/><span>{identities[s.user_id]}</span></div>}
                      {s.mode && <div className="text-xs text-[var(--muted)] capitalize">{s.mode}</div>}
                    </div>
                    {me && s.user_id && !mine && (
                      <button
                        type="button"
                        onClick={() => addPlayer(s)}
                        disabled={adding === s.user_id || links[s.user_id]?.status === 'friends' || links[s.user_id]?.status === 'sent'}
                        className="shrink-0 min-h-9 inline-flex items-center gap-1 rounded-full bg-[var(--ivory-2)] px-3 text-[11px] font-bold text-[var(--cocoa)] disabled:opacity-60"
                      >
                        <UserPlus size={13} />
                        {links[s.user_id]?.status === 'friends'
                          ? 'Friends'
                          : links[s.user_id]?.status === 'sent'
                            ? 'Sent'
                            : links[s.user_id]?.status === 'incoming'
                              ? 'Accept'
                              : adding === s.user_id
                                ? 'Adding'
                                : 'Add'}
                      </button>
                    )}
                    <div className="shrink-0 text-right">
                      <div className="font-extrabold text-[var(--cocoa)] tabular-nums">{Number(s.score || 0).toLocaleString()}</div>
                      {s.max_tile > 0 && <div className="text-xs text-[var(--muted)]">Tile {s.max_tile}</div>}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <div className="flex justify-between items-center mt-4 text-sm text-[var(--muted)]">
          <button disabled={pageOffset === 0 || loading} onClick={() => setPageOffset(Math.max(0, pageOffset - 100))} className="p-3 disabled:opacity-40">Previous</button>
          <span>Page {pageOffset / 100 + 1}</span>
          <button disabled={scores.length < 100 || loading || pageOffset >= 100000} onClick={() => setPageOffset(pageOffset + 100)} className="p-3 disabled:opacity-40">Next</button>
        </div>
      </div>
    </div>
  );
}