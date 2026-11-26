'use client';

import { useEffect, useLayoutEffect, useState, useCallback, useRef, type CSSProperties } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase';
import {
  GameState,
  initializeGame,
  playMove,
  applySwap,
  applyDelete,
  applyBomb,
  canMove,
  legalMoveCount,
  maxTile,
  todaySeed,
  lagosDate,
  Grid,
  Dir,
  boardSizeFor,
} from '@/lib/gameLogic';
import { getTargetScore, getLevelReward, getLevelTitle } from '@/lib/levels';
import { useVisiblePolling } from '@/lib/useVisiblePolling';
import { publishStanding, type Standing } from '@/lib/standings';
import { Undo2, RotateCcw, Volume2, VolumeX, Calendar, Swords, Users, MessageCircle, Sun, Moon } from 'lucide-react';
import Link from 'next/link';

interface HistoryItem {
  grid: Grid;
  score: number;
  undosLeft: number;
  swapsLeft: number;
  deletesLeft: number;
  bombsLeft: number;
  maxTileSeen: number;
  rngState: number;
}

type Mode = 'easy' | 'normal' | 'hard' | 'classic' | 'daily' | 'pvp' | 'duel';
type Screen = 'home' | 'pvp-lobby' | 'playing';
type Tool = 'swap' | 'delete' | 'bomb' | null;

const MODE_CONFIG = {
  classic: { label: 'Classic', emoji: '🎮', desc: '4×4 · no power-ups' },
  easy: { label: 'Easy', emoji: '😊', desc: '4×4' },
  normal: { label: 'Normal', emoji: '😎', desc: '6×6' },
  hard: { label: 'Hard', emoji: '🔥', desc: '8×8' },
  daily: { label: 'Daily Challenge', emoji: '📅', desc: 'Same board for everyone today' },
  pvp: { label: 'Vs Player', emoji: '⚔️', desc: 'Timed 1v1 match' },
  duel: { label: 'Beat Score', emoji: '🎯', desc: '60 seconds' },
};

function getTileStyle(value: number | null): CSSProperties {
  if (!value) return { backgroundColor: '#cdc1b4', color: 'transparent' };
  const map: Record<number, { bg: string; color: string }> = {
    2: { bg: '#eee4da', color: '#776e65' },
    4: { bg: '#ede0c8', color: '#776e65' },
    8: { bg: '#f2b179', color: '#ffffff' },
    16: { bg: '#f59563', color: '#ffffff' },
    32: { bg: '#f67c5f', color: '#ffffff' },
    64: { bg: '#f65e3b', color: '#ffffff' },
    128: { bg: '#edcf72', color: '#ffffff' },
    256: { bg: '#edcc61', color: '#ffffff' },
    512: { bg: '#edc850', color: '#ffffff' },
    1024: { bg: '#edc53f', color: '#ffffff' },
    2048: { bg: '#edc22e', color: '#ffffff' },
  };
  const style = map[value] || { bg: '#3c3a32', color: '#ffffff' };
  return { backgroundColor: style.bg, color: style.color };
}

// Depth is earned: the further up the ladder a tile is, the higher it sits.
// 0 = empty cell, 1 = starting tiles, 4 = 2048 and beyond.
function tileTier(value: number | null): string {
  if (!value) return '0';
  if (value <= 4) return '1';
  if (value <= 64) return '2';
  if (value <= 1024) return '3';
  return '4';
}

type TileIdGrid = (number | null)[][];

function buildTileIdGrid(grid: Grid, allocateId: () => number): TileIdGrid {
  return grid.map((row) => row.map((value) => value === null ? null : allocateId()));
}

function slideTileIds(grid: Grid, tileIds: TileIdGrid, dir: Dir): { ids: TileIdGrid; mergedIndices: number[] } {
  const size = grid.length || 4;
  const ids: TileIdGrid = Array.from({ length: size }, () => Array(size).fill(null));
  const mergedIndices: number[] = [];

  for (let line = 0; line < size; line++) {
    const coordinates: [number, number][] = Array.from({ length: size }, (_, offset) => {
      if (dir === 'left') return [line, offset];
      if (dir === 'right') return [line, size - 1 - offset];
      if (dir === 'up') return [offset, line];
      return [size - 1 - offset, line];
    });
    const tiles = coordinates.flatMap(([row, col]) => {
      const value = grid[row][col];
      if (value === null) return [];
      return [{ value, id: tileIds[row]?.[col] ?? row * size + col + 1 }];
    });
    const compacted: { value: number; id: number }[] = [];

    for (let index = 0; index < tiles.length; index++) {
      if (index + 1 < tiles.length && tiles[index].value === tiles[index + 1].value) {
        compacted.push({ value: tiles[index].value * 2, id: tiles[index].id });
        const [row, col] = coordinates[compacted.length - 1];
        mergedIndices.push(row * size + col);
        index++;
      } else {
        compacted.push(tiles[index]);
      }
    }

    compacted.forEach((tile, index) => {
      const [row, col] = coordinates[index];
      ids[row][col] = tile.id;
    });
  }

  return { ids, mergedIndices };
}

function readStreak(): number {
  try {
    const raw = localStorage.getItem('ns_streak');
    if (!raw) return 0;
    const saved = JSON.parse(raw) as { date: string; count: number };
    return saved.date === lagosDate() || saved.date === lagosDate(new Date(Date.now() - 86400000))
      ? saved.count
      : 0;
  } catch {
    return 0;
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  ctx.fill();
}

function touchStreak(): number {
  const today = lagosDate();
  const yesterday = lagosDate(new Date(Date.now() - 86400000));
  let count = 1;
  try {
    const raw = localStorage.getItem('ns_streak');
    if (raw) {
      const saved = JSON.parse(raw) as { date: string; count: number };
      if (saved.date === today) count = saved.count;
      else if (saved.date === yesterday) count = saved.count + 1;
    }
  } catch {
    count = 1;
  }
  localStorage.setItem('ns_streak', JSON.stringify({ date: today, count }));
  return count;
}

export default function GameBoard() {
  const [screen, setScreen] = useState<Screen>('home');
  const [selectedMode, setSelectedMode] = useState<Mode | null>(null);
  const [state, setState] = useState<GameState>(() => initializeGame('easy'));
  const [tileIds, setTileIds] = useState<TileIdGrid>([]);
  const [spawnedTileId, setSpawnedTileId] = useState<number | null>(null);
  const [scoreDelta, setScoreDelta] = useState<{ key: number; value: number } | null>(null);
  const [boardEntering, setBoardEntering] = useState(false);
  const entryTimerRef = useRef<number | null>(null);
  const [animationsOn, setAnimationsOn] = useState(true);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [tileCellSize, setTileCellSize] = useState(0);
  const tileBoardRef = useRef<HTMLDivElement>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [user, setUser] = useState<any>(null);
  const [username, setUsername] = useState('player');
  const [soundOn, setSoundOn] = useState(true);
  const [combo, setCombo] = useState(0);
  const [justMerged, setJustMerged] = useState<Set<number>>(new Set());
  const [bigMergeFlash, setBigMergeFlash] = useState(false);
  const [playerLevel, setPlayerLevel] = useState(1);
  const [confirmRestart, setConfirmRestart] = useState(false);
  const [showLevelUp, setShowLevelUp] = useState(false);
  const [levelRewardText, setLevelRewardText] = useState('');
  const [match, setMatch] = useState<any>(null);
  const [openMatches, setOpenMatches] = useState<any[]>([]);
  const [timeLeft, setTimeLeft] = useState(60);
  const [pvpResult, setPvpResult] = useState<'win' | 'lose' | 'draw' | null>(null);
  const [opponentScore, setOpponentScore] = useState<number>(0);
  const [opponentName, setOpponentName] = useState<string>('Opponent');
  const [loadingLobby, setLoadingLobby] = useState(false);
  const [tool, setTool] = useState<Tool>(null);
  const [swapFirst, setSwapFirst] = useState<number | null>(null);
  const [toast, setToast] = useState('');
  const [streak, setStreak] = useState(0);
  const [bestScore, setBestScore] = useState(0);
  const [copied, setCopied] = useState(false);
  const [beatOf, setBeatOf] = useState(0);
  const [dailyPlace, setDailyPlace] = useState<string | null>(null);
  const [inviteId, setInviteId] = useState<string | null>(null);
  const [challengeStatus, setChallengeStatus] = useState('');
  const [challengeEnded, setChallengeEnded] = useState(false);
  const challengeSubmission = useRef<number | null>(null);
  const [challenge, setChallenge] = useState<{ score: number; from: string } | null>(null);
  const [keepGoing, setKeepGoing] = useState(false);
  const [playedToday, setPlayedToday] = useState(true);
  const [throne, setThrone] = useState<{ name: string; score: number; mine: boolean; behind: number } | null>(null);
  const [standing, setStanding] = useState<Standing | null>(null);
  const [mark, setMark] = useState<{ name: string; score: number; board: 'daily' | 'normal' } | null>(null);
  const [notifs, setNotifs] = useState<any[]>([]);
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [showNotifs, setShowNotifs] = useState(false);
  const [nudge, setNudge] = useState<Dir | null>(null);
  const [pausedRun, setPausedRun] = useState<{ mode: Mode; state: GameState } | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const scoreRef = useRef(0);
  const pvpChannel = useRef<RealtimeChannel | null>(null);
  const lastBroadcastScore = useRef<number | null>(null);
  const matchRoomChannel = useRef<RealtimeChannel | null>(null);
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  const tileIdCounterRef = useRef(0);
  const savedRun = useRef(false);
  const publishedScore = useRef(0);
  const cloudRunTimer = useRef<number | null>(null);
  const standingLock = useRef(false);
  const pendingStanding = useRef<{ score: number; tile: number } | null>(null);
  const toldSaveFail = useRef(false);
  const levelReady = useRef(false);
  const playerLevelRef = useRef(1);
  const leveling = useRef(false);
  const supabase = createClient();
  const freshTileIds = useCallback((grid: Grid): TileIdGrid => buildTileIdGrid(grid, () => {
    tileIdCounterRef.current += 1;
    return tileIdCounterRef.current;
  }), []);

  useLayoutEffect(() => {
    const board = tileBoardRef.current;
    if (!board) return;
    const measure = () => {
      const gap = Number.parseFloat(window.getComputedStyle(board).columnGap) || 6;
      setTileCellSize(Math.max(0, (board.clientWidth - gap * (state.size - 1)) / state.size));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(board);
    return () => observer.disconnect();
  }, [state.size, screen]);

  const targetScore = getTargetScore(playerLevel);
  const isDaily = selectedMode === 'daily';
  const isPvp = selectedMode === 'pvp';
  const isDuel = selectedMode === 'duel';
  const timed = isPvp || isDuel;
  const movesLeft = legalMoveCount(state.grid);
  const danger = screen === 'playing' && !state.gameOver && (movesLeft <= 1 || state.grid.flat().filter((v) => v === null).length <= 2);

  useEffect(() => {
    scoreRef.current = state.score;
  }, [state.score]);

  // Realtime PvP Match Score Sync
  useEffect(() => {
    if (!isPvp || !match?.id || screen !== 'playing') return;

    const channel = supabase.channel(`pvp_match_${match.id}`, {
      config: { broadcast: { self: false } },
    });

    pvpChannel.current = channel;
    lastBroadcastScore.current = null;
    channel
      .on('broadcast', { event: 'score' }, ({ payload }) => {
        if (typeof payload.score === 'number') setOpponentScore(payload.score);
        if (payload.username) setOpponentName(payload.username);
      })
      .subscribe();

    return () => {
      pvpChannel.current = null;
      void supabase.removeChannel(channel);
    };
  }, [isPvp, match?.id, screen, supabase]);

  useVisiblePolling(async () => {
    const channel = pvpChannel.current;
    if (channel?.state !== 'joined' || lastBroadcastScore.current === scoreRef.current) return;
    const score = scoreRef.current;
    const result = await channel.send({ type: 'broadcast', event: 'score', payload: { score, username } });
    if (result !== 'ok') throw new Error('Score broadcast failed');
    lastBroadcastScore.current = score;
  }, 500, isPvp && !!match?.id && screen === 'playing', match?.id || '');

  useEffect(() => {
    if (screen === 'pvp-lobby') return;
    if (matchRoomChannel.current) {
      void supabase.removeChannel(matchRoomChannel.current);
      matchRoomChannel.current = null;
    }
  }, [screen, supabase]);
  useEffect(() => () => {
    if (matchRoomChannel.current) void supabase.removeChannel(matchRoomChannel.current);
  }, [supabase]);

  useEffect(() => {
    if (screen !== 'playing' || localStorage.getItem('musicOn') !== 'true') return;
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    const ctx = new AudioCtx();
    const master = ctx.createGain();
    master.gain.value = 0.02;
    master.connect(ctx.destination);
    const notes = [174.61, 220, 261.63, 329.63, 261.63, 220];
    let step = 0;
    let stopped = false;
    const play = () => {
      if (stopped) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = notes[step % notes.length];
      step += 1;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.4, ctx.currentTime + 0.45);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 1.8);
      osc.connect(gain);
      gain.connect(master);
      osc.start();
      osc.stop(ctx.currentTime + 1.9);
    };
    play();
    const timer = window.setInterval(play, 1600);
    ctx.resume();
    return () => {
      stopped = true;
      window.clearInterval(timer);
      ctx.close();
    };
  }, [screen]);

  useEffect(() => {
    const saved = localStorage.getItem('soundOn');
    if (saved !== null) setSoundOn(saved === 'true');
    const savedAnimations = localStorage.getItem('animationsOn');
    if (savedAnimations !== null) setAnimationsOn(savedAnimations !== 'false');
    setStreak(readStreak());
    setPlayedToday(localStorage.getItem('ns_daily_date') === lagosDate());
    const best = Number(localStorage.getItem('ns_best') || 0);
    if (best) setBestScore(best);
    const readLocalRun = () => {
      try {
        const raw = localStorage.getItem('ns_active_run');
        if (!raw) return null;
        const saved = JSON.parse(raw) as { mode: Mode; state: GameState };
        if (saved?.state?.grid && !saved.state.gameOver) return saved;
      } catch { /* ignore broken save */ }
      return null;
    };
    const localRun = readLocalRun();
    if (localRun && localRun.state.score > 0) setPausedRun(localRun);

    const adoptAccountRun = async (userId: string) => {
      const { data: run } = await supabase
        .from('saved_runs')
        .select('mode, state, score')
        .eq('user_id', userId)
        .maybeSingle();
      if (!run?.state?.grid || run.state.gameOver || !(run.score > 0)) return;
      const onDevice = readLocalRun();
      if (onDevice && (onDevice.state.score || 0) > 0) return;
      const pack = { mode: run.mode as Mode, state: run.state as GameState };
      localStorage.setItem('ns_active_run', JSON.stringify(pack));
      setPausedRun(pack);
    };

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
      if (!levelReady.current || reached > playerLevelRef.current) {
        playerLevelRef.current = Math.max(levelReady.current ? playerLevelRef.current : 1, reached);
        setPlayerLevel(playerLevelRef.current);
      }
      if (data?.username) setUsername(data.username);
      levelReady.current = true;
    };

    const loadUser = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      setUser(user);
      if (user) {
        await loadProfileLevel(user.id);
        await adoptAccountRun(user.id);
      } else levelReady.current = true;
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
      if (!list.length) {
        setThrone(null);
        return;
      }
      const label = (row: any) => {
        const p = row.profiles;
        if (Array.isArray(p)) return p[0]?.username || 'Player';
        return p?.username || 'Player';
      };
      const top = list[0];
      const second = list[1];
      const mine = !!me && top.user_id === me.id;
      setThrone({
        name: label(top),
        score: top.score,
        mine,
        behind: mine && second ? top.score - second.score : mine ? 0 : top.score,
      });
    };
    loadThrone();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_e, session) => {
      setUser(session?.user ?? null);
      if (session?.user) {
        loadProfileLevel(session.user.id);
        adoptAccountRun(session.user.id);
      } else levelReady.current = true;
    });
    return () => subscription.unsubscribe();
  }, [supabase]);

  useVisiblePolling(async () => {
    if (!user) return;
    const [alerts, chats] = await Promise.all([
      supabase.from('notifications').select('*').eq('user_id', user.id).eq('read', false)
        .neq('type', 'message').order('created_at', { ascending: false }).limit(20),
      supabase.from('notifications').select('*', { count: 'exact', head: true })
        .eq('user_id', user.id).eq('type', 'message').eq('read', false),
    ]);
    if (alerts.error || chats.error) throw new Error('Could not refresh notifications');
    setNotifs(alerts.data || []);
    setUnreadChatCount(chats.count || 0);
  }, 10000, !!user, user?.id || '');

  // Clear alerts badge upon opening popover
  const toggleAlerts = async () => {
    const nextState = !showNotifs;
    setShowNotifs(nextState);

    if (nextState && user && notifs.length > 0) {
      await supabase
        .from('notifications')
        .update({ read: true })
        .eq('user_id', user.id)
        .eq('read', false)
        .neq('type', 'message');

      setNotifs([]);
    }
  };

  useEffect(() => {
    if (!timed || screen !== 'playing') return;
    if (isPvp && !match?.started_at) return;
    const endTime = isPvp
      ? new Date(match.started_at).getTime() + (match.time_limit || 60) * 1000
      : Date.now() + 60000;
    const tick = () => {
      const left = Math.max(0, Math.ceil((endTime - Date.now()) / 1000));
      setTimeLeft(left);
      if (left <= 0) {
        if (isPvp) endPvpMatch();
        else finishDuel();
      }
    };
    tick();
    timerRef.current = setInterval(tick, 250);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [timed, isPvp, screen, match?.started_at]);

  const showToast = (text: string) => {
    if (!text) return;
    setToast(text);
    window.setTimeout(() => setToast(''), 1700);
  };

  const playTone = (freq: number, duration = 0.08, volume = 0.08) => {
    if (!soundOn) return;
    try {
      if (!audioCtxRef.current) {
        audioCtxRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') ctx.resume();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(volume, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + duration);
    } catch {
      /* ignore autoplay blocks */
    }
  };

  const playDanger = () => {
    playTone(140, 0.12, 0.05);
  };

  const playBigMerge = (tileValue: number) => {
    if (tileValue >= 2048) {
      playTone(880, 0.25, 0.18);
      setTimeout(() => playTone(1174, 0.2, 0.14), 80);
    } else if (tileValue >= 1024) {
      playTone(740, 0.2, 0.16);
      setTimeout(() => playTone(988, 0.15, 0.12), 60);
    } else if (tileValue >= 512) {
      playTone(660, 0.18, 0.14);
    } else if (tileValue >= 256) {
      playTone(587, 0.15, 0.12);
    } else if (tileValue >= 128) {
      playTone(523, 0.12, 0.1);
    }
    setBigMergeFlash(true);
    setTimeout(() => setBigMergeFlash(false), 280);
  };

  const rememberBest = (score: number) => {
    setBestScore((prev) => {
      const next = Math.max(prev, score, Number(localStorage.getItem('ns_best') || 0));
      localStorage.setItem('ns_best', String(next));
      return next;
    });
  };

  const saveScore = async (score: number, tile: number) => {
    if (score <= 0 || isPvp) return;
    if (!user) return;
    if (score <= publishedScore.current) return;
    pendingStanding.current = { score, tile };
    if (standingLock.current) return;
    standingLock.current = true;
    try {
      while (pendingStanding.current) {
        const job = pendingStanding.current;
        pendingStanding.current = null;
        const result = await publishStanding(supabase, {
          userId: user.id,
          score: job.score,
          tile: job.tile,
          mode: selectedMode || 'normal',
        });
        if (result.saved) publishedScore.current = Math.max(publishedScore.current, job.score);
        if (result.saved) {
          setStanding(result.standing);
          toldSaveFail.current = false;
        }
        if (!result.saved && !toldSaveFail.current) {
          toldSaveFail.current = true;
          showToast('Score did not reach the leaderboard');
        }
        if ((isDaily || isDuel) && result.saved && result.percent !== null) {
          setBeatOf(result.percent);
          setDailyPlace(`Beat ${result.percent}% today`);
        }
      }
    } finally {
      standingLock.current = false;
      const waiting = pendingStanding.current;
      if (waiting) saveScore(waiting.score, waiting.tile);
    }
  };

  useVisiblePolling(async () => {
    if (state.score > 0) await saveScore(state.score, maxTile(state.grid));
  }, 5000, screen === 'playing' && !isPvp && !!user, `${user?.id || ''}:${selectedMode || ''}`);

  const levelUp = async (newLevel: number, score: number) => {
    if (!levelReady.current || newLevel <= playerLevelRef.current) {
      leveling.current = false;
      return;
    }
    const reward = getLevelReward(newLevel);
    playerLevelRef.current = newLevel;
    setPlayerLevel(newLevel);
    setLevelRewardText(reward.label);
    setState((current) => ({
      ...current,
      undosLeft: current.undosLeft + reward.undos,
      swapsLeft: current.swapsLeft + reward.swaps,
      deletesLeft: current.deletesLeft + reward.deletes,
      bombsLeft: current.bombsLeft + reward.bombs,
    }));
    setShowLevelUp(true);
    playTone(660, 0.15);
    if (user) {
      await supabase.from('profiles').update({
        level: newLevel,
        highest_level: newLevel,
      }).eq('id', user.id).or(`highest_level.lt.${newLevel},highest_level.is.null`);
      await supabase.from('level_progress').upsert({ user_id: user.id, level: newLevel - 1, score });
    }
  };

  const snapshot = (current: GameState): HistoryItem => ({
    grid: current.grid.map((row) => [...row]),
    score: current.score,
    undosLeft: current.undosLeft,
    swapsLeft: current.swapsLeft,
    deletesLeft: current.deletesLeft,
    bombsLeft: current.bombsLeft,
    maxTileSeen: current.maxTileSeen,
    rngState: current.rngState,
  });

  const persistRun = (mode: Mode | null, next: GameState) => {
    if (!mode || mode === 'pvp') return;
    if (next.gameOver) {
      let keepSaved = false;
      try {
        const raw = localStorage.getItem('ns_active_run');
        if (raw) {
          const previous = JSON.parse(raw) as { mode: Mode; state: GameState };
          keepSaved = previous.mode !== mode && (previous.state?.score || 0) > next.score;
        }
      } catch { /* replace a broken save */ }
      if (!keepSaved) {
        localStorage.removeItem('ns_active_run');
        setPausedRun(null);
        if (user && next.score > 0) {
          supabase.from('saved_runs').delete().eq('user_id', user.id).eq('mode', mode).lte('score', next.score);
        }
      }
      return;
    }
    if ((next.score || 0) <= 0) return;
    try {
      const raw = localStorage.getItem('ns_active_run');
      if (raw) {
        const previous = JSON.parse(raw) as { mode: Mode; state: GameState };
        if (previous?.state?.score > next.score && previous.mode !== mode) return;
      }
    } catch { /* ignore broken save */ }
    const pack = { mode, state: next };
    localStorage.setItem('ns_active_run', JSON.stringify(pack));
    setPausedRun(pack);
    if (!user) return;
    if (cloudRunTimer.current) window.clearTimeout(cloudRunTimer.current);
    const snapshot = next;
    const snapshotMode = mode;
    const userId = user.id;
    cloudRunTimer.current = window.setTimeout(async () => {
      const { data: existing } = await supabase.from('saved_runs').select('score').eq('user_id', userId).maybeSingle();
      if (existing && existing.score > snapshot.score) return;
      await supabase.from('saved_runs').upsert({
        user_id: userId,
        mode: snapshotMode,
        state: snapshot,
        score: snapshot.score,
        updated_at: new Date().toISOString(),
      });
    }, 800);
  };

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

  const findMatch = async () => {
    if (!user) return;
    setLoadingLobby(true);
    const { data: open } = await supabase
      .from('matches')
      .select('*')
      .eq('status', 'waiting')
      .neq('creator_id', user.id)
      .order('created_at', { ascending: true })
      .limit(1);

    if (open && open[0]) {
      await joinMatch(open[0].id);
      return;
    }
    await createMatch();
  };

  const createMatch = async () => {
    if (!user) return;
    const { data, error } = await supabase
      .from('matches')
      .insert({ creator_id: user.id, status: 'waiting', time_limit: 60 })
      .select()
      .single();

    if (error) {
      showToast('Error creating match');
      setLoadingLobby(false);
      return;
    }

    if (data) {
      setMatch(data);
      setLoadingLobby(false);

      // Reuse one waiting-room channel and release it on navigation/unmount.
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
              setMatch(updated);
              if (updated?.profiles?.username) setOpponentName(updated.profiles.username);
              startPvpGame(updated);
            }
          }
        )
        .subscribe();
      matchRoomChannel.current = channel;
    }
  };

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
      showToast('Match is no longer available');
      loadOpenMatches();
      return;
    }

    setMatch(data);
    if (data.profiles?.username) setOpponentName(data.profiles.username);
    startPvpGame(data);
  };

  const startPvpGame = (m: any) => {
    setSelectedMode('pvp');
    setMatch(m);
    const initialState = initializeGame('normal', undefined, 4);
    setState(initialState);
    setTileIds(freshTileIds(initialState.grid));
    setSpawnedTileId(null);
    setHistory([]);
    setCombo(0);
    setJustMerged(new Set());
    setShowLevelUp(false);
    setPvpResult(null);
    setOpponentScore(0);
    setTool(null);
    setSwapFirst(null);
    setKeepGoing(false);
    savedRun.current = false;
    setTimeLeft(m.time_limit || 60);
    setScreen('playing');
  };

  const endPvpMatch = async () => {
    if (!match || !user || pvpResult) return;
    if (timerRef.current) clearInterval(timerRef.current);
    const myScore = scoreRef.current;
    const isCreator = match.creator_id === user.id;
    const updateData: any = isCreator ? { creator_score: myScore } : { opponent_score: myScore };
    await supabase.from('matches').update(updateData).eq('id', match.id);
    const { data: latest } = await supabase.from('matches').select('*').eq('id', match.id).single();
    if (!latest) return;
    const cScore = isCreator ? myScore : latest.creator_score;
    const oScore = isCreator ? latest.opponent_score : myScore;
    if ((latest.creator_score > 0 && latest.opponent_score > 0) || timeLeft <= 0) {
      let winnerId = null;
      if (cScore > oScore) winnerId = latest.creator_id;
      else if (oScore > cScore) winnerId = latest.opponent_id;
      await supabase.from('matches').update({
        status: 'finished',
        winner_id: winnerId,
        finished_at: new Date().toISOString(),
        creator_score: cScore,
        opponent_score: oScore,
      }).eq('id', match.id);
      if (winnerId === user.id) setPvpResult('win');
      else if (winnerId === null) setPvpResult('draw');
      else setPvpResult('lose');
      setStreak(touchStreak());
    }
  };

  useVisiblePolling(async () => {
    if (!inviteId || !user) return;
    const { data, error } = await supabase.rpc('friend_challenge_result', {
      invite_id: inviteId, final_score: challengeSubmission.current,
    });
    if (error) { setChallengeStatus('Could not sync challenge. Retrying...'); throw error; }
    setOpponentName(data.opponent);
    setOpponentScore(data.theirs ?? 0);
    if (data.mine !== null) {
      setChallengeEnded(true);
      setState(prev => ({ ...prev, score: data.mine }));
      setChallengeStatus(data.result ? '' : 'Waiting for opponent to finish');
      if (data.result) setPvpResult(data.result);
    } else setChallengeStatus('60 seconds each. Highest score wins.');
  }, 2000, !!inviteId && !!user && isDuel && screen === 'playing' && !pvpResult,
    `${inviteId || ''}:${challengeEnded}`);

  const finishDuel = (finalScore = scoreRef.current) => {
    if (timerRef.current) clearInterval(timerRef.current);
    if (inviteId) {
      if (challengeSubmission.current === null) challengeSubmission.current = finalScore;
      setChallengeEnded(true);
      setChallengeStatus('Saving your result?');
      return;
    }
    if (pvpResult) return;
    const target = challenge?.score || 0;
    setPvpResult(finalScore > target ? 'win' : finalScore === target ? 'draw' : 'lose');
    setStreak(touchStreak());
    rememberBest(finalScore);
    if (finalScore > 0) saveScore(finalScore, maxTile(state.grid));
  };

  const closeRun = (current: GameState) => {
    if (savedRun.current || isPvp) return;
    savedRun.current = true;
    localStorage.removeItem('ns_active_run');
    setPausedRun(null);
    const tile = maxTile(current.grid);
    rememberBest(current.score);
    setStreak(touchStreak());
    if (isDuel) finishDuel(current.score);
    else saveScore(current.score, tile);
  };

  // Board entry: tiles settle in a diagonal sweep instead of appearing all at
  // once. Cleared quickly so it never delays the first move.
  const beginBoardEntry = () => {
    if (!animationsOn) return;
    if (entryTimerRef.current) window.clearTimeout(entryTimerRef.current);
    setBoardEntering(true);
    entryTimerRef.current = window.setTimeout(() => setBoardEntering(false), 620);
  };

  useEffect(() => {
    if (screen !== 'playing') return;
    beginBoardEntry();
    // Replays only when a run actually starts, not on every move.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen]);

  // Each gain floats once, then clears itself; a newer gain cancels the older.
  useEffect(() => {
    if (!scoreDelta) return;
    const key = scoreDelta.key;
    const timer = window.setTimeout(() => {
      setScoreDelta((current) => (current?.key === key ? null : current));
    }, 950);
    return () => window.clearTimeout(timer);
  }, [scoreDelta]);

  // The saved theme is applied by an inline script in app/layout.tsx before
  // first paint; this only syncs React's copy so the toggle shows the right icon.
  useEffect(() => {
    const saved = localStorage.getItem('theme');
    if (saved === 'dark' || saved === 'light') setTheme(saved);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('theme', theme);
  }, [theme]);

  const toggleTheme = () => setTheme((current) => (current === 'dark' ? 'light' : 'dark'));

  const startGame = (mode: Mode) => {
    if (mode === 'duel' && inviteId && !user) { window.location.href = '/auth/login'; return; }
    if (mode === 'duel' && inviteId) {
      challengeSubmission.current = null;
      setChallengeEnded(false);
      setChallengeStatus('Loading challenge?');
    }
    if (mode === 'pvp') {
      if (!user) {
        alert('Please sign in to play Vs Player');
        return;
      }
      setScreen('pvp-lobby');
      loadOpenMatches();
      return;
    }
    setSelectedMode(mode);
    const seed = mode === 'daily' ? todaySeed() : undefined;
    const playMode = mode === 'daily' || mode === 'duel' || mode === 'classic' ? 'normal' : mode;
    const size = mode === 'classic' ? 4 : boardSizeFor(mode);
    const next = initializeGame(playMode, seed, size);
    if (mode === 'classic') next.undosLeft = 0;
    if (mode === 'daily') {
      if (readStreak() >= 3) next.undosLeft += 1;
      localStorage.setItem('ns_daily_date', lagosDate());
      setPlayedToday(true);
    }
    setState(next);
    setTileIds(freshTileIds(next.grid));
    setSpawnedTileId(null);
    setHistory([]);
    setCombo(0);
    setJustMerged(new Set());
    setShowLevelUp(false);
    setPvpResult(null);
    setOpponentScore(0);
    setTool(null);
    setSwapFirst(null);
    setDailyPlace(null);
    setStanding(null);
    setKeepGoing(false);
    savedRun.current = false;
    publishedScore.current = 0;
    toldSaveFail.current = false;
    pendingStanding.current = null;
    setTimeLeft(60);
    setScreen('playing');
  };

  const continueRun = () => {
    if (!pausedRun) return;
    setSelectedMode(pausedRun.mode);
    setState(pausedRun.state);
    setTileIds(freshTileIds(pausedRun.state.grid));
    setSpawnedTileId(null);
    setHistory([]);
    setPvpResult(null);
    setShowLevelUp(false);
    setTool(null);
    setStanding(null);
    savedRun.current = false;
    publishedScore.current = 0;
    toldSaveFail.current = false;
    pendingStanding.current = null;
    setScreen('playing');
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
      showToast('Could not accept yet');
      return;
    }
    await supabase.from('notifications').insert({
      user_id: note.from_user_id,
      type: 'friend_accepted',
      title: 'Friend request accepted',
      body: `${username} accepted your friend request`,
      from_user_id: user.id,
    });
    await supabase.from('notifications').update({ read: true }).eq('id', note.id);
    setNotifs((prev) => prev.filter((n) => n.id !== note.id));
    showToast('Friend added');
  };

  const handleMove = useCallback((dir: Dir) => {
    if (screen !== 'playing' || state.gameOver || showLevelUp || pvpResult || (isDuel && challengeEnded)) return;
    if (timed && timeLeft <= 0) return;
    const result = playMove(state, dir);
    if (!result) return;

    const idsBeforeMove = tileIds.length === state.size ? tileIds : freshTileIds(state.grid);
    const movedTiles = slideTileIds(state.grid, idsBeforeMove, dir);
    const nextTileIds = movedTiles.ids.map((row) => [...row]);
    let spawnedId: number | null = null;
    result.state.grid.forEach((row, rowIndex) => {
      row.forEach((value, colIndex) => {
        if (value !== null && nextTileIds[rowIndex][colIndex] === null) {
          tileIdCounterRef.current += 1;
          nextTileIds[rowIndex][colIndex] = tileIdCounterRef.current;
          spawnedId = tileIdCounterRef.current;
        }
      });
    });
    setTileIds(nextTileIds);
    setSpawnedTileId(spawnedId);
    if (spawnedId !== null) {
      const newSpawnedId = spawnedId;
      window.setTimeout(() => {
        setSpawnedTileId((current) => current === newSpawnedId ? null : current);
      }, 180);
    }

    const oldMax = maxTile(state.grid);
    const newMax = maxTile(result.state.grid);
    if (newMax > oldMax && newMax >= 128) playBigMerge(newMax);
    else playTone(result.scoreGained > 0 ? 480 : 260, result.scoreGained > 0 ? 0.1 : 0.05);
    if (result.grantLabel) showToast(result.grantLabel);
    const storedBest = Number(localStorage.getItem('ns_best') || 0);
    if (storedBest > 0 && state.score <= storedBest && result.state.score > storedBest) {
      localStorage.setItem('ns_best', String(result.state.score));
      setBestScore(result.state.score);
      showToast('New best');
      playTone(880, 0.14, 0.12);
    }
    if (newMax >= 2048 && oldMax < 2048) setKeepGoing(true);
    if (mark && state.score <= mark.score && result.state.score > mark.score) {
      showToast(`You passed ${mark.name}`);
      playTone(880, 0.14, 0.12);
    }

    if (legalMoveCount(result.state.grid) <= 1 && canMove(result.state.grid)) playDanger();

    setHistory((prev) => [...prev.slice(-19), snapshot(state)]);
    const mergedIndexes = new Set(movedTiles.mergedIndices);
    setJustMerged(mergedIndexes);
    window.setTimeout(() => {
      setJustMerged((current) => current === mergedIndexes ? new Set() : current);
    }, 190);
    if (result.scoreGained > 0 && localStorage.getItem('hapticsOn') !== 'false' && navigator.vibrate) {
      navigator.vibrate(12);
    }
    if (result.scoreGained > 0) {
      setScoreDelta({ key: Date.now(), value: result.scoreGained });
    }
    setCombo(result.scoreGained > 0 ? combo + 1 : 0);
    setNudge(dir);
    window.setTimeout(() => setNudge(null), 100);
    setState(result.state);
    persistRun(selectedMode, result.state);
    setTool(null);
    setSwapFirst(null);

    if (
      levelReady.current
      && !leveling.current
      && !isDaily
      && !isPvp
      && !isDuel
      && result.state.score >= getTargetScore(playerLevelRef.current)
      && !showLevelUp
    ) {
      leveling.current = true;
      levelUp(playerLevelRef.current + 1, result.state.score);
    }
    if (result.state.gameOver) closeRun(result.state);
  }, [screen, state, tileIds, freshTileIds, user, combo, soundOn, playerLevel, targetScore, showLevelUp, isDaily, isPvp, isDuel, timed, timeLeft, pvpResult, mark, selectedMode, challengeEnded]);

  const undo = () => {
    if (history.length === 0 || state.undosLeft <= 0 || isPvp) return;
    const last = history[history.length - 1];
    setTileIds(freshTileIds(last.grid));
    setSpawnedTileId(null);
    setJustMerged(new Set());
    setHistory((prev) => prev.slice(0, -1));
    setState((prev) => ({
      ...prev,
      grid: last.grid,
      score: last.score,
      undosLeft: Math.max(0, last.undosLeft - 1),
      swapsLeft: last.swapsLeft,
      deletesLeft: last.deletesLeft,
      bombsLeft: last.bombsLeft,
      maxTileSeen: last.maxTileSeen,
      rngState: last.rngState,
      gameOver: false,
    }));
    setCombo(0);
    setTool(null);
    setSwapFirst(null);
  };

  const useToolOn = (index: number) => {
    if (!tool || state.gameOver || pvpResult || (isDuel && challengeEnded)) return;
    if (tool === 'swap' && swapFirst === null) {
      setSwapFirst(index);
      return;
    }
    setHistory((prev) => [...prev.slice(-19), snapshot(state)]);
    let next: GameState | null = null;
    if (tool === 'swap' && swapFirst !== null) next = applySwap(state, swapFirst, index);
    else if (tool === 'delete') next = applyDelete(state, index);
    else if (tool === 'bomb') next = applyBomb(state, index);
    if (!next) return;
    playTone(320, 0.08, 0.07);
    if (tool === 'swap' && swapFirst !== null) {
      const swappedIds = tileIds.map((row) => [...row]);
      const size = swappedIds.length || state.size;
      const firstRow = Math.floor(swapFirst / size);
      const firstCol = swapFirst % size;
      const secondRow = Math.floor(index / size);
      const secondCol = index % size;
      [swappedIds[firstRow][firstCol], swappedIds[secondRow][secondCol]] = [
        swappedIds[secondRow][secondCol],
        swappedIds[firstRow][firstCol],
      ];
      setTileIds(swappedIds);
    } else {
      setTileIds(freshTileIds(next.grid));
    }
    setSpawnedTileId(null);
    setJustMerged(new Set());
    setState(next);
    setTool(null);
    setSwapFirst(null);
    if (next.gameOver) closeRun(next);
  };

  const askRestart = () => {
    setConfirmRestart(true);
  };

  const restart = () => {
    setConfirmRestart(false);
    if (isPvp) {
      setScreen('pvp-lobby');
      setMatch(null);
      setPvpResult(null);
      loadOpenMatches();
      return;
    }
    if (selectedMode) startGame(selectedMode);
  };

  const toggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    localStorage.setItem('soundOn', String(next));
  };

  const challengeLink = () => {
    const origin = window.location.origin;
    const score = state.score || bestScore;
    return `${origin}/?beat=${score}&from=${encodeURIComponent(username || 'player')}`;
  };

  const shareText = () => {
    const tile = maxTile(state.grid);
    const lines = [
      `Number Slide · ${lagosDate()}`,
      `Tile ${tile || '-'} · Score ${state.score.toLocaleString()}`,
      streak > 0 ? `Streak ${streak}` : '',
      dailyPlace || '',
      isDuel && challenge ? `${pvpResult === 'win' ? 'Beat' : 'Chased'} ${challenge.from}'s ${challenge.score.toLocaleString()}` : '',
      `Beat me: ${challengeLink()}`,
    ];
    return lines.filter(Boolean).join('\n');
  };

  const copyShare = async () => {
    try {
      await navigator.clipboard.writeText(shareText());
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      showToast('Copy failed. Select the text and copy it.');
    }
  };

  const shareCard = async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1350;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const bg = ctx.createLinearGradient(0, 0, 0, 1350);
    bg.addColorStop(0, '#f8d5c8');
    bg.addColorStop(1, '#e8b4a8');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1080, 1350);
    ctx.fillStyle = '#ffffff';
    roundRect(ctx, 80, 140, 920, 1070, 48);
    ctx.fillStyle = '#3d2b1f';
    ctx.textAlign = 'center';
    ctx.font = '700 40px sans-serif';
    ctx.fillText('NUMBER SLIDE', 540, 250);
    const tile = maxTile(state.grid);
    const look = getTileStyle(tile || null);
    ctx.fillStyle = String(look.backgroundColor || '#edcf72');
    roundRect(ctx, 390, 320, 300, 300, 36);
    ctx.fillStyle = String(look.color || '#ffffff');
    ctx.font = '800 88px sans-serif';
    ctx.fillText(tile ? String(tile) : '-', 540, 500);
    ctx.fillStyle = '#3d2b1f';
    ctx.font = '800 78px sans-serif';
    ctx.fillText(state.score.toLocaleString(), 540, 760);
    ctx.fillStyle = '#8a6f5c';
    ctx.font = '600 34px sans-serif';
    ctx.fillText(username || 'player', 540, 830);
    if (streak > 0) ctx.fillText(`Streak ${streak}`, 540, 890);
    ctx.fillText('Beat this score', 540, 1040);
    const blob: Blob | null = await new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
    if (!blob) return;
    const file = new File([blob], 'number-slide.png', { type: 'image/png' });
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], text: shareText(), title: 'Number Slide' });
        return;
      }
    } catch {
      /* user cancelled or share failed, fall through to download */
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'number-slide.png';
    a.click();
    URL.revokeObjectURL(url);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const map: Record<string, Dir> = {
        ArrowUp: 'up',
        ArrowDown: 'down',
        ArrowLeft: 'left',
        ArrowRight: 'right',
        w: 'up',
        s: 'down',
        a: 'left',
        d: 'right',
      };
      if (map[e.key]) {
        e.preventDefault();
        handleMove(map[e.key]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleMove]);

  const onPointerDown = (e: { clientX: number; clientY: number }) => {
    pointerRef.current = { x: e.clientX, y: e.clientY };
  };

  const onPointerUp = (e: { clientX: number; clientY: number }) => {
    if (!pointerRef.current || tool) return;
    const dx = e.clientX - pointerRef.current.x;
    const dy = e.clientY - pointerRef.current.y;
    pointerRef.current = null;
    if (Math.hypot(dx, dy) < 28) return;
    if (Math.abs(dx) > Math.abs(dy)) handleMove(dx > 0 ? 'right' : 'left');
    else handleMove(dy > 0 ? 'down' : 'up');
  };

  useVisiblePolling(loadOpenMatches, 5000, screen === 'pvp-lobby' && !!user, user?.id || '');

  if (screen === 'home') {
    return (
      <div className="ns-stage ns-home min-h-screen flex flex-col items-center justify-center p-6">
        <div className="ns-home-panel w-full max-w-sm">
          <div className="flex items-center justify-between mb-4">
            <Link href="/messages" aria-label={unreadChatCount > 0 ? `Chat, ${unreadChatCount} unread` : 'Chat'} className="relative inline-flex min-h-11 items-center gap-2 bg-white/80 text-[#3d2b1f] text-sm font-semibold px-4 py-2 rounded-full shadow">
              <MessageCircle size={16} />
              Chat
              {unreadChatCount > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 bg-indigo-600 text-white text-[10px] font-bold rounded-full flex items-center justify-center">
                  {unreadChatCount}
                </span>
              )}
            </Link>
            <button
              onClick={toggleAlerts}
              className="relative bg-white/80 text-[#3d2b1f] text-sm font-semibold px-4 py-2 rounded-full shadow"
            >
              Alerts
              {notifs.length > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 bg-red-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center">
                  {notifs.length}
                </span>
              )}
            </button>
          </div>
          {showNotifs && (
            <div className="mb-4 bg-white rounded-2xl shadow max-h-64 overflow-y-auto z-50">
              {notifs.length === 0 ? (
                <p className="p-4 text-sm text-[#8a6f5c]">No alerts yet</p>
              ) : notifs.map((n) => (
                <div key={n.id} className="px-4 py-3 border-b border-[#f6eee8] flex items-center justify-between">
                  <div>
                    <div className="text-sm font-semibold text-[#3d2b1f]">{n.title}</div>
                    {n.body && <div className="text-xs text-[#8a6f5c]">{n.body}</div>}
                  </div>
                  {n.type === 'friend_request' && (
                    <button onClick={() => acceptRequest(n)} className="bg-green-600 text-white text-xs font-bold px-3 py-1.5 rounded-full shadow">
                      Accept
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          <div className="text-center mb-6">
            <p className="ns-eyebrow">A little strategy. One more move.</p>
            <h1 className="text-4xl font-extrabold text-[#3d2b1f] tracking-tight">Number Slide</h1>
            <div className="mt-3 inline-flex items-center gap-2 bg-white/70 backdrop-blur px-4 py-1.5 rounded-full shadow-sm">
              <span className="text-sm font-semibold text-[#4a3728]">Level {playerLevel}</span>
              <span className="text-[#c4a484]">·</span>
              <span className="text-sm text-[#6b5344]">{getLevelTitle(playerLevel)}</span>
            </div>
            <p className="mt-2 text-sm text-[#8a6f5c]">Target {getTargetScore(playerLevel).toLocaleString()}</p>
            {streak > 0 && (
              <p className="mt-2 text-sm font-semibold text-[#4a3728]">Streak {streak} day{streak === 1 ? '' : 's'}</p>
            )}
          </div>

          {throne && !throne.mine && !mark && (
            <button
              onClick={() => {
                setMark({ name: throne.name, score: throne.score, board: 'daily' });
                startGame('daily');
              }}
              className="w-full mb-3 bg-[#3d2b1f] text-white p-4 rounded-2xl text-left shadow-lg active:scale-[0.98] transition"
            >
              <div className="text-xs uppercase tracking-wider text-amber-300">Today's top</div>
              <div className="font-bold text-lg mt-0.5">Beat {throne.name}</div>
              <div className="text-sm text-white/80">{throne.score.toLocaleString()} · full game, no timer</div>
            </button>
          )}

          {throne?.mine && (
            <div className="w-full mb-3 bg-white/90 text-[#3d2b1f] p-4 rounded-2xl text-left shadow-md">
              <div className="text-xs uppercase tracking-wider text-amber-700">You hold today</div>
              <div className="font-bold text-lg mt-0.5">{throne.score.toLocaleString()}</div>
              <div className="text-sm text-[#6b5344]">
                {throne.behind > 0 ? `${throne.behind.toLocaleString()} ahead of the next person` : 'Nobody has touched you yet'}
              </div>
            </div>
          )}

          {mark && (
            <button
              onClick={() => startGame(mark.board)}
              className="w-full mb-3 bg-[#3d2b1f] text-white p-4 rounded-2xl text-left shadow-lg active:scale-[0.98] transition"
            >
              <div className="text-xs uppercase tracking-wider text-amber-300">Chase</div>
              <div className="font-bold text-lg mt-0.5">Beat {mark.name}</div>
              <div className="text-sm text-white/80">{mark.score.toLocaleString()} · full game, no timer</div>
            </button>
          )}

          {challenge && (
            <button
              onClick={() => startGame('duel')}
              className="w-full mb-3 bg-[#3d2b1f] text-white p-4 rounded-2xl text-left shadow-lg active:scale-[0.98] transition"
            >
              <div className="text-xs uppercase tracking-wider text-white/60">Challenge</div>
              <div className="font-bold text-lg mt-0.5">{inviteId ? "Play friend challenge / view result" : `Beat ${challenge.from}`}</div>
              <div className="text-sm text-white/80">Score {challenge.score.toLocaleString()} · 60 seconds</div>
            </button>
          )}

          <section className="ns-play-menu" aria-label="Play Number Slide">
            {pausedRun && pausedRun.state.score > 0 && (
              <button
                onClick={continueRun}
                className="w-full bg-white text-[#3d2b1f] p-4 rounded-2xl text-left shadow-md"
              >
                <div className="font-bold">Continue your game</div>
                <div className="text-sm text-[#6b5344]">
                  {pausedRun.state.score.toLocaleString()} · {pausedRun.mode.charAt(0).toUpperCase() + pausedRun.mode.slice(1)}
                </div>
              </button>
            )}
          <h2 className="ns-section-title">Choose your next challenge</h2>
          <div className="space-y-3">
            <button
              onClick={() => startGame('daily')}
              className="w-full group bg-gradient-to-r from-indigo-500 to-violet-600 text-white p-4 rounded-2xl flex items-center justify-between shadow-lg shadow-indigo-200/50 active:scale-[0.98] transition"
            >
              <div className="text-left">
                <div className="font-bold text-lg flex items-center gap-2">
                  <Calendar size={18} /> Daily Challenge
                </div>
                <div className="text-sm text-white/80">
                  {!playedToday ? 'You have not played today' : streak >= 3 ? 'Streak bonus: +1 undo' : 'Same board for everyone today'}
                </div>
              </div>
              <span className="text-3xl group-hover:scale-110 transition">📅</span>
            </button>

            <button
              onClick={() => startGame('pvp')}
              className="w-full group bg-gradient-to-r from-rose-500 to-orange-500 text-white p-4 rounded-2xl flex items-center justify-between shadow-lg shadow-rose-200/50 active:scale-[0.98] transition"
            >
              <div className="text-left">
                <div className="font-bold text-lg flex items-center gap-2">
                  <Swords size={18} /> Vs Player
                </div>
                <div className="text-sm text-white/80">Timed 1v1 · 60 seconds</div>
              </div>
              <span className="text-3xl group-hover:scale-110 transition">⚔️</span>
            </button>

            <button
              onClick={() => startGame('classic')}
              className="w-full bg-white/95 p-4 rounded-2xl text-left shadow-md"
            >
              <div className="font-bold text-[#3d2b1f]">Classic 2048</div>
              <div className="text-sm text-[#6b5344]">4×4. No swap, delete, or bomb.</div>
            </button>
            <div className="grid grid-cols-3 gap-2.5 pt-1">
              {(['easy', 'normal', 'hard'] as Mode[]).map((m) => {
                const cfg = MODE_CONFIG[m];
                return (
                  <button
                    key={m}
                    onClick={() => startGame(m)}
                    className="bg-white/90 backdrop-blur p-4 rounded-2xl shadow-md active:scale-[0.97] transition flex flex-col items-center gap-1.5 border border-white/60"
                  >
                    <span className="text-3xl">{cfg.emoji}</span>
                    <span className="text-sm font-bold text-[#4a3728]">{cfg.label}</span>
                    <span className="text-[11px] text-[#8a6f5c]">{cfg.desc}</span>
                  </button>
                );
              })}
            </div>
          </div>

          </section>
          <div className="ns-home-nav mt-10 flex flex-wrap justify-center gap-6 text-sm font-medium text-[#5c4334]">
            <Link href="/levels" className="hover:underline underline-offset-4">Levels</Link>
            <Link href="/leaderboard" className="hover:underline underline-offset-4">Leaderboard</Link>
            <Link href="/friends" className="hover:underline underline-offset-4">Friends</Link>
            <Link href="/messages" className="hover:underline underline-offset-4">Chat</Link>
            {user ? (
              <Link href="/profile" className="hover:underline underline-offset-4">Profile</Link>
            ) : (
              <Link href="/auth/login" className="hover:underline underline-offset-4">Sign In</Link>
            )}
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              className="inline-flex items-center gap-1 hover:underline underline-offset-4"
            >
              {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
              {theme === 'dark' ? 'Light' : 'Dark'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (screen === 'pvp-lobby') {
    return (
      <div className="ns-stage min-h-screen p-5">
        <div className="max-w-md mx-auto">
          <button onClick={() => setScreen('home')} className="text-sm font-medium text-[#5c4334] mb-6">
            ← Back
          </button>
          <div className="text-center mb-8">
            <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-gradient-to-br from-rose-500 to-orange-500 text-white text-2xl shadow-lg mb-3">
              ⚔️
            </div>
            <h1 className="text-2xl font-extrabold text-[#3d2b1f]">Vs Player</h1>
            <p className="text-sm text-[#6b5344] mt-1">Create a match or join an open one</p>
          </div>
          <button
            onClick={findMatch}
            disabled={loadingLobby || !!match}
            className="w-full bg-gradient-to-r from-rose-500 to-orange-500 text-white py-4 rounded-2xl font-bold text-base shadow-lg shadow-rose-200/40 mb-5 disabled:opacity-60 active:scale-[0.98] transition"
          >
            {match ? 'Waiting for opponent…' : loadingLobby ? 'Searching…' : 'Find a match'}
          </button>
          {match && (
            <div className="bg-white/90 backdrop-blur rounded-2xl p-5 mb-6 text-center shadow-md border border-white/50">
              <Users className="mx-auto mb-2 text-[#4a3728]" size={28} />
              <p className="font-semibold text-[#4a3728]">Match created</p>
              <p className="text-sm text-[#8a6f5c] mt-0.5">Waiting for someone to join…</p>
            </div>
          )}
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-semibold text-[#4a3728]">Open Matches</h2>
            <button onClick={loadOpenMatches} className="text-xs font-medium text-[#8a6f5c] hover:text-[#4a3728]">
              Refresh
            </button>
          </div>
          {loadingLobby ? (
            <p className="text-sm text-[#8a6f5c]">Loading…</p>
          ) : openMatches.length === 0 ? (
            <div className="bg-white/60 rounded-2xl p-6 text-center text-sm text-[#8a6f5c]">
              No open matches right now. Send a score link instead — it works even when nobody is online.
            </div>
          ) : (
            <div className="space-y-2.5">
              {openMatches.map((m) => (
                <button
                  key={m.id}
                  onClick={() => joinMatch(m.id)}
                  className="w-full bg-white/90 backdrop-blur rounded-2xl p-4 flex items-center justify-between shadow-md border border-white/50 active:scale-[0.98] transition"
                >
                  <div className="text-left">
                    <div className="font-semibold text-[#4a3728]">{m.profiles?.username || 'Player'}</div>
                    <div className="text-xs text-[#8a6f5c]">60 second match</div>
                  </div>
                  <span className="bg-[#4a3728] text-white text-sm px-4 py-1.5 rounded-full font-medium">Join</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  const cfg = MODE_CONFIG[selectedMode || 'normal'];
  const progress = Math.min((state.score / targetScore) * 100, 100);
  const toolHint = tool === 'swap'
    ? swapFirst === null ? 'Tap the first tile' : 'Tap the second tile'
    : tool === 'delete'
      ? 'Tap a number to clear every copy'
      : tool === 'bomb'
        ? 'Tap a tile to clear it and its neighbours'
        : danger
          ? 'One bad move ends it'
          : 'Make a 64 to unlock Swap';

  return (
    <div className="ns-stage min-h-screen">
      {toast && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-[#3d2b1f] text-white px-4 py-2 rounded-full text-sm font-semibold shadow-lg">
          {toast}
        </div>
      )}

      <header className="flex items-center justify-between px-4 py-3">
        <button
          onClick={() => { setScreen('home'); setSelectedMode(null); setMatch(null); setPvpResult(null); }}
          className="w-10 h-10 rounded-full bg-white/70 flex items-center justify-center text-[#4a3728] shadow-sm"
        >
          ←
        </button>
        <div className="flex items-center gap-2 bg-[#4a3728] text-white px-4 py-1.5 rounded-full text-sm font-medium shadow">
          <span>{cfg.emoji}</span>
          <span>{cfg.label}</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            className="w-10 h-10 rounded-full bg-white/70 flex items-center justify-center text-[#4a3728] shadow-sm"
          >
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button onClick={toggleSound} className="w-10 h-10 rounded-full bg-white/70 flex items-center justify-center text-[#4a3728] shadow-sm">
            {soundOn ? <Volume2 size={18} /> : <VolumeX size={18} className="opacity-50" />}
          </button>
        </div>
      </header>

      <main className="flex flex-col items-center px-4 pb-10">
        {timed && (() => {
          const limit = 60;
          const frac = Math.max(0, Math.min(1, timeLeft / limit));
          const R = 30;
          const C = 2 * Math.PI * R;
          const urgent = timeLeft <= 10;
          return (
            <div className="mb-3 ns-ring" data-urgent={urgent}>
              <svg viewBox="0 0 74 74" aria-hidden="true">
                <circle className="ns-ring-track" cx="37" cy="37" r={R} />
                <circle
                  className="ns-ring-arc"
                  data-urgent={urgent}
                  cx="37"
                  cy="37"
                  r={R}
                  strokeDasharray={C}
                  strokeDashoffset={C * (1 - frac)}
                />
              </svg>
              <div className="text-center">
                <div className="ns-ring-value">{timeLeft}</div>
                <div className="ns-ring-caption">sec</div>
              </div>
            </div>
          );
        })()}

        {/* Live PvP Match Score HUD */}
        {isPvp && (
          <div className="w-full max-w-md mb-4 bg-white/80 backdrop-blur rounded-2xl p-3 shadow border border-white/60 flex items-center justify-around">
            <div className="text-center">
              <div className="text-[10px] uppercase font-bold text-[#8a6f5c]">You</div>
              <div className="text-xl font-extrabold text-[#3d2b1f]">{state.score.toLocaleString()}</div>
            </div>
            <div className="text-xs font-black text-rose-500 uppercase px-2 py-1 bg-rose-100 rounded-full">VS</div>
            <div className="text-center">
              <div className="text-[10px] uppercase font-bold text-[#8a6f5c] truncate max-w-[100px]">{opponentName}</div>
              <div className="text-xl font-extrabold text-purple-700">{opponentScore.toLocaleString()}</div>
            </div>
          </div>
        )}

        {mark && !timed && (
          <div className="mb-3 text-sm font-semibold text-[#4a3728]">
            {state.score > mark.score
              ? `You passed ${mark.name}`
              : `${(mark.score - state.score).toLocaleString()} to pass ${mark.name}`}
          </div>
        )}

        {isDuel && challenge && (
          <div className="mb-3 text-sm font-semibold text-[#4a3728]">
            Beat {challenge.from} · {challenge.score.toLocaleString()}
          </div>
        )}

        {!isDaily && !timed && selectedMode !== 'classic' && (
          <div className="w-full max-w-md mb-4">
            <div className="flex justify-between text-sm text-[#4a3728] mb-1.5">
              <span className="font-bold">Level {playerLevel}</span>
              <span className="tabular-nums">{state.score.toLocaleString()} / {targetScore.toLocaleString()}</span>
            </div>
            <div className="h-2.5 bg-white/50 rounded-full overflow-hidden shadow-inner">
              <div className="h-full bg-[#4a3728] rounded-full transition-all duration-300" style={{ width: `${progress}%` }} />
            </div>
          </div>
        )}

        {isDaily && (
          <div className="mb-4 text-center">
            <div className="inline-flex items-center gap-2 bg-indigo-100/80 text-indigo-700 px-4 py-1.5 rounded-full text-sm font-medium">
              <Calendar size={14} /> Same board for everyone · resets midnight
            </div>
          </div>
        )}

        <div className="w-full max-w-md flex justify-between items-center mb-5 gap-3">
          <div className="relative bg-[#4a3728] text-white px-5 py-3 rounded-2xl text-center min-w-[108px] shadow-lg">
            <div className="text-[10px] uppercase tracking-wider opacity-70">Score</div>
            <div
              key={animationsOn ? state.score : 'score'}
              className={`text-2xl font-extrabold tabular-nums ${animationsOn && state.score > 0 ? 'score-pop' : ''}`}
            >
              {state.score.toLocaleString()}
            </div>
            {scoreDelta && animationsOn && (
              <span
                key={scoreDelta.key}
                aria-hidden="true"
                className="score-delta pointer-events-none absolute -top-1 right-2 text-sm font-black text-amber-300"
              >
                +{scoreDelta.value.toLocaleString()}
              </span>
            )}
          </div>
          <div className="bg-white/80 text-[#4a3728] px-5 py-3 rounded-2xl text-center min-w-[108px] shadow">
            <div className="text-[10px] uppercase tracking-wider opacity-60">Best</div>
            <div className="text-2xl font-extrabold tabular-nums">{Math.max(bestScore, state.bestScore, state.score).toLocaleString()}</div>
          </div>
          {combo > 1 && (
            <div
              key={animationsOn ? combo : 'combo'}
              className={`bg-amber-400 text-[#3d2b1f] px-3.5 py-1.5 rounded-full font-bold text-sm shadow ${animationsOn ? 'combo-bump' : ''}`}
            >
              Combo ×{combo}
            </div>
          )}
          <button
            type="button"
            onClick={askRestart}
            aria-label="Restart game"
            className="w-12 h-12 rounded-full bg-white shadow-md flex items-center justify-center text-[#4a3728] active:scale-95 transition"
          >
            <RotateCcw size={18} />
          </button>
        </div>

        {danger && (
          <div className="mb-3 text-sm font-bold text-red-700 animate-pulse">Board is tight</div>
        )}
        {!danger && bestScore > state.score && (
          <div className="mb-3 text-sm font-semibold text-[#4a3728]">
            {(bestScore - state.score).toLocaleString()} to your best
          </div>
        )}
        {!danger && bestScore > 0 && state.score >= bestScore && state.score > 0 && (
          <div className="mb-3 text-sm font-semibold text-[#4a3728]">New best</div>
        )}
        {!isPvp && standing && (standing.todayTop || standing.allTimeTop) && (
          <div className="mb-3 w-full max-w-md rounded-2xl bg-[#3d2b1f] px-4 py-3 text-center text-white shadow-lg">
            <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-amber-300">Leaderboard</div>
            <div className="mt-1 text-sm font-extrabold">
              {standing.todayTop && standing.allTimeTop
                ? "You're at the top of today's leaderboard and the all-time board"
                : standing.allTimeTop
                  ? "You're at the top of the all-time leaderboard"
                  : "You're at the top of today's leaderboard"}
            </div>
          </div>
        )}
        {!isPvp && standing && !standing.todayTop && standing.todayPlace && (
          <div className="mb-3 text-sm font-semibold text-[#4a3728]">
            Today #{standing.todayPlace}
            {standing.allTimePlace ? ` · All-time #${standing.allTimePlace}` : ''}
          </div>
        )}
        {!isPvp && !user && state.score > 0 && (
          <div className="mb-3 text-sm font-semibold text-[#4a3728]">Sign in to appear on the leaderboard</div>
        )}

        <div
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          className={`bg-[#bbada0] rounded-[1.4rem] p-2.5 shadow-[0_18px_40px_rgba(93,64,55,0.28)] touch-none select-none w-full max-w-[520px] ${
            bigMergeFlash ? 'brightness-110' : ''
          } ${danger ? 'ring-4 ring-red-500/80' : ''} ${nudge ? `nudge-${nudge}` : ''}`}
        >
          <div
            ref={tileBoardRef}
            className="relative grid gap-1.5"
            style={{ gridTemplateColumns: `repeat(${state.size || 4}, minmax(0, 1fr))` }}
          >
            {state.grid.flat().map((_, i) => (
              <button
                key={`cell-${i}`}
                type="button"
                aria-label={`Empty board cell ${i + 1}`}
                onClick={() => useToolOn(i)}
                className="aspect-square w-full rounded-md sm:rounded-lg bg-[#cdc1b4]"
              />
            ))}
            {state.grid.flat().flatMap((value, i) => {
              if (value === null) return [];
              const size = state.size || 4;
              const row = Math.floor(i / size);
              const col = i % size;
              const tileId = tileIds[row]?.[col] ?? i + 1;
              const digits = String(value).length;
              const big = size >= 8;
              const mid = size === 6;
              const text = digits >= 6 ? 'text-[10px]' : digits >= 4 ? (big ? 'text-[10px]' : 'text-sm') : big ? 'text-xs' : mid ? 'text-base' : 'text-2xl';
              const gap = 6;
              const cellSize = tileCellSize;
              const x = cellSize ? col * (cellSize + gap) : 0;
              const y = cellSize ? row * (cellSize + gap) : 0;
              return [
                <div
                  key={tileId}
                  className={`tile-motion absolute left-0 top-0 z-10 ${animationsOn ? '' : 'tile-motion-disabled'}`}
                  style={{
                    width: cellSize ? `${cellSize}px` : `calc(${100 / size}% - ${((size - 1) * gap) / size}px)`,
                    height: cellSize ? `${cellSize}px` : `calc(${100 / size}% - ${((size - 1) * gap) / size}px)`,
                    transform: cellSize ? `translate3d(${x}px, ${y}px, 0)` : undefined,
                    left: cellSize ? 0 : `calc(${(col * 100) / size}% + ${(col * gap) / size}px)`,
                    top: cellSize ? 0 : `calc(${(row * 100) / size}% + ${(row * gap) / size}px)`,
                  }}
                >
                  <button
                    type="button"
                    aria-label={`Tile ${value}`}
                    onClick={() => useToolOn(i)}
                    data-tier={tileTier(value)}
                    data-value={value ?? undefined}
                    className={`tile-face flex h-full w-full items-center justify-center rounded-md sm:rounded-lg font-bold ${text} ${
                      animationsOn && justMerged.has(i) ? 'tile-merge-pop' : ''
                    } ${animationsOn && spawnedTileId === tileId ? 'tile-spawn' : ''} ${
                      animationsOn && boardEntering && value ? 'tile-enter' : ''
                    } ${
                      swapFirst === i ? 'outline outline-2 outline-white' : ''
                    }`}
                    style={{
                      ...getTileStyle(value),
                      animationDelay: animationsOn && boardEntering && value ? `${Math.min(360, (row + col) * 26)}ms` : undefined,
                    }}
                  >
                    {value}
                  </button>
                </div>,
              ];
            })}
          </div>
        </div>

        <p className="mt-3 text-xs font-medium text-[#6b5344]">{toolHint}</p>

        {selectedMode !== 'classic' && <div className="mt-6 grid grid-cols-4 gap-2 w-full max-w-md">
          <button
            onClick={undo}
            disabled={state.undosLeft <= 0 || history.length === 0 || isPvp}
            className="bg-amber-400 text-white rounded-2xl py-3 text-xs font-bold shadow disabled:opacity-40"
          >
            <Undo2 className="mx-auto mb-1" size={16} />
            Undo · {state.undosLeft}
          </button>
          <button
            onClick={() => { setTool(tool === 'swap' ? null : 'swap'); setSwapFirst(null); }}
            disabled={state.swapsLeft <= 0}
            className={`rounded-2xl py-3 text-xs font-bold shadow ${tool === 'swap' ? 'bg-[#3d2b1f] text-white' : 'bg-white text-[#4a3728]'} disabled:opacity-40`}
          >
            Swap
            <div className="mt-1">{state.swapsLeft > 0 ? state.swapsLeft : 'at 64'}</div>
          </button>
          <button
            onClick={() => { setTool(tool === 'delete' ? null : 'delete'); setSwapFirst(null); }}
            disabled={state.deletesLeft <= 0}
            className={`rounded-2xl py-3 text-xs font-bold shadow ${tool === 'delete' ? 'bg-[#3d2b1f] text-white' : 'bg-white text-[#4a3728]'} disabled:opacity-40`}
          >
            Delete
            <div className="mt-1">{state.deletesLeft > 0 ? state.deletesLeft : 'at 128'}</div>
          </button>
          <button
            onClick={() => { setTool(tool === 'bomb' ? null : 'bomb'); setSwapFirst(null); }}
            disabled={state.bombsLeft <= 0}
            className={`rounded-2xl py-3 text-xs font-bold shadow ${tool === 'bomb' ? 'bg-[#3d2b1f] text-white' : 'bg-white text-[#4a3728]'} disabled:opacity-40`}
          >
            Bomb
            <div className="mt-1">{state.bombsLeft > 0 ? state.bombsLeft : 'at 256'}</div>
          </button>
        </div>}

        {keepGoing && !state.gameOver && !pvpResult && (
          <button onClick={() => setKeepGoing(false)} className="mt-4 text-sm font-bold text-[#4a3728]">
            2048 reached. Keep going.
          </button>
        )}

        {confirmRestart && (
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center p-6 z-50"
            role="dialog"
            aria-modal="true"
            aria-labelledby="restart-title"
            onKeyDown={(e) => { if (e.key === 'Escape') setConfirmRestart(false); }}
          >
            <div className="bg-white rounded-3xl p-8 text-center max-w-xs w-full shadow-2xl">
              <h2 id="restart-title" className="text-2xl font-extrabold text-[#3d2b1f]">Do you want to restart?</h2>
              <p className="text-sm text-[#6b5344] mt-2">This board will start over.</p>
              <button type="button" onClick={restart} className="w-full mt-5 bg-[#4a3728] text-white py-3.5 rounded-2xl font-semibold">
                Restart
              </button>
              <button type="button" autoFocus onClick={() => setConfirmRestart(false)} className="w-full mt-2 bg-[#f6eee8] text-[#3d2b1f] py-3.5 rounded-2xl font-semibold">
                Keep playing
              </button>
            </div>
          </div>
        )}

        {(pvpResult || (isDuel && challengeEnded) || (state.gameOver && !showLevelUp)) && (
          <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center p-6 z-50">
            <div className="bg-white rounded-3xl p-8 text-center max-w-xs w-full shadow-2xl">
              <div className="text-2xl font-extrabold text-[#3d2b1f] mb-1">
                {pvpResult === 'win' ? 'You win' : pvpResult === 'draw' ? 'Draw' : pvpResult === 'lose' ? 'Not this time' : inviteId && isDuel ? 'Challenge result' : 'Game over'}
              </div>
              <div className="text-[#6b5344]">Score {state.score.toLocaleString()}</div>
              {(isPvp || (isDuel && inviteId)) && <div className="text-sm font-semibold text-purple-700 mt-1">{opponentName}: {opponentScore.toLocaleString()}</div>}
              <div className="text-sm text-[#8a6f5c] mt-1">Best tile {maxTile(state.grid) || '-'}</div>
              {isDuel && inviteId && <p role="status" className="mt-3 text-sm">{challengeStatus || "Highest score wins, even below the target."}</p>}
              {dailyPlace && <div className="text-sm text-indigo-600 mt-2">{dailyPlace}</div>}
              {streak > 0 && <div className="text-sm font-semibold text-[#4a3728] mt-1">Streak {streak}</div>}
              <button onClick={shareCard} className="w-full mt-5 bg-amber-400 text-[#3d2b1f] py-3.5 rounded-2xl font-semibold">
                Share card
              </button>
              <button onClick={copyShare} className="w-full mt-2 bg-[#f6eee8] text-[#3d2b1f] py-3.5 rounded-2xl font-semibold">
                {copied ? 'Copied. Send it.' : 'Copy challenge'}
              </button>
              <button onClick={restart} className="w-full mt-2 bg-[#4a3728] text-white py-3.5 rounded-2xl font-semibold">
                {isPvp ? 'Back to lobby' : isDuel && inviteId ? 'View challenge result' : 'Play again'}
              </button>
              <button
                onClick={() => { setScreen('home'); setSelectedMode(null); setMatch(null); setPvpResult(null); }}
                className="w-full mt-2 bg-[#f6eee8] text-[#3d2b1f] py-3.5 rounded-2xl font-semibold"
              >
                Back home
              </button>
            </div>
          </div>
        )}

        {showLevelUp && (
          <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center p-6 z-50">
            <div className="bg-white rounded-3xl p-8 text-center max-w-xs w-full shadow-2xl">
              <div className="text-5xl mb-3">🎉</div>
              <div className="text-2xl font-extrabold text-[#3d2b1f] mb-1">Level up</div>
              <div className="text-[#6b5344] mb-1">Level {playerLevel}</div>
              <div className="text-sm text-[#8a6f5c] mb-2">{getLevelTitle(playerLevel)}</div>
              <div className="text-sm font-bold text-amber-700 mb-6">Reward: {levelRewardText}</div>
              <button
                onClick={() => { leveling.current = false; setShowLevelUp(false); }}
                className="w-full bg-[#4a3728] text-white py-3.5 rounded-2xl font-semibold"
              >
                Continue
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
