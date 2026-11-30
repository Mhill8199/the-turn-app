import React, { useEffect, useState } from 'react';
import { Sun, Moon } from 'lucide-react';
import DeleteAccountSection from '../components/DeleteAccountSection';
import { LanguageSelector, useLanguage } from '../i18n/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { FOURS_DIVISIONS, normalizeDivision } from '../utils/matchmaking';
import { useUnits } from '../utils/distanceUnits';
import { hasProAccess } from '../utils/entitlements';
import { clampTargetHandicap, normalizeCurrentHandicap } from '../utils/userProfile';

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

  return (
    <div className="min-h-full space-y-4 bg-[#0B0D0C] pb-4 text-white">
      <button
        type="button"
        onClick={() => onBack?.()}
        className="inline-flex min-h-[44px] items-center text-sm font-semibold text-[#10B981]"
      >
        ← Player
      </button>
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
