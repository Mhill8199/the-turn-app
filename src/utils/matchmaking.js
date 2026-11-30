import { haversineMeters } from './globalCourseCatalog';

const MILES = 1609.344;
const NEAR_MILES = 40;
const COURSE_MILES = 2;

export const DIVISION_KEY = 'the-turn-foursome-division';

export const FOURS_DIVISIONS = [
  { id: 'coed', label: 'Coed' },
  { id: 'male', label: 'Male Only' },
  { id: 'female', label: 'Female Only' },
];

export function normalizeDivision(value) {
  const text = String(value || '').trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (text === 'male' || text === 'male only' || text === 'men' || text === 'm') return 'male';
  if (text === 'female' || text === 'female only' || text === 'women' || text === 'w' || text === 'f') return 'female';
  if (text === 'coed' || text === 'co ed' || text === 'any' || text === 'all') return 'coed';
  return '';
}

export function divisionLabel(value) {
  const id = normalizeDivision(value);
  if (id === 'male') return 'Male Only';
  if (id === 'female') return 'Female Only';
  return 'Coed';
}

/** Coed includes unmarked lobbies. Gender-only pools do not. */
export function divisionMatches(lobbyDivision, selected) {
  const choice = normalizeDivision(selected) || 'coed';
  const lobby = normalizeDivision(lobbyDivision);
  if (choice === 'male') return lobby === 'male';
  if (choice === 'female') return lobby === 'female';
  return lobby === 'coed' || lobby === '';
}

export function readMatchHandicap(profile) {
  const keys = ['current_handicap', 'handicap_index', 'handicapIndex', 'ghin_index', 'player_index'];
  for (const key of keys) {
    const number = Number(profile?.[key]);
    if (Number.isFinite(number)) return number;
  }
  return null;
}

export function handicapTolerance(userHandicap) {
  const value = Number(userHandicap);
  if (!Number.isFinite(value)) return null;
  return Math.max(1.5, Math.abs(value) * 0.15);
}

export function handicapBounds(userHandicap) {
  const value = Number(userHandicap);
  const tolerance = handicapTolerance(value);
  if (tolerance == null) return null;
  return {
    min: Math.round((value - tolerance) * 10) / 10,
    max: Math.round((value + tolerance) * 10) / 10,
    tolerance,
  };
}

export function formatIndex(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  return number.toFixed(1);
}

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function candidateHandicap(row) {
  const direct = finiteNumber(row?.handicap ?? row?.host_handicap ?? row?.handicap_index ?? row?.current_handicap);
  if (direct != null) return direct;
  const members = Array.isArray(row?.members) ? row.members : [];
  const scores = members
    .map((member) => finiteNumber(member?.handicap ?? member?.handicap_index ?? member?.current_handicap))
    .filter((value) => value != null);
  if (!scores.length) return null;
  return scores.reduce((sum, value) => sum + value, 0) / scores.length;
}

function milesBetween(origin, row) {
  if (!origin) return null;
  const lat = finiteNumber(row?.lat);
  const lon = finiteNumber(row?.lon);
  if (lat == null || lon == null) return null;
  const meters = haversineMeters(origin.lat, origin.lon, lat, lon);
  return meters == null ? null : meters / MILES;
}

function atCourse(row, course, origin) {
  if (!course) {
    if (!origin) return true;
    const miles = milesBetween(origin, row);
    return miles != null && miles <= NEAR_MILES;
  }
  const wanted = String(course.name || '').trim().toLowerCase();
  const named = String(row?.courseName || row?.course_name || '').trim().toLowerCase();
  if (wanted && named && (named === wanted || named.includes(wanted) || wanted.includes(named))) return true;
  if (course.lat != null && course.lon != null) {
    const miles = milesBetween({ lat: Number(course.lat), lon: Number(course.lon) }, row);
    return miles != null && miles <= COURSE_MILES;
  }
  return false;
}

export function filterFoursomes(rows, {
  userHandicap = null,
  matchHandicap = true,
  division = 'coed',
  course = null,
  origin = null,
} = {}) {
  const bounds = matchHandicap ? handicapBounds(userHandicap) : null;
  const indexed = (Array.isArray(rows) ? rows : []).filter((row) => {
    if (!row) return false;
    if (!divisionMatches(row.division, division)) return false;
    if (!atCourse(row, course, origin)) return false;
    if (!bounds) return true;
    const handicap = candidateHandicap(row);
    return handicap != null && handicap >= bounds.min && handicap <= bounds.max;
  });
  const user = Number(userHandicap);
  if (bounds && Number.isFinite(user)) {
    indexed.sort((left, right) => {
      const delta = Math.abs(candidateHandicap(left) - user) - Math.abs(candidateHandicap(right) - user);
      if (delta !== 0) return delta;
      return String(left.courseName || left.course_name || '').localeCompare(String(right.courseName || right.course_name || ''));
    });
  }
  return indexed;
}
