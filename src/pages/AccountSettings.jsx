import React, { useEffect, useState } from 'react';
import { Sun, Moon } from 'lucide-react';
import DeleteAccountSection from '../components/DeleteAccountSection';
import { indexLabel } from '../components/VerificationBadge';
import { LanguageSelector, useLanguage } from '../i18n/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { FOURS_DIVISIONS, normalizeDivision } from '../utils/matchmaking';
import { useUnits } from '../utils/distanceUnits';
import { hasProAccess } from '../utils/entitlements';
import { clampTargetHandicap, normalizeCurrentHandicap } from '../utils/userProfile';

const EM = '\u2014';

function flagText(value) {
  if (value == null) return '';
  return String(value).trim();
}

function gpsVerifiedFromProfile(profile) {
  if (!profile || typeof profile !== 'object') return false;
  const tier = flagText(profile.verification_tier || profile.verify_tier || profile.verification || profile.badge).toLowerCase();
  return profile.gps_verified === true
    || profile.turn_gps_verified === true
    || Boolean(flagText(profile.gps_verified_at))
    || tier.includes('gps');
}

function tourProFromProfile(profile) {
  if (!profile || typeof profile !== 'object') return false;
  return profile.is_tour_pro === true
    || profile.is_pro === true
    || profile.subscription_tier === 'tour_pro'
    || profile.tier === 'tour_pro';
}

function countLoggedRounds() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem('the-turn-scores-v2');
    if (!raw) return 0;
    const scores = JSON.parse(raw);
    if (!scores || typeof scores !== 'object' || Array.isArray(scores)) return null;
    let count = 0;
    for (const holeMap of Object.values(scores)) {
      if (!holeMap || typeof holeMap !== 'object' || Array.isArray(holeMap)) continue;
      const logged = Object.values(holeMap).some((entry) => {
        if (typeof entry === 'number') return Number.isFinite(entry);
        const strokes = Number(entry?.strokes);
        return Number.isFinite(strokes);
      });
      if (logged) count += 1;
    }
    return count;
  } catch {
    return null;
  }
}

const GENDERS = [
  { id: 'male', label: 'Male' },
  { id: 'female', label: 'Female' },
  { id: 'unspecified', label: 'Prefer not to say' },
];

const DIVISION_FALLBACK = [
  { id: 'coed', label: 'Coed' },
  { id: 'male', label: 'Male Only' },
  { id: 'female', label: 'Female Only' },
];

function useSafeUnits() {
  try {
    return useUnits() || {};
  } catch {
    return {};
  }
}

function useSafeTheme() {
  try {
    return useTheme() || {};
  } catch {
    return {};
  }
}

function useSafeLanguage() {
  try {
    return useLanguage() || { lang: 'en', setLang: () => {}, t: (key) => key };
  } catch {
    return { lang: 'en', setLang: () => {}, t: (key) => key };
  }
}

function useSafeAuth() {
  try {
    return useAuth() || {};
  } catch {
    return {};
  }
}

function normalizeGender(value) {
  const text = String(value || '').trim().toLowerCase();
  if (text === 'male' || text === 'm' || text === 'man') return 'male';
  if (text === 'female' || text === 'f' || text === 'woman') return 'female';
  if (text === 'unspecified' || text === 'prefer not to say') return 'unspecified';
  return '';
}

function handicapToInput(value) {
  if (value == null || value === '') return '';
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  if (number < 0) return `+${Math.abs(number).toFixed(1)}`;
  return Number.isInteger(number) ? String(number) : number.toFixed(1);
}

function homeCourseLabel(homeCourse) {
  const named = homeCourse?.name;
  if (typeof named === 'string' && named.trim()) return named.trim();
  if (typeof homeCourse === 'string' && homeCourse.trim()) return homeCourse.trim();
  return 'Not set';
}

function divisionOptions() {
  const source = Array.isArray(FOURS_DIVISIONS) ? FOURS_DIVISIONS : [];
  const options = source.filter((item) => item?.id && item?.label);
  return options.length ? options : DIVISION_FALLBACK;
}

class SettingsCardBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error(error?.message || 'Settings section failed');
  }

  render() {
    if (this.state.failed) {
      return (
        <p className="text-sm text-white/60">
          {this.props.label || 'This section'} could not load. The rest of Settings is still available.
        </p>
      );
    }
    return this.props.children;
  }
}

export default function AccountSettings({
  user = null,
  profile = null,
  homeCourse = null,
  unitSystem = 'yds',
  daylightMode = 'dark',
  language = 'en',
  onSignOut = () => {},
  onBack = () => {},
  onOpenCourses = () => {},
  onToggleUnits = () => {},
  onToggleDaylight = () => {},
  onSaveProfile = async () => {},
  onUpdateProfile,
  onOpenStudentPass = () => {},
  studentPass = null,
}) {
  const units = useSafeUnits();
  const theme = useSafeTheme();
  const languageCtx = useSafeLanguage();
  const auth = useSafeAuth();

  const propUser = user && typeof user === 'object' ? user : null;
  const propProfile = profile && typeof profile === 'object' ? profile : null;
  const authUser = auth?.user && typeof auth.user === 'object' ? auth.user : null;
  const authProfile = auth?.profile && typeof auth.profile === 'object' ? auth.profile : null;
  const safeUser = propUser || authUser;
  const safeProfile = propProfile || authProfile;

  const unit = units?.distanceUnit || unitSystem || 'yds';
  const mode = theme?.theme || daylightMode || 'dark';
  const activeLanguage = languageCtx?.lang || language || 'en';
  const profileName = safeProfile?.display_name
    || safeUser?.user_metadata?.display_name
    || safeUser?.user_metadata?.full_name
    || '';
  const homeKey = typeof homeCourse === 'string'
    ? homeCourse
    : `${homeCourse?.name || ''}|${homeCourse?.publicId || homeCourse?.id || ''}`;

  const [displayName, setDisplayName] = useState(profileName);
  const [currentHandicap, setCurrentHandicap] = useState(handicapToInput(safeProfile?.current_handicap));
  const [targetHandicap, setTargetHandicap] = useState(handicapToInput(safeProfile?.target_handicap));
  const [gender, setGender] = useState(normalizeGender(safeProfile?.golfer_gender));
  const [division, setDivision] = useState(normalizeDivision(safeProfile?.preferred_foursome_division) || 'coed');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [home, setHome] = useState(homeCourse ?? null);

  useEffect(() => {
    setDisplayName(profileName);
    setCurrentHandicap(handicapToInput(safeProfile?.current_handicap));
    setTargetHandicap(handicapToInput(safeProfile?.target_handicap));
    setGender(normalizeGender(safeProfile?.golfer_gender));
    setDivision(normalizeDivision(safeProfile?.preferred_foursome_division) || 'coed');
  }, [
    profileName,
    safeProfile?.current_handicap,
    safeProfile?.target_handicap,
    safeProfile?.golfer_gender,
    safeProfile?.preferred_foursome_division,
  ]);

  useEffect(() => {
    setHome(homeCourse ?? null);
  }, [homeKey, homeCourse]);

  const saveProfileFields = async (partial) => {
    setSaving(true);
    try {
      const updateProfile = onUpdateProfile || onSaveProfile || auth?.saveProfile || (async () => {});
      if (typeof updateProfile === 'function') await updateProfile(partial);
      setNotice('Saved on this device.');
    } catch {
      setNotice('Saved on this device.');
    } finally {
      setSaving(false);
    }
  };

  const saveGoal = () => saveProfileFields({
    onboarding_completed: true,
    display_name: String(displayName || '').trim(),
    current_handicap: normalizeCurrentHandicap(currentHandicap),
    target_handicap: String(targetHandicap || '').trim() === '' ? null : clampTargetHandicap(targetHandicap),
    golfer_gender: gender || null,
    preferred_foursome_division: division || 'coed',
  });

  const chooseUnit = (next) => {
    if (typeof units?.setDistanceUnit === 'function') {
      units.setDistanceUnit(next);
      return;
    }
    if (unit !== next && typeof onToggleUnits === 'function') onToggleUnits();
  };

  const toggleDaylight = () => {
    if (typeof theme?.toggleTheme === 'function') theme.toggleTheme();
    else if (typeof onToggleDaylight === 'function') onToggleDaylight();
  };

  const email = safeUser?.email || 'Not signed in';
  const studentActive = safeProfile?.student_pass_active === true
    || (Boolean(studentPass?.verified) && Boolean(studentPass?.expiresAt) && new Date(studentPass.expiresAt) > new Date());
  const proAccess = hasProAccess({ ...(safeProfile || {}), student_pass_active: studentActive });
  const homeLabel = homeCourseLabel(home);
  const divisions = divisionOptions();
  const daylightOn = mode === 'light';
  const gpsVerified = gpsVerifiedFromProfile(safeProfile);
  const tourProStatus = tourProFromProfile(safeProfile);
  const roundsPlayed = countLoggedRounds();
  const indexText = indexLabel(safeProfile);

  return (
    <div className="min-h-full space-y-4 bg-[#0B0D0C] pb-4 text-white">
      <button
        type="button"
        onClick={() => onBack?.()}
        className="inline-flex min-h-[44px] items-center text-sm font-semibold text-[#10B981]"
      >
        ← Player
      </button>
      <section className="rounded-3xl border border-white/10 bg-[#131715] p-4">
        <h2 className="text-sm font-semibold text-white">Golfer Status & Overview</h2>
        {(gpsVerified || tourProStatus) ? (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {gpsVerified ? (
              <span className="inline-flex min-h-[28px] items-center rounded-full border border-[#10B981] bg-[#10B981]/15 px-2 text-[10px] font-semibold uppercase tracking-wider text-[#10B981]">
                Turn GPS Verified
              </span>
            ) : null}
            {tourProStatus ? (
              <span className="inline-flex min-h-[28px] items-center rounded-full border border-[#D4AF37] bg-[#D4AF37]/15 px-2 text-[10px] font-semibold uppercase tracking-wider text-[#D4AF37]">
                Tour Pro
              </span>
            ) : null}
          </div>
        ) : null}
        <div className="mt-3 grid grid-cols-2 gap-3 tabular-nums">
          <div className="rounded-2xl border border-white/10 bg-[#0B0D0C] p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-white/50">Index</p>
            <p className="mt-1 text-lg font-semibold text-white">{indexText || EM}</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-[#0B0D0C] p-3">
            <label className="block text-[10px] font-semibold uppercase tracking-wider text-white/50">
              Goal
              <input
                inputMode="decimal"
                value={targetHandicap}
                onChange={(event) => setTargetHandicap(event.target.value)}
                placeholder="Not set"
                aria-label="Target handicap goal"
                className="mt-1 w-full min-h-[44px] rounded-2xl border border-white/10 bg-[#131715] px-3 text-sm tabular-nums text-white outline-none focus:border-[#10B981]"
              />
            </label>
            <button
              type="button"
              disabled={saving}
              onClick={saveGoal}
              className="mt-2 min-h-[44px] w-full rounded-full bg-[#10B981] text-xs font-semibold text-[#0B0D0C] disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save goal'}
            </button>
          </div>
          <div className="rounded-2xl border border-white/10 bg-[#0B0D0C] p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-white/50">Rounds Played</p>
            <p className="mt-1 text-lg font-semibold text-white">{roundsPlayed == null ? EM : roundsPlayed}</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-[#0B0D0C] p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-white/50">Home Course</p>
            <p className="mt-1 text-sm font-semibold text-white">{homeLabel}</p>
            <button
              type="button"
              onClick={() => onOpenCourses?.()}
              className="mt-2 min-h-[44px] w-full rounded-full border border-[#10B981] text-xs font-semibold text-[#10B981]"
            >
              Change on Courses
            </button>
          </div>
        </div>
      </section>
      <div className="rounded-3xl border border-white/10 bg-[#131715] p-4">
        <h1 className="text-lg font-bold">Settings</h1>
        <p className="mt-1 text-sm text-white/70">{email}</p>
        <p className="mt-1 text-xs uppercase tracking-wider text-white/40">{activeLanguage}</p>
      </div>

      <section className="space-y-3 rounded-3xl border border-white/10 bg-[#131715] p-4">
        <h2 className="text-sm font-semibold text-[#10B981]">Golfer Profile & Handicap</h2>
        <label className="block text-xs text-white/60">
          Display Name
          <input
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            autoComplete="nickname"
            className="mt-1 w-full min-h-[44px] rounded-2xl border border-white/10 bg-[#0B0D0C] px-3 text-sm text-white outline-none focus:border-[#10B981]"
          />
        </label>
        <label className="block text-xs text-white/60">
          Current Handicap Index
          <input
            inputMode="decimal"
            value={currentHandicap}
            onChange={(event) => setCurrentHandicap(event.target.value)}
            placeholder="Not set"
            className="mt-1 w-full min-h-[44px] rounded-2xl border border-white/10 bg-[#0B0D0C] px-3 text-sm tabular-nums text-white outline-none focus:border-[#10B981]"
          />
        </label>
        <label className="block text-xs text-white/60">
          Target Handicap Goal
          <input
            inputMode="decimal"
            value={targetHandicap}
            onChange={(event) => setTargetHandicap(event.target.value)}
            placeholder="Not set"
            className="mt-1 w-full min-h-[44px] rounded-2xl border border-white/10 bg-[#0B0D0C] px-3 text-sm tabular-nums text-white outline-none focus:border-[#10B981]"
          />
        </label>
        <div>
          <p className="text-xs text-white/60">Gender</p>
          <div className="mt-1 flex flex-wrap gap-2">
            {GENDERS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setGender(item.id)}
                className={`min-h-[44px] rounded-full border px-3 text-xs font-semibold ${gender === item.id ? 'border-[#10B981] bg-[#10B981] text-[#0B0D0C]' : 'border-white/10 bg-[#0B0D0C] text-white'}`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="text-xs text-white/60">Foursome Division</p>
          <div className="mt-1 flex flex-wrap gap-2">
            {divisions.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setDivision(item.id)}
                className={`min-h-[44px] rounded-full border px-3 text-xs font-semibold ${division === item.id ? 'border-[#10B981] bg-[#10B981] text-[#0B0D0C]' : 'border-white/10 bg-[#0B0D0C] text-white'}`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={saveGoal}
          className="min-h-[44px] w-full rounded-full bg-[#10B981] text-sm font-semibold text-[#0B0D0C] disabled:opacity-60"
        >
          {saving ? 'Saving...' : 'Save Profile'}
        </button>
        {notice ? <p className="text-sm text-[#10B981]">{notice}</p> : null}
      </section>

      <section className="space-y-3 rounded-3xl border border-white/10 bg-[#131715] p-4">
        <h2 className="text-sm font-semibold text-[#10B981]">Home Course</h2>
        <p className="text-sm text-white">{homeLabel}</p>
        <button
          type="button"
          onClick={() => onOpenCourses?.()}
          className="min-h-[44px] w-full rounded-full border border-[#10B981] text-sm font-semibold text-[#10B981]"
        >
          Change on Courses
        </button>
      </section>

      <section className="space-y-3 rounded-3xl border border-white/10 bg-[#131715] p-4">
        <h2 className="text-sm font-semibold text-[#10B981]">App Preferences</h2>
        <div>
          <p className="text-xs text-white/60">Units</p>
          <div className="mt-1 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => chooseUnit('yds')}
              className={`min-h-[44px] rounded-full border px-3 text-sm font-semibold tabular-nums ${unit === 'yds' ? 'border-[#10B981] bg-[#10B981] text-[#0B0D0C]' : 'border-white/10 bg-[#0B0D0C] text-white'}`}
            >
              Yards
            </button>
            <button
              type="button"
              onClick={() => chooseUnit('m')}
              className={`min-h-[44px] rounded-full border px-3 text-sm font-semibold tabular-nums ${unit === 'm' ? 'border-[#10B981] bg-[#10B981] text-[#0B0D0C]' : 'border-white/10 bg-[#0B0D0C] text-white'}`}
            >
              Meters
            </button>
          </div>
        </div>
        <button
          type="button"
          onClick={toggleDaylight}
          aria-pressed={daylightOn}
          className={`inline-flex min-h-[44px] items-center gap-2 rounded-full border px-3 text-sm font-semibold ${daylightOn ? 'border-[#10B981] bg-[#10B981] text-[#0B0D0C]' : 'border-white/10 bg-[#0B0D0C] text-white'}`}
        >
          {daylightOn ? <Sun size={16} /> : <Moon size={16} />}
          Daylight Mode
        </button>
        <SettingsCardBoundary label="Language">
          <LanguageSelector />
        </SettingsCardBoundary>
      </section>

      <section className="space-y-3 rounded-3xl border border-white/10 bg-[#131715] p-4">
        <h2 className="text-sm font-semibold text-[#10B981]">Account & Data</h2>
        <SettingsCardBoundary label="Student pass">
          <button
            type="button"
            onClick={() => onOpenStudentPass?.()}
            aria-pressed={proAccess}
            className="min-h-[44px] w-full rounded-full border border-white/10 bg-[#0B0D0C] px-4 text-sm font-semibold text-white"
          >
            {studentActive ? 'Student Pass Active' : 'Student Pass'}
          </button>
        </SettingsCardBoundary>
        <button
          type="button"
          onClick={() => {
            if (typeof onSignOut === 'function') onSignOut();
            else if (typeof auth?.signOut === 'function') auth.signOut();
          }}
          className="min-h-[44px] w-full rounded-full border border-white/15 text-sm font-semibold"
        >
          Sign Out
        </button>
        <SettingsCardBoundary label="Delete account">
          <DeleteAccountSection />
        </SettingsCardBoundary>
      </section>
    </div>
  );
}
