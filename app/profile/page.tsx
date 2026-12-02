'use client';

import { useEffect, useState, type ChangeEvent } from 'react';
import { createClient } from '@/lib/supabase';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import Achievements from '@/components/Achievements';
import { getRank, STATES } from '@/lib/levels';
import { tileLook } from '@/lib/tileLook';
import { Camera, Bell, Pencil, X, LogOut, MessageCircle, ChevronLeft, Award, Sparkles } from 'lucide-react';

const PRESET_AVATARS = ['😎', '🔥', '👑', '🚀', '🦁', '🐉', '⚡', '🎯', '🌟', '💎'];

function readStreak(): number {
  try {
    const raw = localStorage.getItem('ns_streak');
    if (!raw) return 0;
    const saved = JSON.parse(raw) as { date?: string; count?: number };
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
    const yesterday = new Date(Date.now() - 86400000).toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
    return saved.date === today || saved.date === yesterday ? Number(saved.count) || 0 : 0;
  } catch {
    return 0;
  }
}

function SettingRow({ label, hint, on, onClick }: { label: string; hint: string; on: boolean; onClick: () => void }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3 border-b border-[var(--border)]">
      <div>
        <div className="text-sm font-semibold text-[var(--cocoa)]">{label}</div>
        <div className="text-xs text-[var(--muted)]">{hint}</div>
      </div>
      <button
        onClick={onClick}
        className={`w-12 h-7 rounded-full p-1 shrink-0 transition ${on ? 'bg-[var(--cocoa)]' : 'bg-[var(--border)]'}`}
        aria-label={label}
      >
        <span className={`block w-5 h-5 rounded-full bg-white shadow transition ${on ? 'translate-x-5' : ''}`} />
      </button>
    </div>
  );
}

export default function ProfilePage() {
  const [user, setUser] = useState<any>(null);
  const [profile, setProfile] = useState<any>(null);
  const [scores, setScores] = useState<any[]>([]);
  const [best, setBest] = useState(0);
  const [highest, setHighest] = useState(0);
  const [gameCount, setGameCount] = useState(0);
  const [streak, setStreak] = useState(0);
  const [soundOn, setSoundOn] = useState(true);
  const [musicOn, setMusicOn] = useState(false);
  const [hapticsOn, setHapticsOn] = useState(true);
  const [animationsOn, setAnimationsOn] = useState(true);
  const [stateName, setStateName] = useState('');
  const [avatar, setAvatar] = useState('😎');
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  const [editingUsername, setEditingUsername] = useState(false);
  const [usernameInput, setUsernameInput] = useState('');
  const [usernameMsg, setUsernameMsg] = useState('');
  const [savingUsername, setSavingUsername] = useState(false);

  const [notifications, setNotifications] = useState<any[]>([]);
  const [showNotifs, setShowNotifs] = useState(false);
  const unreadCount = notifications.filter((n) => !n.read).length;

  const router = useRouter();
  const supabase = createClient();

  useEffect(() => {
    const savedSound = localStorage.getItem('soundOn');
    if (savedSound !== null) setSoundOn(savedSound === 'true');
    setMusicOn(localStorage.getItem('musicOn') === 'true');
    setHapticsOn(localStorage.getItem('hapticsOn') !== 'false');
    setAnimationsOn(localStorage.getItem('animationsOn') !== 'false');
    setStateName(localStorage.getItem('ns_state') || '');
    const savedAvatar = localStorage.getItem('avatar');
    if (savedAvatar) setAvatar(savedAvatar);
    setStreak(readStreak());

    const load = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return router.push('/auth/login');
      setUser(user);

      const { data: profileData } = await supabase.from('profiles').select('*').eq('id', user.id).single();
      setProfile(profileData);
      setUsernameInput(profileData?.username || '');
      if (!profileData?.username) setEditingUsername(true);

      const { data: scoreData } = await supabase
        .from('scores')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(20);
      const { data: dailyData } = await supabase
        .from('daily_scores')
        .select('*')
        .eq('user_id', user.id)
        .order('challenge_date', { ascending: false })
        .limit(20);
      const dailyRows = (dailyData || []).map((row: any) => ({
        ...row,
        mode: 'daily',
        created_at: row.challenge_date,
      }));
      const recent = [...(scoreData || []), ...dailyRows]
        .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
      setScores(recent.slice(0, 8));

      const [
        { data: bestScores },
        { data: bestDailyScores },
        { data: bestTiles },
        { data: bestDailyTiles },
      ] = await Promise.all([
        supabase.from('scores').select('score').eq('user_id', user.id).order('score', { ascending: false }).limit(1),
        supabase.from('daily_scores').select('score').eq('user_id', user.id).order('score', { ascending: false }).limit(1),
        supabase.from('scores').select('max_tile').eq('user_id', user.id).order('max_tile', { ascending: false }).limit(1),
        supabase.from('daily_scores').select('max_tile').eq('user_id', user.id).order('max_tile', { ascending: false }).limit(1),
      ]);
      const allTimeRows = [...(bestScores || []), ...(bestDailyScores || [])];
      const allTimeTileRows = [...(bestTiles || []), ...(bestDailyTiles || [])];
      const localBest = Number(localStorage.getItem('ns_best') || 0);
      const bestScore = Math.max(localBest, 0, ...recent.map((row) => Number(row.score) || 0), ...allTimeRows.map((row) => Number(row.score) || 0));
      const bestTile = Math.max(0, ...recent.map((row) => Number(row.max_tile) || 0), ...allTimeTileRows.map((row) => Number(row.max_tile) || 0));
      setBest(bestScore);
      setHighest(bestTile);
      setGameCount(recent.length);

      await loadNotifications(user.id);
      setLoading(false);
    };
    load();
  }, [supabase, router]);

  const loadNotifications = async (userId: string) => {
    const { data } = await supabase
      .from('notifications')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(30);
    setNotifications(data || []);
  };

  const markAllRead = async () => {
    if (!user) return;
    await supabase.from('notifications').update({ read: true }).eq('user_id', user.id).eq('read', false);
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  };

  const acceptRequest = async (note: any) => {
    if (!user || !note.from_user_id) return;
    const { data: accepted, error } = await supabase
      .from('friendships')
      .update({ status: 'accepted' })
      .eq('user_id', note.from_user_id)
      .eq('friend_id', user.id)
      .eq('status', 'pending')
      .select('id');
    if (error || !accepted?.length) {
      setUsernameMsg('Could not accept. Try again from Friends.');
      return;
    }
    await supabase.from('notifications').insert({
      user_id: note.from_user_id,
      type: 'friend_accepted',
      title: 'Friend request accepted',
      body: `${profile?.username || 'Someone'} accepted your friend request`,
      from_user_id: user.id,
    });
    setNotifications((prev) => prev.map((n) => (n.id === note.id ? { ...n, type: 'friend_done', read: true } : n)));
  };

  const saveUsername = async () => {
    const name = usernameInput.trim();
    if (!name) { setUsernameMsg('Username cannot be empty'); return; }
    if (name.length < 3) { setUsernameMsg('At least 3 characters'); return; }
    if (!/^[a-zA-Z0-9_]+$/.test(name)) { setUsernameMsg('Only letters, numbers and underscore'); return; }

    setSavingUsername(true);
    setUsernameMsg('');

    const { data: existing } = await supabase
      .from('profiles')
      .select('id')
      .ilike('username', name)
      .neq('id', user.id)
      .maybeSingle();

    if (existing) {
      setUsernameMsg('Username already taken');
      setSavingUsername(false);
      return;
    }

    const { error } = await supabase.from('profiles').update({ username: name }).eq('id', user.id);

    if (error) {
      setUsernameMsg('Could not save. Try again.');
    } else {
      setProfile((p: any) => ({ ...p, username: name }));
      setEditingUsername(false);
      setUsernameMsg('');
    }
    setSavingUsername(false);
  };

  const toggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    localStorage.setItem('soundOn', String(next));
  };

  const toggleMusic = () => {
    const next = !musicOn;
    setMusicOn(next);
    localStorage.setItem('musicOn', String(next));
  };

  const toggleHaptics = () => {
    const next = !hapticsOn;
    setHapticsOn(next);
    localStorage.setItem('hapticsOn', String(next));
  };

  const toggleAnimations = () => {
    const next = !animationsOn;
    setAnimationsOn(next);
    localStorage.setItem('animationsOn', String(next));
  };

  const selectAvatar = (emoji: string) => {
    setAvatar(emoji);
    localStorage.setItem('avatar', emoji);
  };

  const handleUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      setAvatar(result);
      localStorage.setItem('avatar', result);
    };
    reader.readAsDataURL(file);
  };

  const signOut = async () => {
    await supabase.auth.signOut();
    router.push('/');
    router.refresh();
  };

  const copyChallenge = async () => {
    const name = profile?.username || 'player';
    const origin = window.location.origin;
    const title = getRank(highest);
    const text = `Number Slide\n${name} is ${title.name}${stateName ? ` · ${stateName}` : ''}\nFit you beat ${best.toLocaleString()}?\n${origin}/?beat=${best}&from=${encodeURIComponent(name)}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setUsernameMsg('Could not copy. Try again.');
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg)]">
        <div className="text-center">
          <div className="text-4xl mb-4">👤</div>
          <p className="text-[var(--muted)]">Loading profile...</p>
        </div>
      </div>
    );
  }

  const level = profile?.level || 1;
  const rank = getRank(highest);

  return (
    <div className="ns-stage min-h-screen pb-24">
      <div className="max-w-md mx-auto px-4 pt-4">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <Link href="/" className="text-[var(--cocoa)] text-sm font-semibold flex items-center gap-1">
            <ChevronLeft size={20} />
            Back to Game
          </Link>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                setShowNotifs(!showNotifs);
                if (!showNotifs) markAllRead();
              }}
              className="relative w-11 h-11 rounded-full bg-[var(--card)]/80 shadow flex items-center justify-center"
            >
              <Bell size={18} className="text-[var(--cocoa)]" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 bg-[var(--ruby)] text-white text-[10px] min-w-5 h-5 px-1 rounded-full flex items-center justify-center font-bold">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>
            <Link href="/messages" className="w-11 h-11 rounded-full bg-[var(--card)]/80 shadow flex items-center justify-center">
              <MessageCircle size={18} className="text-[var(--cocoa)]" />
            </Link>
          </div>
        </div>

        {showNotifs && (
          <div className="mb-6 card-elevated overflow-hidden max-h-80 overflow-y-auto">
            <div className="px-5 py-3 border-b border-[var(--border)] font-semibold text-[var(--cocoa)] flex justify-between items-center">
              <span>Notifications</span>
              <button onClick={() => setShowNotifs(false)} className="text-[var(--muted)]">
                <X size={18} />
              </button>
            </div>
            {notifications.length === 0 ? (
              <p className="p-5 text-sm text-[var(--muted)] text-center">Nothing yet</p>
            ) : (
              notifications.map((n) => (
                <div key={n.id} className={`px-5 py-3 border-b border-[var(--border)] last:border-0 ${!n.read ? 'bg-[var(--amber)]/5' : ''}`}>
                  <div className="font-medium text-sm text-[var(--cocoa)]">{n.title}</div>
                  {n.body && <div className="text-xs text-[var(--muted)] mt-0.5">{n.body}</div>}
                  {n.type === 'friend_request' && (
                    <button onClick={() => acceptRequest(n)} className="mt-2 bg-[var(--emerald)] text-white text-xs font-bold px-3 py-1.5 rounded-full">
                      Accept
                    </button>
                  )}
                  <div className="text-[11px] text-[var(--muted)] mt-1">{new Date(n.created_at).toLocaleString()}</div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Player Card */}
        <article className="card-elevated p-4 mb-6 relative overflow-hidden" style={{ background: 'linear-gradient(145deg, var(--card), var(--ivory-2))' }}>
          <div className="absolute top-0 right-0 w-32 h-32 opacity-5" style={{ background: 'radial-gradient(circle, var(--amber) 0%, transparent 70%)' }}></div>
          <div className="relative flex items-center gap-4">
            <div className="w-20 h-20 rounded-2xl bg-gradient-to-br from-[var(--amber)] to-[var(--amber-dim)] flex items-center justify-center text-[var(--cocoa)] font-display font-bold text-3xl">
              {avatar.startsWith('data:') ? <img src={avatar} alt="avatar" className="w-full h-full object-cover rounded-2xl" /> : avatar}
            </div>
            <div className="flex-1">
              <div className="flex items-center gap-2 mb-1">
                <h2 className="font-display text-xl font-bold text-[var(--cocoa)]">{profile?.username || 'Set username'}</h2>
                <span className="badge badge-gold">{rank.name}</span>
              </div>
              <p className="text-sm text-[var(--muted)]">{rank.line}{stateName ? ` · ${stateName}` : ''}</p>
              <div className="flex items-center gap-4 mt-2 text-sm">
                <span className="text-[var(--muted)]">Best {best.toLocaleString()}</span>
                <span className="text-[var(--muted)]">Level {level}</span>
                {highest > 0 && <span className="text-[var(--amber-dim)] font-medium">Top tile {highest.toLocaleString()}</span>}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 mt-4 pt-4 border-t border-[var(--border)]">
            <div className="text-center">
              <p className="font-display text-2xl font-bold text-[var(--cocoa)]">{best.toLocaleString()}</p>
              <p className="text-xs text-[var(--muted)]">Best Score</p>
            </div>
            <div className="text-center">
              <p className="font-display text-2xl font-bold text-[var(--cocoa)]">{highest || 2}</p>
              <p className="text-xs text-[var(--muted)]">Best Tile</p>
            </div>
            <div className="text-center">
              <p className="font-display text-2xl font-bold text-[var(--cocoa)]">{level}</p>
              <p className="text-xs text-[var(--muted)]">Highest Level</p>
            </div>
          </div>
        </article>

        {/* Real achievements and equipable player title */}
        <section className="mb-6" aria-label="Achievements">
          <Achievements userId={user.id} />
        </section>

        {/* Leaderboard Frames Preview */}
        <article className="card-elevated p-4 mb-6">
          <h3 className="font-display font-semibold text-[var(--cocoa)] mb-3 flex items-center gap-2">
            <Sparkles size={20} className="text-[var(--amber)]" />
            Leaderboard Frames
          </h3>
          <div className="flex justify-center gap-4">
            <div className="frame-legendary p-4 text-center min-w-[100px]">
              <div className="crown">👑</div>
              <p className="font-display font-bold text-[var(--cocoa)] mt-2">Legendary</p>
              <p className="text-xs text-[var(--muted)]">#1</p>
            </div>
            <div className="frame-elite p-4 text-center min-w-[100px]">
              <p className="font-display font-bold text-[var(--cocoa)] mt-2">Elite</p>
              <p className="text-xs text-[var(--muted)]">#2</p>
            </div>
            <div className="frame-champion p-4 text-center min-w-[100px]">
              <p className="font-display font-bold text-[var(--cocoa)] mt-2">Champion</p>
              <p className="text-xs text-[var(--muted)]">#3</p>
            </div>
          </div>
        </article>

        {/* Challenge a Friend */}
        <button
          onClick={copyChallenge}
          className="w-full btn-primary mb-6"
          style={{ fontSize: '1rem', padding: '0.875rem' }}
        >
          {copied ? 'Copied. Send it.' : 'Challenge a friend'}
        </button>

        {/* Look */}
        <article className="card-elevated p-4 mb-6">
          <h2 className="text-xs uppercase tracking-[0.16em] text-[var(--muted)] font-semibold mb-3">Look</h2>
          <div className="flex flex-wrap gap-2">
            {PRESET_AVATARS.map((e) => (
              <button
                key={e}
                onClick={() => selectAvatar(e)}
                className={`w-12 h-12 rounded-full text-2xl flex items-center justify-center transition ${
                  avatar === e ? 'bg-[var(--amber)]/20 ring-2 ring-[var(--amber)]' : 'bg-[var(--ivory-2)]'
                }`}
              >
                {e}
              </button>
            ))}
          </div>
          <label className="mt-3 inline-flex items-center gap-2 text-sm font-medium text-[var(--cocoa)] cursor-pointer">
            <Camera size={16} />
            <span>Upload your own photo</span>
            <input type="file" accept="image/*" onChange={handleUpload} className="hidden" />
          </label>
        </article>

        {/* Recent Games */}
        <article className="card-elevated p-4 mb-6">
          <h2 className="text-xs uppercase tracking-[0.16em] text-[var(--muted)] font-semibold mb-2">Recent</h2>
          {scores.length === 0 ? (
            <p className="text-sm text-[var(--muted)]">No games yet.</p>
          ) : (
            <div>
              {scores.slice(0, 6).map((s) => (
                <div key={s.id} className="flex items-center gap-3 py-2.5 border-b border-[var(--border)] last:border-0">
                  <div
                    style={tileLook(s.max_tile || null)}
                    className="w-10 h-10 rounded-xl text-xs font-extrabold flex items-center justify-center shrink-0"
                  >
                    {s.max_tile || '·'}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-[var(--cocoa)] capitalize">{s.mode || 'Game'}</div>
                    <div className="text-[11px] text-[var(--muted)]">
                      {s.created_at ? new Date(s.created_at).toLocaleDateString() : ''}
                    </div>
                  </div>
                  <div className="font-extrabold text-[var(--cocoa)] tabular-nums">{s.score.toLocaleString()}</div>
                </div>
              ))}
            </div>
          )}
        </article>

        {/* Settings */}
        <article className="card-elevated p-4 mb-6">
          <h2 className="text-xs uppercase tracking-[0.16em] text-[var(--muted)] font-semibold mb-2 mt-4">Settings</h2>
          <SettingRow label="Sound effects" hint="Tiles and merges" on={soundOn} onClick={toggleSound} />
          <SettingRow label="Music" hint="Quiet background while you play" on={musicOn} onClick={toggleMusic} />
          <SettingRow label="Vibration" hint="A small buzz when tiles merge" on={hapticsOn} onClick={toggleHaptics} />
          <SettingRow label="Animations" hint="The flip when numbers combine" on={animationsOn} onClick={toggleAnimations} />
          <div className="flex items-center justify-between py-3 border-b border-[var(--border)]">
            <div>
              <div className="text-sm font-medium text-[var(--cocoa)]">Account</div>
              <div className="text-xs text-[var(--muted)] truncate max-w-[220px]">{user?.email}</div>
            </div>
          </div>
          <button
            onClick={signOut}
            className="mt-4 w-full text-sm font-semibold text-[var(--ruby)] flex items-center justify-center gap-2 py-3 rounded-2xl bg-[var(--ruby)]/10"
          >
            <LogOut size={15} /> Sign out
          </button>
        </article>

        {/* Security Link */}
        <Link href="/auth/security" className="block bg-[var(--card)] rounded-2xl p-4 font-semibold text-[var(--cocoa)] border border-[var(--border)]">
          <div className="flex items-center gap-2">
            <Award size={20} className="text-[var(--amber)]" />
            <span>Account security and two-factor authentication</span>
          </div>
        </Link>
      </div>
    </div>
  );
}