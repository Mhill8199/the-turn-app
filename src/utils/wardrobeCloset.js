import { supabase } from '../lib/supabase';
import { deleteEncryptedPhoto, resolveVaultImage } from './localPhotoVault';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function closetStorageKey(userId) {
  return userId ? `the-turn-wardrobe-closet:${userId}` : 'the-turn-wardrobe-closet:guest';
}

export function asStoredClosetItem(item) {
  if (!item?.id || !item?.name || !item?.category) return null;
  const direct = typeof item.photoRef === 'string' && item.photoRef ? item.photoRef : null;
  const fromImage = typeof item.imageUrl === 'string'
    && item.imageUrl
    && !item.imageUrl.startsWith('data:')
    ? item.imageUrl
    : null;
  return {
    id: String(item.id),
    category: item.category,
    brand: item.brand || 'Custom',
    name: item.name,
    hex: item.hex || '#1B2A4A',
    vibe: item.vibe || 'classic',
    weather: item.weather || 'all',
    lastWornDays: Number.isFinite(Number(item.lastWornDays)) ? Number(item.lastWornDays) : 99,
    photoRef: direct || fromImage,
  };
}

export function readStoredCloset(userId) {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(closetStorageKey(userId));
    if (raw == null) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.map(asStoredClosetItem).filter(Boolean);
  } catch {
    return null;
  }
}

function writeStoredCloset(userId, items) {
  if (typeof localStorage === 'undefined') return 'Could not save the closet on this device.';
  try {
    localStorage.setItem(closetStorageKey(userId), JSON.stringify(items));
    return null;
  } catch (err) {
    return err?.message || 'Could not save the closet on this device.';
  }
}

export function withoutClosetPiece(fit, itemId) {
  if (!fit || typeof fit !== 'object' || !itemId) return { fit, changed: false };
  const next = { ...fit };
  let changed = false;
  Object.keys(next).forEach((slot) => {
    if (next[slot]?.id === itemId) {
      next[slot] = null;
      changed = true;
    }
  });
  return { fit: next, changed };
}

async function hydrateCloset(items) {
  return Promise.all((items || []).map(async (item) => {
    const stored = asStoredClosetItem(item);
    if (!stored) return null;
    let imageUrl = null;
    if (stored.photoRef) {
      try {
        imageUrl = await resolveVaultImage(stored.photoRef);
      } catch {
        imageUrl = stored.photoRef.startsWith('vault:') ? null : stored.photoRef;
      }
    }
    return { ...stored, imageUrl };
  })).then((rows) => rows.filter(Boolean));
}

async function readProfileCloset(userId) {
  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('wardrobe_closet')
      .eq('id', userId)
      .maybeSingle();
    if (error || !Array.isArray(data?.wardrobe_closet)) return null;
    return data.wardrobe_closet.map(asStoredClosetItem).filter(Boolean);
  } catch {
    return null;
  }
}

async function readWardrobeTable(userId) {
  try {
    const { data, error } = await supabase
      .from('wardrobe_items')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });
    if (error) return { items: [], error: error.message || 'Could not load your closet.' };
    const items = await Promise.all((data || []).map(async (row) => {
      const daysAgo = row.last_worn_at
        ? Math.floor((Date.now() - new Date(row.last_worn_at).getTime()) / (1000 * 60 * 60 * 24))
        : 99;
      const photoRef = row.image_url || null;
      return {
        id: row.id,
        category: row.category,
        brand: row.brand || 'Custom',
        name: row.name,
        hex: row.primary_color_hex,
        vibe: row.vibe_tag || 'classic',
        weather: row.weather_tag || 'all',
        lastWornDays: daysAgo,
        photoRef,
        imageUrl: await resolveVaultImage(photoRef),
      };
    }));
    return { items, error: null };
  } catch (err) {
    return { items: [], error: err?.message || 'Could not load your closet.' };
  }
}

export async function loadClosetState(userId) {
  const local = readStoredCloset(userId);
  if (local) return { items: await hydrateCloset(local), error: null };

  if (!userId) return { items: null, error: null };

  const profileItems = await readProfileCloset(userId);
  if (profileItems) {
    writeStoredCloset(userId, profileItems);
    return { items: await hydrateCloset(profileItems), error: null };
  }

  const remote = await readWardrobeTable(userId);
  if (remote.error) return { items: null, error: remote.error };
  if (!remote.items.length) return { items: null, error: null };
  return { items: remote.items, error: null };
}

export async function loadPersistedClosetItems(userId) {
  const state = await loadClosetState(userId);
  return state.items || [];
}

export function cleanBrand(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed || null;
}

export function skippedColumnNotice(columns) {
  const names = [...new Set((columns || []).filter(Boolean))];
  if (!names.length) return '';
  if (names.length === 1) {
    return `Saved to your closet. The ${names[0]} column could not be stored because it is missing from the schema cache.`;
  }
  return `Saved to your closet. These columns could not be stored because they are missing from the schema cache: ${names.join(', ')}.`;
}

export const WARDROBE_SCHEMA_FALLBACK_NOTICE = 'Saved on this device and in your profile closet. The wardrobe table could not store this piece because a column is missing from the schema cache.';

export const WARDROBE_LOCAL_FALLBACK_NOTICE = 'Saved on this device and in your profile closet.';

function isSchemaCacheColumnError(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const blob = `${error.message || ''} ${error.details || ''} ${error.hint || ''}`.toLowerCase();
  if (code === 'PGRST204') return true;
  return blob.includes('schema cache') || blob.includes('could not find the');
}

function unrecognizedColumn(error) {
  const blob = `${error?.message || ''} ${error?.details || ''} ${error?.hint || ''}`;
  const patterns = [
    /could not find the '([^']+)' column/i,
    /could not find the "([^"]+)" column/i,
    /column "([^"]+)" of relation "wardrobe_items"/i,
    /column '([^']+)' of relation 'wardrobe_items'/i,
  ];
  for (const pattern of patterns) {
    const match = blob.match(pattern);
    if (match?.[1]) return match[1];
  }
  return null;
}

function withCleanBrand(payload) {
  return {
    ...payload,
    brand: cleanBrand(payload?.brand),
  };
}

function isRlsError(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const blob = `${error.message || ''} ${error.details || ''} ${error.hint || ''}`.toLowerCase();
  return code === '42501'
    || blob.includes('row-level security')
    || blob.includes('row level security');
}

function isNetworkError(error) {
  if (!error) return false;
  const name = String(error.name || '');
  const blob = `${name} ${error.message || ''} ${error.details || ''}`.toLowerCase();
  if (name === 'AuthRetryableFetchError') return true;
  return blob.includes('failed to fetch')
    || blob.includes('networkerror')
    || blob.includes('network request failed')
    || blob.includes('network error')
    || blob.includes('load failed')
    || blob.includes('fetch failed')
    || blob.includes('econnrefused')
    || blob.includes('enotfound')
    || blob.includes('offline');
}

function needsLocalClosetFallback(error) {
  return isRlsError(error) || isNetworkError(error);
}

function localPieceId(fields) {
  if (fields?.id) return String(fields.id);
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `local-${Date.now()}`;
}

function asInsertedRow(item) {
  if (!item) return null;
  return {
    id: item.id,
    category: item.category,
    brand: item.brand,
    name: item.name,
    primary_color_hex: item.hex,
    vibe_tag: item.vibe,
    weather_tag: item.weather,
    image_url: item.photoRef,
  };
}

async function persistLocalClosetItem(userId, fields) {
  const item = asStoredClosetItem({
    id: localPieceId(fields),
    category: fields?.category,
    brand: cleanBrand(fields?.brand) || 'Custom',
    name: fields?.name,
    hex: fields?.hex,
    vibe: fields?.vibe,
    weather: fields?.weather,
    lastWornDays: 99,
    photoRef: fields?.imageUrl || fields?.photoRef || null,
  });
  if (!item) {
    return { item: null, localError: 'Could not save the closet on this device.' };
  }

  const local = readStoredCloset(userId);
  let profileItems = null;
  if (local == null && userId) profileItems = await readProfileCloset(userId);
  const base = local ?? profileItems ?? [];
  const next = [item, ...base.filter((entry) => entry.id !== item.id)];
  const localError = writeStoredCloset(userId, next);

  if (userId && (local != null || profileItems != null)) {
    try {
      await supabase
        .from('profiles')
        .update({ wardrobe_closet: next })
        .eq('id', userId);
    } catch {
      /* The device closet stays in place when the profile write fails. */
    }
  }

  return { item, localError };
}

function localInsertResult(saved, stripped = []) {
  const item = saved?.item || null;
  return {
    data: asInsertedRow(item),
    error: null,
    stripped,
    schemaError: false,
    localFallback: true,
    item,
  };
}

async function writeWardrobePayload(run, payload) {
  let attempt = withCleanBrand(payload);
  const stripped = [];
  let lastError = null;
  const maxTries = Object.keys(attempt).length + 1;

  for (let i = 0; i < maxTries; i += 1) {
    const { data, error } = await run(attempt);
    if (!error) {
      return { data: data ?? null, error: null, stripped, schemaError: false };
    }
    lastError = error;
    if (!isSchemaCacheColumnError(error)) {
      return { data: null, error, stripped, schemaError: false };
    }
    const column = unrecognizedColumn(error);
    if (!column || !Object.prototype.hasOwnProperty.call(attempt, column)) {
      return { data: null, error, stripped, schemaError: true };
    }
    const next = { ...attempt };
    delete next[column];
    stripped.push(column);
    if (!Object.keys(next).length) {
      return { data: null, error, stripped, schemaError: true };
    }
    attempt = next;
  }

  return { data: null, error: lastError, stripped, schemaError: true };
}

export async function insertWardrobeItem(userId, fields) {
  let user = null;
  try {
    const { data: { user: authUser }, error: authError } = await supabase.auth.getUser();
    if (authError || !authUser?.id) {
      return localInsertResult(await persistLocalClosetItem(userId, fields));
    }
    user = authUser;
  } catch {
    return localInsertResult(await persistLocalClosetItem(userId, fields));
  }

  const payload = withCleanBrand({
    user_id: user.id,
    category: fields?.category ?? null,
    brand: fields?.brand,
    name: fields?.name ?? null,
    primary_color_hex: fields?.hex ?? null,
    vibe_tag: fields?.vibe ?? null,
    weather_tag: fields?.weather ?? null,
    image_url: fields?.imageUrl ?? null,
  });
  try {
    const result = await writeWardrobePayload(
      (body) => supabase.from('wardrobe_items').insert(body).select().single(),
      payload,
    );
    if (!result.error || result.schemaError) return result;
    if (needsLocalClosetFallback(result.error)) {
      return localInsertResult(await persistLocalClosetItem(userId || user.id, fields), result.stripped);
    }
    return result;
  } catch (err) {
    if (isSchemaCacheColumnError(err)) {
      return {
        data: null,
        error: err,
        stripped: [],
        schemaError: true,
      };
    }
    if (needsLocalClosetFallback(err)) {
      return localInsertResult(await persistLocalClosetItem(userId || user.id, fields));
    }
    return {
      data: null,
      error: err,
      stripped: [],
      schemaError: false,
    };
  }
}

export async function updateWardrobeWearDates(items, lastWornAt) {
  const stripped = new Set();
  let firstError = null;
  let schemaError = false;

  for (const item of items || []) {
    if (!item?.id || String(item.id).startsWith('default-')) continue;
    const payload = withCleanBrand({
      last_worn_at: lastWornAt,
      brand: item.brand,
    });
    let result;
    try {
      result = await writeWardrobePayload(
        (body) => supabase.from('wardrobe_items').update(body).eq('id', item.id),
        payload,
      );
    } catch (err) {
      result = {
        error: err,
        stripped: [],
        schemaError: isSchemaCacheColumnError(err),
      };
    }
    (result.stripped || []).forEach((column) => stripped.add(column));
    if (result.error) {
      if (!firstError) firstError = result.error;
      if (result.schemaError) schemaError = true;
    }
  }

  return { error: firstError, schemaError, stripped: [...stripped] };
}

function keepStoredCloset(userId, stored) {
  if (readStoredCloset(userId) == null) writeStoredCloset(userId, stored);
}

export async function saveClosetSnapshot(userId, items, extraPatch = {}) {
  const stored = (items || []).map(asStoredClosetItem).filter(Boolean);
  const localError = writeStoredCloset(userId, stored);
  if (!userId) return { localError, remoteError: null };
  try {
    const { error } = await supabase
      .from('profiles')
      .update({ wardrobe_closet: stored, ...extraPatch })
      .eq('id', userId);
    if (error && !localError) keepStoredCloset(userId, stored);
    return { localError, remoteError: error || null };
  } catch (err) {
    if (!localError) keepStoredCloset(userId, stored);
    return { localError, remoteError: err };
  }
}

function storageObjectPath(url) {
  if (typeof url !== 'string') return null;
  const marker = '/wardrobe-photos/';
  const index = url.indexOf(marker);
  if (index < 0) return null;
  const path = url.slice(index + marker.length).split('?')[0].split('#')[0];
  if (!path) return null;
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

export async function deleteClosetItemMedia(item) {
  const errors = [];
  const refs = [item?.photoRef, item?.imageUrl].filter((value) => typeof value === 'string' && value);
  const slots = new Set();
  const paths = new Set();
  refs.forEach((ref) => {
    if (ref.startsWith('vault:')) slots.add(ref.slice('vault:'.length));
    const path = storageObjectPath(ref);
    if (path) paths.add(path);
  });

  for (const slot of slots) {
    try {
      await deleteEncryptedPhoto(slot);
    } catch (err) {
      errors.push(err?.message || 'Could not delete the photo from this device.');
    }
  }

  if (paths.size) {
    try {
      const { error } = await supabase.storage.from('wardrobe-photos').remove([...paths]);
      if (error) errors.push(error.message || 'Could not delete the photo from cloud storage.');
    } catch (err) {
      errors.push(err?.message || 'Could not delete the photo from cloud storage.');
    }
  }

  return errors;
}

export async function deleteClosetItemRow(userId, itemId) {
  if (!userId || !UUID_RE.test(String(itemId || ''))) return null;
  try {
    const { error } = await supabase
      .from('wardrobe_items')
      .delete()
      .eq('id', itemId)
      .eq('user_id', userId);
    return error || null;
  } catch (err) {
    return err;
  }
}
