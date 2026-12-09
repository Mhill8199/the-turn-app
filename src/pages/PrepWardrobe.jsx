import { useState, useEffect, useMemo, useRef } from 'react';
import RoundWarmupModal from '../components/RoundWarmupModal';
import { Sparkles, Sliders, Image, Palette, Lock, RefreshCw, Check, Plus, Luggage, Trash2 } from 'lucide-react';
import AddClosetModal from '../components/AddClosetModal';
import UpcomingRoundCard from '../components/UpcomingRoundCard';
import WardrobeFlatLay from '../components/WardrobeFlatLay';
import VirtualTryOnStudio from '../components/VirtualTryOnStudio';
import { useAuth } from '../context/AuthContext';
import { hasProAccess } from '../utils/entitlements';
import { fitPieces, fitWeatherNote, layeringModeForWeather, outfitWeatherFromForecast, randomizeFit } from '../utils/fitRandomizer';
import {
  LOCKED_FIT_KEY,
  UPCOMING_EVENT,
  UPCOMING_KEY,
  formatWeatherPill,
  readLockedFit,
  readUpcomingRound,
  saveLockedFit,
  saveUpcomingRound,
} from '../utils/upcomingRound';
import {
  deleteClosetItemMedia,
  deleteClosetItemRow,
  loadClosetState,
  saveClosetSnapshot,
  skippedColumnNotice,
  updateWardrobeWearDates,
  withoutClosetPiece,
} from '../utils/wardrobeCloset';

function clearPieceFromSavedFits(itemId) {
  const errors = [];
  const patch = {};
  if (!itemId || typeof localStorage === 'undefined') return { patch, errors };

  try {
    const locked = readLockedFit();
    if (locked?.lockedFit) {
      const stripped = withoutClosetPiece(locked.lockedFit, itemId);
      if (stripped.changed) {
        const next = { ...locked, lockedFit: stripped.fit };
        localStorage.setItem(LOCKED_FIT_KEY, JSON.stringify(next));
        patch.locked_fit = stripped.fit;
      }
    }
  } catch (err) {
    errors.push(err?.message || 'Could not update the locked fit on this device.');
  }

  try {
    const round = readUpcomingRound();
    if (round?.fit) {
      const stripped = withoutClosetPiece(round.fit, itemId);
      if (stripped.changed) {
        const next = { ...round, fit: stripped.fit, locked: false };
        localStorage.setItem(UPCOMING_KEY, JSON.stringify(next));
        patch.upcoming_round = next;
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(UPCOMING_EVENT));
      }
    }
  } catch (err) {
    errors.push(err?.message || 'Could not update the outfit preview on this device.');
  }

  return { patch, errors };
}

const CLOSET_SECTIONS = [
  { id: 'top', label: 'Tops' },
  { id: 'layer', label: 'Layers' },
  { id: 'bottom', label: 'Bottoms' },
  { id: 'shoes', label: 'Footwear' },
  { id: 'hat', label: 'Headwear' },
];

const INITIAL_CLOSET = [
  { id: '1', category: 'top', brand: 'TravisMathew', name: 'White Performance Polo', hex: '#F4F4F2', vibe: 'classic', weather: 'warm', lastWornDays: 1, imageUrl: null },
  { id: '2', category: 'top', brand: 'Peter Millar', name: 'Deep Navy Polo', hex: '#1B2A4A', vibe: 'classic', weather: 'all', lastWornDays: 6, imageUrl: null },
  { id: '3', category: 'top', brand: 'Bad Birdie', name: 'Tropicana Print Polo', hex: '#2E8B75', vibe: 'resort', weather: 'hot', lastWornDays: 9, imageUrl: null },
  { id: '4', category: 'bottom', brand: 'Lululemon', name: 'Obsidian Golf Pants', hex: '#1A1D20', vibe: 'classic', weather: 'cool', lastWornDays: 5, imageUrl: null },
  { id: '5', category: 'bottom', brand: 'Bonobos', name: 'Stone Chino Shorts', hex: '#D6CFC2', vibe: 'resort', weather: 'hot', lastWornDays: 8, imageUrl: null },
  { id: '6', category: 'shoes', brand: 'FootJoy', name: 'Premiere White', hex: '#FFFFFF', vibe: 'classic', weather: 'all', lastWornDays: 5, imageUrl: null },
  { id: '7', category: 'shoes', brand: 'Jordan', name: 'Low Grey/White', hex: '#8E9399', vibe: 'bold', weather: 'all', lastWornDays: 7, imageUrl: null },
  { id: '8', category: 'hat', brand: 'Waddle', name: 'White Penguin Rope Hat', hex: '#F9F9F7', vibe: 'resort', weather: 'all', lastWornDays: 6, imageUrl: null },
];

export default function PrepWardrobe({ onOpenPaywall }) {
  const { user, profile } = useAuth();
  const proAccess = hasProAccess(profile);
  const [closet, setCloset] = useState(INITIAL_CLOSET);
  const [roundForecast, setRoundForecast] = useState(() => readUpcomingRound()?.forecast || null);
  const [hasUpcoming, setHasUpcoming] = useState(() => Boolean(readUpcomingRound()));
  const [mode, setMode] = useState(() => layeringModeForWeather(outfitWeatherFromForecast(readUpcomingRound()?.forecast)) || 'easy');
  const [visualMode, setVisualMode] = useState('no-pics');
  const [weather, setWeather] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('the-turn-fit-prefs') || '{}').weather || 'warm';
    } catch {
      return 'warm';
    }
  });
  const [vibe, setVibe] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('the-turn-fit-prefs') || '{}').vibe || 'classic';
    } catch {
      return 'classic';
    }
  });
  const [lockedIn, setLockedIn] = useState(false);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [prepSurface, setPrepSurface] = useState('wardrobe');
  const [warmupOpen, setWarmupOpen] = useState(false);
  const [closetNotice, setClosetNotice] = useState('');
  const [fit, setFit] = useState(() => {
    const weather = outfitWeatherFromForecast(readUpcomingRound()?.forecast);
    return randomizeFit({
      closet: INITIAL_CLOSET,
      mode: layeringModeForWeather(weather) || 'easy',
      weather,
    });
  });
  const closetKey = closet.map((item) => item.id).join('|');
  const outfitWeather = useMemo(
    () => outfitWeatherFromForecast(roundForecast),
    [roundForecast],
  );
  const weatherKey = outfitWeather
    ? `${outfitWeather.tempF}|${outfitWeather.windMph}|${outfitWeather.precipProb}`
    : '';
  const seenFitKey = useRef(`${closetKey}|${mode}|${weatherKey}`);
  const forecastId = useRef('');
  const heldFit = useRef(null);
  const closetRev = useRef(0);
  const closetRef = useRef(closet);
  const saveRev = useRef(0);
  closetRef.current = closet;

  useEffect(() => {
    if (!closetNotice || /could not|unable|failed/i.test(closetNotice)) return undefined;
    const timer = setTimeout(() => setClosetNotice(''), 4500);
    return () => clearTimeout(timer);
  }, [closetNotice]);

  useEffect(() => {
    const syncForecast = () => {
      const upcoming = readUpcomingRound();
      const forecast = upcoming?.forecast || null;
      const id = [
        upcoming ? 'round' : '',
        upcoming?.courseId,
        upcoming?.teeDate,
        upcoming?.teeTime,
        forecast?.source,
        forecast?.unavailable,
        forecast?.tempF,
        forecast?.windMph,
        forecast?.precipProb,
        forecast?.conditionLabel,
      ].join('|');
      setHasUpcoming(Boolean(upcoming));
      if (forecastId.current === id) return;
      forecastId.current = id;
      setRoundForecast(forecast);
      const nextMode = layeringModeForWeather(outfitWeatherFromForecast(forecast));
      if (nextMode) setMode(nextMode);
    };
    syncForecast();
    window.addEventListener(UPCOMING_EVENT, syncForecast);
    window.addEventListener('storage', syncForecast);
    return () => {
      window.removeEventListener(UPCOMING_EVENT, syncForecast);
      window.removeEventListener('storage', syncForecast);
    };
  }, []);

  useEffect(() => {
    const nextKey = `${closetKey}|${mode}|${weatherKey}`;
    if (seenFitKey.current === nextKey) return;
    seenFitKey.current = nextKey;
    if (heldFit.current) {
      setFit(heldFit.current);
      heldFit.current = null;
      setLockedIn(false);
      return;
    }
    setFit(randomizeFit({ closet, mode, weather: outfitWeather, previous: null }));
    setLockedIn(false);
  }, [closet, closetKey, mode, weatherKey, outfitWeather]);

  useEffect(() => {
    const revAtStart = closetRev.current;
    let cancelled = false;
    loadClosetState(user?.id)
      .then((result) => {
        if (cancelled || closetRev.current !== revAtStart) return;
        if (result.error) {
          setClosetNotice(result.error);
          return;
        }
        if (result.items) setCloset(result.items);
      })
      .catch((err) => {
        if (!cancelled && closetRev.current === revAtStart) {
          setClosetNotice(err?.message || 'Could not load your closet.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const handleModeSwitch = (targetMode) => {
    if (targetMode === 'hard' && !proAccess) {
      onOpenPaywall?.('Hard Mode ("Tour Stylist") & 3-Day Trip Packer');
      return;
    }
    setMode(targetMode);
  };

  const handleVisualSwitch = (targetVisual) => {
    if (targetVisual === 'pics' && !proAccess) {
      onOpenPaywall?.('Pictures Mode (AI Flat-Lay Closet)');
      return;
    }
    setVisualMode(targetVisual);
  };

  const openTryOn = () => {
    if (!proAccess) {
      onOpenPaywall?.('Photos / Virtual Try-On');
      return;
    }
    setPrepSurface('try-on');
  };

  const activeOutfit = fitPieces(fit);

  const shuffleFit = () => {
    setFit((current) => randomizeFit({ closet, mode, weather: outfitWeather, previous: current }));
    setLockedIn(false);
  };

  const handleLockOutfit = async () => {
    const upcoming = readUpcomingRound();
    const courseId = upcoming?.courseId || '';
    const teeDate = upcoming?.teeDate || new Date().toISOString().slice(0, 10);
    try {
      await saveLockedFit({ userId: user?.id, lockedFit: fit, courseId, teeDate });
      if (upcoming) {
        await saveUpcomingRound({ ...upcoming, fit, locked: true }, user?.id);
      }
      setLockedIn(true);
    } catch (err) {
      setClosetNotice(err?.message || 'Could not lock this fit.');
      return;
    }
    if (user?.id && activeOutfit.length > 0) {
      const today = new Date().toISOString().split('T')[0];
      const worn = activeOutfit.filter((item) => item?.id && !String(item.id).startsWith('default-'));
      if (worn.length) {
        const result = await updateWardrobeWearDates(worn, today);
        if (result.error) {
          setClosetNotice(result.schemaError
            ? 'Fit locked on this device. Wear dates could not sync because a column is missing from the schema cache.'
            : 'Fit locked on this device. Wear dates could not sync.');
        } else if (result.stripped.length) {
          setClosetNotice(skippedColumnNotice(result.stripped));
        }
      }
    }
  };

  const commitCloset = async (next, { purge = null, remoteFailure = '', status = '' } = {}) => {
    const rev = saveRev.current + 1;
    saveRev.current = rev;
    const cleared = purge ? clearPieceFromSavedFits(purge.id) : { patch: {}, errors: [] };
    const mediaErrors = purge ? await deleteClosetItemMedia(purge) : [];
    const rowError = purge ? await deleteClosetItemRow(user?.id, purge.id) : null;
    const messages = [...cleared.errors, ...mediaErrors];
    if (status) messages.push(status);
    if (rowError) {
      messages.push(rowError.message || 'Removed from your closet on this device. The cloud copy could not be deleted.');
    }
    if (saveRev.current !== rev) {
      if (messages.length) setClosetNotice(messages.join(' '));
      return;
    }
    const saved = await saveClosetSnapshot(user?.id, next, cleared.patch);
    if (saveRev.current !== rev) {
      if (messages.length) setClosetNotice(messages.join(' '));
      return;
    }
    if (saved.localError) messages.push(saved.localError);
    if (saved.remoteError) {
      const detail = saved.remoteError.message ? ` ${saved.remoteError.message}` : '';
      const lead = remoteFailure || 'Saved on this device. The closet could not be saved to your profile.';
      messages.push(`${lead}${detail}`);
    }
    if (messages.length) setClosetNotice(messages.join(' '));
  };

  const handleDeleteItem = (item) => {
    closetRev.current += 1;
    const stripped = withoutClosetPiece(heldFit.current || fit, item.id);
    if (heldFit.current || stripped.changed) heldFit.current = stripped.fit;
    const next = closetRef.current.filter((entry) => entry.id !== item.id);
    closetRef.current = next;
    setCloset(next);
    void commitCloset(next, {
      purge: item,
      remoteFailure: 'Removed from your closet on this device. The cloud copy could not be saved.',
    });
  };

  const handleRestoreDefaults = () => {
    closetRev.current += 1;
    const starterIds = new Set(INITIAL_CLOSET.map((item) => item.id));
    const custom = closetRef.current.filter((item) => !starterIds.has(item.id));
    const next = [...INITIAL_CLOSET.map((item) => ({ ...item })), ...custom];
    closetRef.current = next;
    setCloset(next);
    void commitCloset(next, {
      remoteFailure: 'Starter pieces are back on this device. The closet could not be saved to your profile.',
    });
  };

  const handleAddedPiece = (newItem, status = '') => {
    closetRev.current += 1;
    const next = [newItem, ...closetRef.current.filter((entry) => entry.id !== newItem.id)];
    closetRef.current = next;
    setCloset(next);
    void commitCloset(next, {
      remoteFailure: 'Saved on this device. The closet could not be saved to your profile.',
      status,
    });
  };

  const tripTops = closet.filter((i) => i.category === 'top').slice(0, 3);
  const tripBottoms = closet.filter((i) => i.category === 'bottom').slice(0, 2);
  const tripShoes = closet.filter((i) => i.category === 'shoes').slice(0, 2);
  const knownCategories = new Set(CLOSET_SECTIONS.map((section) => section.id));
  const extraCategories = [...new Set(closet.map((item) => item.category).filter((category) => category && !knownCategories.has(category)))];
  const closetSections = [
    ...CLOSET_SECTIONS.map((section) => ({
      ...section,
      items: closet.filter((item) => item.category === section.id),
    })),
    ...extraCategories.map((category) => ({
      id: category,
      label: category === 'belt' ? 'Belts' : category,
      items: closet.filter((item) => item.category === category),
    })),
  ].filter((section) => section.items.length);

  return (
    <div className="space-y-4 pb-[max(6rem,env(safe-area-inset-bottom))]">
      <div className="flex items-center justify-between gap-3 rounded-3xl border p-4" style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--accent-gold)' }}>
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--accent-gold)' }}>Pre-round</div>
          <div className="text-sm font-semibold text-ink">12-minute routine from your logged rounds</div>
        </div>
        <button
          type="button"
          onClick={() => setWarmupOpen(true)}
          className="min-h-[44px] shrink-0 rounded-full px-4 text-sm font-semibold"
          style={{ color: 'var(--accent-gold)', border: '1px solid var(--accent-gold)', backgroundColor: 'var(--bg-canvas)' }}
        >
          Round Warm-Up
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2" role="tablist" aria-label="Prep mode">
        <button
          type="button"
          role="tab"
          aria-selected={prepSurface === 'wardrobe'}
          onClick={() => setPrepSurface('wardrobe')}
          className={`min-h-[44px] rounded-xl text-sm font-semibold border ${
            prepSurface === 'wardrobe' ? 'bg-emerald-700 text-ink border-emerald-700' : ''
          }`}
          style={prepSurface !== 'wardrobe' ? { backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' } : {}}
        >
          Wardrobe
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={prepSurface === 'try-on'}
          onClick={openTryOn}
          className={`min-h-[44px] rounded-xl text-sm font-semibold border ${
            prepSurface === 'try-on' ? 'bg-emerald-700 text-ink border-emerald-700' : ''
          }`}
          style={prepSurface !== 'try-on' ? { backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' } : {}}
        >
          Try-On {!proAccess && <Lock size={11} className="inline opacity-75" />}
        </button>
      </div>

      {prepSurface === 'try-on' ? (
        <VirtualTryOnStudio />
      ) : (
      <>
      <div className="rounded-3xl p-4 border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
        <div className="flex items-center justify-between gap-2 text-xs uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
          <span>Pre-Round Prep</span>
          {hasUpcoming ? (
            <span
              className="inline-flex min-h-[32px] items-center rounded-full border px-3 font-mono text-xs font-semibold normal-case tabular-nums"
              style={{ color: 'var(--accent-emerald)', borderColor: 'var(--border-subtle)' }}
            >
              {formatWeatherPill(roundForecast)}
            </span>
          ) : null}
        </div>
        <div className="flex items-center justify-between mt-1">
          <h2 className="text-lg font-semibold">Wardrobe & Layering</h2>
          <button
            onClick={() => setAddModalOpen(true)}
            className="min-h-[44px] text-xs px-2.5 py-1.5 rounded-lg border font-medium flex items-center gap-1"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            <Plus size={13} /> Add Piece
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div className="flex flex-col gap-2">
          <button
            onClick={() => handleModeSwitch('easy')}
            className="min-h-[44px] py-2.5 px-3 rounded-xl text-left border transition"
            style={
              mode === 'easy'
                ? { backgroundColor: 'var(--accent-emerald)', borderColor: 'var(--accent-emerald)', color: '#ffffff' }
                : { backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)', color: 'var(--accent-emerald)' }
            }
          >
            <span className="flex items-center gap-1.5 text-xs font-semibold">
              <Sparkles size={14} /> Quick-Shed
            </span>
            <span
              className="block text-[11px] mt-1 leading-snug font-normal"
              style={{ color: mode === 'easy' ? 'rgba(255,255,255,0.92)' : 'var(--text-secondary)' }}
            >
              Quarter-zips & vests that pack fast as temps rise
            </span>
          </button>
          <button
            onClick={() => handleModeSwitch('hard')}
            className="min-h-[44px] py-2.5 px-3 rounded-xl text-left border transition"
            style={
              mode === 'hard'
                ? { backgroundColor: 'var(--accent-gold)', borderColor: 'var(--accent-gold)', color: 'var(--on-accent)' }
                : { backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)', color: 'var(--accent-gold)' }
            }
          >
            <span className="flex items-center gap-1.5 text-xs font-semibold">
              <Sliders size={14} /> Stay-On {!proAccess && <Lock size={11} className="opacity-75" />}
            </span>
            <span
              className="block text-[11px] mt-1 leading-snug font-normal"
              style={{ color: mode === 'hard' ? 'rgba(11,13,12,0.8)' : 'var(--text-secondary)' }}
            >
              Pullovers & heavy layers built to wear all 18
            </span>
          </button>
        </div>

        <div className="flex rounded-xl p-1 border" style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}>
          <button
            onClick={() => handleVisualSwitch('no-pics')}
            className={`flex-1 min-h-[44px] py-2 px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition ${
              visualMode === 'no-pics' ? 'bg-emerald-700 text-ink shadow-sm' : ''
            }`}
          >
            <Palette size={14} /> Swatches
          </button>
          <button
            onClick={() => handleVisualSwitch('pics')}
            className={`flex-1 min-h-[44px] py-2 px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition ${
              visualMode === 'pics' ? 'bg-emerald-700 text-ink shadow-sm' : ''
            }`}
          >
            <Image size={14} /> Photos {!proAccess && <Lock size={11} className="opacity-75" />}
          </button>
        </div>
      </div>

      <div className="rounded-3xl p-4 border space-y-3" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>Weather</span>
          <div className="flex gap-1.5">
            {['cool', 'warm', 'hot'].map((w) => (
              <button
                key={w}
                onClick={() => { setWeather(w); setLockedIn(false); }}
                className={`min-h-[44px] px-3 py-1 rounded-full text-xs capitalize border ${
                  weather === w ? 'bg-emerald-700 text-ink border-emerald-700' : ''
                }`}
                style={weather !== w ? { borderColor: 'var(--border-subtle)' } : {}}
              >
                {w}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>Vibe</span>
          <div className="flex gap-1.5">
            {['classic', 'resort', 'bold'].map((v) => (
              <button
                key={v}
                onClick={() => { setVibe(v); setLockedIn(false); }}
                className={`min-h-[44px] px-3 py-1 rounded-full text-xs capitalize border ${
                  vibe === v ? 'bg-emerald-700 text-ink border-emerald-700' : ''
                }`}
                style={vibe !== v ? { borderColor: 'var(--border-subtle)' } : {}}
              >
                {v}
              </button>
            ))}
          </div>
        </div>
      </div>

      <UpcomingRoundCard />

      {closetNotice ? (
        <p
          role={/could not|unable|failed/i.test(closetNotice) ? 'alert' : 'status'}
          className={`rounded-2xl border px-3 py-3 text-sm font-medium ${/could not|unable|failed/i.test(closetNotice) ? 'text-red-300' : 'text-turn'}`}
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
        >
          {closetNotice}
        </p>
      ) : null}

      <div className="rounded-3xl p-4 border space-y-3" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-base">Recommended Lineup</h3>
          <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>Syncs to Foursome</span>
        </div>
        {fitWeatherNote(outfitWeather) ? (
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>{fitWeatherNote(outfitWeather)}</p>
        ) : null}

        <div className="space-y-2.5">
          {closet.length === 0 && (
            <div className="rounded-3xl border px-3 py-3" style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}>
              <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
                Your closet is empty. Add a piece to build a lineup.
              </p>
            </div>
          )}
          {closet.length > 0 && activeOutfit.length === 0 && (
            <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              No pieces match this weather and vibe yet. Add a piece to fill the lineup.
            </p>
          )}
          {activeOutfit.map((item) => (
            <div
              key={item.id}
              className="flex items-center justify-between p-3 rounded-xl border"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center gap-3">
                {visualMode === 'pics' && item.imageUrl ? (
                  <img src={item.imageUrl} alt={item.name} className="w-10 h-10 rounded-lg object-cover border" style={{ borderColor: 'var(--border-subtle)' }} />
                ) : (
                  <div
                    className="w-9 h-9 rounded-lg border shadow-inner shrink-0"
                    style={{ backgroundColor: item.hex, borderColor: 'var(--border-subtle)' }}
                  />
                )}
                <div>
                  <div className="text-xs uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                    {item.category} • {item.brand}
                  </div>
                  <div className="text-sm font-medium">{item.name}</div>
                </div>
              </div>
              <span className="text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
                {item.lastWornDays >= 90 ? 'New' : `${item.lastWornDays}d ago`}
              </span>
            </div>
          ))}
        </div>

        {lockedIn ? (
          <div className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-turn px-3 text-sm font-semibold text-[var(--on-accent)]" role="status">
            <Check size={16} /> Fit locked
          </div>
        ) : null}

        <div className="flex gap-2 pt-2">
          <button
            type="button"
            onClick={handleLockOutfit}
            className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl py-3 text-sm font-semibold text-ink transition active:scale-[0.98]"
            style={{ backgroundColor: 'var(--accent-emerald)' }}
          >
            {lockedIn ? <><Check size={16} /> Fit Locked & Synced to Crew</> : 'Lock In This Fit'}
          </button>
          <button
            type="button"
            onClick={shuffleFit}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-4 text-sm font-semibold active:scale-[0.98]"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
          >
            <RefreshCw size={16} /> Shuffle Fit
          </button>
        </div>
      </div>

      <section
        className="space-y-4 rounded-3xl border p-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        aria-label="My Closet"
      >
        <h3 className="text-base font-semibold">My Closet</h3>
        {closet.length === 0 ? (
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            Your closet is empty. Add a piece, or restore the starter closet.
          </p>
        ) : closetSections.map((section) => (
          <div key={section.id} className="space-y-2">
            <h4 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
              {section.label}
            </h4>
            {section.items.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 rounded-xl border p-3"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex min-w-0 items-center gap-3">
                  {visualMode === 'pics' && item.imageUrl ? (
                    <img src={item.imageUrl} alt="" className="h-10 w-10 shrink-0 rounded-lg border object-cover" style={{ borderColor: 'var(--border-subtle)' }} />
                  ) : (
                    <div
                      className="h-9 w-9 shrink-0 rounded-lg border"
                      style={{ backgroundColor: item.hex || '#1B2A4A', borderColor: 'var(--border-subtle)' }}
                    />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>{item.brand}</div>
                    <div className="truncate text-sm font-medium">{item.name}</div>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Delete item"
                  onClick={() => handleDeleteItem(item)}
                  className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-slate-500/40 bg-slate-500/10 text-rose-300 active:scale-[0.98]"
                >
                  <Trash2 size={18} />
                </button>
              </div>
            ))}
          </div>
        ))}
        <button
          type="button"
          onClick={handleRestoreDefaults}
          className="min-h-[44px] px-1 text-left text-sm font-medium text-slate-400 underline decoration-slate-500 underline-offset-4 active:scale-[0.98]"
        >
          Restore Default Closet
        </button>
      </section>

      {mode === 'hard' && proAccess && (
        <div className="rounded-3xl p-4 border space-y-3" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--accent-gold)' }}>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--accent-gold)' }}>
            <Luggage size={15} /> Tour Stylist • 3-Day Golf Trip Capsule
          </div>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            3 Tops × 2 Bottoms × 2 Pairs of Shoes = 6 non-repeating course combinations in one carry-on.
          </p>
          <div className="grid grid-cols-3 gap-2 text-xs">
            <div className="p-2.5 rounded-xl border" style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}>
              <div className="font-semibold mb-1">3 Polos</div>
              {tripTops.map((t) => <div key={t.id} className="truncate text-[11px]" style={{ color: 'var(--text-secondary)' }}>• {t.name}</div>)}
            </div>
            <div className="p-2.5 rounded-xl border" style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}>
              <div className="font-semibold mb-1">2 Bottoms</div>
              {tripBottoms.map((b) => <div key={b.id} className="truncate text-[11px]" style={{ color: 'var(--text-secondary)' }}>• {b.name}</div>)}
            </div>
            <div className="p-2.5 rounded-xl border" style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}>
              <div className="font-semibold mb-1">2 Shoes</div>
              {tripShoes.map((s) => <div key={s.id} className="truncate text-[11px]" style={{ color: 'var(--text-secondary)' }}>• {s.name}</div>)}
            </div>
          </div>
        </div>
      )}

      {addModalOpen && (
        <AddClosetModal
          userId={user?.id}
          isPro={proAccess}
          currentCount={closet.length}
          onClose={() => setAddModalOpen(false)}
          onSaved={handleAddedPiece}
          onNotice={(message) => setClosetNotice(message)}
          onTriggerPaywall={(feat) => { setAddModalOpen(false); onOpenPaywall(feat); }}
        />
      )}
      <WardrobeFlatLay onLockOutfit={handleLockOutfit} />
      </>
      )}
      <RoundWarmupModal open={warmupOpen} onClose={() => setWarmupOpen(false)} />
    </div>
  );
}
