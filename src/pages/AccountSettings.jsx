import React, { useEffect, useState } from 'react';
import { Sun, Moon } from 'lucide-react';
import DeleteAccountSection from '../components/DeleteAccountSection';
import { indexLabel, resolveVerification } from '../components/VerificationBadge';
import { COMPLETED_ROUNDS_EVENT, readLocalCompletedRounds } from '../utils/completedRounds';
import { localTurnGpsIndex, lookupHandicap, validGhinNumber } from '../utils/ghinSync';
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
    return readLocalCompletedRounds().length;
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
        <p className="text-sm text-muted">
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
  const [ghinNumber, setGhinNumber] = useState(String(safeProfile?.ghin_number || ''));
  const [ghinConsent, setGhinConsent] = useState(safeProfile?.ghin_consent_granted === true);
  const [ghinNotice, setGhinNotice] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [roundsPlayed, setRoundsPlayed] = useState(() => countLoggedRounds());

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

  useEffect(() => {
    setGhinNumber(String(safeProfile?.ghin_number || ''));
    setGhinConsent(safeProfile?.ghin_consent_granted === true);
  }, [safeProfile?.ghin_number, safeProfile?.ghin_consent_granted]);

  useEffect(() => {
    const sync = () => setRoundsPlayed(countLoggedRounds());
    window.addEventListener(COMPLETED_ROUNDS_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(COMPLETED_ROUNDS_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const syncGhin = async () => {
    const number = String(ghinNumber || '').trim();
    if (!validGhinNumber(number)) {
      setGhinNotice('Enter a 7 or 8 digit GHIN number.');
      return;
    }
    if (!ghinConsent) {
      setGhinNotice('Consent is required before GHIN lookup.');
      return;
    }
    setSyncing(true);
    setGhinNotice('');
    await saveProfileFields({ ghin_number: number, ghin_consent_granted: true });
    const result = await lookupHandicap(number);
    if (result?.error) {
      setGhinNotice(result.error);
      setSyncing(false);
      return;
    }
    const sandbox = result.sandbox !== false;
    const patch = {
      ghin_number: number,
      ghin_consent_granted: true,
      ghin_last_synced_at: result.ghin_last_synced_at || new Date().toISOString(),
      ghin_verified: sandbox ? false : result.ghin_verified === true,
      handicap_source: sandbox ? (result.turn_gps_index != null ? 'turn_gps' : 'estimated') : 'ghin',
    };
    if (!sandbox && result.ghin_index != null) {
      patch.ghin_index = result.ghin_index;
      patch.current_handicap = result.ghin_index;
      setCurrentHandicap(handicapToInput(result.ghin_index));
    } else if (result.turn_gps_index != null) {
      patch.current_handicap = result.turn_gps_index;
      setCurrentHandicap(handicapToInput(result.turn_gps_index));
    }
    await saveProfileFields(patch);
    setGhinNotice(sandbox ? 'Sandbox sync. No official USGA index was created.' : 'Official GHIN index synced.');
    setSyncing(false);
  };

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
  const indexText = indexLabel(safeProfile);
  const officialGhin = safeProfile?.ghin_verified === true;
  const turnIndex = localTurnGpsIndex();
  const turnGps = !officialGhin && (safeProfile?.handicap_source === 'turn_gps' || turnIndex != null);
  const verificationLabel = resolveVerification(safeProfile);
  const syncedLabel = safeProfile?.ghin_last_synced_at
    ? new Date(safeProfile.ghin_last_synced_at).toLocaleString()
    : EM;

  return (
    <div className="min-h-full space-y-4 bg-canvas pb-4 text-ink">
      <button
        type="button"
        onClick={() => onBack?.()}
        className="inline-flex min-h-[44px] items-center text-sm font-semibold text-turn"
      >
        ← Player
      </button>
      <section className="rounded-3xl border border-line bg-card p-4">
        <h2 className="text-sm font-semibold text-ink">Golfer Status & Overview</h2>
        {(gpsVerified || tourProStatus) ? (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {gpsVerified ? (
              <span className="inline-flex min-h-[28px] items-center rounded-full border border-turn bg-turn/15 px-2 text-[10px] font-semibold uppercase tracking-wider text-turn">
                Turn GPS Verified
              </span>
            ) : null}
            {tourProStatus ? (
              <span className="inline-flex min-h-[28px] items-center rounded-full border border-gold bg-gold/15 px-2 text-[10px] font-semibold uppercase tracking-wider text-gold">
                Tour Pro
              </span>
            ) : null}
          </div>
        ) : null}
        <div className="mt-3 grid grid-cols-2 gap-3 tabular-nums">
          <div className="rounded-2xl border border-line bg-canvas p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">Index</p>
            <p className="mt-1 text-lg font-semibold text-ink">{indexText || EM}</p>
          </div>
          <div className="rounded-2xl border border-line bg-canvas p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">Rounds Played</p>
            <p className="mt-1 text-lg font-semibold text-ink">{roundsPlayed == null ? EM : roundsPlayed}</p>
          </div>
        </div>
      </section>

      <section className="space-y-3 rounded-3xl border border-line bg-card p-4">
        <h2 className="text-sm font-semibold text-ink">USGA GHIN & Handicap Index</h2>
        {officialGhin ? (
          <span className="inline-flex min-h-[28px] items-center rounded-full border border-gold bg-gold/15 px-2 text-[10px] font-semibold uppercase tracking-wider text-gold">Official GHIN Verified</span>
        ) : turnGps ? (
          <span className="inline-flex min-h-[28px] items-center rounded-full border border-turn bg-turn/15 px-2 text-[10px] font-semibold uppercase tracking-wider text-turn">Turn GPS Index</span>
        ) : (
          <span className="inline-flex min-h-[28px] items-center rounded-full border border-line bg-canvas px-2 text-[10px] font-semibold uppercase tracking-wider text-muted">Manual / Estimated</span>
        )}
        <p className="text-sm tabular-nums text-ink">Index {officialGhin ? (safeProfile?.ghin_index ?? indexText) : turnGps ? (turnIndex ?? indexText) : indexText}</p>
        <p className="text-[11px] text-muted">{verificationLabel}</p>
        <label className="block text-xs text-muted">
          GHIN number
          <input
            inputMode="numeric"
            maxLength={8}
            value={ghinNumber}
            onChange={(event) => setGhinNumber(event.target.value.replace(/\D/g, '').slice(0, 8))}
            className="mt-1 w-full min-h-[44px] rounded-2xl border border-line bg-canvas px-3 text-sm tabular-nums text-ink outline-none focus:border-turn"
          />
        </label>
        <label className="flex min-h-[44px] items-start gap-2 text-sm text-ink">
          <input type="checkbox" className="mt-1" checked={ghinConsent} onChange={(event) => setGhinConsent(event.target.checked)} />
          <span>I authorize The Turn to look up my USGA Handicap Index and post approved scores to GHIN</span>
        </label>
        <button type="button" disabled={syncing} onClick={syncGhin} className="min-h-[44px] w-full rounded-full bg-turn text-sm font-semibold text-[var(--on-accent)] active:scale-[0.98] disabled:opacity-60">
          {syncing ? 'Syncing...' : 'Verify & Sync GHIN'}
        </button>
        <p className="text-xs tabular-nums text-muted">Last synced {syncedLabel}</p>
        <button type="button" disabled={syncing} onClick={syncGhin} className="min-h-[44px] w-full rounded-full border border-line text-sm font-semibold active:scale-[0.98]">Refresh Index</button>
        {!officialGhin && !turnGps ? (
          <label className="block text-xs text-muted">
            Manual handicap
            <input
              inputMode="decimal"
              value={currentHandicap}
              onChange={(event) => setCurrentHandicap(event.target.value)}
              placeholder="Not set"
              className="mt-1 w-full min-h-[44px] rounded-2xl border border-line bg-canvas px-3 text-sm tabular-nums text-ink outline-none focus:border-turn"
            />
          </label>
        ) : null}
        {ghinNotice ? <p className="text-sm text-muted">{ghinNotice}</p> : null}
      </section>

      <div className="rounded-3xl border border-line bg-card p-4">
        <h1 className="text-lg font-bold">Settings</h1>
        <p className="mt-1 text-sm text-muted">{email}</p>
        <p className="mt-1 text-xs uppercase tracking-wider text-muted">{activeLanguage}</p>
      </div>

      <section className="space-y-3 rounded-3xl border border-line bg-card p-4">
        <h2 className="text-sm font-semibold text-turn">Golfer Profile & Handicap</h2>
        <label className="block text-xs text-muted">
          Display Name
          <input
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            autoComplete="nickname"
            className="mt-1 w-full min-h-[44px] rounded-2xl border border-line bg-canvas px-3 text-sm text-ink outline-none focus:border-turn"
          />
        </label>
        <label className="block text-xs text-muted">
          Current Handicap Index
          <input
            inputMode="decimal"
            value={currentHandicap}
            onChange={(event) => setCurrentHandicap(event.target.value)}
            placeholder="Not set"
            className="mt-1 w-full min-h-[44px] rounded-2xl border border-line bg-canvas px-3 text-sm tabular-nums text-ink outline-none focus:border-turn"
          />
        </label>
        <label className="block text-xs text-muted">
          Target Handicap Goal
          <input
            inputMode="decimal"
            value={targetHandicap}
            onChange={(event) => setTargetHandicap(event.target.value)}
            placeholder="Not set"
            className="mt-1 w-full min-h-[44px] rounded-2xl border border-line bg-canvas px-3 text-sm tabular-nums text-ink outline-none focus:border-turn"
          />
        </label>
        <div>
          <p className="text-xs text-muted">Gender</p>
          <div className="mt-1 flex flex-wrap gap-2">
            {GENDERS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setGender(item.id)}
                className={`min-h-[44px] rounded-full border px-3 text-xs font-semibold ${gender === item.id ? 'border-turn bg-turn text-[var(--on-accent)]' : 'border-line bg-canvas text-ink'}`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="text-xs text-muted">Foursome Division</p>
          <div className="mt-1 flex flex-wrap gap-2">
            {divisions.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setDivision(item.id)}
                className={`min-h-[44px] rounded-full border px-3 text-xs font-semibold ${division === item.id ? 'border-turn bg-turn text-[var(--on-accent)]' : 'border-line bg-canvas text-ink'}`}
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
          className="min-h-[44px] w-full rounded-full bg-turn text-sm font-semibold text-[var(--on-accent)] disabled:opacity-60"
        >
          {saving ? 'Saving...' : 'Save Profile'}
        </button>
        {notice ? <p className="text-sm text-turn">{notice}</p> : null}
      </section>

      <section className="space-y-3 rounded-3xl border border-line bg-card p-4">
        <h2 className="text-sm font-semibold text-turn">Home Course</h2>
        <p className="text-sm text-ink">{homeLabel}</p>
        <p className="text-xs text-muted">{[home?.city, home?.state].filter(Boolean).join(', ')}</p>
        <button
          type="button"
          onClick={() => onOpenCourses?.()}
          className="min-h-[44px] w-full rounded-full border border-turn text-sm font-semibold text-turn"
        >
          Change on Courses
        </button>
      </section>

      <section className="space-y-3 rounded-3xl border border-line bg-card p-4">
        <h2 className="text-sm font-semibold text-turn">App Preferences</h2>
        <div>
          <p className="text-xs text-muted">Units</p>
          <div className="mt-1 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => chooseUnit('yds')}
              className={`min-h-[44px] rounded-full border px-3 text-sm font-semibold tabular-nums ${unit === 'yds' ? 'border-turn bg-turn text-[var(--on-accent)]' : 'border-line bg-canvas text-ink'}`}
            >
              Yards
            </button>
            <button
              type="button"
              onClick={() => chooseUnit('m')}
              className={`min-h-[44px] rounded-full border px-3 text-sm font-semibold tabular-nums ${unit === 'm' ? 'border-turn bg-turn text-[var(--on-accent)]' : 'border-line bg-canvas text-ink'}`}
            >
              Meters
            </button>
          </div>
        </div>
        <button
          type="button"
          onClick={toggleDaylight}
          aria-pressed={daylightOn}
          className={`inline-flex min-h-[44px] items-center gap-2 rounded-full border px-3 text-sm font-semibold ${daylightOn ? 'border-turn bg-turn text-[var(--on-accent)]' : 'border-line bg-canvas text-ink'}`}
        >
          {daylightOn ? <Sun size={16} /> : <Moon size={16} />}
          Daylight Mode
        </button>
        <SettingsCardBoundary label="Language">
          <LanguageSelector />
        </SettingsCardBoundary>
      </section>

      <section className="space-y-3 rounded-3xl border border-line bg-card p-4">
        <h2 className="text-sm font-semibold text-turn">Account & Data</h2>
        <SettingsCardBoundary label="Student pass">
          <button
            type="button"
            onClick={() => onOpenStudentPass?.()}
            aria-pressed={proAccess}
            className="min-h-[44px] w-full rounded-full border border-line bg-canvas px-4 text-sm font-semibold text-ink"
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
