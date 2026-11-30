import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

export const HOME_COURSE_KEY = 'turn_home_course';
export const HOME_COURSE_EVENT = 'turn:home-course-updated';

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
    street: String(course.street || course.streetAddress || '').trim(),
    streetAddress: String(course.streetAddress || course.street || '').trim(),
    postalCode: String(course.postalCode || course.postal || course.zip || '').trim(),
    fullAddress: String(course.fullAddress || '').trim(),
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
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(HOME_COURSE_EVENT, { detail: record }));
  }
  return record;
}

export function coursePublicId(course) {
  return String(course?.publicId || course?.id || '').trim();
}

export function isSavedHome(course, home) {
  const saved = String(home?.publicId || '').trim();
  const id = coursePublicId(course);
  return Boolean(saved) && Boolean(id) && saved === id;
}

async function pushHomeCourse(record) {
  if (!record?.name) return;
  try {
    const { data } = await supabase.auth.getSession();
    const userId = data?.session?.user?.id;
    if (!userId) return;
    const core = {
      id: userId,
      home_course_id: record.publicId || null,
      home_course_name: record.name,
      home_course_city: record.city || null,
      home_course_state: record.state || null,
    };
    const full = {
      ...core,
      home_course_lat: record.lat,
      home_course_lon: record.lon,
    };
    const first = await supabase.from('profiles').upsert(full, { onConflict: 'id' });
    if (!first.error) return;
    await supabase.from('profiles').upsert(core, { onConflict: 'id' });
  } catch {
    // The local course stays saved when the profile columns are missing.
  }
}

export function saveHomeCourse(course) {
  const record = writeHomeCourse({
    publicId: coursePublicId(course),
    name: course?.name,
    city: course?.city || '',
    state: course?.state || '',
    street: course?.street || course?.streetAddress || '',
    streetAddress: course?.streetAddress || course?.street || '',
    postalCode: course?.postalCode || course?.postal || course?.zip || '',
    fullAddress: course?.fullAddress || '',
    lat: course?.lat,
    lon: course?.lon,
  });
  if (record) void pushHomeCourse(record);
  return record;
}

export function useHomeCourse() {
  const [home, setHome] = useState(() => readHomeCourse());
  useEffect(() => {
    const apply = () => setHome(readHomeCourse());
    window.addEventListener(HOME_COURSE_EVENT, apply);
    return () => window.removeEventListener(HOME_COURSE_EVENT, apply);
  }, []);
  return home;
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
