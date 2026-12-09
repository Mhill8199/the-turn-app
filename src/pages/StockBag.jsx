import { useState, useEffect } from 'react';
import { Briefcase, Plus, Trash2, AlertTriangle, CheckCircle2, Layers, Compass, Sparkles } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { useUnits } from '../utils/distanceUnits';
import GolfBallPicker from '../components/GolfBallPicker';
import { CUSTOM_GOLF_BALL, GOLF_BALL_CATEGORIES, GOLF_BALL_FINISHES, POPULAR_GOLF_BALLS, normalizeGolfBallFinish } from '../data/popularGolfBalls';
import { GAMER_BALL_UPDATED_EVENT, loadGamerBall, normalizeGamerBall, saveGamerBall } from '../utils/gamerBall';
import { BAG_EVENT, BAG_KEY, BAG_STORAGE_KEY, CLUB_MAKES, clubMakeModel, mirrorBagLocal, normalizeBag, readBag, writeBag } from '../utils/clubBag';

const CLUB_CATEGORIES = [
  { id: 'Driver', label: 'Drivers', name: 'Driver' },
  { id: 'Wood', label: 'Woods', name: '3-Wood' },
  { id: 'Hybrid', label: 'Hybrids', name: '4-Hybrid' },
  { id: 'Iron', label: 'Irons', name: '7-Iron' },
  { id: 'Wedge', label: 'Wedges', name: '56° Wedge' },
  { id: 'Putter', label: 'Putters', name: 'Putter' },
];

function MakeModelFields({ make, model, onMake, onModel }) {
  return (
    <div className="space-y-2">
      <div>
        <div className="mb-1 text-[10px]" style={{ color: 'var(--text-secondary)' }}>Make</div>
        <div className="flex flex-wrap gap-1.5">
          {CLUB_MAKES.map((brand) => {
            const selected = make === brand;
            return (
              <button
                key={brand}
                type="button"
                onClick={() => onMake(brand)}
                className={`min-h-[44px] rounded-full border px-3 text-xs font-semibold active:scale-[0.98] ${selected ? 'border-turn bg-turn text-[var(--on-accent)]' : ''}`}
                style={selected ? undefined : { borderColor: 'var(--border-subtle)', color: 'var(--text-primary)', backgroundColor: 'var(--bg-elevated)' }}
              >
                {brand}
              </button>
            );
          })}
        </div>
        <input
          type="text"
          aria-label="Club make"
          placeholder="Custom make"
          value={make}
          onChange={(event) => onMake(event.target.value)}
          className="mt-2 min-h-[44px] w-full rounded-xl border px-3 text-sm"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
        />
      </div>
      <div>
        <label className="mb-1 block text-[10px]" style={{ color: 'var(--text-secondary)' }}>Model</label>
        <input
          type="text"
          aria-label="Club model"
          placeholder="Vokey SM9 60° T-Grind, GT3, Newport 2"
          value={model}
          onChange={(event) => onModel(event.target.value)}
          className="min-h-[44px] w-full rounded-xl border px-3 text-sm"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
        />
      </div>
    </div>
  );
}

export const DEFAULT_CUSTOM_BAG = [
  { id: '1', club_type: 'Driver', loft: 10.5, bounce_grind: 'Std', carry_yards: 265, total_yards: 284, shot_shape: 'Straight', grip_model: 'Golf Pride MCC Plus4', rounds_on_grip: 14 },
  { id: '2', club_type: '3-Wood', loft: 15, bounce_grind: 'Std', carry_yards: 240, total_yards: 254, shot_shape: 'Fade', grip_model: 'Golf Pride MCC Plus4', rounds_on_grip: 14 },
  { id: '3', club_type: '4-Hybrid', loft: 22, bounce_grind: 'Std', carry_yards: 215, total_yards: 225, shot_shape: 'Straight', grip_model: 'Golf Pride MCC Plus4', rounds_on_grip: 14 },
  { id: '4', club_type: '5-Iron', loft: 25, bounce_grind: 'Std', carry_yards: 196, total_yards: 204, shot_shape: 'Straight', grip_model: 'Golf Pride Tour Velvet', rounds_on_grip: 22 },
  { id: '5', club_type: '6-Iron', loft: 28, bounce_grind: 'Std', carry_yards: 184, total_yards: 191, shot_shape: 'Straight', grip_model: 'Golf Pride Tour Velvet', rounds_on_grip: 22 },
  { id: '6', club_type: '7-Iron', loft: 32, bounce_grind: 'Std', carry_yards: 172, total_yards: 178, shot_shape: 'Draw', grip_model: 'Golf Pride Tour Velvet', rounds_on_grip: 22 },
  { id: '7', club_type: '8-Iron', loft: 36, bounce_grind: 'Std', carry_yards: 160, total_yards: 165, shot_shape: 'Straight', grip_model: 'Golf Pride Tour Velvet', rounds_on_grip: 22 },
  { id: '8', club_type: '9-Iron', loft: 41, bounce_grind: 'Std', carry_yards: 148, total_yards: 152, shot_shape: 'Straight', grip_model: 'Golf Pride Tour Velvet', rounds_on_grip: 22 },
  { id: '9', club_type: 'PW', loft: 46, bounce_grind: '10F', carry_yards: 135, total_yards: 138, shot_shape: 'Straight', grip_model: 'Golf Pride Tour Velvet', rounds_on_grip: 22 },
  { id: '10', club_type: '54° Wedge', loft: 54, bounce_grind: '10S', carry_yards: 112, total_yards: 114, shot_shape: 'Straight', grip_model: 'Golf Pride Tour Velvet', rounds_on_grip: 31 },
  { id: '11', club_type: '58° Wedge', loft: 58, bounce_grind: '12D', carry_yards: 98, total_yards: 100, shot_shape: 'Straight', grip_model: 'Golf Pride Tour Velvet', rounds_on_grip: 31 },
  { id: '12', club_type: '60° Wedge', loft: 60, bounce_grind: '04T', carry_yards: 84, total_yards: 85, shot_shape: 'Straight', grip_model: 'Golf Pride Tour Velvet', rounds_on_grip: 31 },
];

function parseBounceDeg(bounceGrind = '') {
  const match = String(bounceGrind).match(/(\d{1,2})/);
  return match ? Number(match[1]) : null;
}

export function GolfBallBadge({ ball }) {
  if (!ball) return null;
  const name = ball.custom
    ? ([ball.customBrand, ball.customModel].filter(Boolean).join(' ') || ball.name || 'Custom')
    : (ball.name || ball.model);
  const cover = ball.cover || ball.category;
  const details = [
    ball.finish,
    cover ? `Cover ${cover}` : '',
    ball.compression != null && ball.compression !== '' ? `Compression ${ball.compression}` : '',
  ].filter(Boolean);
  return (
    <div className="rounded-2xl border border-line bg-canvas px-3 py-2">
      <p className="text-sm font-semibold text-ink">{name}</p>
      {details.length ? <p className="mt-1 text-xs text-muted">{details.join(' · ')}</p> : null}
    </div>
  );
}

function applySavedBall(ball, setters) {
  if (!ball) return;
  setters.setBall(ball);
  setters.setModel(ball.custom ? CUSTOM_GOLF_BALL : (ball.name || ball.model || POPULAR_GOLF_BALLS[0].name));
  setters.setCustomBrand(ball.customBrand || '');
  setters.setCustomModel(ball.customModel || '');
  setters.setFinish(normalizeGolfBallFinish(ball.finish));
}

export function GamerGolfBallCard() {
  const { profile } = useAuth();
  const initial = loadGamerBall();
  const [ball, setBall] = useState(initial);
  const [open, setOpen] = useState(!initial);
  const [model, setModel] = useState(initial?.custom ? CUSTOM_GOLF_BALL : (initial?.name || initial?.model || POPULAR_GOLF_BALLS[0].name));
  const [customBrand, setCustomBrand] = useState(initial?.customBrand || '');
  const [customModel, setCustomModel] = useState(initial?.customModel || '');
  const [finish, setFinish] = useState(normalizeGolfBallFinish(initial?.finish));
  const [notice, setNotice] = useState('');
  const setters = { setBall, setModel, setCustomBrand, setCustomModel, setFinish };

  useEffect(() => {
    const sync = (event) => {
      const next = loadGamerBall(event?.detail) || loadGamerBall();
      if (!next) return;
      applySavedBall(next, setters);
    };
    window.addEventListener(GAMER_BALL_UPDATED_EVENT, sync);
    return () => window.removeEventListener(GAMER_BALL_UPDATED_EVENT, sync);
  }, []);

  useEffect(() => {
    if (loadGamerBall()) return;
    const remote = normalizeGamerBall(profile?.gamer_ball);
    if (!remote) return;
    const saved = saveGamerBall(remote);
    if (saved) applySavedBall(saved, setters);
  }, [profile]);

  const remember = (selected) => {
    const next = loadGamerBall(selected) || selected;
    if (!next) return;
    applySavedBall(next, setters);
    setNotice('Golf ball saved.');
    setOpen(false);
  };

  return (
    <section className="rounded-3xl border border-line bg-card p-4">
      <h2 className="text-sm font-semibold text-ink">Golf Ball</h2>
      <div className="mt-3">
        <GolfBallBadge ball={ball} />
      </div>
      {open ? (
        <div className="mt-3">
          <GolfBallPicker
            balls={POPULAR_GOLF_BALLS}
            categories={GOLF_BALL_CATEGORIES}
            finishes={GOLF_BALL_FINISHES}
            model={model}
            onModelChange={setModel}
            customBrand={customBrand}
            onCustomBrand={setCustomBrand}
            customModel={customModel}
            onCustomModel={setCustomModel}
            finish={finish}
            onFinish={setFinish}
            onSave={remember}
            onClose={() => setOpen(false)}
          />
        </div>
      ) : (
        <button type="button" onClick={() => setOpen(true)} className="mt-3 min-h-[44px] w-full rounded-full border border-line text-sm font-semibold text-ink active:scale-[0.98]">
          Select Golf Ball
        </button>
      )}
      {notice ? <p className="mt-2 text-sm text-muted">{notice}</p> : null}
    </section>
  );
}

export default function StockBag({ clubs, setClubs }) {
  const { user } = useAuth();
  const { formatDistance, tabularNumsClass } = useUnits();
  const [activeBall, setActiveBall] = useState(() => loadGamerBall());
  const [newCategory, setNewCategory] = useState('Wedge');
  const [newClubName, setNewClubName] = useState('');
  const [newLoft, setNewLoft] = useState(50);
  const [newCarry, setNewCarry] = useState(122);
  const [newTotal, setNewTotal] = useState(125);
  const [newBounce, setNewBounce] = useState('08M');
  const [newMake, setNewMake] = useState('');
  const [newModel, setNewModel] = useState('');
  const [turfCondition, setTurfCondition] = useState('balanced');
  const [liveClubs, setLiveClubs] = useState(() => normalizeBag(clubs));

  useEffect(() => {
    setLiveClubs(normalizeBag(clubs));
  }, [clubs]);

  useEffect(() => {
    const next = JSON.stringify(normalizeBag(clubs));
    try {
      if (localStorage.getItem(BAG_STORAGE_KEY) === next && localStorage.getItem(BAG_KEY) === next) return;
    } catch {
      // Still try to mirror below.
    }
    mirrorBagLocal(clubs);
  }, [clubs]);

  useEffect(() => {
    const sync = (event) => {
      if (Array.isArray(event.detail)) setLiveClubs(normalizeBag(event.detail));
    };
    const onStorage = (event) => {
      if (event.key !== BAG_STORAGE_KEY && event.key !== BAG_KEY) return;
      setLiveClubs(readBag());
    };
    window.addEventListener(BAG_EVENT, sync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(BAG_EVENT, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => {
    const sync = (event) => {
      setActiveBall(loadGamerBall(event?.detail) || loadGamerBall());
    };
    window.addEventListener(GAMER_BALL_UPDATED_EVENT, sync);
    return () => window.removeEventListener(GAMER_BALL_UPDATED_EVENT, sync);
  }, []);

  useEffect(() => {
    if (!user?.id) return;
    supabase
      .from('golf_clubs')
      .select('*')
      .eq('user_id', user.id)
      .order('sort_order', { ascending: true })
      .then(({ data }) => {
        const revision = Number(localStorage.getItem('the-turn-bag-rev') || 0);
        if (revision > 0) return;
        if (data && data.length > 0) setClubs(data);
      });
  }, [user?.id, setClubs]);

  const commitClubs = (next) => {
    const saved = writeBag(next, { userId: user?.id });
    setLiveClubs(saved);
    setClubs(saved);
  };

  const updateField = async (id, field, value) => {
    const stored = (field === 'make' || field === 'model') ? (value == null ? '' : String(value)) : value;
    const updated = liveClubs.map((c) => (c.id === id ? { ...c, [field]: stored } : c));
    commitClubs(updated);

    if (user?.id) {
      try {
        const { error } = await supabase.from('golf_clubs').update({ [field]: stored }).eq('id', id).eq('user_id', user.id);
        if (error && (field === 'make' || field === 'model')) return;
      } catch {
        // The bag on this device already has the edit.
      }
    }
  };

  const addClub = async (e) => {
    e.preventDefault();
    if (!newClubName.trim()) return;

    const loftNumber = Number(newLoft);
    const newItem = {
      id: crypto.randomUUID(),
      club_type: newClubName.trim(),
      loft: Number.isFinite(loftNumber) ? loftNumber : 50,
      bounce_grind: newBounce.trim() || 'Std',
      carry_yards: Number(newCarry) || 120,
      total_yards: Number(newTotal) || Number(newCarry) + 3,
      shot_shape: 'Straight',
      grip_model: 'Golf Pride MCC',
      rounds_on_grip: 0,
      make: newMake == null ? '' : String(newMake),
      model: newModel == null ? '' : String(newModel),
    };

    const next = [...liveClubs, newItem].sort((a, b) => b.carry_yards - a.carry_yards);
    commitClubs(next);
    setNewClubName('');
    setNewMake('');
    setNewModel('');

    if (user?.id) {
      const row = {
        user_id: user.id,
        club_type: newItem.club_type,
        loft: newItem.loft,
        bounce_grind: newItem.bounce_grind,
        carry_yards: newItem.carry_yards,
        total_yards: newItem.total_yards,
        shot_shape: newItem.shot_shape,
        grip_model: newItem.grip_model,
        rounds_on_grip: 0,
        sort_order: next.length,
      };
      try {
        const inserted = await supabase.from('golf_clubs').insert({ ...row, make: newItem.make, model: newItem.model });
        if (inserted?.error) await supabase.from('golf_clubs').insert(row);
      } catch {
        try {
          await supabase.from('golf_clubs').insert(row);
        } catch {
          // The club stays in the local bag when the remote insert fails.
        }
      }
    }
  };

  const removeClub = async (id) => {
    const next = liveClubs.filter((c) => c.id !== id);
    commitClubs(next);
    if (user?.id) {
      try {
        await supabase.from('golf_clubs').delete().eq('id', id).eq('user_id', user.id);
      } catch {
        // The club is already gone from the bag on this device.
      }
    }
  };

  const chooseCategory = (category) => {
    setNewCategory(category.id);
    setNewClubName((current) => {
      const presets = CLUB_CATEGORIES.map((item) => item.name);
      if (!current.trim() || presets.includes(current.trim())) return category.name;
      return current;
    });
  };

  // Yardage Gap & Overlap Diagnostic
  const sortedClubs = [...liveClubs].sort((a, b) => (Number(b.carry_yards) || 0) - (Number(a.carry_yards) || 0));
  const gapAlerts = [];
  for (let i = 0; i < sortedClubs.length - 1; i++) {
    const upper = sortedClubs[i];
    const lower = sortedClubs[i + 1];
    const diff = (Number(upper.carry_yards) || 0) - (Number(lower.carry_yards) || 0);
    if (diff > 18) {
      gapAlerts.push({
        type: 'deadzone',
        pair: `${upper.club_type} -> ${lower.club_type}`,
        diff,
        midTarget: Math.round(((Number(upper.carry_yards) || 0) + (Number(lower.carry_yards) || 0)) / 2),
        advice: `${formatDistance(diff)} dead zone (${formatDistance(lower.carry_yards)} to ${formatDistance(upper.carry_yards)}). Consider strengthening ${lower.club_type} or adding a ~${formatDistance(Math.round(((Number(upper.carry_yards) || 0) + (Number(lower.carry_yards) || 0)) / 2))} gap club.`,
      });
    } else if (diff < 7) {
      gapAlerts.push({
        type: 'overlap',
        pair: `${upper.club_type} / ${lower.club_type}`,
        diff,
        advice: `Only ${formatDistance(diff)} separation — redundant slot you could free up for a specialty wedge or hybrid.`,
      });
    }
  }

  // Wedge Bounce & Turf-Firmness Advisor
  const wedges = sortedClubs.filter(
    (c) => /wedge|pw|gw|sw|lw|50|52|54|56|58|60|62/i.test(c.club_type) || (Number(c.loft) >= 45 && Number(c.loft) <= 64)
  );

  const scoredWedges = wedges.map((w) => {
    const bounce = parseBounceDeg(w.bounce_grind);
    const bVal = bounce ?? 10;
    let fitScore = 50;
    if (turfCondition === 'soft') {
      fitScore = bVal >= 10 ? 95 : bVal >= 8 ? 70 : 35;
    } else if (turfCondition === 'firm') {
      fitScore = bVal <= 6 ? 95 : bVal <= 10 ? 72 : 38;
    } else {
      fitScore = bVal >= 8 && bVal <= 12 ? 92 : 70;
    }
    return { ...w, bounceDeg: bounce, fitScore };
  });

  const leadWedge = [...scoredWedges].sort((a, b) => b.fitScore - a.fitScore)[0];

  const turfSummary =
    turfCondition === 'soft'
      ? 'Morning Dew / Soft Turf: Higher bounce (10°-14°, D/S/K grinds) prevents leading-edge digging on pitches and wet bunker shots.'
      : turfCondition === 'firm'
      ? 'Dry & Firm / Tight Lies: Low bounce (04°-08°, T/M/L grinds) keeps the leading edge under the ball without skidding.'
      : 'Balanced Fairway Turf: Mid-bounce (08°-12°, S/M/F grinds) handles full swings, square pitches, and open-face bunker shots cleanly.';

  return (
    <div className="space-y-4 pb-24">
      {activeBall ? (
        <div className="rounded-3xl border p-4" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
          <p className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>Golf Ball</p>
          <div className="mt-2">
            <GolfBallBadge ball={activeBall} />
          </div>
        </div>
      ) : null}
      <div className="rounded-3xl p-4 border flex items-center justify-between" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
        <div>
          <span className="text-xs uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
            Personal Stock Bag • {liveClubs.length}/14 Clubs
          </span>
          <h2 className="text-lg font-semibold mt-0.5 flex items-center gap-2">
            <Briefcase size={18} style={{ color: 'var(--accent-emerald)' }} /> Custom Carry & Rollout
          </h2>
        </div>
        <span className="text-xs font-mono px-2.5 py-1 rounded-full" style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}>
          {user ? 'Cloud Synced' : 'Local Bag'}
        </span>
      </div>

      {/* Yardage Gap & Dead-Zone Detector */}
      <div className="rounded-3xl p-4 border space-y-2.5" style={{ backgroundColor: 'var(--bg-surface)', borderColor: gapAlerts.length > 0 ? 'var(--border-subtle)' : 'var(--accent-emerald)' }}>
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wider flex items-center gap-1.5" style={{ color: gapAlerts.length > 0 ? 'var(--text-primary)' : 'var(--accent-emerald)' }}>
            <Layers size={14} /> Yardage Gap & Dead-Zone Detector
          </span>
          <span className="text-[11px] font-mono" style={{ color: 'var(--text-secondary)' }}>
            Target 10–15y gaps
          </span>
        </div>

        {gapAlerts.length === 0 ? (
          <div className="text-xs flex items-center gap-1.5" style={{ color: 'var(--accent-emerald)' }}>
            <CheckCircle2 size={14} /> Clean gapping across your entire bag — zero dead zones over 18 yards.
          </div>
        ) : (
          <div className="space-y-1.5">
            {gapAlerts.slice(0, 4).map((g, idx) => (
              <div
                key={idx}
                className="p-2.5 rounded-xl border text-xs space-y-0.5"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="font-semibold flex items-center gap-1.5 tabular-nums" style={{ color: g.type === 'deadzone' ? 'var(--text-primary)' : '#B91C1C' }}>
                  <AlertTriangle size={13} /> {g.pair} ({formatDistance(g.diff)} gap)
                </div>
                <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>{g.advice}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Wedge Bounce & Turf-Firmness Advisor */}
      <div className="rounded-3xl p-4 border space-y-3" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider flex items-center gap-1.5" style={{ color: 'var(--accent-emerald)' }}>
            <Compass size={14} /> Wedge Bounce & Turf Advisor
          </span>
          <div className="flex gap-1">
            {[
              { id: 'soft', label: 'Dew / Soft' },
              { id: 'balanced', label: 'Balanced' },
              { id: 'firm', label: 'Dry / Firm' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTurfCondition(t.id)}
                className={`px-2 py-1 rounded-lg text-[10px] font-semibold border transition ${
                  turfCondition === t.id ? 'bg-emerald-700 text-ink border-emerald-700' : ''
                }`}
                style={turfCondition !== t.id ? { backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' } : {}}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
          {turfSummary}
        </p>

        {leadWedge && (
          <div className="p-2.5 rounded-xl border flex items-center justify-between text-xs" style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--accent-emerald)' }}>
            <span className="flex min-w-0 flex-col">
              <span className="flex items-center gap-1.5">
                <Sparkles size={13} style={{ color: 'var(--accent-emerald)' }} />
                <strong>Primary Greenside Wedge:</strong> {leadWedge.club_type} ({leadWedge.bounce_grind})
              </span>
              {clubMakeModel(leadWedge) ? (
                <span className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>{clubMakeModel(leadWedge)}</span>
              ) : null}
            </span>
            <span className={`font-mono text-[11px] ${tabularNumsClass}`} style={{ color: 'var(--accent-emerald)' }}>
              {formatDistance(leadWedge.carry_yards)} carry
            </span>
          </div>
        )}

        {scoredWedges.length > 0 && (
          <div className="grid grid-cols-2 gap-1.5 text-xs">
            {scoredWedges.map((w) => (
              <div
                key={w.id}
                className="p-2 rounded-xl border flex items-center justify-between"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: w.fitScore >= 85 ? 'var(--accent-emerald)' : 'var(--border-subtle)',
                }}
              >
                <div>
                  <div className="font-semibold">{w.club_type}</div>
                  {clubMakeModel(w) ? (
                    <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>{clubMakeModel(w)}</div>
                  ) : null}
                  <div className="text-[10px] font-mono" style={{ color: 'var(--text-secondary)' }}>
                    Bounce/Grind: {w.bounce_grind}
                  </div>
                </div>
                <span
                  className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded"
                  style={{
                    backgroundColor: w.fitScore >= 85 ? 'rgba(16,185,129,0.18)' : 'var(--bg-surface)',
                    color: w.fitScore >= 85 ? 'var(--accent-emerald)' : 'var(--text-primary)',
                  }}
                >
                  {w.fitScore >= 85 ? 'Ideal' : w.fitScore >= 65 ? 'Playable' : 'Dig/Skid Risk'}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Add Custom Club Form */}
      <form onSubmit={addClub} className="rounded-3xl p-3.5 border space-y-2.5" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
        <div className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
          Add Club or Putter
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Club type">
          {CLUB_CATEGORIES.map((category) => {
            const selected = newCategory === category.id;
            return (
              <button
                key={category.id}
                type="button"
                onClick={() => chooseCategory(category)}
                className={`min-h-[44px] rounded-full border px-3 text-xs font-semibold active:scale-[0.98] ${selected ? 'border-turn bg-turn text-[var(--on-accent)]' : ''}`}
                style={selected ? undefined : { borderColor: 'var(--border-subtle)', color: 'var(--text-primary)', backgroundColor: 'var(--bg-elevated)' }}
              >
                {category.label}
              </button>
            );
          })}
        </div>
        <div className="grid grid-cols-12 gap-1.5">
          <input
            type="text"
            placeholder="e.g., 50° Gap"
            value={newClubName}
            onChange={(e) => setNewClubName(e.target.value)}
            className="col-span-6 min-h-[44px] rounded-xl px-2.5 py-2 text-xs border"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          />
          <input
            type="text"
            placeholder="08M"
            value={newBounce}
            onChange={(e) => setNewBounce(e.target.value)}
            className="col-span-2 min-h-[44px] rounded-xl px-2 py-2 text-xs font-mono border text-center"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          />
          <input
            type="number"
            placeholder="Total"
            value={newTotal}
            onChange={(e) => setNewTotal(e.target.value)}
            className="col-span-2 rounded-xl px-2 py-2 text-xs font-mono border text-center"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          />
          <button
            type="submit"
            className="col-span-2 min-h-[44px] rounded-xl text-xs font-semibold text-ink flex items-center justify-center"
            style={{ backgroundColor: 'var(--accent-emerald)' }}
          >
            <Plus size={15} />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="mb-1 block text-[10px]" style={{ color: 'var(--text-secondary)' }}>Loft</label>
            <input
              type="number"
              aria-label="Loft"
              value={newLoft}
              onChange={(event) => setNewLoft(event.target.value)}
              className="min-h-[44px] w-full rounded-xl border px-3 text-sm font-mono"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            />
          </div>
          <div>
            <label className="mb-1 block text-[10px]" style={{ color: 'var(--text-secondary)' }}>Carry Yardage</label>
            <input
              type="number"
              aria-label="Carry yardage"
              value={newCarry}
              onChange={(event) => setNewCarry(event.target.value)}
              className="min-h-[44px] w-full rounded-xl border px-3 text-sm font-mono"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            />
          </div>
        </div>
        <MakeModelFields make={newMake} model={newModel} onMake={setNewMake} onModel={setNewModel} />
      </form>

      {/* Club List */}
      <div className="space-y-2.5">
        {sortedClubs.map((club) => {
          const gripDue = (club.rounds_on_grip || 0) >= 30;
          return (
            <div
              key={club.id}
              className="rounded-3xl p-3.5 border space-y-2.5"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center justify-between">
                <div>
                  <span className="font-bold text-sm">{club.club_type}</span>
                  <span className="ml-2 text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
                    ({club.bounce_grind})
                  </span>
                  {clubMakeModel(club) ? (
                    <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>{clubMakeModel(club)}</div>
                  ) : null}
                </div>

                <div className="flex items-center gap-2">
                  <select
                    value={club.shot_shape || 'Straight'}
                    onChange={(e) => updateField(club.id, 'shot_shape', e.target.value)}
                    className="text-xs rounded-lg px-2 py-1 border"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                  >
                    <option value="Straight">Straight</option>
                    <option value="Draw">Draw</option>
                    <option value="Fade">Fade</option>
                  </select>

                  <button onClick={() => removeClub(club.id)} className="opacity-50 hover:opacity-100 p-1">
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs" data-numeric>
                <div>
                  <label className="block text-[10px] mb-0.5" style={{ color: 'var(--text-secondary)' }}>Loft</label>
                  <input
                    type="number"
                    aria-label={`${club.club_type} loft`}
                    value={club.loft ?? ''}
                    onChange={(e) => updateField(club.id, 'loft', e.target.value === '' ? '' : Number(e.target.value))}
                    className={`min-h-[44px] w-full font-mono font-bold rounded-lg px-2 py-1 border ${tabularNumsClass}`}
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                  />
                </div>
                <div>
                  <label className="block text-[10px] mb-0.5" style={{ color: 'var(--text-secondary)' }}>Carry Yardage · <span className={tabularNumsClass}>{formatDistance(club.carry_yards)}</span></label>
                  <input
                    type="number"
                    aria-label={`${club.club_type} carry yardage`}
                    value={club.carry_yards}
                    onChange={(e) => updateField(club.id, 'carry_yards', Number(e.target.value))}
                    className={`min-h-[44px] w-full font-mono font-bold rounded-lg px-2 py-1 border ${tabularNumsClass}`}
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                  />
                </div>
              </div>
              <MakeModelFields
                make={club.make || ''}
                model={club.model || ''}
                onMake={(value) => updateField(club.id, 'make', value)}
                onModel={(value) => updateField(club.id, 'model', value)}
              />
              <div className="grid grid-cols-2 gap-2 text-xs" data-numeric>
                <div>
                  <label className="block text-[10px] mb-0.5" style={{ color: 'var(--text-secondary)' }}>Total · <span className={tabularNumsClass}>{formatDistance(club.total_yards)}</span></label>
                  <input
                    type="number"
                    value={club.total_yards}
                    onChange={(e) => updateField(club.id, 'total_yards', Number(e.target.value))}
                    className={`w-full font-mono font-bold rounded-lg px-2 py-1 border ${tabularNumsClass}`}
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                  />
                </div>
                <div>
                  <label className="block text-[10px] mb-0.5" style={{ color: 'var(--text-secondary)' }}>Grip Rounds</label>
                  <input
                    type="number"
                    value={club.rounds_on_grip || 0}
                    onChange={(e) => updateField(club.id, 'rounds_on_grip', Number(e.target.value))}
                    className={`w-full font-mono font-bold rounded-lg px-2 py-1 border ${tabularNumsClass}`}
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                  />
                </div>
              </div>

              <div className="flex items-center justify-between text-[11px] pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                <span style={{ color: 'var(--text-secondary)' }}>{club.grip_model}</span>
                {gripDue ? (
                  <span className="text-amber-500 font-medium flex items-center gap-1">
                    <AlertTriangle size={12} /> Fresh grip due
                  </span>
                ) : (
                  <span className="flex items-center gap-1" style={{ color: 'var(--accent-emerald)' }}>
                    <CheckCircle2 size={12} /> Tack OK
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}