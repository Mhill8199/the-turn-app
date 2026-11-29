export const HOME_COURSE_KEY = 'turn_home_course';

function finite(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function normalizeHomeCourse(course) {
  if (!course || typeof course !== 'object') return null;
  const name = String(course.name || course.home_course_name || '').trim();
  if (!name) return null;
  const lat = finite(course.lat ?? course.home_course_lat);
  const lon = finite(course.lon ?? course.home_course_lon);
  return {
    publicId: String(course.publicId || course.home_course_id || course.id || '').trim(),
    name,
    city: String(course.city || course.home_course_city || '').trim(),
    state: String(course.state || course.home_course_state || '').trim(),
    lat,
    lon,
  };
}

export function readHomeCourse() {
  if (typeof localStorage === 'undefined') return null;
  try {
    return normalizeHomeCourse(JSON.parse(localStorage.getItem(HOME_COURSE_KEY) || 'null'));
  } catch {
    return null;
  }
}

export function writeHomeCourse(course) {
  if (typeof localStorage === 'undefined') return null;
  const record = normalizeHomeCourse(course);
  try {
    if (!record) localStorage.removeItem(HOME_COURSE_KEY);
    else localStorage.setItem(HOME_COURSE_KEY, JSON.stringify(record));
  } catch {
    // The in-memory profile still holds the club for this session.
  }
  return record;
}

export function homeCourseFromProfile(profile) {
  return normalizeHomeCourse({
    publicId: profile?.home_course_id,
    name: profile?.home_course_name,
    city: profile?.home_course_city,
    state: profile?.home_course_state,
    lat: profile?.home_course_lat,
    lon: profile?.home_course_lon,
  });
}
