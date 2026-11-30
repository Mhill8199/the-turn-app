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

export async function saveClosetSnapshot(userId, items, extraPatch = {}) {
  const stored = (items || []).map(asStoredClosetItem).filter(Boolean);
  const localError = writeStoredCloset(userId, stored);
  if (!userId) return { localError, remoteError: null };
  try {
    const { error } = await supabase
      .from('profiles')
      .update({ wardrobe_closet: stored, ...extraPatch })
      .eq('id', userId);
    return { localError, remoteError: error || null };
  } catch (err) {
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
