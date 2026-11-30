import { useEffect, useRef, useState } from 'react';
import { Loader2, LocateFixed, X } from 'lucide-react';
import CourseSearchField, { MultiCoursePill, courseCityState, isMultiCourseFacility } from './CourseSearchField';
import CourseAddressLine from './CourseAddressLine';
import { fetchCoursesNear } from '../utils/globalCourseCatalog';
import { attachCourseAddresses, formatCourseAddress, hydrateGolfCourse } from '../utils/courseGeometryService';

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

const FALLBACK_TEES = [
  { id: 'tips', name: 'Tips', color: 'black', mult: 1.06 },
  { id: 'blue', name: 'Blue', color: 'blue', mult: 1 },
  { id: 'white', name: 'White', color: 'white', mult: 0.93 },
  { id: 'forward', name: 'Forward', color: 'green', mult: 0.84 },
];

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

function readRating(tee) {
  const men = tee?.men && typeof tee.men === 'object' ? tee.men : null;
  return finiteNumber(
    tee?.rating
    ?? tee?.courseRating
    ?? tee?.course_rating
    ?? men?.rating
    ?? men?.courseRating
  );
}

function readSlope(tee) {
  const men = tee?.men && typeof tee.men === 'object' ? tee.men : null;
  const slope = finiteNumber(
    tee?.slope
    ?? tee?.slopeRating
    ?? tee?.slope_rating
    ?? men?.slope
    ?? men?.slopeRating
  );
  return slope != null ? Math.round(slope) : null;
}

function presentOfficial(tees) {
  return (Array.isArray(tees) ? tees : [])
    .filter((tee) => tee && tee.id && Array.isArray(tee.holes) && tee.holes.length)
    .map((tee) => {
      const color = badgeKey(tee);
      const yards = finiteNumber(tee.totalYards ?? tee.total_yards ?? tee.yardage) ?? sumYards(tee.holes);
      return {
        id: String(tee.id),
        name: tee.name || tee.label || String(tee.id),
        color,
        yards: yards != null ? Math.round(yards) : null,
        rating: readRating(tee),
        slope: readSlope(tee),
      };
    });
}

function presentFallback(holes) {
  const base = sumYards(holes);
  return FALLBACK_TEES.map((tee) => ({
    id: tee.id,
    name: tee.name,
    color: tee.color,
    yards: base != null ? Math.round(base * tee.mult) : null,
    rating: null,
    slope: null,
  }));
}

function preferredTeeId(tees) {
  const blue = tees.find((tee) => tee.id === 'blue' || /blue/i.test(tee.name));
  return (blue || tees[0])?.id || '';
}

function formatRating(value) {
  if (value == null) return EM;
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function courseKey(course, index) {
  return `${course?.publicId || 'pub'}-${course?.id || 'id'}-${index}`;
}

export default function RoundSetupModal({ open, initialCourse = null, onClose, onTeeOff }) {
  const [course, setCourse] = useState(null);
  const [nearby, setNearby] = useState([]);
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
    setNearbyStatus('Finding courses near you');
    if (!navigator.geolocation) {
      setNearbyStatus('Search by course name to choose a club.');
      return undefined;
    }
    let cancelled = false;
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = position.coords.latitude;
        const lon = position.coords.longitude;
        fetchCoursesNear(lat, lon)
          .then((rows) => attachCourseAddresses(Array.isArray(rows) ? rows : []))
          .then((rows) => {
            if (cancelled) return;
            const list = Array.isArray(rows) ? rows.filter((row) => row?.name).slice(0, 12) : [];
            setNearby([...list]);
            setNearbyStatus(list.length ? '' : 'No nearby courses yet. Search by name.');
          })
          .catch(() => {
            if (cancelled) return;
            setNearby([]);
            setNearbyStatus('Nearby courses are unavailable. Search by name.');
          });
      },
      () => {
        if (cancelled) return;
        setNearbyStatus('Location is off. Search by course name.');
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 120000 }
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
        const official = presentOfficial(geo?.tees);
        const next = official.length ? official : presentFallback(geo?.holes || course?.holes);
        setTees(next);
        setTeeId(preferredTeeId(next));
        setPlace(geo || null);
        setTeeStatus(official.length ? '' : 'This course has no published tee card yet. Pick a tee box to start.');
      })
      .catch((error) => {
        if (error?.name === 'AbortError' || controller.signal.aborted) return;
        const next = presentFallback(course?.holes);
        setTees(next);
        setTeeId(preferredTeeId(next));
        setTeeStatus('Tee card could not be loaded. Pick a tee box to start.');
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
          <div className="flex items-center gap-2 text-xs text-muted">
            <LocateFixed size={14} className="text-turn" />
            Nearby
          </div>
          {nearbyStatus ? <p className="text-sm text-muted">{nearbyStatus}</p> : null}
          <div className="space-y-2">
            {nearby.map((row, index) => {
              const selected = course && (course.id === row.id || (course.publicId && course.publicId === row.publicId) || course.name === row.name);
              const where = courseCityState(row);
              const mailing = formatCourseAddress(row);
              return (
                <div
                  key={courseKey(row, index)}
                  className={`rounded-2xl border px-3 py-2 ${selected ? 'border-turn bg-turn/10' : 'border-line bg-card'}`}
                >
                  <button
                    type="button"
                    onClick={() => setCourse(row)}
                    className="min-h-[44px] w-full text-left active:scale-[0.98]"
                  >
                    <span className="block truncate text-sm font-semibold">{row.name}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-muted">
                      {where && where !== mailing ? <span>{where}</span> : null}
                      {isMultiCourseFacility(row) ? <MultiCoursePill /> : null}
                    </span>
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
          <div className="space-y-2">
            {tees.map((tee) => {
              const selected = tee.id === teeId;
              const swatch = COLOR_HEX[tee.color] || '#10B981';
              return (
                <button
                  key={tee.id}
                  type="button"
                  onClick={() => setTeeId(tee.id)}
                  className={`flex min-h-[52px] w-full items-center justify-between gap-3 rounded-2xl border px-3 py-2 text-left active:scale-[0.98] ${selected ? 'border-turn bg-turn/10' : 'border-line bg-card'}`}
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
