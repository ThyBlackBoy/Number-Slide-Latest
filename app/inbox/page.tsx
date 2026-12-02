'use client';

import { useEffect, useState, useRef } from 'react';
import { createClient } from '@/lib/supabase';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ChevronLeft, MessageCircle, Users, Send, Search, X, Check, Clock, Trophy } from 'lucide-react';
import { useVisiblePolling } from '@/lib/useVisiblePolling';

const supabase = createClient();

export default function InboxPage() {
  const router = useRouter();

  const [user, setUser] = useState<any>(null);
  const [username, setUsername] = useState('Player');
  const [activeTab, setActiveTab] = useState<'challenges' | 'messages' | 'friends'>('challenges');
  const [challenges, setChallenges] = useState<any[]>([]);
  const [messages, setMessages] = useState<any[]>([]);
  const [conversations, setConversations] = useState<any[]>([]);
  const [friends, setFriends] = useState<any[]>([]);
  const [selectedFriend, setSelectedFriend] = useState<any>(null);
  const [chatMessages, setChatMessages] = useState<any[]>([]);
  const [newMsg, setNewMsg] = useState('');
  const [loading, setLoading] = useState(true);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const [searchName, setSearchName] = useState('');
  const [searchResult, setSearchResult] = useState<any>(null);
  const [searchMsg, setSearchMsg] = useState('');
  const [reachable, setReachable] = useState<{ id: string; username: string } | null>(null);

  const createNotification = async (
    toUserId: string,
    type: string,
    title: string,
    body: string,
    fromUserId?: string
  ) => {
    await supabase.from('notifications').insert({
      user_id: toUserId,
      type,
      title,
      body,
      from_user_id: fromUserId || null,
    });
  };

  useEffect(() => {
    const load = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return router.push('/auth/login');
      setUser(user);

      const { data: profileData } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .single();
      if (profileData) setUsername(profileData.username);

      await loadAllData(user.id);
      setLoading(false);
    };
    load();
  }, [supabase, router]);

  const loadAllData = async (userId: string) => {
    await Promise.all([loadChallenges(userId), loadConversations(userId), loadFriends(userId)]);
  };

  const loadChallenges = async (userId: string) => {
    const { data } = await supabase
      .from('matches')
      .select('*, profiles:creator_id(username), profiles2:opponent_id(username)')
      .or(`creator_id.eq.${userId},opponent_id.eq.${userId}`)
      .order('created_at', { ascending: false })
      .limit(20);
    if (data) {
      const formatted = data.map((m) => {
        const isCreator = m.creator_id === userId;
        const myScore = isCreator ? m.creator_score : m.opponent_score;
        const theirScore = isCreator ? m.opponent_score : m.creator_score;
        const opponentName = isCreator ? m.profiles2?.username : m.profiles?.username;
        let status: 'your-turn' | 'their-turn' | 'waiting' | 'invited' | 'completed' = 'completed';
        if (m.status === 'waiting') status = 'waiting';
        else if (m.status === 'playing') {
          if (isCreator && m.creator_score === 0) status = 'your-turn';
          else if (!isCreator && m.opponent_score === 0) status = 'your-turn';
          else status = 'their-turn';
        }
        return { ...m, isCreator, myScore, theirScore, opponentName, status };
      });
      setChallenges(formatted);
    }
  };

  const loadConversations = async (userId: string) => {
    const { data } = await supabase
      .from('messages')
      .select('*, sender:profiles!messages_sender_id_fkey(username), receiver:profiles!messages_receiver_id_fkey(username)')
      .or(`sender_id.eq.${userId},receiver_id.eq.${userId}`)
      .order('created_at', { ascending: false })
      .limit(100);
    if (!data) return;

    const convMap = new Map();
    data.forEach((m: any) => {
      const otherId = m.sender_id === userId ? m.receiver_id : m.sender_id;
      const otherName = m.sender_id === userId ? m.receiver?.username : m.sender?.username;
      if (!convMap.has(otherId)) {
        convMap.set(otherId, {
          otherId,
          otherName: otherName || 'Player',
          lastMessage: m.content,
          lastTime: m.created_at,
          unread: 0,
        });
      }
      if (!m.read && m.receiver_id === userId) {
        const conv = convMap.get(otherId);
        conv.unread = (conv.unread || 0) + 1;
      }
    });
    setConversations(Array.from(convMap.values()).sort((a, b) => new Date(b.lastTime).getTime() - new Date(a.lastTime).getTime()));
  };

  const loadFriends = async (userId: string) => {
    const { data } = await supabase
      .from('friendships')
      .select('*')
      .or(`user_id.eq.${userId},friend_id.eq.${userId}`)
      .eq('status', 'accepted');
    if (!data) return;
    const ids = Array.from(new Set(data.flatMap((f: any) => [f.user_id, f.friend_id]).filter((id: string) => id !== userId)));
    const { data: people } = await supabase.from('profiles').select('id, username, level').in('id', ids);
    const nameMap = new Map(people?.map((p: any) => [p.id, p]) || []);
    const friendsList = data.map((f: any) => {
      const otherId = f.user_id === userId ? f.friend_id : f.user_id;
      return { ...f, other: nameMap.get(otherId) || { id: otherId, username: 'Player', level: 1 } };
    });
    setFriends(friendsList);
  };

  const loadChat = async (friend: any) => {
    setSelectedFriend(friend);
    const { data } = await supabase
      .from('messages')
      .select('*')
      .or(
        `and(sender_id.eq.${user.id},receiver_id.eq.${friend.other.id}),and(sender_id.eq.${friend.other.id},receiver_id.eq.${user.id})`
      )
      .order('created_at', { ascending: false })
      .limit(50);
    if (data) setChatMessages([...data].reverse());
    setTimeout(() => chatEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 100);
  };

  const sendMessage = async () => {
    if (!newMsg.trim() || !selectedFriend) return;
    const content = newMsg.trim();
    setNewMsg('');

    const { data, error } = await supabase
      .from('messages')
      .insert({
        sender_id: user.id,
        receiver_id: selectedFriend.other.id,
        content,
      })
      .select()
      .single();

    if (error) {
      setNewMsg(content);
      setError('Message did not send');
      return;
    }

    if (data) {
      setChatMessages((prev) => [...prev, data]);
      await createNotification(
        selectedFriend.other.id,
        'message',
        'New Message',
        `${username}: ${content.slice(0, 60)}`,
        user.id
      );
      setTimeout(() => chatEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 50);
    }
  };

  const searchUser = async () => {
    setSearchMsg('');
    setSearchResult(null);
    setReachable(null);
    if (!searchName.trim()) return;

    const { data } = await supabase
      .from('profiles')
      .select('id, username, level')
      .ilike('username', searchName.trim())
      .neq('id', user.id)
      .limit(1)
      .maybeSingle();

    if (!data) {
      setSearchMsg('User not found');
      return;
    }
    setSearchResult(data);
  };

  const sendFriendRequest = async (friendId: string) => {
    const { error } = await supabase.from('friendships').insert({
      user_id: user.id,
      friend_id: friendId,
      status: 'pending',
    });
    if (error) {
      setSearchMsg(error.message.includes('unique') ? 'Already sent or already friends' : 'Error sending request');
      return;
    }
    await createNotification(
      friendId,
      'friend_request',
      'New Friend Request',
      `${username} sent you a friend request`,
      user.id
    );
    const person = { id: friendId, username: searchResult?.username || 'Player' };
    setReachable(person);
    setSearchMsg('Request sent. You can message them now.');
    setSearchResult(null);
    setSearchName('');
    loadFriends(user.id);
  };

  const acceptChallenge = async (challenge: any) => {
    if (challenge.status !== 'waiting') return;
    const { data, error } = await supabase
      .from('matches')
      .update({ opponent_id: user.id, status: 'playing', started_at: new Date().toISOString() })
      .eq('id', challenge.id)
      .eq('status', 'waiting')
      .select('*, profiles:creator_id(username)')
      .single();

    if (error || !data) {
      setError('Match is no longer available');
      loadChallenges(user.id);
      return;
    }

    router.push('/game?mode=pvp');
  };

  useVisiblePolling(async () => {
    if (!user) return;
    await loadAllData(user.id);
  }, 10000, !!user, user?.id || '');

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg)]">
        <div className="text-center">
          <div className="text-4xl mb-4">📬</div>
          <p className="text-[var(--muted)]">Loading...</p>
        </div>
      </div>
    );
  }

  if (selectedFriend) {
    const name = selectedFriend.other?.username || 'Friend';
    return (
      <div className="ns-stage min-h-screen flex flex-col">
        <div className="sticky top-0 z-20 bg-[var(--card)]/95 backdrop-blur px-3 py-2.5 flex items-center gap-2 border-b border-[var(--border)]">
          <button type="button" aria-label="Back to inbox" onClick={() => setSelectedFriend(null)} className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-full text-[var(--cocoa)]">
            <ChevronLeft size={22} />
          </button>
          <div className="w-10 h-10 rounded-full bg-[var(--cocoa)] text-white flex items-center justify-center font-bold shrink-0">
            {name.slice(0, 1).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <div className="font-bold text-[var(--cocoa)] truncate">{name}</div>
            <div className="text-[11px] text-[var(--muted)]">Friend · Level {selectedFriend.other?.level || 1}</div>
          </div>
          <Link href={`/messages?with=${selectedFriend.other.id}`} className="min-h-11 inline-flex items-center px-3 text-sm font-semibold text-[var(--cocoa)]">
            Full Chat
          </Link>
        </div>

        <div className="flex-1 overflow-y-auto scroll-smooth p-4 space-y-3">
          {chatMessages.length === 0 && (
            <p className="text-center text-sm text-[var(--muted)] mt-10">No messages yet. Say something.</p>
          )}
          {chatMessages.map((m) => {
            const mine = m.sender_id === user.id;
            return (
              <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[78%] px-4 py-2.5 rounded-3xl text-[15px] leading-relaxed ${
                    mine
                      ? 'bg-[var(--cocoa)] text-white rounded-br-md'
                      : 'bg-[var(--card)] text-[var(--cocoa)] rounded-bl-md shadow-sm'
                  }`}
                >
                  <div>{m.content}</div>
                  <div className={`text-[11px] mt-1 text-right ${mine ? 'text-white/70' : 'text-[var(--muted)]'}`}>
                    {new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </div>
                </div>
              </div>
            );
          })}
          <div ref={chatEndRef} />
        </div>

        <form
          className="sticky bottom-0 bg-[var(--card)]/95 backdrop-blur border-t border-[var(--border)] p-3 flex gap-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage();
          }}
        >
          <label className="sr-only" htmlFor="friend-message">Message</label>
          <input
            id="friend-message"
            maxLength={4000}
            value={newMsg}
            onChange={(e) => setNewMsg(e.target.value)}
            placeholder="Type a message"
            className="flex-1 min-h-12 px-4 rounded-full border border-[var(--border)] outline-none text-base bg-[var(--card)]"
          />
          <button
            type="submit"
            aria-label="Send message"
            className="min-w-12 min-h-12 rounded-full bg-[var(--cocoa)] text-white flex items-center justify-center"
          >
            <Send size={18} />
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="ns-stage min-h-screen pb-24">
      <div className="max-w-md mx-auto px-4 pt-4">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <Link href="/" className="text-sm font-medium text-[var(--muted)]">
            <ChevronLeft size={20} />
          </Link>
          <h1 className="font-display text-xl font-bold text-[var(--cocoa)]">Inbox</h1>
          <Link href="/profile" className="w-10 h-10 rounded-full bg-[var(--card)]/80 flex items-center justify-center shadow-sm">
            <div className="w-8 h-8 rounded-full bg-gradient-to-br from-[var(--amber)] to-[var(--amber-dim)] flex items-center justify-center text-[var(--cocoa)] font-display font-bold text-sm">
              {username.slice(0, 1).toUpperCase()}
            </div>
          </Link>
        </div>

        {/* Tabs */}
        <div className="card-elevated overflow-hidden mb-6">
          <div className="flex border-b border-[var(--border)]">
            <button
              onClick={() => setActiveTab('challenges')}
              className={`tab-btn flex-1 py-3 ${activeTab === 'challenges' ? 'active' : ''}`}
              data-tab="challenges"
            >
              <Trophy size={16} className="mr-1" /> Challenges
            </button>
            <button
              onClick={() => setActiveTab('messages')}
              className={`tab-btn flex-1 py-3 ${activeTab === 'messages' ? 'active' : ''}`}
              data-tab="messages"
            >
              <MessageCircle size={16} className="mr-1" /> Messages
            </button>
            <button
              onClick={() => setActiveTab('friends')}
              className={`tab-btn flex-1 py-3 ${activeTab === 'friends' ? 'active' : ''}`}
              data-tab="friends"
            >
              <Users size={16} className="mr-1" /> Friends
            </button>
          </div>

          {/* Challenges Tab */}
          <div className="p-4" style={{ display: activeTab === 'challenges' ? 'block' : 'none' }}>
            {challenges.length === 0 ? (
              <p className="text-center text-[var(--muted)] py-8">No challenges yet. Create one or wait for an invite.</p>
            ) : (
              <div className="space-y-3">
                {challenges.map((c) => {
                  const isWaiting = c.status === 'waiting';
                  const isPlaying = c.status === 'playing';
                  const isFinished = c.status === 'finished';
                  const myTurn = isPlaying && c.myScore === 0;
                  const theirTurn = isPlaying && c.theirScore === 0 && c.myScore > 0;
                  const completed = isFinished;

                  return (
                    <article
                      key={c.id}
                      className={`p-4 rounded-lg ${
                        myTurn ? 'bg-[var(--amber)]/10 border border-[var(--amber)]/30' :
                        theirTurn || isWaiting ? 'bg-[var(--ivory-2)]' :
                        completed ? 'bg-[var(--ivory-2)] opacity-60' :
                        'bg-[var(--ivory-2)]'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2">
                          <div className={`w-10 h-10 rounded-xl flex items-center justify-center text-white text-xs font-bold ${
                            myTurn ? 'bg-[var(--amber)]' :
                            theirTurn ? 'bg-[var(--steel)]' :
                            isWaiting ? 'bg-[var(--steel)]' :
                            completed ? (c.myScore > c.theirScore ? 'bg-[var(--emerald)]' : c.myScore < c.theirScore ? 'bg-[var(--ruby)]' : 'bg-[var(--amber)]') :
                            'bg-[var(--steel)]'
                          }`}>
                            {myTurn ? 'YT' : theirTurn ? 'TT' : isWaiting ? '⏳' : completed ? (c.myScore > c.theirScore ? 'W' : c.myScore < c.theirScore ? 'L' : 'D') : '?'}
                          </div>
                          <div>
                            <p className="font-medium text-[var(--cocoa)]">{myTurn ? `Your Turn — vs ${c.opponentName}` : theirTurn ? `Waiting for ${c.opponentName}` : isWaiting ? `Waiting for opponent` : completed ? `vs ${c.opponentName} — Completed` : c.opponentName}</p>
                            <p className="text-xs text-[var(--muted)]">
                              {isFinished ? '' : c.time_limit === 300 ? '5 min match' : '60 sec match'} · {c.mode === 'hard' ? 'Hard' : c.mode === 'normal' ? 'Normal' : 'Easy'}
                            </p>
                          </div>
                        </div>
                        <span className={`badge ${myTurn ? 'badge-gold' : theirTurn ? 'badge-silver' : isWaiting ? 'badge-silver' : completed ? (c.myScore > c.theirScore ? 'badge-gold' : c.myScore < c.theirScore ? 'badge-bronze' : 'badge-silver') : 'badge-silver'}`}>
                          {myTurn ? 'Your Turn' : theirTurn ? 'Their Turn' : isWaiting ? 'Waiting' : completed ? (c.myScore > c.theirScore ? 'Winner' : c.myScore < c.theirScore ? 'Lost' : 'Draw') : 'Invited'}
                        </span>
                      </div>
                      {myTurn && (
                        <Link href="/game?mode=pvp" className="btn-primary w-full text-sm">Play Turn</Link>
                      )}
                      {theirTurn && (
                        <p className="text-sm text-[var(--muted)] text-center">{c.opponentName} is playing their turn...</p>
                      )}
                      {isWaiting && !c.isCreator && (
                        <div className="flex gap-2">
                          <button onClick={() => acceptChallenge(c)} className="btn-primary flex-1 text-sm">Accept</button>
                          <button className="btn-secondary flex-1 text-sm">Decline</button>
                        </div>
                      )}
                      {completed && (
                        <div className="flex gap-2 mt-2">
                          <button className="btn-ghost w-full text-sm">View Result</button>
                          <button className="btn-primary w-full text-sm">Rematch</button>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>

          {/* Messages Tab */}
          <div className="p-4" style={{ display: activeTab === 'messages' ? 'block' : 'none' }}>
            {conversations.length === 0 ? (
              <p className="text-center text-[var(--muted)] py-8">No messages yet. Chat with friends from the Friends tab.</p>
            ) : (
              <div className="space-y-3">
                {conversations.map((c) => (
                  <button
                    key={c.otherId}
                    onClick={() => loadChat({ other: { id: c.otherId, username: c.otherName, level: 1 } })}
                    className="w-full flex items-start gap-3 p-3 rounded-lg bg-[var(--ivory-2)] text-left"
                  >
                    <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[var(--emerald)] to-[var(--emerald-2)] flex items-center justify-center text-white font-bold text-sm">
                      {c.otherName.slice(0, 2).toUpperCase()}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between">
                        <p className="font-medium text-[var(--cocoa)]">{c.otherName}</p>
                        <p className="text-xs text-[var(--muted)]">{new Date(c.lastTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
                      </div>
                      <p className="text-sm text-[var(--muted)] truncate">{c.lastMessage}</p>
                      {c.unread > 0 && (
                        <span className="badge badge-gold mt-1">{c.unread} unread</span>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Friends Tab */}
          <div className="p-4" style={{ display: activeTab === 'friends' ? 'block' : 'none' }}>
            <div className="bg-[var(--card)]/90 backdrop-blur rounded-2xl p-4 shadow-md border border-[var(--border)] mb-5">
              <h2 className="font-semibold text-[var(--cocoa)] mb-3 flex items-center gap-2">
                <Users size={18} /> Add Friend
              </h2>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)]" />
                  <input
                    value={searchName}
                    onChange={(e) => setSearchName(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && searchUser()}
                    placeholder="Search by username"
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-[var(--border)] text-sm outline-none focus:border-[var(--amber)]"
                  />
                </div>
                <button
                  onClick={searchUser}
                  className="px-4 py-2.5 bg-[var(--cocoa)] text-white rounded-xl text-sm font-medium"
                >
                  Search
                </button>
              </div>
              {searchMsg && <p className="text-sm text-[var(--muted)] mt-2">{searchMsg}</p>}
              {reachable && (
                <div className="mt-3 flex items-center justify-between gap-3 bg-[var(--ivory-2)] rounded-xl p-3">
                  <span className="font-medium text-[var(--cocoa)]">{reachable.username}</span>
                  <button
                    type="button"
                    onClick={() => loadChat({ other: reachable })}
                    className="min-h-11 inline-flex items-center gap-1.5 text-sm font-semibold text-white bg-[var(--cocoa)] px-3 rounded-full"
                  >
                    <MessageCircle size={15} /> Message
                  </button>
                </div>
              )}
              {searchResult && (
                <div className="mt-3 flex items-center justify-between bg-[var(--ivory-2)] rounded-xl p-3">
                  <span className="font-medium text-[var(--cocoa)]">{searchResult.username} · Level {searchResult.level}</span>
                  <button
                    onClick={() => sendFriendRequest(searchResult.id)}
                    className="text-sm bg-[var(--cocoa)] text-white px-3 py-1.5 rounded-full"
                  >
                    Add
                  </button>
                </div>
              )}
            </div>

            {friends.length === 0 ? (
              <div className="bg-[var(--card)]/60 rounded-2xl p-6 text-center text-sm text-[var(--muted)]">
                No friends yet. Search by username above.
              </div>
            ) : (
              <div className="space-y-2">
                {friends.map((f) => (
                  <div
                    key={f.id}
                    onClick={() => loadChat(f)}
                    className="flex items-center justify-between bg-[var(--card)]/90 backdrop-blur rounded-xl p-3.5 shadow-sm border border-[var(--border)] cursor-pointer hover:bg-[var(--ivory-2)] transition"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[var(--amber)] to-[var(--amber-dim)] flex items-center justify-center text-[var(--cocoa)] font-bold text-sm">
                        {f.other?.username?.slice(0, 1).toUpperCase()}
                      </div>
                      <div>
                        <p className="font-medium text-[var(--cocoa)]">{f.other?.username || 'Player'}</p>
                        <p className="text-xs text-[var(--muted)]">Level {f.other?.level || 1} · {f.other?.id === user.id ? 'You' : 'Friend'}</p>
                      </div>
                    </div>
                    <MessageCircle size={20} className="text-[var(--muted)]" />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}