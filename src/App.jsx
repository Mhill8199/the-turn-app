import PostRoundAnalyticsAndTrophies from './components/PostRoundAnalyticsAndTrophies';
import JuniorStudentPassModal from './components/JuniorStudentPassModal';
import OnCourseHoleHUD from './components/OnCourseHoleHUD';
import VeteranOwnedBadge from './components/VeteranOwnedBadge';
import { Sun, Moon, MapPin, Users, Crown, LogOut, Watch, Glasses, X, ShieldCheck, Check, Loader2, KeyRound, Copy, Sliders, UserRound, Briefcase } from 'lucide-react';
import { useTheme } from './context/ThemeContext';
import { useAuth } from './context/AuthContext';
import { useUnits } from './utils/distanceUnits';
import { LanguageSelector, useLanguage } from './i18n/LanguageContext';
import { supabase } from './lib/supabase';
import CourseLayout, { readRoundSession, writeRoundSession } from './pages/CourseLayout';
import HomeHub from './pages/HomeHub';
import ClubsHub from './pages/ClubsHub';
import CoursesHub from './pages/CoursesHub';
import RoundStart from './components/RoundStart';
import { readHomeCourse, writeHomeCourse } from './utils/homeCourse';
import { hasProAccess } from './utils/entitlements';
import { courseGeometryTarget } from './utils/courseGeometryService';
import { DEFAULT_CUSTOM_BAG } from './pages/StockBag';
import { BAG_EVENT, settleRoundBag } from './utils/clubBag';
import { readGamerBall } from './utils/gamerBall';
import FoursomeHub from './pages/FoursomeHub';
import AccountSettings from './pages/AccountSettings';
import AuthModal from './components/AuthModal';
import OnboardingModal from './components/OnboardingModal';
import BetaGateAndFeedback from './components/BetaGateAndFeedback';
import DeleteAccountSection from './components/DeleteAccountSection';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

function SmartGlassesHud({ clubs }) {
  const [targetYards, setTargetYards] = useState(165);
  const best = [...clubs].sort(
    (a, b) => Math.abs((a.carry_yards || 150) - targetYards) - Math.abs((b.carry_yards || 150) - targetYards)
  )[0] || clubs[0];

  return (
    <div className="min-h-screen bg-black text-emerald-400 p-6 flex flex-col justify-between font-mono">
      <div className="flex items-center justify-between border-b border-emerald-900 pb-3">
        <span className="text-sm font-bold tracking-widest uppercase">THE TURN • GLASSES HUD</span>
        <a href="/" className="text-xs px-3 py-1 rounded-lg border border-emerald-700 text-emerald-300">
          Exit HUD
        </a>
      </div>

      <div className="my-auto space-y-6 text-center py-6">
        <div className="text-xs uppercase tracking-widest text-emerald-500">Target Distance</div>
        <div className="flex items-center justify-center gap-4">
          <button
            type="button"
            onClick={() => setTargetYards((y) => Math.max(40, y - 5))}
            className="w-14 h-14 rounded-2xl border-2 border-emerald-600 text-2xl font-bold"
          >
            -5
          </button>
          <div className="text-6xl font-extrabold text-ink tabular-nums">{targetYards}y</div>
          <button
            type="button"
            onClick={() => setTargetYards((y) => Math.min(320, y + 5))}
            className="w-14 h-14 rounded-2xl border-2 border-emerald-600 text-2xl font-bold"
          >
            +5
          </button>
        </div>

        <div className="p-5 rounded-3xl border-2 border-emerald-500 bg-emerald-950/30 space-y-2">
          <div className="text-xs uppercase tracking-widest text-amber-400">Recommended Club</div>
          <div className="text-4xl font-black text-ink">{best?.club_type}</div>
          <div className="text-sm text-emerald-300 tabular-nums">
            Stock {best?.carry_yards}y Carry • {best?.total_yards}y Total • {best?.shot_shape || 'Straight'}
          </div>
        </div>
      </div>

      <div className="text-center text-xs text-emerald-600">
        High-Contrast Lens View • Solis Noir LLC
      </div>
    </div>
  );
}

function tabFromLocation() {
  const path = (window.location.pathname || '/').replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(window.location.search);
  const socialView = params.get('view') === 'feed' ? 'feed' : 'tees';
  if (path === '/play') return { tab: 'play', socialView };
  if (path === '/courses') return { tab: 'courses', socialView };
  if (path === '/social' || path === '/foursome') return { tab: 'social', socialView };
  if (path === '/clubs' || path === '/prep' || path === '/fit') return { tab: 'clubs', socialView };
  if (path === '/account' || path === '/settings') return { tab: path === '/settings' ? 'settings' : 'account', socialView };
  return { tab: 'player', socialView };
}

class AccountSettingsBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error(error?.message || 'Settings could not open');
  }

  render() {
    if (this.state.failed) {
      return (
        <AccountSettings
          user={this.props.user ?? null}
          profile={this.props.profile ?? null}
          homeCourse={this.props.homeCourse ?? null}
          unitSystem={this.props.unitSystem || 'yds'}
          daylightMode={this.props.daylightMode || 'dark'}
          language={this.props.language || 'en'}
          onSignOut={this.props.onSignOut}
          onBack={this.props.onBack}
          onOpenCourses={this.props.onOpenCourses}
          onToggleUnits={this.props.onToggleUnits}
          onToggleDaylight={this.props.onToggleDaylight}
          onUpdateProfile={this.props.onUpdateProfile}
          onSaveProfile={this.props.onSaveProfile}
          onOpenStudentPass={this.props.onOpenStudentPass}
          studentPass={this.props.studentPass ?? null}
        />
      );
    }
    return this.props.children;
  }
}

function readSavedCourseName() {
  try {
    const parsed = JSON.parse(localStorage.getItem('the-turn-selected-course') || 'null');
    return parsed?.name || '';
  } catch {
    return '';
  }
}

export default function App() {
  const { theme, toggleTheme } = useTheme();
  const { user, profile, loading: authLoading, signOut, refreshProfile, saveProfile } = useAuth();
  const { distanceUnit, toggleDistanceUnit, tabularNumsClass } = useUnits();
  const { t, lang } = useLanguage();
  const [courseHole, setCourseHole] = useState(null);
  const [activeTab, setActiveTab] = useState('player');
  const [socialView, setSocialView] = useState('tees');
  const [isRoundActive, setIsRoundActive] = useState(false);
  const [roundCourse, setRoundCourse] = useState(null);
  const [roundLive, setRoundLive] = useState(false);
  const [savedCourseName, setSavedCourseName] = useState(readSavedCourseName);
  const [socialLaunch, setSocialLaunch] = useState(null);
  const [paywallFeature, setPaywallFeature] = useState(null);
  const [selectedPlan, setSelectedPlan] = useState('solo');
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');
  const [upgradeBanner, setUpgradeBanner] = useState('');
  const [pendingCrewCode, setPendingCrewCode] = useState(() => new URLSearchParams(window.location.search).get('crew') || '');
  const [accountOpen, setAccountOpen] = useState(false);
  const [betaAccess, setBetaAccess] = useState('unknown');
  const [wearableOpen, setWearableOpen] = useState(false);
  const [tokenCopied, setTokenCopied] = useState(false);
  const [tokenStatus, setTokenStatus] = useState('');
  const [onboardingOpen, setOnboardingOpen] = useState(false);

  const [roundSummary, setRoundSummary] = useState(null);
  const [clubs, setClubs] = useState(() => {
    try {
      const saved = localStorage.getItem('the-turn-bag');
      return saved ? JSON.parse(saved) : DEFAULT_CUSTOM_BAG;
    } catch {
      return DEFAULT_CUSTOM_BAG;
    }
  });
  const [scorecardOpen, setScorecardOpen] = useState(false);
  const [studentPassOpen, setStudentPassOpen] = useState(false);
  const [studentPass, setStudentPass] = useState(() => {
    try {
      const saved = localStorage.getItem('the-turn-student-pass');
      if (!saved) return null;
      const parsed = JSON.parse(saved);
      const stillActive = Boolean(parsed?.verified) && Boolean(parsed?.expiresAt) && new Date(parsed.expiresAt) > new Date();
      return stillActive ? parsed : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    if (studentPass == null) {
      localStorage.removeItem('the-turn-student-pass');
    } else {
      localStorage.setItem('the-turn-student-pass', JSON.stringify(studentPass));
    }
  }, [studentPass]);

  useEffect(() => {
    const onPop = (event) => {
      const next = tabFromLocation();
      if (next.tab === 'play' && event.state?.round) {
        setActiveTab('play');
        setIsRoundActive(true);
        return;
      }
      setIsRoundActive(false);
      setActiveTab(next.tab === 'play' ? 'player' : next.tab);
      setSocialView(next.socialView);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useLayoutEffect(() => {
    const path = (window.location.pathname || '/').replace(/\/+$/, '') || '/';
    if (path === '/privacy-policy' || path === '/hud') return;
    if (path === '/play' || path === '/cart-hud') {
      window.history.replaceState({}, '', '/');
    }
  }, []);

  useEffect(() => {
    const onBag = (event) => {
      if (Array.isArray(event.detail)) setClubs(event.detail);
    };
    window.addEventListener(BAG_EVENT, onBag);
    return () => window.removeEventListener(BAG_EVENT, onBag);
  }, []);

  useEffect(() => {
    if (activeTab !== 'player') return;
    setRoundLive(Boolean(readRoundSession()?.active));
    setSavedCourseName(readSavedCourseName());
  }, [activeTab, isRoundActive]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('upgrade') === 'success') {
      setUpgradeBanner('Welcome to Tour Pro! Your membership is active.');
      refreshProfile?.();
      window.history.replaceState({}, '', window.location.pathname);
    } else if (params.get('upgrade') === 'cancelled') {
      setUpgradeBanner('Checkout cancelled — your Clubhouse free access remains active.');
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [refreshProfile]);

  const previousUserIdRef = useRef(user?.id ?? null);
  useEffect(() => {
    const previous = previousUserIdRef.current;
    const next = user?.id ?? null;
    if (previous && !next) {
      try {
        localStorage.removeItem(`the-turn-beta-unlocked:${previous}`);
      } catch {
        /* storage can be blocked */
      }
    }
    previousUserIdRef.current = next;
  }, [user?.id]);

  useEffect(() => {
    if (!pendingCrewCode) return;
    if (!user?.id) {
      setUpgradeBanner(`Sign in or create a free account to claim your Tour Pro seat (${pendingCrewCode}).`);
      return;
    }

    supabase
      .rpc('claim_crew_seat', { p_invite_code: pendingCrewCode })
      .then(({ data, error }) => {
        if (error) {
          setUpgradeBanner(error.message);
        } else if (data?.ok) {
          setUpgradeBanner(data.message || 'Foursome Crew Pass seat claimed! Tour Pro unlocked.');
          refreshProfile?.();
        } else {
          setUpgradeBanner(data?.error || 'Could not claim Crew Pass seat.');
        }
        setPendingCrewCode('');
        window.history.replaceState({}, '', window.location.pathname);
      });
  }, [pendingCrewCode, user?.id, refreshProfile]);

  const handleCopyWearableToken = async () => {
    setTokenStatus('');
    if (!user) {
      setWearableOpen(false);
      return;
    }

    const { data, error } = await supabase.auth.getSession();
    const token = data?.session?.access_token;

    if (error || !token) {
      setTokenStatus('Could not read active session token — try signing out and back in.');
      return;
    }

    try {
      await navigator.clipboard.writeText(`Bearer ${token}`);
      setTokenCopied(true);
      setTokenStatus('Copied Bearer token for Apple Shortcuts / wearable headers.');
      setTimeout(() => setTokenCopied(false), 2500);
    } catch {
      setTokenStatus('Clipboard blocked — grant clipboard permission and try again.');
    }
  };

const handleStartCheckout = async () => {
    setCheckoutError('');

    if (!user) {
      setPaywallFeature(null);
      return;
    }

    setCheckoutLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke('create-checkout', {
        body: {
          plan: selectedPlan,
          userId: user.id,
          email: user.email,
          returnUrl: window.location.origin,
        },
      });

      if (error) throw new Error(error.message || 'Unable to start Stripe Checkout');
      if (data?.url) {
        window.location.href = data.url;
      } else {
        throw new Error('No checkout URL returned from server');
      }
    } catch (err) {
      setCheckoutError(err.message);
    } finally {
      setCheckoutLoading(false);
    }
  };

  if (window.location.pathname === '/privacy-policy') {
    return (
      <div className="min-h-screen max-w-xl mx-auto px-5 py-10 space-y-5">
        <div className="flex items-center justify-between border-b pb-4" style={{ borderColor: 'var(--border-subtle)' }}>
          <div>
            <h1 className="text-xl font-bold">The Turn — Privacy Policy</h1>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Operated by Solis Noir LLC • Effective November 2026</p>
          </div>
          <a href="/" className="text-xs font-semibold px-3 py-2 rounded-xl border" style={{ borderColor: 'var(--border-subtle)' }}>
            Back to App
          </a>
        </div>
        <div className="space-y-3 text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
          <p><strong style={{ color: 'var(--text-primary)' }}>1. Operator:</strong> Solis Noir LLC operates The Turn.</p>
          <p><strong style={{ color: 'var(--text-primary)' }}>2. On-device photos:</strong> Photos in the try-on vault are encrypted with AES-256 (AES-GCM) on this device and are not uploaded.</p>
          <p><strong style={{ color: 'var(--text-primary)' }}>3. Supabase storage:</strong> Supabase stores your account email, profile, bag, scores, and beta feedback when you submit it. Optional GPS is used only to fetch local course weather, dew point, wind, and elevation. Records use Row-Level Security.</p>
          <p><strong style={{ color: 'var(--text-primary)' }}>4. Wearables & SMS:</strong> Optional Apple Watch, Garmin, and Meta smart glasses integrations read stock yardages and active hole notes on demand. Foursome SMS links start from your device.</p>
          <p><strong style={{ color: 'var(--text-primary)' }}>5. Deletion rights:</strong> Wipe Local Vault & Cache clears this device. Delete My Account & All Data calls delete_own_account, then wipes local data and signs you out. You can also contact Solis Noir LLC to request deletion.</p>
        </div>
      </div>
    );
  }

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-canvas text-ink">
        <p className="text-2xl font-bold tracking-tight">THE TURN</p>
      </div>
    );
  }

  if (!user) {
    return <AuthModal required onClose={() => {}} />;
  }

  if (window.location.pathname === '/cart-hud' && isRoundActive) {
    return <OnCourseHoleHUD />;
  }

  if (window.location.pathname === '/hud') {
    return <SmartGlassesHud clubs={clubs} />;
  }

  const goTo = (tab, view) => {
    if (tab === 'play') {
      setIsRoundActive(false);
      setActiveTab('play');
      window.history.pushState({}, '', '/play');
      return;
    }
    const params = new URLSearchParams(window.location.search);
    if (tab === 'social') params.set('view', view === 'feed' ? 'feed' : 'tees');
    else params.delete('view');
    const paths = {
      player: '/',
      clubs: '/clubs',
      courses: '/courses',
      social: '/social',
      account: '/account',
      settings: '/account',
    };
    const path = paths[tab] || '/';
    const search = params.toString();
    const nextUrl = `${path}${search ? `?${search}` : ''}`;
    if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
      window.history.pushState({}, '', nextUrl);
    }
    setIsRoundActive(false);
    setActiveTab(tab);
    if (tab === 'social') setSocialView(view === 'feed' ? 'feed' : 'tees');
    if (tab === 'player') {
      setRoundLive(Boolean(readRoundSession()?.active));
      setSavedCourseName(readSavedCourseName());
    }
  };

  const courseHasPoint = (course) => Number.isFinite(Number(course?.lat)) && Number.isFinite(Number(course?.lon));

  const beginRound = (course, partners) => {
    const name = String(course?.name || '').trim();
    const target = courseGeometryTarget(course);
    if (!name && !target.id && !target.publicId) {
      goTo('play');
      return;
    }
    const teeId = course?.teeId || course?.selectedTeeId || '';
    const saved = {
      ...course,
      ...target,
      id: target.id || `course-${name}`,
      name: name || 'Saved course',
      publicId: target.publicId,
      golf_intel_id: target.golf_intel_id,
      course_id: target.course_id || target.id,
      lat: target.lat ?? course?.lat,
      lon: target.lon ?? course?.lon,
      coordinates: target.coordinates,
      ...(teeId ? { teeId, selectedTeeId: teeId } : {}),
      golfBall: course?.golfBall || readGamerBall(),
    };
    try {
      localStorage.setItem('the-turn-selected-course', JSON.stringify(saved));
    } catch {
      // The launch payload still opens this course.
    }
    setRoundCourse(saved);
    setSocialLaunch({
      token: `${saved.id}-${Date.now()}`,
      courseId: saved.id,
      publicId: saved.publicId,
      golf_intel_id: saved.golf_intel_id,
      courseName: saved.name,
      lat: saved.lat,
      lon: saved.lon,
      coordinates: saved.coordinates,
      partners: Array.isArray(partners) ? partners : [],
      holes: Array.isArray(course?.holes) ? course.holes : [],
      ...(teeId ? { teeId } : {}),
    });
    setActiveTab('play');
    if (!courseHasPoint(saved) && course?.launchLive !== true) {
      setIsRoundActive(false);
      window.history.pushState({}, '', '/play');
      return;
    }
    const existing = readRoundSession();
    const sameRound = Boolean(existing?.active && existing.courseId === saved.id);
    if (!sameRound || teeId) {
      writeRoundSession({
        active: true,
        holeIdx: sameRound && Number.isFinite(Number(existing?.holeIdx)) ? existing.holeIdx : 0,
        courseId: saved.id,
        ...(teeId ? { teeId } : {}),
      });
    }
    setIsRoundActive(true);
    window.history.pushState({ round: true }, '', '/play');
  };

  const leaveRound = ({ end = false } = {}) => {
    if (end) writeRoundSession(null);
    setIsRoundActive(false);
    setActiveTab('player');
    setRoundLive(Boolean(readRoundSession()?.active));
    setSavedCourseName(readSavedCourseName());
    window.history.pushState({}, '', '/');
  };

  const chooseHome = async (course) => {
    const record = writeHomeCourse({
      publicId: course?.publicId || course?.id || '',
      name: course?.name,
      city: course?.city || '',
      state: course?.state || '',
      lat: course?.lat,
      lon: course?.lon,
    });
    if (record) await saveProfile?.({ home_course: record, display_name: profile?.display_name });
  };

  const isPro = hasProAccess(profile);
  const leadClub = clubs[1] || clubs[0];

  return (
    <div className="min-h-screen max-w-md mx-auto flex flex-col bg-canvas pb-[env(safe-area-inset-bottom)] text-ink">
      {!isRoundActive && activeTab !== 'play' ? (
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-line bg-canvas/90 px-4 py-2 backdrop-blur-xl">
          <span className="text-sm font-bold tracking-tight text-ink">THE TURN</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={toggleDistanceUnit}
              className={`inline-flex min-h-[44px] items-center justify-center rounded-full border border-line bg-card px-3 text-[11px] font-semibold text-ink active:scale-[0.98] ${tabularNumsClass}`}
              aria-label={distanceUnit === 'yds' ? 'Distance unit yards. Switch to meters' : 'Distance unit meters. Switch to yards'}
            >
              {distanceUnit === 'yds' ? 'Yds' : 'Meters'}
            </button>
            <LanguageSelector />
            <button
              type="button"
              onClick={toggleTheme}
              aria-pressed={theme === 'light'}
              aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
              className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full border border-line bg-card text-ink active:scale-[0.98]"
            >
              {theme === 'light' ? <Sun size={18} /> : <Moon size={18} />}
            </button>
          </div>
        </header>
      ) : null}

      <main className={`flex-1 ${isRoundActive || activeTab === 'play' ? 'px-0 pt-0' : 'px-4 pt-4'}`}>
        {upgradeBanner && (
          <div className="mb-3 p-3 rounded-xl border text-xs font-semibold flex items-center justify-between" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--accent-emerald)', color: 'var(--accent-emerald)' }}>
            <span>{upgradeBanner}</span>
            <button type="button" onClick={() => setUpgradeBanner('')} className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center" aria-label="Dismiss"><X size={14} /></button>
          </div>
        )}

        {isRoundActive && roundCourse ? (
          <CourseLayout
            mode="play"
            clubs={clubs}
            isPro={isPro}
            onOpenPaywall={(feat) => { setCheckoutError(''); setPaywallFeature(feat); }}
            onOpenWearable={() => { setTokenStatus(''); setWearableOpen(true); }}
            onActiveHole={setCourseHole}
            onOpenSocial={() => goTo('social', 'tees')}
            onExitHome={() => leaveRound()}
            onRoundFinished={(summary) => {
              if (summary && typeof summary === 'object') {
                setRoundSummary(summary);
                const next = settleRoundBag(clubs, summary, { userId: user?.id });
                if (Array.isArray(next)) setClubs(next);
              }
              leaveRound({ end: true });
            }}
            onOpenCourses={() => goTo('courses')}
            launchRequest={socialLaunch}
            onLaunchConsumed={() => setSocialLaunch(null)}
          />
        ) : null}
        {!isRoundActive && activeTab === 'player' && (
          <HomeHub
            roundInProgress={roundLive}
            courseName={savedCourseName}
            homeCourse={readHomeCourse()}
            onPlayRound={() => {
              const session = readRoundSession();
              let course = null;
              try {
                course = JSON.parse(localStorage.getItem('the-turn-selected-course') || 'null');
              } catch {
                course = null;
              }
              beginRound(course?.name || course?.id ? course : { id: session?.courseId, name: savedCourseName || 'Saved course' });
            }}
            onOpenAccount={() => goTo('account')}
            onPlayCourse={(course) => beginRound(course)}
            onStartRound={(course) => {
              if (!course?.name) {
                goTo('play');
                return;
              }
              beginRound(course);
            }}
            onOpenPaywall={(feat) => { setCheckoutError(''); setPaywallFeature(feat); }}
          />
        )}
        {!isRoundActive && activeTab === 'play' && (
          <RoundStart onConfirm={(course) => beginRound(course)} />
        )}
        {!isRoundActive && activeTab === 'courses' && (
          <CoursesHub
            onPlay={(course) => beginRound(course)}
            onSetHome={(course) => { chooseHome(course); }}
          />
        )}
        {!isRoundActive && activeTab === 'social' && (
          <FoursomeHub
            onLaunchRound={(lobby) => {
              beginRound({
                id: lobby?.courseId || `lobby-${lobby?.lobbyId || lobby?.token || 'round'}`,
                course_id: lobby?.courseId || '',
                publicId: lobby?.publicId || lobby?.golf_intel_id || '',
                golf_intel_id: lobby?.publicId || lobby?.golf_intel_id || '',
                name: lobby?.courseName || 'Foursome',
                lat: lobby?.lat,
                lon: lobby?.lon,
                coordinates: lobby?.coordinates,
                city: lobby?.city || '',
                state: lobby?.state || '',
              }, lobby?.partners);
              setIsRoundActive(true);
              setActiveTab('play');
            }}
          />
        )}
        {!isRoundActive && activeTab === 'clubs' && (
          <ClubsHub
            clubs={clubs}
            setClubs={setClubs}
            isPro={isPro}
            onOpenPaywall={(feat) => { setCheckoutError(''); setPaywallFeature(feat); }}
          />
        )}
        {!isRoundActive && (activeTab === 'account' || activeTab === 'settings') ? (
          <AccountSettingsBoundary
            onBack={() => goTo('player')}
            onOpenCourses={() => goTo('courses')}
            user={user || null}
            profile={profile || null}
            homeCourse={readHomeCourse() || null}
            unitSystem={distanceUnit || 'yds'}
            daylightMode={theme || 'dark'}
            language={lang || 'en'}
            onSignOut={() => { signOut?.(); }}
            onToggleUnits={toggleDistanceUnit}
            onToggleDaylight={toggleTheme}
            onUpdateProfile={saveProfile || (async () => {})}
            onSaveProfile={saveProfile || (async () => {})}
            onOpenStudentPass={() => setStudentPassOpen(true)}
            studentPass={studentPass}
          >
            <AccountSettings
              user={user || null}
              profile={profile || null}
              homeCourse={readHomeCourse() || null}
              unitSystem={distanceUnit || 'yds'}
              daylightMode={theme || 'dark'}
              language={lang || 'en'}
              onSignOut={() => { signOut?.(); }}
              onBack={() => goTo('player')}
              onOpenCourses={() => goTo('courses')}
              onToggleUnits={toggleDistanceUnit}
              onToggleDaylight={toggleTheme}
              onUpdateProfile={saveProfile || (async () => {})}
              onSaveProfile={saveProfile || (async () => {})}
              onOpenStudentPass={() => setStudentPassOpen(true)}
              studentPass={studentPass}
            />
          </AccountSettingsBoundary>
        ) : null}

        <div className={`text-center pt-1 flex flex-col items-center gap-2 ${isRoundActive ? 'hidden' : 'pb-28'}`}>
          <div className="flex items-center justify-center gap-4">
            <a href="/hud" className="text-[11px] inline-flex items-center gap-1 opacity-70 hover:opacity-100">
              <Glasses size={12} /> Glasses /HUD
            </a>
            <a href="/privacy-policy" className="text-[11px] inline-flex items-center gap-1 opacity-70 hover:opacity-100">
              <ShieldCheck size={12} /> Solis Noir LLC • {t('privacy')}
            </a>
          </div>
          {activeTab !== 'player' && !isRoundActive && <VeteranOwnedBadge />}
        </div>
      </main>

      {onboardingOpen && (
        <OnboardingModal
          clubs={clubs}
          setClubs={setClubs}
          onComplete={() => { setOnboardingOpen(false); goTo('player'); }}
          onClose={() => { localStorage.setItem('the-turn-onboarded', 'true'); setOnboardingOpen(false); }}
        />
      )}

      {accountOpen && user && (
        <div className="fixed inset-0 z-[70] bg-black/70 flex items-end sm:items-center justify-center p-4" onClick={() => setAccountOpen(false)}>
          <div
            className="w-full max-w-md rounded-3xl p-5 border space-y-4"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-base">Account</h2>
              <button type="button" onClick={() => setAccountOpen(false)} className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center" aria-label="Close account">
                <X size={18} />
              </button>
            </div>
            <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              Signed in as {user.email}
            </p>
            {betaAccess === 'full' && (
              <div className="rounded-2xl border p-3 space-y-1" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}>
                <h3 className="text-sm font-bold">Beta Cohort Full — Join Waitlist</h3>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  Founding beta spots are assigned from your account. This profile is on the waitlist, and the rest of The Turn stays open.
                </p>
              </div>
            )}
            <button
              type="button"
              onClick={() => setAccountOpen(false)}
              className="w-full min-h-[44px] rounded-2xl border text-sm font-semibold"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              Close
            </button>
          </div>
        </div>
      )}

      {scorecardOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4 overflow-y-auto">
          <div
            className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-3xl p-4 border space-y-3"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between border-b pb-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
              <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-400">
                Post-Round Scorecard
              </span>
              <button type="button" onClick={() => setScorecardOpen(false)} className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center p-1" aria-label="Close scorecard">
                <X size={18} />
              </button>
            </div>
            <PostRoundAnalyticsAndTrophies
              strokesGainedTotal={Number.isFinite(Number(roundSummary?.stats?.strokesGained)) ? String(roundSummary.stats.strokesGained) : null}
              girPercent={Number.isFinite(Number(roundSummary?.stats?.gir)) ? Number(roundSummary.stats.gir) : null}
              firPercent={Number.isFinite(Number(roundSummary?.stats?.fir)) ? Number(roundSummary.stats.fir) : null}
              completedRound={roundSummary?.completedRound || null}
              topClubs={[]}
              onOpenPaywall={(feat) => { setCheckoutError(''); setPaywallFeature(feat); }}
            />
          </div>
        </div>
      )}
      {studentPassOpen && (
        <JuniorStudentPassModal
          onClose={() => setStudentPassOpen(false)}
          onUnlockStudentPro={(passData) => {
            setStudentPass({ verified: true, ...passData });
            setUpgradeBanner(
              `Junior/Student Tour Pro ($49.99/yr) unlocked! Share voucher ${passData.adultVoucherCode} for $10 off an Adult pass.`
            );
          }}
        />
      )}
      {wearableOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl p-5 border space-y-4" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--accent-emerald)' }}>
                Wearable Caddie Preview
              </span>
              <button type="button" onClick={() => setWearableOpen(false)} className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center" aria-label="Close wearable preview"><X size={18} /></button>
            </div>

            <div className="p-4 rounded-2xl border space-y-1.5" style={{ backgroundColor: 'var(--bg-canvas)', borderColor: '#2B352F', color: '#F3F4F1' }}>
              <div className="flex items-center justify-between text-[11px] text-emerald-400 font-mono">
                <span className="flex items-center gap-1"><Watch size={13} /> APPLE WATCH • LIVE ACTIVITY</span>
                <span>HOLE 4</span>
              </div>
              <div className="text-base font-bold tabular-nums">{leadClub?.club_type} • {leadClub?.carry_yards}y Stock</div>
              <div className="text-xs text-zinc-400">Leaves 148y approach • Favor left-center fairway</div>
            </div>

            <div className="p-4 rounded-2xl border space-y-1.5" style={{ backgroundColor: 'var(--bg-canvas)', borderColor: '#2B352F', color: '#F3F4F1' }}>
              <div className="flex items-center justify-between text-[11px] text-emerald-400 font-mono">
                <span className="flex items-center gap-1"><Glasses size={13} /> META RAY-BAN • VOICE & HUD</span>
                <a href="/hud" className="underline">OPEN /HUD</a>
              </div>
              <div className="text-xs italic text-zinc-300">&ldquo;Hey Meta, ask The Turn what club I&apos;m hitting.&rdquo;</div>
              <div className="text-xs text-emerald-400">
                &ldquo;Pull {leadClub?.club_type}. Current wind and dew point keep your rollout short of the right bunker.&rdquo;
              </div>
            </div>

            <div className="p-3.5 rounded-xl border space-y-2" style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}>
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs">
                  <div className="font-semibold flex items-center gap-1.5">
                    <KeyRound size={13} style={{ color: 'var(--accent-emerald)' }} /> Personal Bag Auth Header
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                    {user ? `Signed in as ${user.email}` : 'Sign in to copy your personal Bearer token'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCopyWearableToken}
                  className="px-3 py-2 rounded-xl text-xs font-semibold text-ink flex items-center gap-1.5 shrink-0"
                  style={{ backgroundColor: 'var(--accent-emerald)' }}
                >
                  {tokenCopied ? <><Check size={13} /> Copied</> : <><Copy size={13} /> Copy Wearable Token</>}
                </button>
              </div>
              {tokenStatus && (
                <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                  {tokenStatus}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {paywallFeature && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center p-4">
          <div className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-3xl p-5 border space-y-4 daylight-border" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--accent-gold-pro)' }}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-semibold text-xs uppercase tracking-wider" style={{ color: 'var(--accent-gold-pro)' }}>
                <Crown size={16} /> Tour Pro Membership
              </div>
              <button type="button" onClick={() => setPaywallFeature(null)} className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center p-1 opacity-75 hover:opacity-100" aria-label="Close membership">
                <X size={18} />
              </button>
            </div>

            <div>
              <h3 className="text-lg font-bold">{paywallFeature}</h3>
              <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
                Full-bag atmospheric shot simulations, live dew-point & wind physics, custom course/hole builder, Hard Mode trip packing, and Apple Watch / Meta Glasses sync.
              </p>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => setSelectedPlan('solo')}
                className="w-full text-left p-3.5 rounded-xl border transition flex items-center justify-between"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: selectedPlan === 'solo' ? 'var(--accent-emerald)' : 'var(--border-subtle)',
                  borderWidth: selectedPlan === 'solo' ? '2px' : '1px',
                }}
              >
                <div>
                  <div className="font-bold text-sm flex items-center gap-2">
                    Tour Pro Annual
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-700/20 text-emerald-500">
                      14-Day Free Trial
                    </span>
                  </div>
                  <div className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                    1 golfer • Unlimited bag, courses & wearables
                  </div>
                </div>
                <div className="text-right shrink-0 ml-2">
                  <div className="font-mono font-bold text-base tabular-nums">$119.99</div>
                  <div className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>per year</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setSelectedPlan('foursome')}
                className="w-full text-left p-3.5 rounded-xl border transition flex items-center justify-between"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: selectedPlan === 'foursome' ? 'var(--accent-gold-pro)' : 'var(--border-subtle)',
                  borderWidth: selectedPlan === 'foursome' ? '2px' : '1px',
                }}
              >
                <div>
                  <div className="font-bold text-sm flex items-center gap-2">
                    Foursome Crew Pass
                    <span
                      className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full"
                      style={{ backgroundColor: 'var(--accent-gold-pro)', color: '#111412' }}
                    >
                      4 Seats • Save $180
                    </span>
                  </div>
                  <div className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                    4 Tour Pro accounts (~$75/player) + crew hub
                  </div>
                </div>
                <div className="text-right shrink-0 ml-2">
                  <div className="font-mono font-bold text-base tabular-nums" style={{ color: 'var(--accent-gold-pro)' }}>$299.99</div>
                  <div className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>per year</div>
                </div>
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setPaywallFeature(null);
                setStudentPassOpen(true);
              }}
              className="w-full min-h-[44px] text-left px-3.5 rounded-xl border text-sm font-semibold"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              Junior / Student ($49.99)
            </button>

            {checkoutError && (
              <p className="text-[11px] text-amber-500">
                Stripe sandbox notice ({checkoutError}) — enabled local Pro preview so you can keep testing.
              </p>
            )}

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                disabled={checkoutLoading}
                onClick={handleStartCheckout}
                className="flex-1 py-3 rounded-xl font-semibold text-sm text-ink flex items-center justify-center gap-1.5"
                style={{ backgroundColor: 'var(--accent-emerald)' }}
              >
                {checkoutLoading ? (
                  <><Loader2 size={16} className="animate-spin" /> Redirecting to Stripe...</>
                ) : (
                  <>
                    <Check size={16} />
                    {selectedPlan === 'solo'
                      ? 'Checkout Tour Pro ($119.99/yr)'
                      : 'Checkout Foursome ($299.99/yr)'}
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setPaywallFeature(null)}
                className="min-h-[44px] px-4 py-3 rounded-xl border text-sm"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Close
              </button>
            </div>

            <DeleteAccountSection />
          </div>
        </div>
      )}

      <BetaGateAndFeedback
        activeTab={activeTab}
        holeNumber={isRoundActive ? courseHole : null}
        onBetaAccess={setBetaAccess}
      />

      {!isRoundActive ? (
        <nav className="fixed bottom-4 inset-x-4 z-40 pb-[env(safe-area-inset-bottom)]">
          <div className="mx-auto flex w-full max-w-md items-stretch gap-0.5 rounded-full border border-line bg-card/95 px-1.5 py-1 shadow-lg backdrop-blur-xl">
            {[
              { id: 'player', label: 'Player', icon: UserRound },
              { id: 'clubs', label: 'Clubs', icon: Briefcase },
              { id: 'courses', label: 'Courses', icon: MapPin },
              { id: 'social', label: 'Foursome', icon: Users },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => goTo(tab.id, tab.id === 'social' ? 'tees' : undefined)}
                  className={`flex min-h-[44px] min-w-0 flex-1 flex-col items-center justify-center rounded-full px-1 text-[9px] font-semibold leading-tight active:scale-[0.98] ${
                    active ? 'text-turn' : 'text-muted'
                  }`}
                >
                  <Icon size={16} />
                  <span className="max-w-full truncate">{tab.label}</span>
                  {active ? <span className="mt-0.5 h-0.5 w-4 rounded-full bg-turn" /> : null}
                </button>
              );
            })}
          </div>
        </nav>
      ) : null}
    </div>
  );
}
