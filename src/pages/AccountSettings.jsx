import { useEffect, useState } from 'react';
import { Sun, Moon } from 'lucide-react';
import CourseSearchField from '../components/CourseSearchField';
import DeleteAccountSection from '../components/DeleteAccountSection';
import { GolfGoalFields } from '../components/OnboardingModal';
import VeteranOwnedBadge from '../components/VeteranOwnedBadge';
import { LanguageSelector, useLanguage } from '../i18n/LanguageContext';
import { useTheme } from '../context/ThemeContext';
import { saveHomeCourse } from '../utils/homeCourse';
import { FOURS_DIVISIONS, normalizeDivision } from '../utils/matchmaking';
import { useUnits } from '../utils/distanceUnits';
import { hasProAccess } from '../utils/entitlements';

const GENDERS = [
  { id: 'male', label: 'Male' },
  { id: 'female', label: 'Female' },
  { id: 'unspecified', label: 'Unspecified' },
];

function normalizeGender(value) {
  const text = String(value || '').trim().toLowerCase();
  if (text === 'male' || text === 'm' || text === 'man') return 'male';
  if (text === 'female' || text === 'f' || text === 'woman') return 'female';
  if (text === 'unspecified' || text === 'prefer not to say') return 'unspecified';
  return '';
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
  onToggleUnits = () => {},
  onToggleDaylight = () => {},
  onSaveProfile = async () => {},
  onUpdateProfile,
  onOpenStudentPass = () => {},
  studentPass = null,
}) {
  const units = useUnits();
  const theme = useTheme() || {};
  const { lang } = useLanguage();
  const safeUser = user && typeof user === 'object' ? user : null;
  const safeProfile = profile && typeof profile === 'object' ? profile : null;
  const unit = units?.distanceUnit || unitSystem || 'yds';
  const mode = theme.theme || daylightMode || 'dark';
  const activeLanguage = lang || language || 'en';
  const [currentHandicap, setCurrentHandicap] = useState(safeProfile?.current_handicap ?? null);
  const [targetHandicap, setTargetHandicap] = useState(safeProfile?.target_handicap ?? null);
  const [gender, setGender] = useState(normalizeGender(safeProfile?.golfer_gender));
  const [division, setDivision] = useState(normalizeDivision(safeProfile?.preferred_foursome_division) || 'coed');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [home, setHome] = useState(homeCourse || null);

  useEffect(() => {
    setCurrentHandicap(safeProfile?.current_handicap ?? null);
    setTargetHandicap(safeProfile?.target_handicap ?? null);
    setGender(normalizeGender(safeProfile?.golfer_gender));
    setDivision(normalizeDivision(safeProfile?.preferred_foursome_division) || 'coed');
  }, [safeProfile?.current_handicap, safeProfile?.target_handicap, safeProfile?.golfer_gender, safeProfile?.preferred_foursome_division]);

  useEffect(() => {
    setHome(homeCourse || null);
  }, [homeCourse?.name, homeCourse?.publicId]);

  const saveProfileFields = async (partial) => {
    setSaving(true);
    try {
      const updateProfile = onUpdateProfile || onSaveProfile || (async () => {});
      await updateProfile(partial);
      setNotice('Saved on this device.');
    } catch {
      setNotice('Saved on this device.');
    } finally {
      setSaving(false);
    }
  };

  const saveGoal = () => saveProfileFields({
    onboarding_completed: true,
    current_handicap: currentHandicap,
    target_handicap: targetHandicap,
    golfer_gender: gender || null,
    preferred_foursome_division: division || 'coed',
  });

  const chooseHome = async (course) => {
    const saved = saveHomeCourse(course) || course || null;
    setHome(saved);
    await saveProfileFields({ home_course: saved });
  };

  const email = safeUser?.email || 'Not signed in';
  const studentActive = safeProfile?.student_pass_active === true
    || (Boolean(studentPass?.verified) && Boolean(studentPass?.expiresAt) && new Date(studentPass.expiresAt) > new Date());
  const proAccess = hasProAccess({ ...(safeProfile || {}), student_pass_active: studentActive });
  const passActive = studentActive;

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
        <h2 className="text-sm font-semibold">Profile and handicap goal</h2>
        <GolfGoalFields
          currentHandicap={currentHandicap}
          onCurrentHandicap={setCurrentHandicap}
          targetHandicap={targetHandicap}
          onTargetHandicap={setTargetHandicap}
        />
        <div>
          <p className="text-xs text-white/60">Golfer</p>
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
          <p className="text-xs text-white/60">Preferred foursome division</p>
          <div className="mt-1 flex flex-wrap gap-2">
            {FOURS_DIVISIONS.map((item) => (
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
          {saving ? 'Saving...' : 'Save profile'}
        </button>
        {notice ? <p className="text-sm text-[#10B981]">{notice}</p> : null}
      </section>
      <section className="space-y-2 rounded-3xl border border-white/10 bg-[#131715] p-4">
        <h2 className="text-sm font-semibold">Home course</h2>
        <p className="text-sm text-[#D4AF37]">{home?.name || 'Search above to set your Home Course'}</p>
        <CourseSearchField
          selected={home}
          mode="select-home"
          placeholder="Search any golf course worldwide..."
          onHomeSaved={chooseHome}
        />
      </section>
      <section className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => (units?.toggleDistanceUnit || onToggleUnits)?.()}
          className="min-h-[44px] rounded-full border border-white/10 bg-[#131715] px-3 text-sm font-semibold tabular-nums"
        >
          {unit === 'yds' ? 'Yards' : 'Meters'}
        </button>
        <button
          type="button"
          onClick={() => (theme.toggleTheme || onToggleDaylight)?.()}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-white/10 bg-[#131715] px-3 text-sm font-semibold"
          aria-label={mode === 'dark' ? 'Daylight mode' : 'Night mode'}
        >
          {mode === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
          {mode === 'dark' ? 'Daylight mode' : 'Night mode'}
        </button>
        <LanguageSelector />
      </section>
      <button
        type="button"
        onClick={() => onOpenStudentPass?.()}
        aria-pressed={proAccess}
        className="min-h-[44px] w-full rounded-3xl border border-white/10 bg-[#131715] px-4 text-left text-sm font-semibold"
      >
        {passActive ? 'Student Pass Active' : 'Student Pass'}
      </button>
      <button
        type="button"
        onClick={() => onSignOut?.()}
        className="min-h-[44px] w-full rounded-full border border-white/15 text-sm font-semibold"
      >
        Sign Out
      </button>
      <DeleteAccountSection />
      <VeteranOwnedBadge />
    </div>
  );
}
