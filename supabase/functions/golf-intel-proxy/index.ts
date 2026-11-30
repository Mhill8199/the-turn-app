import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const API_BASE = 'https://api.golfintelligence.com';
const DEFAULT_TOKEN_MS = 50 * 60 * 1000;

let cachedAccessToken = '';
let cachedAccessTokenExpiresAt = 0;

type JsonRecord = Record<string, unknown>;
type LngLat = [number, number];
type ShapeKind = 'tee' | 'fairway' | 'bunker' | 'penalty' | 'green';

interface ScoreHole {
  holeId?: number;
  number: number;
  par?: number;
  yardage?: number;
  handicap?: number;
  teePoint?: LngLat;
  greenPoint?: LngLat;
}

interface ShapeBucket {
  tee: LngLat[][];
  teeGroups: TeeGroup[];
  fairway: LngLat[][];
  bunker: LngLat[][];
  penalty: LngLat[][];
  green: LngLat[][];
  teePoint?: LngLat;
  greenPoint?: LngLat;
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function asRecord(value: unknown): JsonRecord | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonRecord;
  return null;
}

function text(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function num(value: unknown): number | null {
  if (typeof value === 'string' && !value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/** GeoJSON [longitude, latitude]. Swaps the North America case where latitude is first and longitude is outside ±90. */
function toLngLat(first: unknown, second: unknown): LngLat | null {
  const a = num(first);
  const b = num(second);
  if (a == null || b == null) return null;
  let lng = a;
  let lat = b;
  if (Math.abs(a) <= 90 && Math.abs(b) > 90) {
    lng = b;
    lat = a;
  }
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return null;
  return [lng, lat];
}

const US_STATE_ABBR: Record<string, string> = {
  alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA',
  colorado: 'CO', connecticut: 'CT', delaware: 'DE', 'district of columbia': 'DC',
  florida: 'FL', georgia: 'GA', hawaii: 'HI', idaho: 'ID', illinois: 'IL',
  indiana: 'IN', iowa: 'IA', kansas: 'KS', kentucky: 'KY', louisiana: 'LA',
  maine: 'ME', maryland: 'MD', massachusetts: 'MA', michigan: 'MI', minnesota: 'MN',
  mississippi: 'MS', missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV',
  'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM', 'new york': 'NY',
  'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK',
  oregon: 'OR', pennsylvania: 'PA', 'rhode island': 'RI', 'south carolina': 'SC',
  'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT', vermont: 'VT',
  virginia: 'VA', washington: 'WA', 'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY',
};

interface GeoPlace {
  city: string;
  state: string;
  country: string;
  lat: number | null;
  lon: number | null;
  street?: string;
  postalCode?: string;
}

interface Club extends GeoPlace {
  publicId: string;
  name: string;
  id?: string;
  courseId?: string;
  layoutName?: string;
  facilityName?: string;
  clubName?: string;
  courseName?: string;
  multiCourse?: boolean;
  layoutCount?: number;
  tees?: unknown[];
  holes?: unknown[];
  par?: number | null;
  rating?: number | null;
  slope?: number | null;
  coordinates?: LngLat | null;
  distanceMiles?: number | null;
  distanceKm?: number | null;
  streetAddress?: string;
  fullAddress?: string;
}

interface TeeGroup {
  name: string;
  rings: LngLat[][];
}

function abbreviateState(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  const iso = trimmed.match(/^US-([A-Za-z]{2})$/);
  if (iso) return iso[1].toUpperCase();
  if (/^[A-Za-z]{2}$/.test(trimmed)) return trimmed.toUpperCase();
  return US_STATE_ABBR[trimmed.toLowerCase()] || trimmed;
}

function blankPlace(value: string) {
  const trimmed = value.trim();
  return !trimmed || trimmed.toLowerCase() === 'location pending';
}

function joinHouseStreet(house: string, road: string): string {
  const number = house.trim();
  const street = road.trim();
  if (number && street && !street.toLowerCase().startsWith(number.toLowerCase())) return `${number} ${street}`;
  return street || number;
}

function streetLine(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  return trimmed.includes(',') ? trimmed.split(',')[0].trim() : trimmed;
}

function postalFromText(value: string): string {
  const match = value.match(/\b(\d{5}(?:-\d{4})?)\b/);
  return match ? match[1] : '';
}

function streetFromRecord(record: JsonRecord | null): { street: string; postalCode: string } {
  if (!record) return { street: '', postalCode: '' };
  const location = asRecord(record.location) || asRecord(record.Location);
  const address = asRecord(record.address) || asRecord(record.Address);
  const tags = asRecord(record.tags);
  const addressText = typeof record.address === 'string'
    ? record.address
    : (typeof record.Address === 'string' ? record.Address : (typeof location?.address === 'string' ? String(location.address) : ''));
  const street = streetLine(joinHouseStreet(
    text(address?.housenumber, address?.house_number, address?.houseNumber, tags?.['addr:housenumber']),
    text(
      record.street, record.streetAddress, record.Street,
      address?.street, address?.streetAddress, address?.road, address?.address1, address?.line1, address?.addressLine1,
      location?.street, location?.streetAddress,
      tags?.['addr:street'], tags?.['addr:full'],
    ),
  ) || streetLine(addressText));
  const postalCode = text(
    record.zip, record.zipCode, record.postalCode, record.postal_code, record.postcode,
    address?.zip, address?.zipCode, address?.postalCode, address?.postal_code, address?.postcode,
    location?.zip, location?.postalCode, location?.postal_code, location?.postcode,
    tags?.['addr:postcode'], tags?.postal_code,
    postalFromText(addressText),
  );
  return { street, postalCode };
}

function usableStreet(street: string, city: string, state: string): string {
  const road = street.trim();
  if (!road) return '';
  const lower = road.toLowerCase();
  const cityName = city.trim().toLowerCase();
  const stateName = state.trim().toLowerCase();
  const cityState = [cityName, stateName].filter(Boolean).join(', ');
  if ((cityName && lower === cityName) || (stateName && lower === stateName) || (cityState && lower === cityState)) return '';
  return road;
}

function formatMailingAddress(street: string, city: string, state: string, postalCode: string): string {
  const road = usableStreet(street, city, state);
  const cityName = city.trim();
  const stateName = abbreviateState(state);
  const cityState = cityName && stateName && cityName.toLowerCase().includes(stateName.toLowerCase())
    ? cityName
    : [cityName, stateName].filter((part) => part && !blankPlace(part)).join(', ');
  if (!road) return cityState;
  const tail = [cityState, postalCode.trim()].filter(Boolean).join(' ');
  return tail ? `${road}, ${tail}` : road;
}

function applyMailing(club: Club): Club {
  const street = usableStreet(text(club.street, club.streetAddress), text(club.city), text(club.state));
  const postalCode = text(club.postalCode);
  return {
    ...club,
    street,
    streetAddress: street,
    postalCode,
    fullAddress: formatMailingAddress(street, text(club.city), text(club.state), postalCode),
  };
}

function haversineMiles(lat1: number, lon1: number, lat2: number, lon2: number) {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earth = 3958.7613151;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return earth * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/** "-117.502953 33.812649" -> [-117.502953, 33.812649]. Numeric pairs stay [lng, lat]. */
function normalizeCoords(node: unknown): unknown {
  if (typeof node === 'string') {
    const parts = node.trim().split(/[\s,]+/).filter(Boolean);
    const nums: number[] = [];
    for (const part of parts) {
      const value = Number(part);
      if (Number.isFinite(value)) nums.push(value);
    }
    if (nums.length < 2) return null;
    if (nums.length < 4) return toLngLat(nums[0], nums[1]);
    const pairs: LngLat[] = [];
    for (let index = 0; index + 1 < nums.length; index += 2) {
      const pair = toLngLat(nums[index], nums[index + 1]);
      if (pair) pairs.push(pair);
    }
    return pairs.length ? pairs : null;
  }
  if (Array.isArray(node)) {
    if (node.length >= 2 && !Array.isArray(node[0]) && node[0] !== null && typeof node[0] !== 'object') {
      if (typeof node[0] === 'string' && /[\s,]/.test(node[0].trim())) return normalizeCoords(node[0]);
      return toLngLat(node[0], node[1]);
    }
    const next: unknown[] = [];
    for (const item of node) {
      const normalized = normalizeCoords(item);
      if (normalized == null) continue;
      if (typeof item === 'string' && Array.isArray(normalized) && Array.isArray(normalized[0])) next.push(...normalized);
      else next.push(normalized);
    }
    return next;
  }
  const record = asRecord(node);
  if (!record) return node;
  if ('coordinates' in record) return { ...record, coordinates: normalizeCoords(record.coordinates) };
  if (record.geometry) return { ...record, geometry: normalizeCoords(record.geometry) };
  return node;
}

function centroidOfRing(ring: LngLat[]): LngLat | null {
  if (!ring.length) return null;
  const closed = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
  const points = (closed ? ring.slice(0, -1) : ring).filter((point) => Number.isFinite(point[0]) && Number.isFinite(point[1]));
  if (!points.length) return null;
  let lng = 0;
  let lat = 0;
  for (const point of points) {
    lng += point[0];
    lat += point[1];
  }
  return [lng / points.length, lat / points.length];
}

function firstRingCentroid(rings: LngLat[][]): LngLat | null {
  for (const ring of rings) {
    if (ring.length < 3) continue;
    const center = centroidOfRing(ring);
    if (center) return center;
  }
  return null;
}

function preferredTeeCenter(groups: TeeGroup[]): LngLat | null {
  const back = groups.find((group) => /\bback\b/i.test(group.name));
  const middle = groups.find((group) => /\bmiddle\b/i.test(group.name));
  const chosen = back || middle || groups[0];
  return chosen ? firstRingCentroid(chosen.rings) : null;
}

function normalizedGeometry(value: unknown): JsonRecord | null {
  if (!value) return null;
  return asRecord(normalizeCoords(value));
}

function clearAccessToken() {
  cachedAccessToken = '';
  cachedAccessTokenExpiresAt = 0;
}

async function getAccessToken(): Promise<string> {
  if (cachedAccessToken && Date.now() < cachedAccessTokenExpiresAt) return cachedAccessToken;

  const clientId = Deno.env.get('GOLF_INTEL_CLIENT_ID') || '';
  const activeToken = Deno.env.get('GOLF_INTEL_ACTIVE_TOKEN') || '';
  if (!clientId || !activeToken) {
    throw new Error('Golf Intelligence proxy is not configured');
  }

  const response = await fetch(`${API_BASE}/auth/authenticateToken`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      code: activeToken,
    }).toString(),
  });

  if (!response.ok) {
    clearAccessToken();
    throw new Error(`Golf Intelligence authentication failed (${response.status})`);
  }

  let payload: JsonRecord = {};
  try {
    payload = asRecord(await response.json()) || {};
  } catch {
    throw new Error('Golf Intelligence authentication did not return an access token');
  }

  const accessToken = payload.access_token;
  if (typeof accessToken !== 'string' || !accessToken) {
    throw new Error('Golf Intelligence authentication did not return an access token');
  }

  const expiresIn = num(payload.expires_in);
  const lifetimeMs = expiresIn && expiresIn > 0 ? expiresIn * 1000 : DEFAULT_TOKEN_MS;
  const skew = expiresIn && expiresIn > 0 ? Math.min(60_000, lifetimeMs / 2) : 0;
  cachedAccessToken = accessToken;
  cachedAccessTokenExpiresAt = Date.now() + Math.max(1000, lifetimeMs - skew);
  return cachedAccessToken;
}

async function giFetch(path: string, init: RequestInit = {}, allowRetry = true): Promise<unknown> {
  const token = await getAccessToken();
  const headers = new Headers(init.headers || {});
  headers.set('Accept', 'application/json');
  headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(`${API_BASE}${path}`, { ...init, headers });
  if (response.status === 401 && allowRetry) {
    clearAccessToken();
    return giFetch(path, init, false);
  }
  if (!response.ok) {
    throw new Error(`Golf Intelligence request failed (${response.status})`);
  }
  if (response.status === 204) return null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) return response.json();
  return response.text();
}

function serviceClient(): SupabaseClient | null {
  const url = Deno.env.get('SUPABASE_URL') || '';
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function storedGeometry(row: JsonRecord | null): JsonRecord | null {
  if (!row) return null;
  for (const candidate of [row.payload, row.geometry, row.features]) {
    const record = asRecord(candidate);
    if (!record || record.isSynthetic === true) continue;
    if (record && Array.isArray(record.holes) && record.holes.length && (record.publicId || record.source === 'golf-intel')) {
      return record;
    }
  }
  return null;
}

async function readCachedGeometry(admin: SupabaseClient, publicId: string): Promise<JsonRecord | null> {
  for (const column of ['public_id', 'cache_key', 'id']) {
    try {
      const { data, error } = await admin.from('course_geometries').select('*').eq(column, publicId).maybeSingle();
      if (error || !data) continue;
      const hit = storedGeometry(asRecord(data));
      if (hit) return hit;
    } catch {
      // The table shape varies. Another key may still match this publicId.
    }
  }
  return null;
}

async function saveCachedGeometry(admin: SupabaseClient, publicId: string, normalized: JsonRecord) {
  if (normalized.isSynthetic === true) return;
  const stamped = new Date().toISOString();
  const place = {
    city: text(normalized.city),
    state: abbreviateState(text(normalized.state)),
    country: text(normalized.country),
    lat: num(normalized.lat),
    lon: num(normalized.lon ?? normalized.lng),
  };
  const rows: JsonRecord[] = [
    {
      public_id: publicId,
      cache_key: publicId,
      course_name: normalized.name || '',
      city: place.city,
      state: place.state,
      country: place.country,
      lat: place.lat,
      lng: place.lon,
      lon: place.lon,
      geometry: normalized,
      features: normalized,
      payload: normalized,
      fetched_at: stamped,
    },
    {
      cache_key: publicId,
      course_name: normalized.name || '',
      geometry: normalized,
      features: normalized,
      fetched_at: stamped,
    },
  ];
  for (const row of rows) {
    try {
      const { error } = await admin.from('course_geometries').upsert(row, { onConflict: 'cache_key' });
      if (!error) return;
    } catch {
      // Try a narrower row before giving the JSON back without a server cache.
    }
  }
  try {
    await admin.from('course_geometries').insert(rows[1]);
  } catch {
    // The caller still receives the normalized course.
  }
}

function nestedPlaceRecords(row: JsonRecord): JsonRecord[] {
  const records: JsonRecord[] = [];
  const queue: JsonRecord[] = [row];
  const seen = new Set<JsonRecord>();
  const keys = ['facility', 'Facility', 'club', 'Club', 'course', 'Course', 'location', 'Location', 'address', 'Address', 'geoLocation', 'GeoLocation', 'centerPoint', 'CenterPoint', 'gpsCoordinate', 'GpsCoordinate', 'coordinate', 'Coordinate', 'position', 'Position'];
  while (queue.length && records.length < 24) {
    const current = queue.shift() as JsonRecord;
    if (seen.has(current)) continue;
    seen.add(current);
    records.push(current);
    for (const key of keys) {
      const child = asRecord(current[key]);
      if (child && !seen.has(child)) queue.push(child);
    }
  }
  if (Array.isArray(row.courses)) {
    for (const course of row.courses) {
      const record = asRecord(course);
      if (record && !seen.has(record)) records.push(record);
    }
  }
  return records;
}

function locationOf(row: JsonRecord): GeoPlace {
  const records = nestedPlaceRecords(row);
  let city = '';
  let state = '';
  let country = '';
  let street = '';
  let postalCode = '';
  let lat: number | null = null;
  let lon: number | null = null;
  for (const record of records) {
    const location = asRecord(record.location) || asRecord(record.Location);
    const address = asRecord(record.address) || asRecord(record.Address);
    const tags = asRecord(record.tags);
    const found = streetFromRecord(record);
    if (!street && found.street) street = found.street;
    if (!postalCode && found.postalCode) postalCode = found.postalCode;
    if (!city) {
      city = text(
        record.City, record.city, record.cityName, location?.city, address?.city,
        record.Town, record.town, record.Municipality, record.municipality, tags?.['addr:city'],
      );
    }
    if (!state) {
      state = text(
        record.State, record.state, location?.state, address?.state, record.Region, record.region,
        record.StateCode, record.stateCode, record.regionCode, record.RegionCode, tags?.['addr:state'],
      );
    }
    if (!country) country = text(record.Country, record.country, record.CountryCode, record.countryCode);
    if (lat == null) lat = num(record.Latitude ?? record.latitude ?? record.lat ?? record.Lat);
    if (lon == null) lon = num(record.Longitude ?? record.longitude ?? record.lon ?? record.lng ?? record.Lng ?? record.long);
  }
  return { city, state: abbreviateState(state), country, lat, lon, street: usableStreet(street, city, state), postalCode };
}

function searchRows(payload: unknown): JsonRecord[] {
  if (Array.isArray(payload)) return payload.map(asRecord).filter((row): row is JsonRecord => Boolean(row));
  const record = asRecord(payload);
  if (!record) return [];
  for (const key of ['results', 'courseGroups', 'courses', 'items', 'data', 'value']) {
    if (Array.isArray(record[key])) {
      return (record[key] as unknown[]).map(asRecord).filter((row): row is JsonRecord => Boolean(row));
    }
  }
  return [];
}

function layoutNameOf(row: JsonRecord): string {
  return text(row.course_name, row.courseName, row.layoutName, row.courseTitle, row.name, row.Name);
}

function normalizeIdentity(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function searchDedupeKey(clubName: string, courseName: string): string {
  return `${normalizeIdentity(clubName)}::${normalizeIdentity(courseName)}`;
}

function courseIdOf(row: JsonRecord): string {
  return text(row.courseId, row.course_id, row.CourseId, row.id, row.Id, row.publicId, row.PublicId);
}

function nestedCourseRows(row: JsonRecord): JsonRecord[] {
  const found: JsonRecord[] = [];
  for (const key of ['courses', 'Courses', 'layouts', 'Layouts', 'courseList']) {
    if (!Array.isArray(row[key])) continue;
    for (const item of row[key] as unknown[]) {
      const record = asRecord(item);
      if (record) found.push(record);
    }
  }
  return found;
}

function courseDisplayName(facilityName: string, courseName: string): string {
  const facility = facilityName.trim();
  const course = courseName.trim();
  if (!course || !facility) return facility || course;
  if (facility.toLowerCase() === course.toLowerCase()) return facility;
  if (course.toLowerCase().startsWith(facility.toLowerCase())) return course;
  return `${facility} — ${course}`;
}

function coordinatesOf(row: JsonRecord): LngLat | null {
  const direct = row.coordinates ?? row.lngLat ?? row.center;
  if (Array.isArray(direct) && direct.length >= 2 && typeof direct[0] !== 'object') {
    return toLngLat(direct[0], direct[1]);
  }
  const lat = num(row.lat ?? row.latitude ?? row.Latitude);
  const lon = num(row.lon ?? row.lng ?? row.longitude ?? row.Longitude);
  if (lat == null || lon == null) return null;
  if (lon < -180 || lon > 180 || lat < -90 || lat > 90) return null;
  return [lon, lat];
}

function layoutMetrics(course: JsonRecord) {
  const tees = Array.isArray(course.tees) ? course.tees : undefined;
  const holes = Array.isArray(course.holes) ? course.holes : undefined;
  const par = num(course.par ?? course.totalPar ?? course.parTotal);
  const rating = num(course.rating ?? course.courseRating ?? course.course_rating);
  const slope = num(course.slope ?? course.slopeRating ?? course.slope_rating);
  const coordinates = coordinatesOf(course);
  return { tees, holes, par, rating, slope, coordinates };
}

function placePatch(row: JsonRecord): Partial<GeoPlace> {
  const location = asRecord(row.location) || asRecord(row.Location);
  const address = asRecord(row.address) || asRecord(row.Address);
  const tags = asRecord(row.tags);
  const city = text(row.city, row.City, location?.city, address?.city, row.town, row.municipality, tags?.['addr:city']);
  const state = abbreviateState(text(row.state, row.State, location?.state, address?.state, row.region, tags?.['addr:state']));
  const found = streetFromRecord(row);
  const lat = num(row.lat ?? row.latitude ?? location?.lat ?? address?.lat);
  const lon = num(row.lon ?? row.lng ?? row.longitude ?? location?.lon ?? address?.lon);
  const street = usableStreet(found.street, city, state);
  return {
    ...(city ? { city } : {}),
    ...(state ? { state } : {}),
    ...(street ? { street } : {}),
    ...(found.postalCode ? { postalCode: found.postalCode } : {}),
    ...(lat != null ? { lat } : {}),
    ...(lon != null ? { lon } : {}),
  };
}

function clubsFromSearch(payload: unknown): Club[] {
  const clubs: Club[] = [];
  const seen = new Set<string>();
  const push = (club: Club) => {
    const key = searchDedupeKey(text(club.clubName, club.facilityName), text(club.courseName, club.layoutName));
    if (!club.name || key === '::' || seen.has(key)) return;
    seen.add(key);
    clubs.push(applyMailing(club));
  };
  for (const row of searchRows(payload)) {
    const facility = asRecord(row.facility) || asRecord(row.Facility);
    const facilityId = text(row.publicId, row.publicID, row.PublicId, facility?.publicId, facility?.PublicId, row.id, row.Id);
    const clubName = text(row.club_name, row.clubName, row.facilityName, facility?.name, facility?.Name, row.name, row.Name);
    const parentPlace = locationOf(row);
    const subs = nestedCourseRows(row);
    if (subs.length > 1) {
      const clubId = text(row.id, row.Id, facilityId);
      for (const course of subs) {
        const courseName = text(course.course_name, course.courseName, course.name, course.Name);
        const subKey = text(course.id, course.Id) || text(course.course_name, course.courseName, courseName);
        const composite = `${clubId}_${subKey}`;
        const patch = placePatch(course);
        const metrics = layoutMetrics(course);
        const lat = metrics.coordinates ? metrics.coordinates[1] : (patch.lat ?? parentPlace.lat);
        const lon = metrics.coordinates ? metrics.coordinates[0] : (patch.lon ?? parentPlace.lon);
        push({
          id: composite,
          publicId: text(course.publicId, course.publicID, course.PublicId) || facilityId,
          courseId: composite,
          layoutName: courseName,
          facilityName: clubName,
          clubName,
          courseName,
          name: courseDisplayName(clubName, courseName),
          multiCourse: true,
          layoutCount: subs.length,
          ...parentPlace,
          ...patch,
          city: patch.city || parentPlace.city,
          state: patch.state || parentPlace.state,
          country: parentPlace.country,
          street: patch.street || parentPlace.street || '',
          postalCode: patch.postalCode || parentPlace.postalCode || '',
          lat,
          lon,
          tees: metrics.tees,
          holes: metrics.holes,
          par: metrics.par,
          rating: metrics.rating,
          slope: metrics.slope,
          coordinates: metrics.coordinates || (lat != null && lon != null ? [lon, lat] : null),
        });
      }
      continue;
    }
    const only = subs.length === 1 ? subs[0] : null;
    const courseName = text(only?.course_name, only?.courseName, row.course_name, row.courseName);
    const name = courseDisplayName(clubName, courseName)
      || text(row.name, row.Name, row.courseName, row.clubName, row.fullName, row.facilityName, facility?.name, facility?.Name);
    const courseId = courseIdOf(only || row) || facilityId;
    if (!facilityId || !name) continue;
    const metrics = layoutMetrics(only || row);
    const patch = only ? placePatch(only) : {};
    const lat = metrics.coordinates ? metrics.coordinates[1] : (patch.lat ?? parentPlace.lat);
    const lon = metrics.coordinates ? metrics.coordinates[0] : (patch.lon ?? parentPlace.lon);
    push({
      id: courseId,
      publicId: facilityId,
      courseId,
      layoutName: courseName,
      facilityName: clubName,
      clubName,
      courseName,
      name,
      ...parentPlace,
      ...patch,
      city: patch.city || parentPlace.city,
      state: patch.state || parentPlace.state,
      country: parentPlace.country,
      street: patch.street || parentPlace.street || '',
      postalCode: patch.postalCode || parentPlace.postalCode || '',
      lat,
      lon,
      tees: metrics.tees,
      holes: metrics.holes,
      par: metrics.par,
      rating: metrics.rating,
      slope: metrics.slope,
      coordinates: metrics.coordinates || (lat != null && lon != null ? [lon, lat] : null),
    });
  }
  return clubs;
}

function readPoint(value: unknown): LngLat | null {
  if (Array.isArray(value) && value.length >= 2 && typeof value[0] !== 'object') {
    return toLngLat(value[0], value[1]);
  }
  const record = asRecord(value);
  if (!record) return null;
  const lat = num(record.latitude ?? record.lat ?? record.Latitude);
  const lon = num(record.longitude ?? record.lon ?? record.lng ?? record.Longitude);
  if (lat == null || lon == null) return null;
  return toLngLat(lon, lat);
}

function closeRing(points: LngLat[]): LngLat[] {
  if (points.length < 3) return points;
  const first = points[0];
  const last = points[points.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) points.push([first[0], first[1]]);
  return points;
}

function ringFrom(value: unknown): LngLat[] {
  const normalized = normalizeCoords(value);
  if (!Array.isArray(normalized)) return [];
  const ring: LngLat[] = [];
  const pushPair = (pair: unknown) => {
    if (!Array.isArray(pair) || pair.length < 2 || Array.isArray(pair[0])) return;
    const point = toLngLat(pair[0], pair[1]);
    if (!point) return;
    ring.push(point);
  };
  for (const point of normalized) {
    if (Array.isArray(point) && Array.isArray(point[0])) {
      for (const inner of point) pushPair(inner);
    } else pushPair(point);
  }
  return ring.length >= 3 ? closeRing(ring) : [];
}

function ringsFromItem(item: JsonRecord): LngLat[][] {
  const rings: LngLat[][] = [];
  const add = (value: unknown) => {
    const ring = ringFrom(value);
    if (ring.length >= 4) rings.push(ring);
  };
  if (Array.isArray(item.shapes)) {
    for (const shape of item.shapes) {
      if (Array.isArray(shape) && Array.isArray(shape[0]) && Array.isArray((shape[0] as unknown[])[0])) add(shape[0]);
      else add(shape);
    }
  }
  const geometry = asRecord(normalizeCoords(item.geometry));
  if (geometry?.type === 'Polygon') add(Array.isArray(geometry.coordinates) ? geometry.coordinates[0] : geometry.coordinates);
  if (geometry?.type === 'MultiPolygon' && Array.isArray(geometry.coordinates)) {
    for (const polygon of geometry.coordinates as unknown[]) {
      if (Array.isArray(polygon)) add(polygon[0]);
      else add(polygon);
    }
  }
  if (typeof item.coordinates === 'string') add(item.coordinates);
  if (Array.isArray(item.coordinates)) {
    const coordinates = item.coordinates;
    if (coordinates.length && Array.isArray(coordinates[0]) && Array.isArray((coordinates[0] as unknown[])[0])) add(coordinates[0]);
    else add(coordinates);
  }
  if (typeof item.polygon === 'string') add(item.polygon);
  if (Array.isArray(item.polygon)) add(item.polygon);
  return rings;
}

function kindFromGps(value: unknown): ShapeKind | null {
  const kind = String(value || '').toLowerCase();
  if (!kind) return null;
  if (kind.includes('bunker') || kind.includes('sand')) return 'bunker';
  if (kind.includes('water') || kind.includes('penalty') || kind.includes('hazard') || kind.includes('lateral')) return 'penalty';
  if (kind.includes('tee')) return 'tee';
  if (kind.includes('fairway')) return 'fairway';
  if (kind.includes('green')) return 'green';
  return null;
}

async function inflateData(value: unknown): Promise<unknown> {
  if (typeof value !== 'string' || !value.trim()) return null;
  const trimmed = value.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  try {
    const binary = atob(trimmed.replace(/\s/g, ''));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const text = await new Response(stream).text();
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function collectGpsItems(payload: JsonRecord): Promise<JsonRecord[]> {
  const found: JsonRecord[] = [];
  const push = (value: unknown) => {
    if (!Array.isArray(value)) return;
    for (const item of value) {
      const record = asRecord(item);
      if (!record) continue;
      if (record.gpsType || record.type || record.shapes || record.geometry || record.coordinates || record.polygon) {
        found.push(record);
      }
    }
  };
  push(payload.gpsItems);
  push(payload.gps);
  push(payload.shapes);
  const inflated = await inflateData(payload.data);
  if (Array.isArray(inflated)) push(inflated);
  const inflatedRecord = asRecord(inflated);
  if (inflatedRecord) {
    push(inflatedRecord.gpsItems);
    push(inflatedRecord.items);
    push(inflatedRecord.shapes);
    push(inflatedRecord.features);
  }
  return found;
}

function emptyBucket(): ShapeBucket {
  return { tee: [], teeGroups: [], fairway: [], bunker: [], penalty: [], green: [] };
}

function shapeLabel(item: JsonRecord): string {
  return text(item.name, item.Name, item.teeName, item.teeType, item.label, item.shapeName, item.description, item.gpsType, item.type, item.shapeType);
}

function namedShapeGroups(item: JsonRecord): TeeGroup[] {
  const groups: TeeGroup[] = [];
  if (Array.isArray(item.shapes)) {
    for (const shape of item.shapes) {
      const record = asRecord(shape);
      if (record) {
        const rings = ringsFromItem(record);
        if (rings.length) groups.push({ name: text(shapeLabel(record), shapeLabel(item)), rings });
        continue;
      }
      const ring = ringFrom(shape);
      if (ring.length >= 4) groups.push({ name: shapeLabel(item), rings: [ring] });
    }
  }
  if (!groups.length) {
    const rings = ringsFromItem(item);
    if (rings.length) groups.push({ name: shapeLabel(item), rings });
  }
  return groups;
}

function toGeometry(rings: LngLat[][]) {
  if (!rings.length) return null;
  if (rings.length === 1) return { type: 'Polygon' as const, coordinates: [rings[0]] };
  return { type: 'MultiPolygon' as const, coordinates: rings.map((ring) => [ring]) };
}

function handicapOf(...values: unknown[]): number | undefined {
  for (const value of values) {
    const number = num(value);
    if (number != null && number > 0 && number <= 18) return number;
  }
  return undefined;
}

interface TeeHoleCard {
  number: number;
  par?: number;
  yardage?: number;
  handicap?: number;
}

interface TeeSet {
  id: string;
  name: string;
  holes: TeeHoleCard[];
  color?: string;
  rating?: number;
  slope?: number;
  totalYards?: number;
}

function slugTee(name: string, index: number) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return slug || `tee-${index + 1}`;
}

function teeHoleFrom(row: JsonRecord): TeeHoleCard | null {
  const number = num(row.holeNumber ?? row.number ?? row.hole);
  if (number == null || number < 1 || number > 18) return null;
  const hole: TeeHoleCard = { number };
  const par = num(row.par);
  const yardage = num(row.yardage ?? row.yards ?? row.length);
  const handicap = handicapOf(row.allocation, row.handicap, row.hcp, row.strokeIndex);
  if (par != null && par > 0) hole.par = par;
  if (yardage != null && yardage > 0) hole.yardage = yardage;
  if (handicap != null) hole.handicap = handicap;
  return hole;
}

function teeSetsFromPayload(payload: JsonRecord): TeeSet[] {
  const sets: TeeSet[] = [];
  const seen = new Set<string>();
  const courseRecords = (Array.isArray(payload.courses) ? payload.courses : [])
    .map(asRecord)
    .filter((row): row is JsonRecord => Boolean(row));
  const coursesWithTees = courseRecords.filter((course) => Array.isArray(course.tees) && course.tees.length > 0);
  const labelCourse = coursesWithTees.length > 1;
  const consume = (teeRecord: JsonRecord, courseName: string) => {
    if (!Array.isArray(teeRecord.holes)) return;
    const teeName = text(teeRecord.teeName, teeRecord.name, teeRecord.teeType, teeRecord.teeColor, teeRecord.color) || `Tee ${sets.length + 1}`;
    const name = labelCourse && courseName ? `${teeName} · ${courseName}` : teeName;
    let id = slugTee(name, sets.length);
    if (seen.has(id)) id = `${id}-${sets.length + 1}`;
    seen.add(id);
    const holes = (teeRecord.holes as unknown[])
      .map(asRecord)
      .filter((row): row is JsonRecord => Boolean(row))
      .map(teeHoleFrom)
      .filter((hole): hole is TeeHoleCard => Boolean(hole))
      .sort((a, b) => a.number - b.number);
    if (!holes.length) return;
    const men = asRecord(teeRecord.men) || asRecord(asRecord(teeRecord.ratings)?.men);
    const color = text(teeRecord.teeColor, teeRecord.color, teeRecord.tee_color);
    const rating = num(teeRecord.courseRating)
      ?? num(teeRecord.course_rating)
      ?? num(teeRecord.rating)
      ?? num(men?.courseRating)
      ?? num(men?.course_rating)
      ?? num(men?.rating);
    const slope = num(teeRecord.slopeRating)
      ?? num(teeRecord.slope_rating)
      ?? num(teeRecord.slope)
      ?? num(men?.slopeRating)
      ?? num(men?.slope);
    const listedYards = num(teeRecord.totalYards) ?? num(teeRecord.total_yards) ?? num(teeRecord.totalYardage);
    const holeYards = holes.reduce((sum, hole) => sum + (hole.yardage || 0), 0);
    sets.push({
      id,
      name,
      holes,
      ...(color ? { color } : {}),
      ...(rating != null ? { rating } : {}),
      ...(slope != null ? { slope: Math.round(slope) } : {}),
      ...((listedYards != null && listedYards > 0) || holeYards > 0
        ? { totalYards: Math.round((listedYards != null && listedYards > 0) ? listedYards : holeYards) }
        : {}),
    });
  };
  if (coursesWithTees.length) {
    for (const course of coursesWithTees) {
      const courseName = text(course.name, course.courseName, course.courseTitle);
      const tees = course.tees as unknown[];
      for (const tee of tees) {
        const teeRecord = asRecord(tee);
        if (teeRecord) consume(teeRecord, courseName);
      }
    }
  } else if (Array.isArray(payload.tees)) {
    for (const tee of payload.tees) {
      const teeRecord = asRecord(tee);
      if (teeRecord) consume(teeRecord, '');
    }
  }
  return sets;
}

function scoreHoles(payload: JsonRecord): ScoreHole[] {
  let bestHoles: unknown[] = [];
  let bestScore = -1;
  const courses = Array.isArray(payload.courses) ? payload.courses : [];
  for (const course of courses) {
    const record = asRecord(course);
    if (!record || !Array.isArray(record.tees)) continue;
    for (const tee of record.tees) {
      const teeRecord = asRecord(tee);
      if (!teeRecord || !Array.isArray(teeRecord.holes)) continue;
      const name = text(teeRecord.teeName, teeRecord.name, teeRecord.teeType);
      const bonus = /blue|white|member|middle/i.test(name) ? 0.5 : 0;
      if (teeRecord.holes.length + bonus > bestScore) {
        bestHoles = teeRecord.holes;
        bestScore = teeRecord.holes.length + bonus;
      }
    }
  }

  const byNumber = new Map<number, ScoreHole>();
  const take = (row: JsonRecord, preferScore: boolean) => {
    const number = num(row.holeNumber ?? row.number ?? row.hole);
    if (number == null || number < 1 || number > 18) return;
    const current = byNumber.get(number) || { number };
    const holeId = num(row.holeId ?? row.id);
    if (holeId != null) current.holeId = holeId;
    const par = num(row.par);
    const yardage = num(row.yardage ?? row.yards ?? row.length);
    const handicap = handicapOf(row.allocation, row.handicap, row.hcp, row.strokeIndex);
    if (preferScore || current.par == null) {
      if (par != null) current.par = par;
      if (yardage != null) current.yardage = yardage;
      if (handicap != null) current.handicap = handicap;
    }
    const teePoint = readPoint(row.teeGPSCoordinate ?? row.teeCoordinate ?? row.tee);
    const greenPoint = readPoint(row.greenGPSCoordinate ?? row.greenCoordinate ?? row.greenCenter ?? row.green);
    if (teePoint) current.teePoint = teePoint;
    if (greenPoint) current.greenPoint = greenPoint;
    byNumber.set(number, current);
  };

  for (const row of bestHoles) {
    const record = asRecord(row);
    if (record) take(record, true);
  }
  if (Array.isArray(payload.holes)) {
    for (const row of payload.holes) {
      const record = asRecord(row);
      if (record) take(record, bestHoles.length === 0);
    }
  }
  return [...byNumber.values()].sort((a, b) => a.number - b.number);
}

function payloadHasScorecard(payload: JsonRecord) {
  return scoreHoles(payload).some((hole) => hole.par != null || hole.yardage != null);
}

function bucketKey(item: JsonRecord, idToNumber: Map<number, number>) {
  const holeNumber = num(item.holeNumber ?? item.number ?? item.hole);
  if (holeNumber != null && holeNumber >= 1 && holeNumber <= 18) return holeNumber;
  const holeId = num(item.holeId ?? item.holeID);
  if (holeId != null && idToNumber.has(holeId)) return idToNumber.get(holeId) as number;
  return null;
}

async function shapeBuckets(payload: JsonRecord, holes: ScoreHole[]) {
  const idToNumber = new Map<number, number>();
  holes.forEach((hole) => {
    if (hole.holeId != null) idToNumber.set(hole.holeId, hole.number);
  });
  const buckets = new Map<number, ShapeBucket>();
  const bucketFor = (number: number) => {
    const existing = buckets.get(number);
    if (existing) return existing;
    const created = emptyBucket();
    buckets.set(number, created);
    return created;
  };
  for (const item of await collectGpsItems(payload)) {
    const number = bucketKey(item, idToNumber);
    if (number == null) continue;
    const kind = kindFromGps(item.gpsType ?? item.type ?? item.shapeType ?? item.featureType);
    if (!kind) continue;
    const bucket = bucketFor(number);
    if (kind === 'tee') {
      for (const group of namedShapeGroups(item)) {
        bucket.tee.push(...group.rings);
        bucket.teeGroups.push(group);
      }
    } else {
      bucket[kind].push(...ringsFromItem(item));
    }
    const point = readPoint(item.center ?? item.point ?? item.gpsCoordinate);
    if (point && kind === 'tee' && !bucket.teePoint) bucket.teePoint = point;
    if (point && kind === 'green' && !bucket.greenPoint) bucket.greenPoint = point;
  }
  return buckets;
}

function bucketsHaveShapes(buckets: Map<number, ShapeBucket>) {
  for (const bucket of buckets.values()) {
    if (bucket.tee.length || bucket.fairway.length || bucket.bunker.length || bucket.penalty.length || bucket.green.length) {
      return true;
    }
  }
  return false;
}

function selectLayout(payload: JsonRecord, hint: string): JsonRecord | null {
  const courses = (Array.isArray(payload.courses) ? payload.courses : [])
    .map(asRecord)
    .filter((row): row is JsonRecord => Boolean(row));
  if (!courses.length) return null;
  const named = courses.map((course) => ({
    course,
    name: text(course.name, course.courseName, course.courseTitle, course.layoutName).toLowerCase(),
  })).filter((item) => item.name);
  const key = hint.trim().toLowerCase();
  if (key) {
    const exact = named.find((item) => (
      item.name === key
      || key.endsWith(`— ${item.name}`)
      || key.endsWith(`- ${item.name}`)
      || key.endsWith(item.name)
    ));
    if (exact) return exact.course;
  }
  return named.length === 1 ? named[0].course : null;
}

function scopePayload(payload: JsonRecord, hint: string): JsonRecord {
  const courses = (Array.isArray(payload.courses) ? payload.courses : [])
    .map(asRecord)
    .filter((row): row is JsonRecord => Boolean(row));
  if (courses.length <= 1) return payload;
  const selected = selectLayout(payload, hint);
  if (!selected) return { ...payload, courses: [], tees: [], holes: [] };
  return {
    ...payload,
    courses: [selected],
    tees: Array.isArray(selected.tees) ? selected.tees : [],
    holes: Array.isArray(selected.holes) ? selected.holes : [],
  };
}

async function normalizeCourse(publicId: string, payload: JsonRecord, layoutHint = '') {
  const scoped = scopePayload(payload, layoutHint);
  const selected = selectLayout(scoped, layoutHint);
  const holesIn = scoreHoles(scoped);
  const tees = teeSetsFromPayload(scoped);
  const defaultTee = tees.find((tee) => /\bblue\b/i.test(tee.name)) || tees[0] || null;
  const buckets = await shapeBuckets(scoped, holesIn);
  const scored = holesIn.length
    ? holesIn
    : [...buckets.keys()].sort((a, b) => a - b).map((number): ScoreHole => ({ number }));
  const place = locationOf(scoped);
  const facilityName = text(payload.name, payload.clubName, payload.facilityName, asRecord(payload.facility)?.name, asRecord(payload.facility)?.Name);
  const layoutName = text(selected?.name, selected?.courseName, selected?.courseTitle, layoutHint);
  const holes = scored.map((hole) => {
    const bucket = buckets.get(hole.number) || emptyBucket();
    const teePoint = bucket.teePoint || hole.teePoint;
    const greenPoint = bucket.greenPoint || hole.greenPoint;
    const teeCenter = preferredTeeCenter(bucket.teeGroups) || firstRingCentroid(bucket.tee) || teePoint || null;
    const greenCenter = firstRingCentroid(bucket.green) || greenPoint || null;
    const card = defaultTee?.holes.find((item) => item.number === hole.number) || null;
    return {
      number: hole.number,
      holeId: hole.holeId,
      par: card?.par ?? hole.par ?? null,
      yardage: card ? (card.yardage ?? null) : (hole.yardage ?? null),
      handicap: card?.handicap ?? hole.handicap ?? null,
      tee: normalizedGeometry(toGeometry(bucket.tee)),
      fairway: normalizedGeometry(toGeometry(bucket.fairway)),
      bunkers: normalizedGeometry(toGeometry(bucket.bunker)),
      penalty_areas: normalizedGeometry(toGeometry(bucket.penalty)),
      green: normalizedGeometry(toGeometry(bucket.green)),
      teeCenter,
      greenCenter,
    };
  });
  const holeOne = holes.find((hole) => hole.number === 1);
  const teeCenter = holeOne?.teeCenter || null;
  return {
    publicId,
    source: 'golf-intel',
    isSynthetic: false,
    name: courseDisplayName(facilityName, layoutName) || facilityName || layoutName,
    layoutName,
    courseId: text(selected ? courseIdOf(selected) : '', publicId),
    city: place.city,
    state: place.state,
    country: place.country,
    street: place.street || '',
    streetAddress: place.street || '',
    postalCode: place.postalCode || '',
    fullAddress: formatMailingAddress(place.street || '', place.city, place.state, place.postalCode || ''),
    lat: teeCenter ? teeCenter[1] : place.lat,
    lon: teeCenter ? teeCenter[0] : place.lon,
    tees,
    holes,
  };
}

function mergePayload(detail: JsonRecord, extra: unknown, key: string) {
  const record = asRecord(extra);
  if (!record) return detail;
  const next = { ...detail };
  if (Array.isArray(record[key]) && !Array.isArray(next[key])) next[key] = record[key];
  if (Array.isArray(record.gpsItems)) {
    const current = Array.isArray(next.gpsItems) ? next.gpsItems : [];
    next.gpsItems = [...current, ...record.gpsItems];
  }
  if (typeof record.data === 'string' && typeof next.data !== 'string') next.data = record.data;
  if (Array.isArray(record.courses) && !Array.isArray(next.courses)) next.courses = record.courses;
  if (Array.isArray(record.holes) && !Array.isArray(next.holes)) next.holes = record.holes;
  for (const field of ['name', 'clubName', 'courseName', 'latitude', 'longitude', 'city', 'state', 'country', 'street', 'streetAddress', 'postalCode', 'zip', 'fullAddress']) {
    if (next[field] == null && record[field] != null) next[field] = record[field];
  }
  return next;
}

interface CachedPlace extends GeoPlace {
  anchor: { lat: number; lon: number } | null;
}

function ringsOfGeometry(value: unknown): LngLat[][] {
  const record = asRecord(value);
  if (!record) return [];
  if (record.type === 'Polygon') {
    const ring = ringFrom(Array.isArray(record.coordinates) ? record.coordinates[0] : record.coordinates);
    return ring.length >= 3 ? [ring] : [];
  }
  if (record.type === 'MultiPolygon' && Array.isArray(record.coordinates)) {
    return (record.coordinates as unknown[])
      .map((polygon) => ringFrom(Array.isArray(polygon) ? polygon[0] : polygon))
      .filter((ring) => ring.length >= 3);
  }
  return [];
}

function chooseCandidate(candidates: GeoPlace[], anchor: { lat: number; lon: number } | null, city: string, state: string, used: Set<number>) {
  const unused = candidates.map((item, index) => ({ item, index })).filter(({ index }) => !used.has(index));
  if (!unused.length) return -1;
  if (anchor) {
    let best = -1;
    let bestDistance = Infinity;
    for (const { item, index } of unused) {
      if (item.lat == null || item.lon == null) continue;
      const distance = haversineMiles(anchor.lat, anchor.lon, item.lat, item.lon);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = index;
      }
    }
    if (best >= 0) return best;
  }
  const cityKey = blankPlace(city) ? '' : city.trim().toLowerCase();
  const stateKey = abbreviateState(state).toLowerCase();
  if (cityKey || stateKey) {
    const match = unused.find(({ item }) => {
      const itemCity = item.city.trim().toLowerCase();
      const itemState = abbreviateState(item.state).toLowerCase();
      const cityOk = !cityKey || itemCity === cityKey;
      const stateOk = !stateKey || itemState === stateKey;
      return cityOk && stateOk;
    });
    if (match) return match.index;
  }
  return unused[0].index;
}

async function nominatimSearch(name: string): Promise<GeoPlace[]> {
  const trimmed = name.trim();
  if (trimmed.length < 2) return [];
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(`${trimmed} golf course`)}&format=json&addressdetails=1&limit=5`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'TheTurnGolfApp/1.0' },
    });
    if (!response.ok) return [];
    const payload = await response.json();
    if (!Array.isArray(payload)) return [];
    const places: GeoPlace[] = [];
    for (const item of payload) {
      const record = asRecord(item);
      if (!record) continue;
      const address = asRecord(record.address) || {};
      const city = text(address.city, address.town, address.village, address.county);
      const state = abbreviateState(text(address.state, address['ISO3166-2-lvl4'], address.region));
      const country = text(address.country_code, address.country);
      const street = usableStreet(
        joinHouseStreet(text(address.house_number), text(address.road, address.pedestrian, address.footway)),
        city,
        state,
      );
      const postalCode = text(address.postcode);
      const lat = num(record.lat);
      const lon = num(record.lon);
      if (!city && !state && !street && lat == null && lon == null) continue;
      places.push({
        city,
        state,
        country: country.length === 2 ? country.toUpperCase() : country,
        lat,
        lon,
        street,
        postalCode,
      });
    }
    return places;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function readCachedPlace(admin: SupabaseClient, publicId: string): Promise<CachedPlace | null> {
  for (const column of ['public_id', 'cache_key', 'id']) {
    try {
      const { data, error } = await admin.from('course_geometries').select('*').eq(column, publicId).maybeSingle();
      if (error || !data) continue;
      const row = asRecord(data);
      if (!row) continue;
      const payload = storedGeometry(row) || asRecord(row.payload) || asRecord(row.geometry) || asRecord(row.features) || {};
      const holes = Array.isArray(payload.holes) ? payload.holes : [];
      const holeOne = holes.map(asRecord).find((hole) => num(hole?.number ?? hole?.holeNumber) === 1) || null;
      const tee = holeOne ? readPoint(holeOne.teeCenter) || readPoint(holeOne.tee) : null;
      const city = text(row.city, payload.city);
      const state = abbreviateState(text(row.state, payload.state));
      const country = text(row.country, payload.country);
      const found = streetFromRecord(payload);
      const street = text(row.street, payload.street, payload.streetAddress, found.street);
      const postalCode = text(row.postal_code, row.postalCode, payload.postalCode, payload.zip, found.postalCode);
      const lat = num(row.lat ?? row.latitude ?? payload.lat) ?? (tee ? tee[1] : null);
      const lon = num(row.lng ?? row.lon ?? row.longitude ?? payload.lon) ?? (tee ? tee[0] : null);
      const anchor = tee ? { lat: tee[1], lon: tee[0] } : (lat != null && lon != null ? { lat, lon } : null);
      if (blankPlace(city) && !state && lat == null && !anchor) continue;
      return {
        city: blankPlace(city) ? '' : city,
        state,
        country,
        lat,
        lon,
        street,
        postalCode,
        anchor,
      };
    } catch {
      // Another key may still match this publicId.
    }
  }
  return null;
}

function mapboxAccessToken() {
  return String(
    Deno.env.get('MAPBOX_ACCESS_TOKEN')
    || Deno.env.get('MAPBOX_TOKEN')
    || Deno.env.get('VITE_MAPBOX_TOKEN')
    || ''
  ).trim();
}

interface MapboxPlace {
  street: string;
  city: string;
  state: string;
  postal: string;
  lookedUp: true;
}

function contextRecord(feature: JsonRecord, prefix: string): JsonRecord | null {
  const context = Array.isArray(feature.context) ? feature.context : [];
  for (const item of context) {
    const record = asRecord(item);
    if (record && text(record.id).startsWith(`${prefix}.`)) return record;
  }
  return null;
}

const geocodeMemory = new Map<string, MapboxPlace>();

async function reverseGeocode(lng: number, lat: number): Promise<MapboxPlace | null> {
  const token = mapboxAccessToken();
  if (!token) return null;
  const key = `${lng.toFixed(3)},${lat.toFixed(3)}`;
  const remembered = geocodeMemory.get(key);
  if (remembered?.lookedUp) return remembered;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${lng},${lat}.json?types=address,place&limit=5&access_token=${encodeURIComponent(token)}`;
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) return null;
    const payload = asRecord(await response.json());
    let street = '';
    let city = '';
    let state = '';
    let postal = '';
    const features = Array.isArray(payload?.features) ? payload.features : [];
    for (const feature of features) {
      const record = asRecord(feature);
      if (!record) continue;
      const types = Array.isArray(record.place_type) ? record.place_type.map((item) => String(item)) : [];
      if (!street && types.includes('address')) street = joinHouseStreet(text(record.address), text(record.text));
      if (!city && types.includes('place')) city = text(record.text);
      if (!city) city = text(contextRecord(record, 'place')?.text);
      if (!state && types.includes('region')) {
        const short = text(asRecord(record.properties)?.short_code);
        state = abbreviateState(short.replace(/^US-/i, '') || text(record.text));
      }
      if (!state) {
        const region = contextRecord(record, 'region');
        if (region) {
          const short = text(region.short_code, asRecord(region.properties)?.short_code);
          state = abbreviateState(short.replace(/^US-/i, '') || text(region.text));
        }
      }
      if (!postal) postal = text(contextRecord(record, 'postcode')?.text);
    }
    if (!street && !city && !state && !postal) return null;
    const place: MapboxPlace = { street: usableStreet(street, city, state), city, state, postal, lookedUp: true };
    geocodeMemory.set(key, place);
    return place;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fillBlankCities(clubs: Club[]): Promise<Club[]> {
  await Promise.all(clubs.map(async (club) => {
    const needsCity = blankPlace(club.city);
    const needsStreet = !text(club.street, club.streetAddress);
    if ((!needsCity && !needsStreet) || club.lat == null || club.lon == null) return;
    try {
      const place = await reverseGeocode(club.lon, club.lat);
      if (!place) return;
      if (needsCity && place.city) club.city = place.city;
      if (!club.state && place.state) club.state = place.state;
      if (needsStreet && place.street) club.street = place.street;
      if (!text(club.postalCode) && place.postal) club.postalCode = place.postal;
    } catch {
      // This course stays blank. The rest of the search still returns.
    }
  }));
  return clubs.map((club) => applyMailing(club));
}

async function enrichClubs(clubs: Club[]): Promise<Club[]> {
  const admin = serviceClient();
  const next = clubs.map((club) => ({ ...club }));
  const holeAnchors = new Map<string, { lat: number; lon: number }>();
  if (admin) {
    for (const club of next) {
      if (!blankPlace(club.city) && club.state && text(club.street, club.streetAddress) && club.lat != null && club.lon != null) continue;
      try {
        const cached = await readCachedPlace(admin, club.publicId);
        if (!cached) continue;
        if (blankPlace(club.city) && cached.city) club.city = cached.city;
        if (!club.state && cached.state) club.state = cached.state;
        if (!club.country && cached.country) club.country = cached.country;
        if (!text(club.street, club.streetAddress) && cached.street) club.street = cached.street;
        if (!text(club.postalCode) && cached.postalCode) club.postalCode = cached.postalCode;
        if (club.lat == null && cached.lat != null) club.lat = cached.lat;
        if (club.lon == null && cached.lon != null) club.lon = cached.lon;
        if (cached.anchor) holeAnchors.set(club.publicId, cached.anchor);
      } catch {
        // Nominatim can still fill a club when the cache row is missing.
      }
    }
  }

  const pending = next.filter((club) => blankPlace(club.city) || !club.state || club.lat == null || club.lon == null);
  const byName = new Map<string, Club[]>();
  for (const club of pending) {
    const list = byName.get(club.name) || [];
    list.push(club);
    byName.set(club.name, list);
  }
  for (const [name, group] of byName) {
    const candidates = await nominatimSearch(name);
    const used = new Set<number>();
    const ordered = [...group].sort((a, b) => {
      const aKnown = (a.lat != null && a.lon != null) || holeAnchors.has(a.publicId) ? 0 : 1;
      const bKnown = (b.lat != null && b.lon != null) || holeAnchors.has(b.publicId) ? 0 : 1;
      return aKnown - bKnown;
    });
    for (const club of ordered) {
      const anchor = club.lat != null && club.lon != null
        ? { lat: club.lat, lon: club.lon }
        : holeAnchors.get(club.publicId) || null;
      const index = chooseCandidate(candidates, anchor, club.city, club.state, used);
      if (index < 0) continue;
      used.add(index);
      const pick = candidates[index];
      if (blankPlace(club.city) && pick.city) club.city = pick.city;
      if (!club.state && pick.state) club.state = pick.state;
      if (!club.country && pick.country) club.country = pick.country;
      if (!text(club.street, club.streetAddress) && pick.street) club.street = pick.street;
      if (!text(club.postalCode) && pick.postalCode) club.postalCode = pick.postalCode;
      if (club.lat == null) club.lat = pick.lat;
      if (club.lon == null) club.lon = pick.lon;
    }
  }

  return fillBlankCities(next);
}

function rankClubs(clubs: Club[], userLat: number | null, userLon: number | null): Club[] {
  if (userLat == null || userLon == null) {
    return [...clubs].sort((a, b) => a.name.localeCompare(b.name) || a.publicId.localeCompare(b.publicId));
  }
  const ranked = clubs.map((club) => {
    if (club.lat == null || club.lon == null) return { ...club, distanceMiles: null, distanceKm: null };
    const miles = haversineMiles(userLat, userLon, club.lat, club.lon);
    return {
      ...club,
      distanceMiles: Math.round(miles * 10) / 10,
      distanceKm: Math.round(miles * 1.609344 * 10) / 10,
    };
  });
  ranked.sort((a, b) => {
    const left = a.distanceMiles == null ? Number.POSITIVE_INFINITY : a.distanceMiles;
    const right = b.distanceMiles == null ? Number.POSITIVE_INFINITY : b.distanceMiles;
    if (left !== right) return left - right;
    return a.name.localeCompare(b.name) || a.publicId.localeCompare(b.publicId);
  });
  return ranked;
}

async function handleSearch(body: JsonRecord) {
  const keywords = text(body.keywords, body.query, body.q);
  if (keywords.length < 2) return json(400, { error: 'Enter at least two letters to search courses' });
  const payload = await giFetch('/courses/searchCourseGroups', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ keywords, rows: 15, offset: 0 }),
  });
  let clubs = clubsFromSearch(payload);
  try {
    clubs = await enrichClubs(clubs);
  } catch {
    clubs = await fillBlankCities(clubs);
  }
  const userLat = num(body.userLat ?? body.userLatitude);
  const userLon = num(body.userLon ?? body.userLng ?? body.userLongitude);
  return json(200, { courses: rankClubs(clubs, userLat, userLon) });
}

async function handleHydrate(body: JsonRecord) {
  const publicId = text(body.publicId, body.PublicId, body.golf_intel_id, body.golfIntelId);
  if (!publicId) return json(400, { error: 'publicId is required' });
  const layoutHint = text(body.layoutName, body.courseName, body.name);
  const cacheId = layoutHint ? `${publicId}::${layoutHint.toLowerCase()}` : publicId;
  const forceRefresh = body.forceRefresh === true || body.forceRefresh === 'true';
  const admin = serviceClient();
  if (admin && !forceRefresh) {
    const cached = await readCachedGeometry(admin, cacheId);
    if (cached && cached.isSynthetic !== true) {
      return json(200, { ...cached, publicId: cached.publicId || publicId, cached: true });
    }
  }

  let detail = asRecord(await giFetch(`/courses/getCourseGroupDetail?PublicId=${encodeURIComponent(publicId)}`)) || {};
  if (!payloadHasScorecard(detail)) {
    try {
      const scorecard = await giFetch(`/courses/getCourseGroupScorecard?PublicId=${encodeURIComponent(publicId)}`);
      detail = mergePayload(detail, scorecard, 'courses');
    } catch {
      // Detail is still returned when the scorecard split is unavailable.
    }
  }
  detail = scopePayload(detail, layoutHint);
  const previewHoles = scoreHoles(detail);
  const previewBuckets = await shapeBuckets(detail, previewHoles);
  if (!bucketsHaveShapes(previewBuckets)) {
    try {
      const gps = await giFetch(`/courses/getCourseGroupGPS?PublicId=${encodeURIComponent(publicId)}`);
      detail = mergePayload(detail, gps, 'gpsItems');
    } catch {
      // Polygons stay empty when GPS is unavailable. The scorecard still returns.
    }
  }

  let normalized = await normalizeCourse(publicId, detail, layoutHint);
  const anchor = toLngLat(body.lon ?? body.lng ?? body.userLon ?? body.userLng, body.lat ?? body.userLat);
  if (anchor) {
    normalized = {
      ...normalized,
      lat: num(normalized.lat) ?? anchor[1],
      lon: num(normalized.lon) ?? anchor[0],
    };
  }
  try {
    const [placed] = await enrichClubs([{
      publicId,
      name: text(normalized.name) || 'Golf Course',
      city: text(normalized.city),
      state: text(normalized.state),
      country: text(normalized.country),
      street: text(normalized.street, normalized.streetAddress),
      postalCode: text(normalized.postalCode, normalized.zip),
      lat: num(normalized.lat),
      lon: num(normalized.lon),
    }]);
    if (placed) {
      normalized = {
        ...normalized,
        city: placed.city || normalized.city,
        state: placed.state || normalized.state,
        country: placed.country || normalized.country,
        street: placed.street || normalized.street || '',
        streetAddress: placed.streetAddress || placed.street || normalized.streetAddress || '',
        postalCode: placed.postalCode || normalized.postalCode || '',
        fullAddress: placed.fullAddress || normalized.fullAddress || '',
        lat: num(normalized.lat) ?? placed.lat,
        lon: num(normalized.lon) ?? placed.lon,
      };
    }
  } catch {
    // City stays blank when lookup fails. The scorecard still returns.
  }
  if (blankPlace(text(normalized.city)) && num(normalized.lon) != null && num(normalized.lat) != null) {
    const [placed] = await fillBlankCities([{
      publicId,
      name: text(normalized.name) || 'Golf Course',
      city: '',
      state: text(normalized.state),
      country: text(normalized.country),
      street: text(normalized.street, normalized.streetAddress),
      postalCode: text(normalized.postalCode, normalized.zip),
      lat: num(normalized.lat),
      lon: num(normalized.lon),
    }]);
    if (placed?.city || placed?.street) {
      normalized = {
        ...normalized,
        city: placed.city || normalized.city,
        state: placed.state || normalized.state,
        street: placed.street || normalized.street || '',
        streetAddress: placed.streetAddress || placed.street || normalized.streetAddress || '',
        postalCode: placed.postalCode || normalized.postalCode || '',
        fullAddress: placed.fullAddress || normalized.fullAddress || '',
      };
    }
  }
  if (admin && normalized.isSynthetic !== true) {
    try {
      await saveCachedGeometry(admin, cacheId, normalized);
    } catch {
      // A failed insert must not hide the course from the player.
    }
  }
  return json(200, { ...normalized, cached: false });
}

function findImageUrl(value: unknown, depth = 0): string {
  if (depth > 5 || value == null) return '';
  if (typeof value === 'string' && /^https?:\/\//i.test(value)) return value;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findImageUrl(item, depth + 1);
      if (found) return found;
    }
    return '';
  }
  const record = asRecord(value);
  if (!record) return '';
  for (const key of ['imageUrl', 'imageURL', 'url', 'slopeImageUrl', 'href', 'image']) {
    const found = findImageUrl(record[key], depth + 1);
    if (found) return found;
  }
  for (const nested of Object.values(record)) {
    const found = findImageUrl(nested, depth + 1);
    if (found) return found;
  }
  return '';
}

function holeIdFromCache(cached: JsonRecord | null, holeNumber: number | null) {
  if (!cached || !Array.isArray(cached.holes)) return '';
  for (const hole of cached.holes) {
    const record = asRecord(hole);
    if (!record) continue;
    const number = num(record.number ?? record.holeNumber);
    if (holeNumber != null && number !== holeNumber) continue;
    const holeId = text(record.holeId);
    if (holeId) return holeId;
  }
  return '';
}

async function handleSlope(body: JsonRecord) {
  const publicId = text(body.publicId, body.PublicId);
  const holeNumber = num(body.holeNumber ?? body.hole ?? body.number);
  let holeId = text(body.holeId, body.HoleId);
  const imageSizeType = text(body.imageSizeType) || 'Portrait';
  if (!holeId && publicId) {
    const admin = serviceClient();
    if (admin) {
      try {
        holeId = holeIdFromCache(await readCachedGeometry(admin, publicId), holeNumber);
      } catch {
        holeId = '';
      }
    }
  }
  const params = new URLSearchParams();
  if (holeId) params.set('holeId', holeId);
  if (imageSizeType) params.set('imageSizeType', imageSizeType);
  if (publicId) params.set('PublicId', publicId);
  if (holeNumber != null) params.set('holeNumber', String(holeNumber));
  if (![...params.keys()].length) return json(200, { imageUrl: null });
  try {
    const payload = await giFetch(`/greens/getSlopeImage?${params.toString()}`);
    const imageUrl = findImageUrl(payload) || null;
    return json(200, { imageUrl, holeId: holeId || null, publicId: publicId || null, holeNumber, payload });
  } catch {
    return json(200, { imageUrl: null, holeId: holeId || null, publicId: publicId || null, holeNumber });
  }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { status: 200, headers: corsHeaders });
  }

  try {
    const authorization = req.headers.get('Authorization') || req.headers.get('authorization') || '';
    const apiKey = req.headers.get('apikey') || '';
    if (authorization || apiKey) {
      const url = Deno.env.get('SUPABASE_URL') || '';
      const anon = Deno.env.get('SUPABASE_ANON_KEY') || apiKey;
      if (url && anon) {
        try {
          createClient(url, anon, {
            global: { headers: authorization ? { Authorization: authorization } : {} },
            auth: { persistSession: false, autoRefreshToken: false },
          });
        } catch {
          // The caller's key is accepted when present. Golf Intelligence credentials stay on the server.
        }
      }
    }

    const body = asRecord(await req.json()) || {};
    const action = text(body.action).toLowerCase();
    if (action === 'search') return await handleSearch(body);
    if (action === 'hydrate') return await handleHydrate(body);
    if (action === 'slope') return await handleSlope(body);
    return json(400, { error: 'Unknown action' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Golf Intelligence proxy failed';
    const safe = message
      .replace(/client_id=[^&\s]+/gi, 'client_id=redacted')
      .replace(/code=[^&\s]+/gi, 'code=redacted')
      .replace(/bearer\s+[a-z0-9._\-]+/gi, 'bearer redacted');
    const status = /not configured/i.test(safe) ? 500 : 502;
    return json(status, { error: safe || 'Golf Intelligence proxy failed' });
  }
});
