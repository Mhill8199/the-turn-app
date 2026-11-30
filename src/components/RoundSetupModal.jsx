import { useEffect, useRef, useState } from 'react';
import { Loader2, LocateFixed, X } from 'lucide-react';
import CourseSearchField, { MultiCoursePill, courseCityState, isMultiCourseFacility } from './CourseSearchField';
import CourseAddressLine from './CourseAddressLine';
import { fetchCoursesNear, haversineMeters, loadOfflineCatalog, sortByDistance } from '../utils/globalCourseCatalog';
import { readHomeCourse } from '../utils/homeCourse';
import { readUpcomingRound } from '../utils/upcomingRound';
import { useUnits, YARDS_TO_METERS } from '../utils/distanceUnits';
import { attachCourseAddresses, formatCourseAddress, hydrateGolfCourse, normalizeCourseTees, preferredTeeId } from '../utils/courseGeometryService';

const EM = '\u2014';

const COLOR_HEX = {
  black: '#171717',
  blue: '#2563EB',
  white: '#F8FAFC',
  gold: 'var(--accent-gold)',
  yellow: '#FACC15',
  red: '#EF4444',
  green: '#10B981',
  silver: '#CBD5E1',
  orange: '#F97316',
  copper: '#B87333',
};

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function sumYards(holes) {
  if (!Array.isArray(holes)) return null;
  let sum = 0;
  let any = false;
  for (const hole of holes) {
    const yards = finiteNumber(hole?.yardage ?? hole?.yards);
    if (yards != null && yards > 0) {
      sum += yards;
      any = true;
    }
  }
  return any ? Math.round(sum) : null;
}

function badgeKey(tee) {
  const raw = `${tee?.color || ''} ${tee?.name || ''} ${tee?.id || ''}`.toLowerCase();
  return Object.keys(COLOR_HEX).find((name) => raw.includes(name)) || '';
}

function presentTees(tees, holes) {
  return normalizeCourseTees(tees, holes).map((tee) => ({
    ...tee,
    color: badgeKey(tee) || tee.color || '',
    yards: finiteNumber(tee.yardage ?? tee.totalYards) ?? sumYards(tee.holes),
  }));
}

function formatRating(value) {
  if (value == null) return EM;
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function courseKey(course, index) {
  return `${course?.publicId || 'pub'}-${course?.id || 'id'}-${course?.name || 'course'}-${index}`;
}

function upcomingCourse() {
  const round = readUpcomingRound();
  if (!round?.courseName) return null;
  return {
    id: round.courseId || '',
    publicId: round.courseId || '',
    course_id: round.courseId || '',
    name: round.courseName,
    city: round.city || '',
    state: round.state || '',
    lat: finiteNumber(round.lat),
    lon: finiteNumber(round.lng ?? round.lon),
  };
}

function savedCourseRows() {
  const rows = [];
  const home = readHomeCourse();
  if (home?.name) rows.push({ ...home, id: home.publicId || home.id || `home-${home.name}` });
  const upcoming = upcomingCourse();
  if (upcoming?.name) rows.push(upcoming);
  return rows.filter((row) => row?.name);
}

function distanceLabel(course, origin, unit) {
  if (!origin) return '';
  const meters = haversineMeters(origin.lat, origin.lon, course?.lat, course?.lon);
  if (meters == null) return '';
  if (unit === 'm') return `${(meters / 1000).toFixed(1)} km`;
  return `${(meters / (1760 * YARDS_TO_METERS)).toFixed(1)} mi`;
}

export default function RoundSetupModal({ open, initialCourse = null, onClose, onTeeOff }) {
  const { distanceUnit, formatDistance } = useUnits();
  const [course, setCourse] = useState(null);
  const [nearby, setNearby] = useState([]);
  const [nearbyMode, setNearbyMode] = useState('saved');
  const [origin, setOrigin] = useState(null);
  const [nearbyStatus, setNearbyStatus] = useState('');
  const [tees, setTees] = useState([]);
  const [teeId, setTeeId] = useState('');
  const [teeStatus, setTeeStatus] = useState('');
  const [place, setPlace] = useState(null);
  const initialCourseRef = useRef(initialCourse);
  initialCourseRef.current = initialCourse;

  useEffect(() => {
    if (!open) return undefined;
    const seeded = initialCourseRef.current;
    setCourse(seeded?.name ? seeded : null);
    setTees([]);
    setTeeId('');
    setPlace(null);
    setOrigin(null);
    const modeRef = { current: 'saved' };
    const showSaved = (extra = []) => {
      if (modeRef.current === 'gps') return;
      const merged = [];
      const seen = new Set();
      for (const row of [...savedCourseRows(), ...extra]) {
        if (!row?.name) continue;
        const key = `${row.publicId || ''}|${row.id || ''}|${row.name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(row);
      }
      setNearby(merged.slice(0, 12));
      setNearbyMode('saved');
    };
    showSaved();
    setNearbyStatus('Finding courses near you');
    let cancelled = false;
    loadOfflineCatalog()
      .then((cached) => {
        if (!cancelled) showSaved(Array.isArray(cached) ? cached : []);
      })
      .catch(() => {});
    if (!navigator.geolocation) {
      setNearbyStatus('Search by course name to choose a club.');
      return () => { cancelled = true; };
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = position.coords.latitude;
        const lon = position.coords.longitude;
        const here = { lat, lon };
        fetchCoursesNear(lat, lon)
          .then((rows) => attachCourseAddresses(Array.isArray(rows) ? rows : []))
          .then((rows) => {
            if (cancelled) return;
            const list = sortByDistance(Array.isArray(rows) ? rows.filter((row) => row?.name) : [], lat, lon).slice(0, 12);
            setOrigin(here);
            if (!list.length) {
              setNearbyStatus('No nearby courses yet. Search by name.');
              return;
            }
            modeRef.current = 'gps';
            setNearby(list);
            setNearbyMode('gps');
            setNearbyStatus('');
          })
          .catch(() => {
            if (cancelled) return;
            setNearbyStatus('Nearby courses are unavailable. Search by name.');
          });
      },
      () => {
        if (cancelled) return;
        setNearbyStatus('Location is off. Search by course name.');
      },
      { enableHighAccuracy: false, timeout: 4000, maximumAge: 120000 }
    );
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open || !course?.name) return undefined;
    const controller = new AbortController();
    setTeeStatus('Loading tees');
    setTees([]);
    setTeeId('');
    hydrateGolfCourse(course, { signal: controller.signal })
      .then((geo) => {
        if (controller.signal.aborted) return;
        const next = presentTees(geo?.tees, geo?.holes || course?.holes);
        setTees(next);
        setTeeId(preferredTeeId(next));
        setPlace(geo || null);
        setTeeStatus(next.length ? '' : 'This course has no published tee card yet. Pick a tee box to start.');
      })
      .catch((error) => {
        if (error?.name === 'AbortError' || controller.signal.aborted) return;
        const next = presentTees([], course?.holes);
        setTees(next);
        setTeeId(preferredTeeId(next));
        setTeeStatus(next.length ? '' : 'Tee card could not be loaded. Pick a tee box to start.');
      });
    return () => controller.abort();
  }, [open, course]);

  if (!open) return null;

  const chosen = tees.find((tee) => tee.id === teeId) || null;
  const city = course?.city || place?.city || '';
  const state = course?.state || place?.state || '';
  const selectedCourse = {
    ...course,
    ...place,
    city,
    state,
    street: place?.street || course?.street || course?.streetAddress || '',
    streetAddress: place?.streetAddress || course?.streetAddress || place?.street || course?.street || '',
    postalCode: place?.postalCode || course?.postalCode || course?.zip || '',
    fullAddress: place?.fullAddress || course?.fullAddress || '',
  };
  const cityState = courseCityState(selectedCourse);

  const teeOff = () => {
    if (!course?.name || !chosen) return;
    const lat = finiteNumber(place?.lat) ?? finiteNumber(course.lat);
    const lon = finiteNumber(place?.lon) ?? finiteNumber(course.lon ?? course.lng);
    onTeeOff?.({
      ...course,
      publicId: place?.publicId || course.publicId || course.golf_intel_id || '',
      golf_intel_id: place?.golf_intel_id || course.golf_intel_id || place?.publicId || course.publicId || '',
      city: city || course.city || '',
      state: state || course.state || '',
      street: selectedCourse.street || '',
      streetAddress: selectedCourse.streetAddress || '',
      postalCode: selectedCourse.postalCode || '',
      fullAddress: selectedCourse.fullAddress || formatCourseAddress(selectedCourse),
      lat: lat ?? course.lat,
      lon: lon ?? course.lon,
      teeId: chosen.id,
      selectedTeeId: chosen.id,
      teeBox: chosen.name,
      yardage: chosen.yards,
      courseRating: chosen.rating,
      slope: chosen.slope,
      par: chosen.par,
      selectedTee: {
        name: chosen.name,
        color: chosen.color,
        yardage: chosen.yards,
        rating: chosen.rating,
        slope: chosen.slope,
        par: chosen.par,
        holes: chosen.holes || [],
      },
    });
  };

  return (
    <div className="fixed inset-0 z-[80] overflow-y-auto bg-canvas text-ink">
      <div className="mx-auto flex min-h-full w-full max-w-md flex-col px-4 pb-8 pt-4">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-turn">Start Round</p>
            <h2 className="text-xl font-bold tracking-tight">Choose Course & Tees</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-line"
            aria-label="Close round setup"
          >
            <X size={18} />
          </button>
        </div>

        <section className="space-y-3">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">Course</h3>
          <CourseSearchField
            selected={course}
            onSelect={setCourse}
            onPlay={setCourse}
            placeholder="Select a Golf Course..."
          />
          <div className="flex items-center gap-2 text-xs font-semibold text-muted">
            <LocateFixed size={14} className="text-turn" />
            {nearbyMode === 'gps' ? 'Nearby Courses (GPS)' : 'Home, upcoming, and saved'}
          </div>
          {nearbyStatus ? <p className="text-sm text-muted">{nearbyStatus}</p> : null}
          <div className="space-y-2">
            {nearby.map((row, index) => {
              const selected = course && (course.id === row.id || (course.publicId && course.publicId === row.publicId) || course.name === row.name);
              const where = courseCityState(row);
              const mailing = formatCourseAddress(row);
              const miles = distanceLabel(row, origin, distanceUnit);
              return (
                <div
                  key={courseKey(row, index)}
                  className={`rounded-2xl border px-3 py-2 ${selected ? 'border-turn bg-turn/10' : 'border-line bg-card'}`}
                >
                  <button
                    type="button"
                    onClick={() => setCourse(row)}
                    className="flex min-h-[48px] w-full items-center justify-between gap-3 text-left active:scale-[0.98]"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">{row.name}</span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-muted">
                        {where && where !== mailing ? <span>{where}</span> : null}
                        {isMultiCourseFacility(row) ? <MultiCoursePill /> : null}
                      </span>
                    </span>
                    {miles ? <span className="shrink-0 text-xs font-semibold tabular-nums text-muted">{miles}</span> : null}
                  </button>
                  <CourseAddressLine course={row} className="mt-1" />
                </div>
              );
            })}
          </div>
          {course?.name ? (
            <div className="text-sm text-muted">
              <span className="font-semibold text-ink">{course.name}</span>
              <CourseAddressLine course={selectedCourse} className="mt-1" />
              <span className="mt-0.5 flex flex-wrap items-center gap-1 text-xs">
                {cityState && cityState !== formatCourseAddress(selectedCourse) ? <span>{cityState}</span> : null}
                {isMultiCourseFacility(course) ? <MultiCoursePill /> : null}
              </span>
            </div>
          ) : null}
        </section>

        <section className="mt-6 space-y-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">Tee Box</h3>
          {teeStatus === 'Loading tees' ? (
            <p className="flex min-h-[44px] items-center gap-2 text-sm text-muted">
              <Loader2 size={14} className="animate-spin text-turn" /> Loading tees
            </p>
          ) : null}
          {teeStatus && teeStatus !== 'Loading tees' ? <p className="text-sm text-muted">{teeStatus}</p> : null}
          {chosen ? (
            <div className="grid grid-cols-3 gap-2 rounded-2xl border border-line bg-card px-3 py-2 text-center">
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-muted">Yardage</div>
                <div className="tabular-nums text-sm font-semibold">{chosen.yards == null ? EM : formatDistance(chosen.yards)}</div>
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-muted">Rating / Slope</div>
                <div className="tabular-nums text-sm font-semibold">{formatRating(chosen.rating)} / {chosen.slope == null ? EM : chosen.slope}</div>
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-muted">Par</div>
                <div className="tabular-nums text-sm font-semibold">{chosen.par == null ? EM : chosen.par}</div>
              </div>
            </div>
          ) : null}
          <div className="space-y-2">
            {tees.map((tee) => {
              const selected = tee.id === teeId;
              const swatch = COLOR_HEX[tee.color] || '#10B981';
              return (
                <button
                  key={tee.id}
                  type="button"
                  onClick={() => setTeeId(tee.id)}
                  className={`flex min-h-[44px] w-full items-center justify-between gap-3 rounded-2xl border px-3 py-2 text-left active:scale-[0.98] ${selected ? 'border-[#B45309] bg-[#F59E0B] text-[#B45309]' : 'border-line bg-card'}`}
                >
                  <span className="min-w-0">
                    <span className="flex items-center gap-2 text-sm font-semibold">
                      <span
                        className="inline-block h-3.5 w-3.5 shrink-0 rounded-full border border-white/40"
                        style={{ backgroundColor: swatch }}
                        aria-hidden="true"
                      />
                      <span className="truncate">{tee.name}</span>
                    </span>
                    <span className="mt-0.5 block text-[11px] uppercase tracking-wider text-muted">Rating / Slope</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-sm font-semibold tabular-nums">{tee.yards == null ? EM : tee.yards.toLocaleString('en-US')}</span>
                    <span className="block text-[11px] text-muted">yds</span>
                    <span className="mt-0.5 block text-xs tabular-nums text-muted">
                      {formatRating(tee.rating)} / {tee.slope == null ? EM : tee.slope}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        <button
          type="button"
          onClick={teeOff}
          disabled={!course?.name || !chosen}
          className="mt-6 min-h-[52px] w-full rounded-3xl bg-turn text-base font-extrabold text-[var(--on-accent)] active:scale-[0.98] disabled:opacity-40"
        >
          Tee Off
        </button>
      </div>
    </div>
  );
}
