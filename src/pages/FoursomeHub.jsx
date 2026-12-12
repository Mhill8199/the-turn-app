import { useCallback, useEffect, useMemo, useState } from 'react';
import CourseSearchField, { MultiCoursePill, courseCityState, isMultiCourseFacility } from '../components/CourseSearchField';
import CourseAddressLine from '../components/CourseAddressLine';
import { formatCourseAddress } from '../utils/courseGeometryService';
import ScheduleRoundSheet from '../components/ScheduleRoundSheet';
import FoursomeSwipeDeck from '../components/FoursomeSwipeDeck';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { haversineMeters } from '../utils/globalCourseCatalog';
import { meetsVerificationTier, resolveVerification } from '../components/VerificationBadge';
import {
  DIVISION_KEY,
  FOURS_DIVISIONS,
  candidateHandicap,
  divisionLabel,
  filterFoursomes,
  formatIndex,
  handicapBounds,
  normalizeDivision,
  readMatchHandicap,
} from '../utils/matchmaking';

const STORAGE_KEY = 'the-turn-round-lobbies';
const BLOCKS_KEY = 'the-turn-blocked-users';
const MILES = 1609.344;

function readBlockedIds() {
  try {
    const parsed = JSON.parse(localStorage.getItem(BLOCKS_KEY) || '[]');
    return new Set((Array.isArray(parsed) ? parsed : []).map((id) => String(id)));
  } catch {
    return new Set();
  }
}

function writeBlockedIds(ids) {
  try {
    localStorage.setItem(BLOCKS_KEY, JSON.stringify([...ids]));
  } catch {
    /* storage can be blocked; the in-memory filter still hides the user */
  }
}

function contentUserId(row) {
  return String(row?.host_id || row?.user_id || row?.author_id || row?.profile_id || '').trim();
}

function rowUserIds(row) {
  const ids = new Set();
  const add = (value) => {
    const id = String(value || '').trim();
    if (id) ids.add(id);
  };
  add(row?.host_id);
  add(row?.user_id);
  add(row?.author_id);
  add(row?.profile_id);
  (row?.members || []).forEach((member) => add(member?.user_id));
  const messages = Array.isArray(row?.messages) ? row.messages : (Array.isArray(row?.chat) ? row.chat : []);
  messages.forEach((message) => add(message?.user_id || message?.author_id || message?.profile_id));
  return ids;
}

function rowIsBlocked(row, blocked) {
  if (!blocked || blocked.size === 0) return false;
  for (const id of rowUserIds(row)) {
    if (blocked.has(id)) return true;
  }
  return false;
}

const REPORT_REASONS = ['Spam', 'Harassment', 'Inappropriate Content', 'Other'];

function UgcMenu({ row, onBlock, onUnblock, blocked }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState('');
  const targetId = contentUserId(row);
  const contentType = row?.content_type || 'feed';
  const alreadyBlocked = Boolean(targetId) && blocked?.has(targetId);

  const report = async (reason) => {
    try {
      const { data, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw new Error(sessionError.message || 'Could not reach your account.');
      const reporterId = data?.session?.user?.id || null;
      if (!reporterId) throw new Error('Sign in to send this report.');
      const { error } = await supabase.from('ugc_reports').insert({
        reporter_id: reporterId,
        target_user_id: targetId || null,
        content_id: row?.id ? String(row.id) : null,
        content_type: contentType,
        reason,
      });
      if (error) throw new Error(error.message || 'The report could not be saved.');
      setStatus('Report sent.');
    } catch (err) {
      const detail = String(err?.message || '').trim();
      setStatus(detail
        ? `Report could not be sent. ${detail}`
        : 'Report could not be sent. Check your connection and try again.');
    }
    setOpen(false);
  };

  const block = () => {
    if (!targetId) {
      setStatus('This post has no user id to block.');
      setOpen(false);
      return;
    }
    try {
      if (alreadyBlocked) onUnblock?.(targetId);
      else onBlock?.(targetId);
      setStatus(alreadyBlocked ? 'Golfer unblocked.' : 'Golfer blocked.');
    } catch {
      setStatus(alreadyBlocked ? 'Could not unblock this golfer.' : 'Could not block this golfer.');
    }
    setOpen(false);
  };

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        aria-label="Report or block golfer"
        aria-expanded={open}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          setOpen((current) => !current);
        }}
        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-lg leading-none"
      >
        ...
      </button>
      {open ? (
        <div
          className="absolute right-0 z-30 mt-1 w-56 rounded-2xl border border-line bg-card p-1 text-left shadow-lg"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <p className="px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-muted">Report</p>
          {REPORT_REASONS.map((reason) => (
            <button
              key={reason}
              type="button"
              onClick={() => report(reason)}
              className="min-h-[44px] w-full rounded-xl px-3 text-left text-xs font-semibold text-ink"
            >
              {reason}
            </button>
          ))}
          <button type="button" onClick={block} className="min-h-[44px] w-full rounded-xl px-3 text-left text-xs font-semibold text-ink">
            {alreadyBlocked ? 'Unblock Golfer' : 'Block Golfer'}
          </button>
        </div>
      ) : null}
      {status ? <p className="absolute right-0 top-11 z-30 w-56 text-right text-[10px] leading-snug text-muted">{status}</p> : null}
    </div>
  );
}

function messageAuthor(message) {
  return String(message?.user_id || message?.author_id || message?.profile_id || '').trim();
}

function UgcSubjects({ row, onBlock, onUnblock, blocked }) {
  const members = (Array.isArray(row?.members) ? row.members : []).filter((member) => !blocked?.has(String(member?.user_id || '').trim()));
  const messages = (Array.isArray(row?.messages) ? row.messages : (Array.isArray(row?.chat) ? row.chat : []))
    .filter((message) => !blocked?.has(messageAuthor(message)));
  if (!members.length && !messages.length) return null;
  return (
    <div className="mt-3 space-y-1">
      {members.map((member, index) => (
        <div key={member.id || member.user_id || `member-${index}`} className="flex items-center justify-between gap-2">
          <p className="text-sm">{member.display_name || 'Golfer'}</p>
          <UgcMenu
            row={{
              id: member.id || member.user_id,
              user_id: member.user_id,
              content_type: 'member',
            }}
            onBlock={onBlock}
            onUnblock={onUnblock}
            blocked={blocked}
          />
        </div>
      ))}
      {messages.map((message, index) => (
        <div key={message.id || `chat-${index}`} className="flex items-start justify-between gap-2">
          <p className="text-sm text-muted">{message.body || message.text || message.message || 'Message'}</p>
          <UgcMenu
            row={{
              id: message.id,
              user_id: messageAuthor(message),
              content_type: 'chat',
            }}
            onBlock={onBlock}
            onUnblock={onUnblock}
            blocked={blocked}
          />
        </div>
      ))}
    </div>
  );
}

function readStore() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return {
      lobbies: Array.isArray(parsed?.lobbies) ? parsed.lobbies : [],
      members: Array.isArray(parsed?.members) ? parsed.members : [],
    };
  } catch {
    return { lobbies: [], members: [] };
  }
}

function writeStore(store) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // The in-memory lobby still keeps the seat code on screen.
  }
}

function makeSeatCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(6);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else bytes.forEach((_, index) => { bytes[index] = Math.floor(Math.random() * 256); });
  let body = '';
  for (const byte of bytes) body += alphabet[byte % alphabet.length];
  return `TURN-${body}`;
}

function normalizeSeatCode(value) {
  const compact = String(value || '').trim().toUpperCase().replace(/\s+/g, '');
  if (/^[A-Z0-9]{6}$/.test(compact)) return `TURN-${compact}`;
  return compact;
}

function displayNameOf(user, profile) {
  return profile?.display_name || profile?.full_name || user?.user_metadata?.display_name || user?.email?.split('@')[0] || 'You';
}

function rosterFor(lobbyId, members) {
  return (members || []).filter((member) => String(member.lobby_id || member.round_lobby_id || '') === String(lobbyId));
}

function readSavedDivision(userId, profile) {
  const fromProfile = normalizeDivision(profile?.preferred_foursome_division);
  if (fromProfile) return fromProfile;
  try {
    const dedicated = normalizeDivision(localStorage.getItem(DIVISION_KEY));
    if (dedicated) return dedicated;
    if (userId) {
      const mirror = JSON.parse(localStorage.getItem(`turn_user_profile_${userId}`) || 'null');
      return normalizeDivision(mirror?.preferred_foursome_division) || 'coed';
    }
  } catch {
    return 'coed';
  }
  return 'coed';
}

function toRow(lobby, members, origin) {
  const roster = rosterFor(lobby.id, members);
  const host = roster.find((member) => String(member.user_id || '') === String(lobby.host_id || '')) || roster[0];
  const lat = Number(lobby.lat);
  const lon = Number(lobby.lon);
  const miles = origin && Number.isFinite(lat) && Number.isFinite(lon)
    ? haversineMeters(origin.lat, origin.lon, lat, lon) / MILES
    : null;
  return {
    ...lobby,
    courseName: lobby.course_name || '',
    course_name: lobby.course_name || '',
    city: lobby.city || '',
    state: lobby.state || '',
    division: lobby.division || '',
    handicap: candidateHandicap({ ...lobby, members: roster, handicap: lobby.host_handicap }),
    hostName: lobby.host_name || host?.display_name || 'Host',
    verification: lobby.host_verification || resolveVerification(host || {}),
    members: roster,
    spotsTotal: Number(lobby.spots_total) || 4,
    spotsFilled: roster.length || Number(lobby.spots_filled) || 0,
    distanceMiles: miles,
    lat: Number.isFinite(lat) ? lat : null,
    lon: Number.isFinite(lon) ? lon : null,
  };
}

export default function FoursomeHub({ onLaunchRound }) {
  const { user, profile, saveProfile } = useAuth();
  const [panel, setPanel] = useState('deck');
  const [store, setStore] = useState(() => readStore());
  const [origin, setOrigin] = useState(null);
  const [course, setCourse] = useState(null);
  const [gpsNote, setGpsNote] = useState('');
  const [division, setDivision] = useState(() => readSavedDivision(user?.id, profile));
  const [matchHandicap, setMatchHandicap] = useState(true);
  const [minTier, setMinTier] = useState('any');
  const [postMatch, setPostMatch] = useState(true);
  const [postDivision, setPostDivision] = useState(() => readSavedDivision(user?.id, profile));
  const [teeTime, setTeeTime] = useState('');
  const [seatInput, setSeatInput] = useState('');
  const [notice, setNotice] = useState('');
  const [postedCode, setPostedCode] = useState('');
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [joined, setJoined] = useState(null);
  const [passed, setPassed] = useState(() => new Set());
  const [blocked, setBlocked] = useState(() => readBlockedIds());
  const userHandicap = readMatchHandicap(profile);
  const bounds = handicapBounds(userHandicap);
  const name = displayNameOf(user, profile);

  useEffect(() => {
    const next = readSavedDivision(user?.id, profile);
    setDivision(next);
    setPostDivision(next);
  }, [user?.id, profile?.preferred_foursome_division]);

  const persist = useCallback((next) => {
    setStore(next);
    writeStore(next);
  }, []);

  const refresh = useCallback(async () => {
    const local = readStore();
    try {
      const lobbyResult = await supabase.from('round_lobbies').select('*').limit(80);
      if (lobbyResult.error) {
        persist(local);
        return;
      }
      let members = [];
      try {
        const memberResult = await supabase.from('round_lobby_members').select('*').limit(300);
        if (!memberResult.error) members = memberResult.data || [];
      } catch {
        members = local.members;
      }
      const remoteIds = new Set((lobbyResult.data || []).map((row) => String(row.id)));
      const lobbies = [
        ...(lobbyResult.data || []).map((row) => ({ ...row, source: 'remote' })),
        ...local.lobbies.filter((row) => row?.id && !remoteIds.has(String(row.id))),
      ];
      persist({ lobbies, members: [...members, ...local.members] });
    } catch {
      persist(local);
    }
  }, [persist]);

  useEffect(() => { refresh(); }, [refresh]);

  useEffect(() => {
    const blockerId = user?.id;
    if (!blockerId) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const { data, error } = await supabase
          .from('user_blocks')
          .select('blocked_user_id')
          .eq('blocker_id', blockerId);
        if (error) throw error;
        if (cancelled) return;
        setBlocked((current) => {
          const next = new Set(current);
          (data || []).forEach((row) => {
            const id = String(row?.blocked_user_id || '').trim();
            if (id) next.add(id);
          });
          writeBlockedIds(next);
          return next;
        });
      } catch {
        /* keep the list already stored on this device */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const rows = useMemo(
    () => (store.lobbies || []).map((lobby) => toRow(lobby, store.members, origin)).filter((row) => row.spotsFilled < row.spotsTotal),
    [store, origin]
  );

  const visible = useMemo(() => filterFoursomes(rows, {
    userHandicap,
    matchHandicap: Boolean(bounds) && matchHandicap,
    division,
    course,
    origin: course ? null : origin,
  }).filter((row) => !passed.has(String(row.id)) && !rowIsBlocked(row, blocked)), [rows, userHandicap, bounds, matchHandicap, division, course, origin, passed, blocked]);

  const mine = useMemo(() => (store.lobbies || []).map((lobby) => toRow(lobby, store.members, origin)).filter((row) => (
    (String(row.host_id || '') === String(user?.id || '')
    || (row.members || []).some((member) => String(member.user_id || '') === String(user?.id || '')))
    && !rowIsBlocked(row, blocked)
  )), [store, origin, user?.id, blocked]);

  const rememberBlock = (id, present) => {
    setBlocked((current) => {
      const next = new Set(current);
      if (present) next.add(id);
      else next.delete(id);
      writeBlockedIds(next);
      return next;
    });
  };

  const blockUser = (userId) => {
    const id = String(userId || '').trim();
    if (!id) return;
    rememberBlock(id, true);
    setJoined((current) => (current && rowIsBlocked(current, new Set([id])) ? null : current));
    setNotice('User blocked.');
    const blockerId = user?.id;
    if (!blockerId) return;
    supabase.from('user_blocks').insert({
      blocker_id: blockerId,
      blocked_user_id: id,
    }).then(({ error }) => {
      if (!error || error.code === '23505') return;
      /* The golfer stays hidden on this device when the remote write fails. */
    }).catch(() => {
      /* The golfer stays hidden on this device when the request fails. */
    });
  };

  const unblockUser = (userId) => {
    const id = String(userId || '').trim();
    if (!id) return;
    rememberBlock(id, false);
    setNotice('User unblocked.');
    const blockerId = user?.id;
    if (!blockerId) return;
    supabase.from('user_blocks').delete().eq('blocker_id', blockerId).eq('blocked_user_id', id).then(({ error }) => {
      if (!error) return;
      rememberBlock(id, true);
      setNotice('Could not unblock this golfer.');
    }).catch(() => {
      rememberBlock(id, true);
      setNotice('Could not unblock this golfer.');
    });
  };

  const chooseDivision = async (next) => {
    const value = normalizeDivision(next) || 'coed';
    setDivision(value);
    setPostDivision(value);
    try {
      localStorage.setItem(DIVISION_KEY, value);
    } catch {
      // The profile mirror still records the choice when the write succeeds.
    }
    try {
      await saveProfile?.({ preferred_foursome_division: value });
    } catch {
      setNotice('Division saved on this device.');
    }
  };

  const useGps = () => {
    if (!navigator.geolocation) {
      setGpsNote('GPS is unavailable on this device.');
      return;
    }
    setGpsNote('Finding nearby courses...');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setOrigin({ lat: position.coords.latitude, lon: position.coords.longitude });
        setCourse(null);
        setGpsNote('Showing foursomes near you.');
      },
      () => setGpsNote('GPS was not granted. Search a course instead.'),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 120000 }
    );
  };

  const rememberJoin = (lobby, member) => {
    const local = readStore();
    const members = local.members.filter((item) => !(String(item.lobby_id) === String(lobby.id) && String(item.user_id || item.id) === String(member.user_id || member.id)));
    members.push(member);
    persist({
      lobbies: local.lobbies.map((item) => (String(item.id) === String(lobby.id) ? { ...item, spots_filled: rosterFor(lobby.id, members).length } : item)),
      members,
    });
  };

  const joinLobby = async (card) => {
    const lobby = (store.lobbies || []).find((item) => String(item.id) === String(card.id)) || card;
    const filled = Number(card.spotsFilled ?? lobby.current_players ?? lobby.spots_filled ?? 0);
    const cap = Number(card.spotsTotal ?? lobby.max_players ?? lobby.spots_total ?? 4);
    if (filled >= cap) {
      setNotice('That foursome is full.');
      return;
    }
    const requiredTier = lobby.min_verification_tier || card.min_verification_tier || 'any';
    if (!meetsVerificationTier(profile, requiredTier)) {
      setNotice('This foursome requires a higher verification tier.');
      return;
    }
    const member = {
      id: globalThis.crypto?.randomUUID?.() || `member-${Date.now()}`,
      lobby_id: lobby.id,
      user_id: user?.id || null,
      display_name: name,
      handicap: userHandicap,
      joined_at: new Date().toISOString(),
    };
    let remoteNote = '';
    try {
      const { error } = await supabase.from('round_lobby_members').insert({
        lobby_id: lobby.id,
        user_id: user?.id || null,
        display_name: name,
      });
      if (error) remoteNote = 'Seat kept on this device.';
    } catch {
      remoteNote = 'Seat kept on this device.';
    }
    rememberJoin(lobby, member);
    setJoined({ ...card, members: [...(card.members || []), member] });
    setNotice(remoteNote);
  };

  const joinByCode = async (event) => {
    event.preventDefault();
    const code = normalizeSeatCode(seatInput);
    if (!/^TURN-[A-Z0-9]{6}$/.test(code)) {
      setNotice('Enter a foursome seat code like TURN- followed by 6 characters.');
      return;
    }
    let lobby = (store.lobbies || []).find((item) => String(item.seat_code || '').toUpperCase() === code);
    if (!lobby) {
      try {
        const { data, error } = await supabase.from('round_lobbies').select('*').eq('seat_code', code).limit(1);
        if (!error && data?.[0]) {
          lobby = data[0];
          const local = readStore();
          persist({ lobbies: [lobby, ...local.lobbies], members: local.members });
        }
      } catch {
        lobby = null;
      }
    }
    if (!lobby) {
      setNotice('No open foursome for that seat code.');
      return;
    }
    const row = toRow(lobby, store.members, origin);
    await joinLobby(row);
    setSeatInput('');
  };

  const postRound = async (event) => {
    event.preventDefault();
    const courseName = course?.name || '';
    if (!courseName || !teeTime) {
      setNotice('Lock a course and add a tee time.');
      return;
    }
    const divisionValue = normalizeDivision(postDivision);
    if (!divisionValue) {
      setNotice('Choose a foursome division.');
      return;
    }
    const seatCode = makeSeatCode();
    const localId = globalThis.crypto?.randomUUID?.() || `lobby-${Date.now()}`;
    const range = postMatch ? handicapBounds(userHandicap) : null;
    const localLobby = {
      id: localId,
      course_name: courseName,
      course_id: course?.id || course?.publicId || '',
      publicId: course?.publicId || course?.golf_intel_id || '',
      city: course?.city || '',
      state: course?.state || '',
      street: course?.street || course?.streetAddress || '',
      streetAddress: course?.streetAddress || course?.street || '',
      postalCode: course?.postalCode || course?.zip || '',
      fullAddress: course?.fullAddress || formatCourseAddress(course),
      tee_time: teeTime,
      spots_total: 4,
      spots_filled: 1,
      seat_code: seatCode,
      host_id: user?.id || null,
      host_name: name,
      host_handicap: userHandicap,
      host_verification: resolveVerification(profile),
      min_verification_tier: minTier,
      division: divisionValue,
      min_handicap: range?.min ?? null,
      max_handicap: range?.max ?? null,
      lat: course?.lat ?? origin?.lat ?? null,
      lon: course?.lon ?? origin?.lon ?? null,
      source: 'local',
    };
    const hostMember = {
      id: `host-${localId}`,
      lobby_id: localId,
      user_id: user?.id || null,
      display_name: name,
      handicap: userHandicap,
    };
    let saved = localLobby;
    try {
      const payload = {
        course_name: courseName,
        tee_time: teeTime,
        spots_total: 4,
        seat_code: seatCode,
        host_id: user?.id || null,
        lat: localLobby.lat,
        lon: localLobby.lon,
        division: divisionValue,
        min_handicap: localLobby.min_handicap,
        max_handicap: localLobby.max_handicap,
        min_verification_tier: minTier,
        max_players: 4,
        current_players: 1,
        status: 'open',
      };
      let inserted = await supabase.from('round_lobbies').insert(payload).select('*').maybeSingle();
      if (inserted.error) {
        const slim = { course_name: courseName, tee_time: teeTime, spots_total: 4, seat_code: seatCode, host_id: user?.id || null };
        inserted = await supabase.from('round_lobbies').insert(slim).select('*').maybeSingle();
      }
      if (!inserted.error && inserted.data?.id) {
        saved = { ...localLobby, ...inserted.data, id: inserted.data.id, seat_code: inserted.data.seat_code || seatCode, division: divisionValue, source: 'remote' };
        hostMember.lobby_id = saved.id;
        await supabase.from('round_lobby_members').insert({ lobby_id: saved.id, user_id: user?.id || null, display_name: name });
      }
    } catch {
      saved = localLobby;
    }
    const local = readStore();
    persist({
      lobbies: [saved, ...local.lobbies.filter((item) => String(item.id) !== String(saved.id))],
      members: [...local.members, hostMember],
    });
    setPostedCode(saved.seat_code || seatCode);
    setNotice('Open foursome posted.');
  };

  const launch = (card) => {
    const partners = (card.members || []).map((member) => member.display_name).filter(Boolean);
    onLaunchRound?.({
      token: `${card.id}-${Date.now()}`,
      lobbyId: card.id,
      courseId: card.course_id || card.id || '',
      publicId: card.publicId || card.golf_intel_id || '',
      golf_intel_id: card.publicId || card.golf_intel_id || '',
      coordinates: card.coordinates,
      courseName: card.courseName || card.course_name,
      city: card.city,
      state: card.state,
      lat: card.lat,
      lon: card.lon,
      partners,
    });
  };

  const courseMiles = course && origin && course.lat != null && course.lon != null
    ? haversineMeters(origin.lat, origin.lon, Number(course.lat), Number(course.lon)) / MILES
    : null;
  const panels = [
    ['deck', 'Swipe Deck'],
    ['lobbies', 'My Lobbies / Post Tee Time'],
    ['activity', 'Activity'],
  ];

  return (
    <div className="space-y-3 pb-4 text-ink">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={useGps} className="min-h-[44px] rounded-full border border-turn px-3 text-xs font-semibold text-turn">
          Use My GPS (Nearby Courses)
        </button>
      </div>
      <CourseSearchField
        selected={course}
        onSelect={setCourse}
        placeholder="Search any golf course worldwide..."
      />
      {course ? (
        <>
          <CourseAddressLine course={course} />
          <p className="flex flex-wrap items-center gap-1 text-sm tabular-nums text-muted">
            <span>
              {courseCityState(course) && courseCityState(course) !== formatCourseAddress(course)
                ? courseCityState(course)
                : ''}
              {Number.isFinite(courseMiles) ? `${courseCityState(course) && courseCityState(course) !== formatCourseAddress(course) ? ' · ' : ''}${courseMiles.toFixed(1)} mi` : ''}
            </span>
            {isMultiCourseFacility(course) ? <MultiCoursePill /> : null}
          </p>
        </>
      ) : (
        <p className="text-sm text-muted">{gpsNote || 'Search above to lock one course.'}</p>
      )}
      <div className="flex flex-wrap gap-2">
        {bounds ? (
          <>
            <button
              type="button"
              onClick={() => setMatchHandicap(true)}
              className={`min-h-[44px] rounded-full border px-3 text-xs font-semibold tabular-nums ${matchHandicap ? 'border-turn bg-turn text-[var(--on-accent)]' : 'border-line bg-card text-ink'}`}
            >
              Matching ±15% • {formatIndex(bounds.min)}–{formatIndex(bounds.max)} Index
            </button>
            <button
              type="button"
              onClick={() => setMatchHandicap(false)}
              className={`min-h-[44px] rounded-full border px-3 text-xs font-semibold ${!matchHandicap ? 'border-turn bg-turn text-[var(--on-accent)]' : 'border-line bg-card text-ink'}`}
            >
              All Handicaps
            </button>
          </>
        ) : null}
        <div className="flex overflow-hidden rounded-full border border-line bg-card" role="group" aria-label="Foursome division">
          {FOURS_DIVISIONS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => chooseDivision(item.id)}
              className={`min-h-[44px] px-3 text-xs font-semibold ${division === item.id ? 'bg-turn text-[var(--on-accent)]' : 'text-ink'}`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex border-b border-line" role="tablist">
        {panels.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={panel === id}
            onClick={() => setPanel(id)}
            className={`min-h-[44px] flex-1 px-1 text-[11px] font-semibold ${panel === id ? 'text-ink shadow-[inset_0_-2px_0_#10B981]' : 'text-muted'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {notice ? <p className="rounded-3xl border border-line bg-card px-4 py-3 text-sm">{notice}</p> : null}
      {postedCode ? <p className="text-sm font-semibold tabular-nums text-gold">Seat code {postedCode}</p> : null}
      {panel === 'deck' ? (
        <FoursomeSwipeDeck
          cards={visible.map((row) => ({
            ...row,
            teeTime: row.tee_time,
            spotsTotal: row.spotsTotal,
            spotsFilled: row.spotsFilled,
          }))}
          matchActive={Boolean(bounds) && matchHandicap}
          joined={joined}
          onJoin={joinLobby}
          onPass={(card) => setPassed((current) => new Set(current).add(String(card.id)))}
          onLaunch={launch}
          renderMenu={(card) => (
            <UgcMenu row={{ ...card, content_type: card?.content_type || 'feed' }} onBlock={blockUser} onUnblock={unblockUser} blocked={blocked} />
          )}
        />
      ) : null}
      {panel === 'lobbies' ? (
        <div className="space-y-3">
          <form onSubmit={postRound} className="space-y-3 rounded-3xl border border-line bg-card p-4">
            <p className="text-sm font-semibold">Post Open Round</p>
            <label className="block text-xs text-muted">
              Tee time
              <input type="datetime-local" required value={teeTime} onChange={(event) => setTeeTime(event.target.value)} className="mt-1 min-h-[44px] w-full rounded-2xl border border-line bg-canvas px-3 text-sm tabular-nums" />
            </label>
            <div>
              <p className="text-xs text-muted">Foursome Division</p>
              <div className="mt-1 flex flex-wrap gap-2">
                {FOURS_DIVISIONS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setPostDivision(item.id)}
                    className={`min-h-[44px] rounded-full border px-3 text-xs font-semibold ${postDivision === item.id ? 'border-turn bg-turn text-[var(--on-accent)]' : 'border-line bg-canvas text-ink'}`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            <label className="flex min-h-[44px] items-center gap-2 text-sm">
              <input type="checkbox" checked={postMatch} onChange={(event) => setPostMatch(event.target.checked)} />
              Match Within ±15% Handicap
            </label>
            <div>
              <p className="text-xs text-muted">Required verification</p>
              <div className="mt-1 flex flex-wrap gap-2">
                {[
                  ['any', 'Any Golfer'],
                  ['turn_gps', 'Turn GPS-Verified+'],
                  ['ghin', 'Official GHIN Verified'],
                ].map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setMinTier(id)}
                    className={`min-h-[44px] rounded-full border px-3 text-xs font-semibold active:scale-[0.98] ${minTier === id ? 'border-turn bg-turn text-[var(--on-accent)]' : 'border-line bg-canvas text-ink'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <button type="submit" className="min-h-[44px] w-full rounded-full bg-turn text-sm font-semibold text-[var(--on-accent)]">Post open foursome</button>
            <button type="button" onClick={() => setScheduleOpen(true)} className="min-h-[44px] w-full rounded-full border border-turn text-sm font-semibold text-turn active:scale-[0.98]">Schedule Future Round</button>
          </form>
          <form onSubmit={joinByCode} className="space-y-2 rounded-3xl border border-line bg-card p-4">
            <label className="block text-xs text-muted" htmlFor="friend-seat">Friend&apos;s seat code</label>
            <input id="friend-seat" value={seatInput} onChange={(event) => setSeatInput(event.target.value)} placeholder="TURN-XXXXXX" className="min-h-[44px] w-full rounded-2xl border border-line bg-canvas px-3 text-sm tabular-nums" />
            <button type="submit" className="min-h-[44px] w-full rounded-full border border-turn text-sm font-semibold text-turn">Join with code</button>
          </form>
          {mine.length === 0 ? <p className="rounded-3xl border border-line bg-card p-4 text-sm text-muted">No lobbies yet.</p> : mine.map((row) => (
            <article key={row.id} className="rounded-3xl border border-line bg-card p-4">
              <div className="flex items-start justify-between gap-2">
                <h2 className="font-semibold">{row.courseName}</h2>
                <UgcMenu row={{ ...row, content_type: 'feed' }} onBlock={blockUser} onUnblock={unblockUser} blocked={blocked} />
              </div>
              <CourseAddressLine course={{ ...row, name: row.courseName }} className="mt-1" />
              <UgcSubjects row={row} onBlock={blockUser} onUnblock={unblockUser} blocked={blocked} />
              <p className="text-sm tabular-nums text-muted">{divisionLabel(row.division)} · {row.seat_code}</p>
              <button type="button" onClick={() => launch(row)} className="mt-3 min-h-[44px] w-full rounded-full bg-turn text-sm font-semibold text-[var(--on-accent)]">Launch into Round</button>
            </article>
          ))}
        </div>
      ) : null}
      {panel === 'activity' ? (
        <ActivityList userHandicap={userHandicap} matchHandicap={Boolean(bounds) && matchHandicap} division={division} blocked={blocked} onBlock={blockUser} onUnblock={unblockUser} />
      ) : null}
      <ScheduleRoundSheet
        open={scheduleOpen}
        onClose={() => setScheduleOpen(false)}
        initialCourse={course}
        initialTee={teeTime}
      />
    </div>
  );
}

function ActivityList({ userHandicap, matchHandicap, division, blocked, onBlock, onUnblock }) {
  const [rows, setRows] = useState([]);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let next = [];
      try {
        const { data, error } = await supabase.from('social_activity').select('*').limit(30);
        if (!error && Array.isArray(data)) next = data;
      } catch {
        next = [];
      }
      if (!next.length) {
        try {
          const scores = JSON.parse(localStorage.getItem('the-turn-scores-v2') || '{}');
          next = Object.keys(scores || {}).map((id) => ({ id, course_name: 'Saved round', division: '' }));
        } catch {
          next = [];
        }
      }
      if (!cancelled) setRows(next);
    })();
    return () => { cancelled = true; };
  }, []);
  const visible = filterFoursomes(rows.map((row) => ({
    ...row,
    courseName: row.course_name || row.course || 'Round',
    division: row.division || row.foursome_division || '',
    handicap: row.handicap ?? row.handicap_index ?? row.current_handicap,
  })), {
    userHandicap,
    matchHandicap,
    division,
    course: null,
    origin: null,
  }).filter((row) => !rowIsBlocked(row, blocked));
  if (!visible.length) {
    return <p className="rounded-3xl border border-line bg-card p-4 text-sm text-muted">No matching activity yet.</p>;
  }
  return (
    <div className="space-y-2">
      {visible.map((row) => (
        <article key={row.id} className="rounded-3xl border border-line bg-card p-4 text-sm">
          <div className="flex items-start justify-between gap-2">
            <p className="font-semibold">{row.courseName}</p>
            <UgcMenu row={{ ...row, content_type: row.content_type || 'feed' }} onBlock={onBlock} onUnblock={onUnblock} blocked={blocked} />
          </div>
          <UgcSubjects row={row} onBlock={onBlock} onUnblock={onUnblock} blocked={blocked} />
          <p className="tabular-nums text-muted">{divisionLabel(row.division)}</p>
        </article>
      ))}
    </div>
  );
}
