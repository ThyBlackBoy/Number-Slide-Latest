'use client';

import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Users, Swords, Calendar, X, ChevronLeft, Plus, RefreshCw, MessageCircle } from 'lucide-react';
import { useVisiblePolling } from '@/lib/useVisiblePolling';

const supabase = createClient();

export default function CompetePage() {
  const router = useRouter();

  const [user, setUser] = useState<any>(null);
  const [username, setUsername] = useState('Player');
  const [playerLevel, setPlayerLevel] = useState(1);
  const [match, setMatch] = useState<any>(null);
  const [openMatches, setOpenMatches] = useState<any[]>([]);
  const [loadingLobby, setLoadingLobby] = useState(false);
  const [activeChallenge, setActiveChallenge] = useState<any>(null);
  const [challengeHistory, setChallengeHistory] = useState<any[]>([]);
  const [friends, setFriends] = useState<any[]>([]);
  const [creating, setCreating] = useState(false);
  const [formData, setFormData] = useState({
    opponent: '',
    targetScore: 200000,
    mode: 'hard',
    format: 'best3',
  });
  const [error, setError] = useState('');

  useEffect(() => {
    const loadUser = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return router.push('/auth/login');
      setUser(user);

      const { data: profile } = await supabase.from('profiles').select('level, highest_level, username').eq('id', user.id).single();
      if (profile) {
        setUsername(profile.username);
        setPlayerLevel(Math.max(profile.level || 1, profile.highest_level || 1));
      }

      loadOpenMatches();
      loadActiveChallenge();
      loadChallengeHistory();
      loadFriends();
    };
    loadUser();
  }, [supabase, router]);

  const loadOpenMatches = async () => {
    setLoadingLobby(true);
    const { data } = await supabase
      .from('matches')
      .select('*, profiles:creator_id(username)')
      .eq('status', 'waiting')
      .order('created_at', { ascending: false })
      .limit(10);
    setOpenMatches(data || []);
    setLoadingLobby(false);
  };

  const loadActiveChallenge = async () => {
    if (!user) return;
    const { data } = await supabase
      .from('matches')
      .select('*, profiles:creator_id(username), profiles2:opponent_id(username)')
      .eq('status', 'playing')
      .or(`creator_id.eq.${user.id},opponent_id.eq.${user.id}`)
      .order('started_at', { ascending: false })
      .limit(1);
    if (data && data[0]) {
      const m = data[0];
      const isCreator = m.creator_id === user.id;
      setActiveChallenge({
        ...m,
        isCreator,
        opponentName: isCreator ? m.profiles2?.username : m.profiles?.username,
        myScore: isCreator ? m.creator_score : m.opponent_score,
        theirScore: isCreator ? m.opponent_score : m.creator_score,
      });
    }
  };

  const loadChallengeHistory = async () => {
    if (!user) return;
    const { data } = await supabase
      .from('matches')
      .select('*, profiles:creator_id(username), profiles2:opponent_id(username)')
      .eq('status', 'finished')
      .or(`creator_id.eq.${user.id},opponent_id.eq.${user.id}`)
      .order('finished_at', { ascending: false })
      .limit(10);
    if (data) {
      const formatted = data.map((m) => {
        const isCreator = m.creator_id === user.id;
        const myScore = isCreator ? m.creator_score : m.opponent_score;
        const theirScore = isCreator ? m.opponent_score : m.creator_score;
        const opponentName = isCreator ? m.profiles2?.username : m.profiles?.username;
        let result: 'win' | 'lose' | 'draw' = 'draw';
        if (myScore > theirScore) result = 'win';
        else if (theirScore > myScore) result = 'lose';
        return { ...m, isCreator, myScore, theirScore, opponentName, result };
      });
      setChallengeHistory(formatted);
    }
  };

  const loadFriends = async () => {
    if (!user) return;
    const { data } = await supabase
      .from('friendships')
      .select('*')
      .or(`user_id.eq.${user.id},friend_id.eq.${user.id}`)
      .eq('status', 'accepted');
    if (!data) return;
    const ids = Array.from(new Set(data.flatMap((f: any) => [f.user_id, f.friend_id]).filter((id: string) => id !== user.id)));
    const { data: people } = await supabase.from('profiles').select('id, username, level').in('id', ids);
    const nameMap = new Map(people?.map((p: any) => [p.id, p]) || []);
    const friendsList = data.map((f: any) => {
      const otherId = f.user_id === user.id ? f.friend_id : f.user_id;
      return { ...f, other: nameMap.get(otherId) || { id: otherId, username: 'Player', level: 1 } };
    });
    setFriends(friendsList);
  };

  const createMatch = async () => {
    if (!user || creating) return;
    setCreating(true);
    setError('');

    const { data, error } = await supabase
      .from('matches')
      .insert({ creator_id: user.id, status: 'waiting', time_limit: 60 })
      .select()
      .single();

    if (error) {
      setError('Error creating match');
      setCreating(false);
      return;
    }

    if (data) {
      setMatch(data);
      setCreating(false);

      if (matchRoomChannel.current) void supabase.removeChannel(matchRoomChannel.current);
      const channel = supabase
        .channel(`match_room_${data.id}`)
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'matches', filter: `id=eq.${data.id}` },
          async (payload: any) => {
            if (payload.new?.status === 'playing') {
              supabase.removeChannel(channel);
              const { data: updated } = await supabase
                .from('matches')
                .select('*, profiles:opponent_id(username)')
                .eq('id', data.id)
                .single();
              if (updated) {
                setMatch(updated);
                if (updated.profiles?.username) setActiveChallenge({
                  ...updated,
                  isCreator: true,
                  opponentName: updated.profiles.username,
                  myScore: 0,
                  theirScore: 0,
                });
                router.push('/game?mode=pvp');
              }
            }
          }
        )
        .subscribe();
      matchRoomChannel.current = channel;
    }
  };

  let matchRoomChannel: RealtimeChannel | null = null;

  const joinMatch = async (matchId: string) => {
    if (!user) return;
    const { data, error } = await supabase
      .from('matches')
      .update({ opponent_id: user.id, status: 'playing', started_at: new Date().toISOString() })
      .eq('id', matchId)
      .eq('status', 'waiting')
      .select('*, profiles:creator_id(username)')
      .single();

    if (error || !data) {
      setError('Match is no longer available');
      loadOpenMatches();
      return;
    }

    setMatch(data);
    if (data.profiles?.username) {
      setActiveChallenge({
        ...data,
        isCreator: false,
        opponentName: data.profiles.username,
        myScore: 0,
        theirScore: 0,
      });
    }
    router.push('/game?mode=pvp');
  };

  const sendChallenge = async () => {
    if (!user || !formData.opponent) return;
    setError('');

    const { data, error } = await supabase
      .from('matches')
      .insert({
        creator_id: user.id,
        opponent_id: formData.opponent,
        status: 'waiting',
        time_limit: formData.format === 'timed' ? 300 : 60,
      })
      .select()
      .single();

    if (error) {
      setError('Could not send challenge');
      return;
    }

    if (data) {
      await supabase.from('notifications').insert({
        user_id: formData.opponent,
        type: 'challenge',
        title: 'New Challenge',
        body: `${username} challenged you to a ${formData.targetScore.toLocaleString()} match`,
        from_user_id: user.id,
      });
      setFormData({ ...formData, opponent: '', targetScore: 200000 });
      loadOpenMatches();
      loadFriends();
    }
  };

  return (
    <div className="ns-stage min-h-screen pb-24">
      <div className="max-w-md mx-auto px-4 pt-4">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <Link href="/" className="text-sm font-medium text-[var(--muted)]">
            <ChevronLeft size={20} />
          </Link>
          <div className="flex items-center gap-2">
            <Link href="/messages" className="w-10 h-10 rounded-full bg-[var(--card)]/80 flex items-center justify-center shadow-sm">
              <MessageCircle size={20} className="text-[var(--cocoa)]" />
            </Link>
          </div>
        </div>

        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-gradient-to-br from-[var(--copper)] to-[var(--copper-2)] text-white text-2xl shadow-lg mb-3">
            <Swords size={28} />
          </div>
          <h1 className="font-display text-2xl font-extrabold text-[var(--cocoa)]">Compete</h1>
          <p className="text-sm text-[var(--muted)] mt-1">Challenge friends or find a match</p>
        </div>

        {/* Active Challenge */}
        {activeChallenge && (
          <article className="card-elevated p-4 mb-6 relative overflow-hidden" style={{ background: 'linear-gradient(145deg, var(--card), var(--ivory-2))', border: '2px solid var(--amber)' }}>
            <div className="relative flex items-center justify-between mb-4">
              <div className="flex items-center gap-3">
                <div className="w-14 h-14 rounded-xl bg-gradient-to-br from-[var(--amber)] to-[var(--amber-dim)] flex items-center justify-center text-[var(--cocoa)] font-display font-bold text-xl">YOU</div>
                <div>
                  <p className="text-xs text-[var(--muted)] uppercase tracking-wide">Your Turn</p>
                  <h3 className="font-display text-lg font-bold text-[var(--cocoa)]">{username}</h3>
                </div>
              </div>
              <div className="text-center">
                <p className="text-xs text-[var(--muted)] uppercase tracking-wide">Target</p>
                <p className="font-display text-2xl font-bold text-[var(--amber-dim)]">{activeChallenge.time_limit === 300 ? '5:00' : '60s'}</p>
              </div>
              <div className="flex items-center gap-3 text-right">
                <div>
                  <p className="text-xs text-[var(--muted)] uppercase tracking-wide">Opponent</p>
                  <h3 className="font-display text-lg font-bold text-[var(--cocoa)]">{activeChallenge.opponentName}</h3>
                </div>
                <div className="w-14 h-14 rounded-xl bg-gradient-to-br from-[var(--steel)] to-[var(--steel-2)] flex items-center justify-center text-white font-display font-bold text-xl">
                  {activeChallenge.opponentName?.slice(0,2).toUpperCase() || '??'}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 mb-4">
              <div className="card-elevated p-3 text-center" style={{ background: 'var(--ivory-2)' }}>
                <p className="text-xs text-[var(--muted)] uppercase tracking-wide">Your Score</p>
                <p className="font-display text-xl font-bold text-[var(--cocoa)]">{activeChallenge.myScore.toLocaleString()}</p>
              </div>
              <div className="card-elevated p-3 text-center" style={{ background: 'var(--ivory-2)' }}>
                <p className="text-xs text-[var(--muted)] uppercase tracking-wide">Their Score</p>
                <p className="font-display text-xl font-bold text-[var(--cocoa)]">{activeChallenge.theirScore.toLocaleString()}</p>
              </div>
            </div>

            <div className="flex gap-2">
              <Link href="/game?mode=pvp" className="btn-primary flex-1 text-center" style={{ fontSize: '1rem' }}>Play Your Turn</Link>
              <button className="btn-secondary">Forfeit</button>
            </div>

            <p className="text-xs text-center text-[var(--muted)] mt-3">60 seconds per turn · Higher score wins · Best of 3</p>
          </article>
        )}

        {/* Challenge History */}
        <div className="card-elevated p-4 mb-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-display font-semibold text-[var(--cocoa)]">Recent Challenges</h3>
            <button onClick={loadChallengeHistory} className="btn-ghost text-sm">
              <RefreshCw size={16} className="mr-1" /> Refresh
            </button>
          </div>
          <div className="space-y-3">
            {challengeHistory.length === 0 ? (
              <p className="text-center text-[var(--muted)] py-4">No completed challenges yet</p>
            ) : (
              challengeHistory.map((m) => (
                <article key={m.id} className="flex items-center justify-between p-3 rounded-lg bg-[var(--ivory-2)]">
                  <div className="flex items-center gap-3">
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center text-white text-xs font-bold ${
                      m.result === 'win' ? 'bg-[var(--emerald)]' : m.result === 'lose' ? 'bg-[var(--ruby)]' : 'bg-[var(--amber)]'
                    }`}>
                      {m.result === 'win' ? 'W' : m.result === 'lose' ? 'L' : 'D'}
                    </div>
                    <div>
                      <p className="font-medium text-[var(--cocoa)]">vs {m.opponentName}</p>
                      <p className="text-xs text-[var(--muted)]">
                        {m.result === 'win' ? 'Won' : m.result === 'lose' ? 'Lost' : 'Drew'}
                        {m.myScore.toLocaleString()} vs {m.theirScore.toLocaleString()} · {new Date(m.finished_at).toLocaleDateString()}
                      </p>
                    </div>
                  </div>
                  <span className={`badge ${m.result === 'win' ? 'badge-gold' : m.result === 'lose' ? 'badge-bronze' : 'badge-silver'}`}>
                    {m.result === 'win' ? 'Winner' : m.result === 'lose' ? 'Runner-up' : 'Draw'}
                  </span>
                </article>
              ))
            )}
          </div>
        </div>

        {/* Create Challenge */}
        <article className="card-elevated p-4 mb-6">
          <h3 className="font-display font-semibold text-[var(--cocoa)] mb-4">Create New Challenge</h3>
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-[var(--cocoa)] mb-1">Opponent</label>
              <select
                value={formData.opponent}
                onChange={(e) => setFormData({ ...formData, opponent: e.target.value })}
                className="input-field"
                aria-label="Select opponent"
              >
                <option value="">Search friends...</option>
                {friends.map((f) => (
                  <option key={f.other.id} value={f.other.id}>
                    {f.other.username} — Level {f.other.level}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--cocoa)] mb-1">Target Score</label>
              <input
                type="number"
                value={formData.targetScore}
                onChange={(e) => setFormData({ ...formData, targetScore: Number(e.target.value) })}
                className="input-field"
                placeholder="e.g., 200000"
                min="10000"
                step="10000"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--cocoa)] mb-1">Mode</label>
              <div className="flex gap-2">
                {['hard', 'normal', 'easy'].map((m) => (
                  <button
                    key={m}
                    onClick={() => setFormData({ ...formData, mode: m as any })}
                    className={`btn-secondary flex-1 py-2 text-sm ${formData.mode === m ? 'active' : ''}`}
                    data-mode={m}
                  >
                    {m.charAt(0).toUpperCase() + m.slice(1)} {m === 'hard' ? '(8×8)' : m === 'normal' ? '(6×6)' : '(4×4)'}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--cocoa)] mb-1">Format</label>
              <div className="flex gap-2">
                {['best3', 'single', 'timed'].map((f) => (
                  <button
                    key={f}
                    onClick={() => setFormData({ ...formData, format: f as any })}
                    className={`btn-secondary flex-1 py-2 text-sm ${formData.format === f ? 'active' : ''}`}
                    data-format={f}
                  >
                    {f === 'best3' ? 'Best of 3' : f === 'single' ? 'Single Round' : 'Timed (5 min)'}
                  </button>
                ))}
              </div>
            </div>
            {error && <p className="text-sm text-[var(--ruby)]">{error}</p>}
            <button
              onClick={sendChallenge}
              disabled={!formData.opponent || creating}
              className="btn-primary w-full"
              style={{ fontSize: '1rem', padding: '0.875rem' }}
            >
              {creating ? 'Sending...' : 'Send Challenge'}
            </button>
          </div>
        </article>

        {/* Open Matches */}
        <div className="card-elevated p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-display font-semibold text-[var(--cocoa)]">Open Matches</h3>
            <button onClick={loadOpenMatches} className="btn-ghost text-sm">
              <RefreshCw size={16} className="mr-1" /> Refresh
            </button>
          </div>
          {loadingLobby ? (
            <p className="text-sm text-[var(--muted)]">Loading…</p>
          ) : openMatches.length === 0 ? (
            <div className="bg-[var(--ivory-2)] rounded-2xl p-6 text-center text-sm text-[var(--muted)]">
              No open matches right now. Create a challenge to play with a friend.
            </div>
          ) : (
            <div className="space-y-2.5">
              {openMatches.map((m) => (
                <button
                  key={m.id}
                  onClick={() => joinMatch(m.id)}
                  className="w-full bg-[var(--card)]/90 backdrop-blur rounded-2xl p-4 flex items-center justify-between shadow-md border border-[var(--border)] active:scale-[0.98] transition"
                >
                  <div className="text-left">
                    <div className="font-semibold text-[var(--cocoa)]">{m.profiles?.username || 'Player'}</div>
                    <div className="text-xs text-[var(--muted)]">60 second match</div>
                  </div>
                  <span className="bg-[var(--cocoa)] text-white text-sm px-4 py-1.5 rounded-full font-medium">Join</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

type RealtimeChannel = any;