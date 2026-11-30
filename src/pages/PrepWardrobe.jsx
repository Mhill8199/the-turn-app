import { useState, useEffect, useRef } from 'react';
import RoundWarmupModal from '../components/RoundWarmupModal';
import { Sparkles, Sliders, Image, Palette, Lock, RefreshCw, Check, Plus, Luggage } from 'lucide-react';
import AddClosetModal from '../components/AddClosetModal';
import UpcomingRoundCard from '../components/UpcomingRoundCard';
import WardrobeFlatLay from '../components/WardrobeFlatLay';
import VirtualTryOnStudio from '../components/VirtualTryOnStudio';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { hasProAccess } from '../utils/entitlements';
import { fitPieces, randomizeFit } from '../utils/fitRandomizer';
import { resolveVaultImage } from '../utils/localPhotoVault';
import { readUpcomingRound, saveLockedFit, saveUpcomingRound } from '../utils/upcomingRound';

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
  const [mode, setMode] = useState('easy');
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
  const [fit, setFit] = useState(() => randomizeFit({ closet: INITIAL_CLOSET, mode: 'easy' }));
  const closetKey = closet.map((item) => item.id).join('|');
  const seenFitKey = useRef(`${closetKey}|easy`);

  useEffect(() => {
    if (!closetNotice) return undefined;
    const timer = setTimeout(() => setClosetNotice(''), 4500);
    return () => clearTimeout(timer);
  }, [closetNotice]);

  useEffect(() => {
    const nextKey = `${closetKey}|${mode}`;
    if (seenFitKey.current === nextKey) return;
    seenFitKey.current = nextKey;
    setFit(randomizeFit({ closet, mode, previous: null }));
    setLockedIn(false);
  }, [closet, closetKey, mode]);

  useEffect(() => {
    if (!user?.id) return undefined;
    let cancelled = false;
    supabase
      .from('wardrobe_items')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .then(async ({ data, error }) => {
        if (cancelled) return;
        if (error) {
          setClosetNotice(error.message || 'Could not load your closet.');
          return;
        }
        if (!data || data.length === 0) return;
        const items = await Promise.all(data.map(async (row) => {
          const daysAgo = row.last_worn_at
            ? Math.floor((Date.now() - new Date(row.last_worn_at).getTime()) / (1000 * 60 * 60 * 24))
            : 99;
          return {
            id: row.id,
            category: row.category,
            brand: row.brand || 'Custom',
            name: row.name,
            hex: row.primary_color_hex,
            vibe: row.vibe_tag || 'classic',
            weather: row.weather_tag || 'all',
            lastWornDays: daysAgo,
            imageUrl: await resolveVaultImage(row.image_url),
          };
        }));
        if (!cancelled) setCloset(items);
      })
      .catch((err) => {
        if (!cancelled) setClosetNotice(err?.message || 'Could not load your closet.');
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
    setFit((current) => randomizeFit({ closet, mode, previous: current }));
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
      const ids = activeOutfit.map((item) => item.id).filter((id) => id && !String(id).startsWith('default-'));
      if (ids.length) {
        const { error } = await supabase.from('wardrobe_items').update({ last_worn_at: today }).in('id', ids);
        if (error) setClosetNotice('Fit locked on this device. Wear dates could not sync.');
      }
    }
  };

  const tripTops = closet.filter((i) => i.category === 'top').slice(0, 3);
  const tripBottoms = closet.filter((i) => i.category === 'bottom').slice(0, 2);
  const tripShoes = closet.filter((i) => i.category === 'shoes').slice(0, 2);

  return (
    <div className="space-y-4 pb-[max(6rem,env(safe-area-inset-bottom))]">
      <div className="flex items-center justify-between gap-3 rounded-3xl border p-4" style={{ backgroundColor: '#0B0D0C', borderColor: '#D4AF37' }}>
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: '#D4AF37' }}>Pre-round</div>
          <div className="text-sm font-semibold text-white">12-minute routine from your logged rounds</div>
        </div>
        <button
          type="button"
          onClick={() => setWarmupOpen(true)}
          className="min-h-[44px] shrink-0 rounded-full px-4 text-sm font-semibold"
          style={{ color: '#D4AF37', border: '1px solid #D4AF37', backgroundColor: '#0B0D0C' }}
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
            prepSurface === 'wardrobe' ? 'bg-emerald-700 text-white border-emerald-700' : ''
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
            prepSurface === 'try-on' ? 'bg-emerald-700 text-white border-emerald-700' : ''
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
        <div className="flex items-center justify-between text-xs uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
          <span>Pre-Round Prep • Sat 7:00 AM</span>
          <span className="font-mono font-semibold" style={{ color: 'var(--accent-emerald)' }}>56°F → 74°F</span>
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
                ? { backgroundColor: '#10B981', borderColor: '#10B981', color: '#ffffff' }
                : { backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)', color: '#10B981' }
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
                ? { backgroundColor: '#D4AF37', borderColor: '#D4AF37', color: '#0B0D0C' }
                : { backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)', color: '#D4AF37' }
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
              visualMode === 'no-pics' ? 'bg-emerald-700 text-white shadow-sm' : ''
            }`}
          >
            <Palette size={14} /> Swatches
          </button>
          <button
            onClick={() => handleVisualSwitch('pics')}
            className={`flex-1 min-h-[44px] py-2 px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition ${
              visualMode === 'pics' ? 'bg-emerald-700 text-white shadow-sm' : ''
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
                  weather === w ? 'bg-emerald-700 text-white border-emerald-700' : ''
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
                  vibe === v ? 'bg-emerald-700 text-white border-emerald-700' : ''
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
          className={`rounded-2xl border px-3 py-3 text-sm font-medium ${/could not|unable|failed/i.test(closetNotice) ? 'text-red-300' : 'text-[#10B981]'}`}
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
          <div className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[#10B981] px-3 text-sm font-semibold text-[#0B0D0C]" role="status">
            <Check size={16} /> Fit locked
          </div>
        ) : null}

        <div className="flex gap-2 pt-2">
          <button
            type="button"
            onClick={handleLockOutfit}
            className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl py-3 text-sm font-semibold text-white transition active:scale-[0.98]"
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
          onSaved={(newItem) => setCloset((prev) => [newItem, ...prev])}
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
