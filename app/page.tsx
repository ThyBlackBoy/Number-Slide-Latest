'use client';

import { Suspense, useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Calendar, Swords, Users, MessageCircle, ChevronLeft, Crown } from 'lucide-react';
import { getTargetScore, getLevelTitle } from '@/lib/levels';
import { lagosDate, readStreak, touchStreak } from '@/lib/gameLogic';

const MODE_CONFIG = {
  classic: { label: 'Classic', emoji: '🎮', desc: '4×4 · no power-ups' },
  easy: { label: 'Easy', emoji: '😊', desc: '4×4' },
  normal: { label: 'Normal', emoji: '😎', desc: '6×6' },
  hard: { label: 'Hard', emoji: '🔥', desc: '8×8' },
  daily: { label: 'Daily Challenge', emoji: '📅', desc: 'Same board for everyone today' },
  pvp: { label: 'Vs Player', emoji: '⚔️', desc: 'Timed 1v1 match' },
  duel: { label: 'Beat Score', emoji: '🎯', desc: '60 seconds' },
};

function TilePreview({ value, size = 4 }: { value: number; size?: number }) {
  if (!value) return <div className="tile tile-empty" />;
  const className = `tile tile-${value} ${size >= 8 ? 'text-xs' : size === 6 ? 'text-sm' : 'text-base'}`;
  return <div className={className}>{value}</div>;
}

export default function HomePage() {
  return (
    <Suspense fallback={<div className="ns-stage min-h-screen flex items-center justify-center"><p className="text-[var(--muted)]">Loading...</p></div>}>
      <HomeScreen />
    </Suspense>
  );
}

function HomeScreen() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = createClient();

  const [user, setUser] = useState<any>(null);
  const [username, setUsername] = useState('Player');
  const [playerLevel, setPlayerLevel] = useState(1);
  const [bestScore, setBestScore] = useState(0);
  const [bestTile, setBestTile] = useState(0);
  const [pausedRun, setPausedRun] = useState<{ mode: string; state: any } | null>(null);
  const [streak, setStreak] = useState(0);
  const [throne, setThrone] = useState<{ name: string; score: number; mine: boolean; behind: number } | null>(null);
  const [mark, setMark] = useState<{ name: string; score: number; board: 'daily' | 'normal' } | null>(null);
  const [challenge, setChallenge] = useState<{ score: number; from: string } | null>(null);
  const [inviteId, setInviteId] = useState<string | null>(null);
  const [playedToday, setPlayedToday] = useState(false);
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [animationsOn, setAnimationsOn] = useState(true);

  // Load user data
  useEffect(() => {
    const savedAnimations = localStorage.getItem('animationsOn');
    if (savedAnimations !== null) setAnimationsOn(savedAnimations !== 'false');
    setStreak(readStreak());
    setPlayedToday(localStorage.getItem('ns_daily_date') === lagosDate());
    const best = Number(localStorage.getItem('ns_best') || 0);
    if (best) setBestScore(best);
    const bestTileLocal = Number(localStorage.getItem('ns_best_tile') || 0);
    if (bestTileLocal) setBestTile(bestTileLocal);

    const readLocalRun = () => {
      try {
        const raw = localStorage.getItem('ns_active_run');
        if (!raw) return null;
        const saved = JSON.parse(raw) as { mode: string; state: any };
        if (saved?.state?.grid && !saved.state.gameOver) return saved;
      } catch { }
      return null;
    };
    const localRun = readLocalRun();
    if (localRun && localRun.state.score > 0) setPausedRun(localRun);

    const params = new URLSearchParams(window.location.search);
    setInviteId(params.get('invite'));
    const beat = Number(params.get('beat') || 0);
    const from = (params.get('from') || 'a player').slice(0, 20);
    if (beat > 0) setChallenge({ score: beat, from });
    const pass = Number(params.get('pass') || 0);
    if (pass > 0) {
      setMark({
        name: from,
        score: pass,
        board: params.get('board') === 'normal' ? 'normal' : 'daily',
      });
    }

    const adoptAccountRun = async (userId: string) => {
      const { data: run } = await supabase
        .from('saved_runs')
        .select('mode, state, score')
        .eq('user_id', userId)
        .maybeSingle();
      if (!run?.state?.grid || run.state.gameOver || !(run.score > 0)) return;
      const onDevice = readLocalRun();
      if (onDevice && (onDevice.state.score || 0) > 0) return;
      const pack = { mode: run.mode, state: run.state };
      localStorage.setItem('ns_active_run', JSON.stringify(pack));
      setPausedRun(pack);
    };

    const loadProfileLevel = async (userId: string) => {
      const [{ data }, { data: progress }] = await Promise.all([
        supabase.from('profiles').select('level, highest_level, username').eq('id', userId).single(),
        supabase.from('level_progress').select('level').eq('user_id', userId).order('level', { ascending: false }).limit(1),
      ]);
      if (!data && !progress?.length) return;
      const stored = Math.max(data?.level || 1, data?.highest_level || 1);
      const reached = Math.max(stored, progress?.[0]?.level || 1);
      if (data && reached > (data.level || 1)) {
        await supabase.from('profiles').update({
          level: reached,
          highest_level: Math.max(reached, data.highest_level || 1),
        }).eq('id', userId).lte('level', stored);
      }
      setPlayerLevel(reached);
      if (data?.username) setUsername(data.username);
    };

    const loadUser = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      setUser(user);
      if (user) {
        await loadProfileLevel(user.id);
        await adoptAccountRun(user.id);
        const { count } = await supabase
          .from('messages')
          .select('id', { count: 'exact', head: true })
          .eq('receiver_id', user.id)
          .eq('read', false);
        setUnreadChatCount(count || 0);
      }
      setLoading(false);
    };
    loadUser();

    const loadThrone = async () => {
      const today = lagosDate();
      const { data: { user: me } } = await supabase.auth.getUser();
      const { data: rows } = await supabase
        .from('daily_scores')
        .select('user_id, score, profiles(username)')
        .eq('challenge_date', today)
        .order('score', { ascending: false })
        .limit(8);
      const list = rows || [];
      if (!list.length) { setThrone(null); return; }
      const label = (row: any) => { const p = row.profiles; if (Array.isArray(p)) return p[0]?.username || 'Player'; return p?.username || 'Player'; };
      const top = list[0];
      const second = list[1];
      const mine = !!me && top.user_id === me.id;
      setThrone({ name: label(top), score: top.score, mine, behind: mine && second ? top.score - second.score : mine ? 0 : top.score });
    };
    loadThrone();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_e, session) => {
      setUser(session?.user ?? null);
      if (session?.user) {
        loadProfileLevel(session.user.id);
        adoptAccountRun(session.user.id);
      }
    });
    return () => subscription.unsubscribe();
  }, [supabase]);

  const startGame = (mode: string) => {
    if (mode === 'duel' && inviteId && !user) { router.push('/auth/login'); return; }
    if (mode === 'pvp') {
      if (!user) { alert('Please sign in to play Vs Player'); return; }
      router.push('/compete');
      return;
    }
    router.push(`/game?mode=${mode}`);
  };

  const continueRun = () => {
    if (!pausedRun) return;
    router.push(`/game?mode=${pausedRun.mode}&continue=true`);
  };

  if (loading) {
    return (
      <div className="ns-stage min-h-screen flex items-center justify-center">
        <div className="text-center">
          <div className="text-4xl mb-4">🎮</div>
          <p className="text-[var(--muted)]">Loading...</p>
        </div>
      </div>
    );
  }

  const targetScore = getTargetScore(playerLevel);
  const progress = Math.min((bestScore / targetScore) * 100, 100);

  return (
    <div className="ns-stage ns-home min-h-screen">
      <div className="ns-home-panel w-full max-w-sm mx-auto px-4 pb-24">
        {/* Top Bar */}
        <div className="flex items-center justify-between mb-6">
          <Link href="/messages" aria-label={unreadChatCount > 0 ? `Chat, ${unreadChatCount} unread` : 'Chat'} className="relative inline-flex min-h-11 items-center gap-2 bg-[var(--card)]/80 text-[var(--fg)] text-sm font-semibold px-4 py-2 rounded-full shadow">
            <MessageCircle size={16} />
            Chat
            {unreadChatCount > 0 && (
              <span className="absolute -top-1 -right-1 w-4 h-4 bg-[var(--emerald)] text-white text-[10px] font-bold rounded-full flex items-center justify-center">
                {unreadChatCount > 9 ? '9+' : unreadChatCount}
              </span>
            )}
          </Link>
          <Link href="/profile" className="relative bg-[var(--card)]/80 text-[var(--fg)] text-sm font-semibold px-4 py-2 rounded-full shadow">
            <span className="w-8 h-8 rounded-full bg-gradient-to-br from-[var(--amber)] to-[var(--amber-dim)] flex items-center justify-center text-[var(--cocoa)] font-display font-bold text-sm">
              {username.slice(0, 1).toUpperCase()}
            </span>
          </Link>
        </div>

        {/* Player Header */}
        <div className="text-center mb-6">
          <p className="text-xs font-medium text-[var(--amber-dim)] uppercase tracking-wide">A little strategy. One more move.</p>
          <h1 className="font-display text-4xl font-bold text-[var(--cocoa)] tracking-tight mt-1">Number Slide</h1>
          <div className="mt-3 inline-flex items-center gap-2 bg-[var(--card)]/70 backdrop-blur px-4 py-1.5 rounded-full shadow-sm">
            <span className="text-sm font-semibold text-[var(--cocoa)]">Level {playerLevel}</span>
            <span className="text-[var(--amber-dim)]">·</span>
            <span className="text-sm text-[var(--muted)]">{getLevelTitle(playerLevel)}</span>
          </div>
          <p className="mt-2 text-sm text-[var(--muted)]">Target {targetScore.toLocaleString()}</p>
          {streak > 0 && (
            <p className="mt-2 text-sm font-semibold text-[var(--cocoa)]">Streak {streak} day{streak === 1 ? '' : 's'}</p>
          )}
        </div>

        {/* Throne - Daily Leader */}
        {throne && !throne.mine && !mark && (
          <button
            onClick={() => { setMark({ name: throne.name, score: throne.score, board: 'daily' }); startGame('daily'); }}
            className="w-full mb-4 bg-[var(--cocoa)] text-white p-4 rounded-2xl text-left shadow-lg active:scale-[0.98] transition"
          >
            <div className="text-xs uppercase tracking-wider text-[var(--amber)]">Today's top</div>
            <div className="font-bold text-lg mt-0.5">Beat {throne.name}</div>
            <div className="text-sm text-white/80">{throne.score.toLocaleString()} · full game, no timer</div>
          </button>
        )}

        {throne?.mine && (
          <div className="w-full mb-4 bg-[var(--card)]/90 text-[var(--cocoa)] p-4 rounded-2xl text-left shadow-md">
            <div className="text-xs uppercase tracking-wider text-[var(--amber-dim)]">You hold today</div>
            <div className="font-bold text-lg mt-0.5">{throne.score.toLocaleString()}</div>
            <div className="text-sm text-[var(--muted)]">
              {throne.behind > 0 ? `${throne.behind.toLocaleString()} ahead of the next person` : 'Nobody has touched you yet'}
            </div>
          </div>
        )}

        {/* Mark - Chase Target */}
        {mark && (
          <button
            onClick={() => startGame(mark.board)}
            className="w-full mb-4 bg-[var(--cocoa)] text-white p-4 rounded-2xl text-left shadow-lg active:scale-[0.98] transition"
          >
            <div className="text-xs uppercase tracking-wider text-[var(--amber)]">Chase</div>
            <div className="font-bold text-lg mt-0.5">Beat {mark.name}</div>
            <div className="text-sm text-white/80">{mark.score.toLocaleString()} · full game, no timer</div>
          </button>
        )}

        {/* Challenge */}
        {challenge && (
          <button
            onClick={() => startGame('duel')}
            className="w-full mb-4 bg-[var(--cocoa)] text-white p-4 rounded-2xl text-left shadow-lg active:scale-[0.98] transition"
          >
            <div className="text-xs uppercase tracking-wider text-white/60">Challenge</div>
            <div className="font-bold text-lg mt-0.5">{inviteId ? "Play friend challenge / view result" : `Beat ${challenge.from}`}</div>
            <div className="text-sm text-white/80">Score {challenge.score.toLocaleString()} · 60 seconds</div>
          </button>
        )}

        {/* Continue Card */}
        {pausedRun && pausedRun.state.score > 0 && (
          <article className="card-elevated p-4 mb-4 frame-legendary relative overflow-hidden" style={{ background: 'linear-gradient(145deg, var(--card), var(--ivory-2))' }}>
            <div className="flex items-start justify-between mb-3">
              <div>
                <p className="text-xs font-medium text-[var(--amber-dim)] uppercase tracking-wide">Continue Your Game</p>
                <h2 className="font-display text-xl font-bold text-[var(--cocoa)] mt-0.5">{pausedRun.mode.charAt(0).toUpperCase() + pausedRun.mode.slice(1)} Mode · Level {playerLevel}</h2>
              </div>
              <div className="w-14 h-14 rounded-xl bg-gradient-to-br from-[var(--amber)] to-[var(--amber-dim)] flex items-center justify-center text-[var(--cocoa)] font-display font-bold text-2xl shadow-lg">{playerLevel}</div>
            </div>

            <div className="grid grid-cols-4 gap-1.5 mb-3" style={{ background: 'rgba(0,0,0,0.03)', borderRadius: '0.5rem', padding: '0.5rem' }}>
              {pausedRun.state.grid.flat().slice(0, 16).map((val: number, i: number) => (
                <TilePreview key={i} value={val} size={4} />
              ))}
            </div>

            <div className="flex items-center justify-between text-sm">
              <div className="flex items-center gap-2">
                <span className="font-display font-bold text-[var(--cocoa)]">{pausedRun.state.score.toLocaleString()}</span>
                <span className="text-[var(--muted)]">pts</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="badge badge-gold">🏆 {bestTile || maxTile(pausedRun.state.grid)} Best Tile</span>
              </div>
            </div>

            <div className="progress-bar mt-3">
              <div className="progress-fill" style={{ width: `${progress}%` }}></div>
            </div>
            <p className="text-xs text-[var(--muted)] mt-1">{Math.round(progress)}% to Level {playerLevel + 1}</p>

            <button onClick={continueRun} className="btn-primary w-full mt-3" style={{ fontSize: '1rem', padding: '0.875rem' }}>Resume Game</button>
          </article>
        )}

        {/* Daily Challenge Card */}
        <article className="card-elevated p-4 mb-4">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[var(--emerald)] to-[var(--emerald-2)] flex items-center justify-center text-white">
                <Calendar size={20} />
              </div>
              <div>
                <p className="text-xs font-medium text-[var(--emerald)] uppercase tracking-wide">Daily Challenge</p>
                <h3 className="font-display font-semibold text-[var(--cocoa)]">{lagosDate()} — "Cascade"</h3>
              </div>
            </div>
            {!playedToday && <span className="badge badge-gold">New</span>}
          </div>
          <p className="text-sm text-[var(--muted)] mb-3">Fixed 6×6 board · resets at midnight, Lagos · {playedToday ? 'Played today' : 'Not played yet'}</p>
          <div className="flex gap-2">
            <button onClick={() => startGame('daily')} className="btn-primary flex-1">{playedToday ? 'Play Again' : 'Play Daily'}</button>
            <Link href="/leaderboard?board=daily" className="btn-secondary flex-1 text-center">View Leaderboard</Link>
          </div>
        </article>

        {/* Play with Friends Card */}
        <article className="card-elevated p-4 mb-4">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[var(--copper)] to-[var(--copper-2)] flex items-center justify-center text-white">
                <Swords size={20} />
              </div>
              <div>
                <p className="text-xs font-medium text-[var(--copper)] uppercase tracking-wide">Play with Friends</p>
                <h3 className="font-display font-semibold text-[var(--cocoa)]">Challenge someone</h3>
              </div>
            </div>
          </div>
          <p className="text-sm text-[var(--muted)] mb-3">Create a match, set a target score, and see who reaches it first.</p>
          <button onClick={() => router.push('/compete')} className="btn-primary w-full">Create Challenge</button>
        </article>

        {/* Quick Start */}
        <div className="card-elevated p-4 mb-4">
          <p className="text-xs font-medium text-[var(--muted)] uppercase tracking-wide mb-3">Quick Start</p>
          <div className="grid grid-cols-3 gap-2">
            <button onClick={() => startGame('easy')} className="btn-secondary py-3 text-sm">
              <div className="font-display font-semibold">Easy</div>
              <div className="text-xs text-[var(--muted)]">4×4</div>
            </button>
            <button onClick={() => startGame('normal')} className="btn-secondary py-3 text-sm">
              <div className="font-display font-semibold">Normal</div>
              <div className="text-xs text-[var(--muted)]">6×6</div>
            </button>
            <button onClick={() => startGame('hard')} className="btn-secondary py-3 text-sm">
              <div className="font-display font-semibold">Hard</div>
              <div className="text-xs text-[var(--muted)]">8×8</div>
            </button>
          </div>
        </div>

        {/* Navigation */}
        <div className="flex flex-wrap justify-center gap-6 text-sm font-medium text-[var(--muted)]">
          <Link href="/levels" className="hover:underline underline-offset-4">Levels</Link>
          <Link href="/leaderboard" className="hover:underline underline-offset-4">Leaderboard</Link>
          <Link href="/friends" className="hover:underline underline-offset-4">Friends</Link>
          <Link href="/messages" className="hover:underline underline-offset-4">Chat</Link>
          {user ? <Link href="/profile" className="hover:underline underline-offset-4">Profile</Link> : <Link href="/auth/login" className="hover:underline underline-offset-4">Sign In</Link>}
        </div>
      </div>
    </div>
  );
}

function maxTile(grid: any[][]): number {
  let max = 0;
  for (const row of grid) {
    for (const val of row) {
      if (val && val > max) max = val;
    }
  }
  return max;
}