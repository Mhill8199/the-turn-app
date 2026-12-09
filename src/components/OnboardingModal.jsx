import { useEffect, useState } from 'react';
import { Compass, Briefcase, Shirt, ChevronRight, ChevronLeft, Check, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { COURSE_PRESETS } from '../lib/weatherPhysics';
import { writeHomeCourse } from '../utils/homeCourse';
import {
  TARGET_HANDICAP_MAX,
  TARGET_HANDICAP_MIN,
  clampTargetHandicap,
  formatHandicapGoal,
  normalizeCurrentHandicap,
} from '../utils/userProfile';

export const TARGET_PRESETS = [
  { label: 'Scratch', value: 0 },
  { label: 'Single Digit', value: 5 },
  { label: 'Break 80', value: 8 },
  { label: 'Bogey Golfer', value: 15 },
];

function stepperText(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  if (number < 0) return `+${Math.abs(number).toFixed(1)}`;
  return number.toFixed(1);
}

export function GolfGoalFields({
  currentHandicap = null,
  onCurrentHandicap,
  targetHandicap = null,
  onTargetHandicap,
  showCurrent = true,
}) {
  const [currentText, setCurrentText] = useState(currentHandicap == null ? '' : stepperText(currentHandicap));
  const [customText, setCustomText] = useState(stepperText(targetHandicap == null ? 18 : targetHandicap));
  const preset = TARGET_PRESETS.find((item) => item.value === targetHandicap);
  const [customOpen, setCustomOpen] = useState(targetHandicap != null && !preset);

  useEffect(() => {
    setCurrentText(currentHandicap == null ? '' : stepperText(currentHandicap));
  }, [currentHandicap]);

  useEffect(() => {
    if (targetHandicap == null) return;
    setCustomText(stepperText(targetHandicap));
  }, [targetHandicap]);

  const choosePreset = (value) => {
    setCustomOpen(false);
    onTargetHandicap?.(clampTargetHandicap(value));
  };

  const openCustom = () => {
    setCustomOpen(true);
    const next = targetHandicap == null || TARGET_PRESETS.some((item) => item.value === targetHandicap)
      ? 18
      : clampTargetHandicap(targetHandicap);
    onTargetHandicap?.(next);
    setCustomText(stepperText(next));
  };

  const stepTarget = (delta) => {
    const base = clampTargetHandicap(targetHandicap == null ? 18 : targetHandicap);
    const next = clampTargetHandicap(base + delta);
    setCustomOpen(true);
    onTargetHandicap?.(next);
    setCustomText(stepperText(next));
  };

  const commitCustom = (raw) => {
    const next = clampTargetHandicap(raw);
    if (next == null) {
      setCustomText(stepperText(targetHandicap == null ? 18 : targetHandicap));
      return;
    }
    onTargetHandicap?.(next);
    setCustomText(stepperText(next));
  };

  return (
    <div className="space-y-3">
      <div className="font-bold text-base">Set Your Golfing Goal</div>
      {showCurrent ? (
        <div className="space-y-1.5">
          <label className="text-xs block" style={{ color: 'var(--text-secondary)' }} htmlFor="current-handicap">
            Current handicap
          </label>
          <div className="flex gap-2">
            <input
              id="current-handicap"
              inputMode="decimal"
              placeholder="18.1"
              value={currentText}
              onChange={(event) => {
                const raw = event.target.value;
                setCurrentText(raw);
                if (!raw.trim()) onCurrentHandicap?.(null);
              }}
              onBlur={() => {
                if (!currentText.trim()) {
                  onCurrentHandicap?.(null);
                  return;
                }
                const next = normalizeCurrentHandicap(currentText);
                onCurrentHandicap?.(next);
                setCurrentText(next == null ? '' : stepperText(next));
              }}
              className="min-h-[44px] flex-1 rounded-xl border px-3 text-sm font-mono tabular-nums"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            />
            <button
              type="button"
              onClick={() => {
                setCurrentText('');
                onCurrentHandicap?.(null);
              }}
              className={`min-h-[44px] rounded-xl border px-3 text-xs font-semibold ${currentHandicap == null && !currentText.trim() ? 'border-emerald-600 text-emerald-400' : ''}`}
              style={currentHandicap != null || currentText.trim() ? { backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' } : {}}
            >
              Unestablished
            </button>
          </div>
        </div>
      ) : null}
      <div>
        <div className="text-[11px] font-semibold uppercase tracking-wider mb-1.5" style={{ color: 'var(--text-secondary)' }}>
          Target handicap
        </div>
        <div className="flex flex-wrap gap-2">
          {TARGET_PRESETS.map((item) => {
            const active = !customOpen && targetHandicap === item.value;
            return (
              <button
                key={item.label}
                type="button"
                onClick={() => choosePreset(item.value)}
                className={`min-h-[44px] rounded-full border px-3 text-xs font-semibold ${active ? 'border-[#10B981] bg-[#10B981] text-[#0B0D0C]' : ''}`}
                style={active ? undefined : { backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
              >
                {item.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={openCustom}
            className={`min-h-[44px] rounded-full border px-3 text-xs font-semibold ${customOpen ? 'border-[#10B981] bg-[#10B981] text-[#0B0D0C]' : ''}`}
            style={customOpen ? undefined : { backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            Custom
          </button>
        </div>
        {customOpen ? (
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              aria-label="Lower target handicap"
              disabled={clampTargetHandicap(targetHandicap ?? 18) <= TARGET_HANDICAP_MIN}
              onClick={() => stepTarget(-0.5)}
              className="min-h-[44px] min-w-[44px] rounded-xl border text-lg font-semibold disabled:opacity-40"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              −
            </button>
            <input
              aria-label="Custom target handicap"
              inputMode="decimal"
              value={customText}
              onChange={(event) => setCustomText(event.target.value)}
              onBlur={() => commitCustom(customText)}
              className="min-h-[44px] flex-1 rounded-xl border px-3 text-center text-sm font-mono tabular-nums"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            />
            <button
              type="button"
              aria-label="Raise target handicap"
              disabled={clampTargetHandicap(targetHandicap ?? 18) >= TARGET_HANDICAP_MAX}
              onClick={() => stepTarget(0.5)}
              className="min-h-[44px] min-w-[44px] rounded-xl border text-lg font-semibold disabled:opacity-40"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              +
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default function OnboardingModal({ clubs, setClubs, onComplete, onClose }) {
  const { saveProfile } = useAuth();
  const [step, setStep] = useState(1);
  const [driverCarry, setDriverCarry] = useState(clubs[0]?.carry_yards || 265);
  const [sevenIronCarry, setSevenIronCarry] = useState(
    clubs.find((c) => c.club_type === '7-Iron')?.carry_yards || 165
  );
  const [homeCourse, setHomeCourse] = useState(null);
  const [weatherPref, setWeatherPref] = useState('warm');
  const [vibePref, setVibePref] = useState('classic');
  const [currentHandicap, setCurrentHandicap] = useState(null);
  const [targetHandicap, setTargetHandicap] = useState(null);

  const applyYardagesToBag = () => {
    const d = Math.max(120, Number(driverCarry) || 260);
    const i7 = Math.max(80, Number(sevenIronCarry) || 160);
    const stepGap = Math.round((i7 - 95) / 5);

    const mapped = {
      'Driver': d,
      '3-Wood': Math.round(d * 0.905),
      '4-Hybrid': Math.round((d * 0.905 + (i7 + stepGap * 2)) / 2),
      '5-Iron': i7 + stepGap * 2,
      '6-Iron': i7 + stepGap,
      '7-Iron': i7,
      '8-Iron': i7 - stepGap,
      '9-Iron': i7 - stepGap * 2,
      'PW': i7 - stepGap * 3,
      '54° Wedge': Math.max(70, i7 - stepGap * 4 - 2),
      '58° Wedge': Math.max(60, i7 - stepGap * 5 - 3),
      '60° Wedge': Math.max(50, i7 - stepGap * 6 - 3),
    };

    const updated = clubs.map((c) => {
      const carry = mapped[c.club_type] ?? c.carry_yards;
      const rollout = c.club_type === 'Driver' ? 19 : c.club_type.includes('Wood') ? 14 : c.club_type.includes('Iron') ? 5 : 1;
      return { ...c, carry_yards: carry, total_yards: carry + rollout };
    });

    setClubs(updated);
    localStorage.setItem('the_turn_club_bag_v1', JSON.stringify(updated));
    localStorage.setItem('the-turn-bag', JSON.stringify(updated));
  };

  const finishOnboarding = () => {
    applyYardagesToBag();
    if (homeCourse?.name) writeHomeCourse(homeCourse);
    localStorage.setItem('the-turn-fit-prefs', JSON.stringify({ weather: weatherPref, vibe: vibePref }));
    localStorage.setItem('the-turn-onboarded', 'true');
    const profilePatch = {
      onboarding_completed: true,
      current_handicap: normalizeCurrentHandicap(currentHandicap),
      target_handicap: targetHandicap == null ? null : clampTargetHandicap(targetHandicap),
      club_distances: clubs,
      ...(homeCourse?.name ? { home_course: homeCourse } : {}),
    };
    const persist = saveProfile?.(profilePatch);
    Promise.resolve(persist).finally(() => onComplete?.());
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div
        className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-3xl p-5 border space-y-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center justify-between">
          <div className="text-xs font-mono font-semibold uppercase tracking-wider tabular-nums" style={{ color: 'var(--text-secondary)' }}>
            First-Launch Setup • Step {step} of 3
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center opacity-70 hover:opacity-100"
            aria-label="Skip Onboarding"
          >
            <X size={18} />
          </button>
        </div>

        {/* Step Progress Bar */}
        <div className="grid grid-cols-3 gap-1.5">
          {[1, 2, 3].map((s) => (
            <div
              key={s}
              className="h-1.5 rounded-full transition"
              style={{
                backgroundColor: step >= s ? 'var(--accent-emerald)' : 'var(--bg-elevated)',
              }}
            />
          ))}
        </div>

        {step === 1 && (
          <div className="space-y-3">
            <div className="flex items-center gap-2 font-bold text-base">
              <Briefcase size={18} style={{ color: 'var(--accent-emerald)' }} />
              Dial In Your Stock Yardages
            </div>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Enter your average carry for Driver and 7-Iron. We&apos;ll gap your bag automatically so target arcs match your game on hole one.
            </p>
            <div className="grid grid-cols-2 gap-3 pt-1">
              <div>
                <label className="text-xs block mb-1" style={{ color: 'var(--text-secondary)' }}>Driver Carry (yds)</label>
                <input
                  type="number"
                  value={driverCarry}
                  onChange={(e) => setDriverCarry(e.target.value)}
                  className="w-full rounded-xl px-3 py-2 text-sm font-mono font-bold border"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                />
              </div>
              <div>
                <label className="text-xs block mb-1" style={{ color: 'var(--text-secondary)' }}>7-Iron Carry (yds)</label>
                <input
                  type="number"
                  value={sevenIronCarry}
                  onChange={(e) => setSevenIronCarry(e.target.value)}
                  className="w-full rounded-xl px-3 py-2 text-sm font-mono font-bold border"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                />
              </div>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-3">
            <div className="flex items-center gap-2 font-bold text-base">
              <Compass size={18} style={{ color: 'var(--accent-emerald)' }} />
              Pick Your Home Course
            </div>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Loads live temperature, dew point, wind, and course elevation to adjust carry and turf rollout automatically.
            </p>
            <div className="space-y-2 pt-1">
              {COURSE_PRESETS.map((course) => (
                <button
                  key={course.id}
                  type="button"
                  onClick={() => setHomeCourse({
                    publicId: course.id,
                    name: course.name,
                    city: course.city,
                    state: course.state,
                    lat: course.lat,
                    lon: course.lon,
                  })}
                  className="w-full text-left p-3 rounded-xl border transition flex items-center justify-between"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: homeCourse?.publicId === course.id ? 'var(--accent-emerald)' : 'var(--border-subtle)',
                  }}
                >
                  <div>
                    <div className="text-sm font-semibold">{course.name}</div>
                    <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>{course.city}</div>
                  </div>
                  <span className="text-xs font-mono tabular-nums" style={{ color: 'var(--text-secondary)' }}>{course.elevationFt} ft</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-3">
            <div className="flex items-center gap-2 font-bold text-base">
              <Shirt size={18} style={{ color: 'var(--accent-emerald)' }} />
              Set Pre-Round Fit Style
            </div>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Choose your usual morning weather and course style for fast pre-round outfit lineup suggestions.
            </p>
            <div className="space-y-2.5 pt-1">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                  Default Weather
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {['cool', 'warm', 'hot'].map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => setWeatherPref(w)}
                      className={`py-2 rounded-xl text-xs font-semibold capitalize border ${
                        weatherPref === w ? 'bg-emerald-700 text-white border-emerald-700' : ''
                      }`}
                      style={weatherPref !== w ? { backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' } : {}}
                    >
                      {w}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                  Default Vibe
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {['classic', 'resort', 'bold'].map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setVibePref(v)}
                      className={`py-2 rounded-xl text-xs font-semibold capitalize border ${
                        vibePref === v ? 'bg-emerald-700 text-white border-emerald-700' : ''
                      }`}
                      style={vibePref !== v ? { backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' } : {}}
                    >
                      {v}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <GolfGoalFields
              currentHandicap={currentHandicap}
              onCurrentHandicap={setCurrentHandicap}
              targetHandicap={targetHandicap}
              onTargetHandicap={setTargetHandicap}
            />
          </div>
        )}

        <div className="flex gap-2 pt-2">
          {step > 1 && (
            <button
              type="button"
              onClick={() => setStep(step - 1)}
              className="px-3.5 py-2.5 rounded-xl border text-xs font-semibold flex items-center gap-1"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
            >
              <ChevronLeft size={15} /> Back
            </button>
          )}

          {step < 3 ? (
            <button
              type="button"
              onClick={() => {
                if (step === 1) applyYardagesToBag();
                setStep(step + 1);
              }}
              className="flex-1 py-2.5 rounded-xl text-xs font-semibold text-white flex items-center justify-center gap-1"
              style={{ backgroundColor: 'var(--accent-emerald)' }}
            >
              Next <ChevronRight size={15} />
            </button>
          ) : (
            <button
              type="button"
              onClick={finishOnboarding}
              className="flex-1 py-2.5 rounded-xl text-xs font-semibold text-white flex items-center justify-center gap-1.5"
              style={{ backgroundColor: 'var(--accent-emerald)' }}
            >
              <Check size={15} /> Hit the First Tee
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
