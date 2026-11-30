import { useRef, useState } from 'react';
import { X, Upload, Lock } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { hasProAccess } from '../utils/entitlements';
import { saveEncryptedPhoto } from '../utils/localPhotoVault';
import {
  WARDROBE_LOCAL_FALLBACK_NOTICE,
  WARDROBE_SCHEMA_FALLBACK_NOTICE,
  cleanBrand,
  insertWardrobeItem,
  skippedColumnNotice,
} from '../utils/wardrobeCloset';

const SWATCH_PRESETS = [
  { name: 'Pure White', hex: '#F8F8F6' },
  { name: 'Heather Grey', hex: '#8E9399' },
  { name: 'Obsidian Black', hex: '#16181A' },
  { name: 'Tour Navy', hex: '#1B2A4A' },
  { name: 'Stone Khaki', hex: '#D6CFC2' },
  { name: 'Augusta Green', hex: '#1E6B4B' },
  { name: 'Sky Blue', hex: '#5B9BD5' },
  { name: 'Coral / Tropic', hex: '#E06D53' },
];

const VAULT_PREFIX = 'vault:';

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not compress that photo.'));
    reader.readAsDataURL(blob);
  });
}

async function decodeClosetPhoto(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close?.(),
      };
    } catch {
      /* Fall through to an Image element for formats the bitmap decoder rejects. */
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read that photo.'));
      el.src = objectUrl;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

async function compressClosetPhoto(file) {
  const decoded = await decodeClosetPhoto(file);
  try {
    const maxDimension = 900;
    const scale = Math.min(1, maxDimension / Math.max(decoded.width, decoded.height, 1));
    const width = Math.max(1, Math.round(decoded.width * scale));
    const height = Math.max(1, Math.round(decoded.height * scale));
    const canvas = typeof OffscreenCanvas === 'function'
      ? new OffscreenCanvas(width, height)
      : Object.assign(document.createElement('canvas'), { width, height });
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not prepare that photo.');
    ctx.drawImage(decoded.source, 0, 0, width, height);

    const blob = typeof canvas.convertToBlob === 'function'
      ? await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 })
      : await new Promise((resolve, reject) => {
          canvas.toBlob(
            (result) => (result ? resolve(result) : reject(new Error('Could not compress that photo.'))),
            'image/jpeg',
            0.82,
          );
        });
    const dataUrl = await blobToDataUrl(blob);
    if (!dataUrl.startsWith('data:image/')) throw new Error('Could not compress that photo.');
    return { blob, dataUrl };
  } finally {
    decoded.cleanup();
  }
}

async function uploadClosetPhoto(userId, blob) {
  const online = typeof navigator === 'undefined' || navigator.onLine !== false;
  if (!userId || !online) return null;

  try {
    const filePath = `${userId}/${Date.now()}.jpg`;
    const { error } = await supabase.storage
      .from('wardrobe-photos')
      .upload(filePath, blob, { contentType: 'image/jpeg', upsert: false });
    if (error) return null;
    const { data } = supabase.storage.from('wardrobe-photos').getPublicUrl(filePath);
    return data?.publicUrl || null;
  } catch {
    return null;
  }
}

async function storeClosetPhoto({ blob, dataUrl, userId }) {
  const remoteUrl = await uploadClosetPhoto(userId, blob);
  if (remoteUrl) {
    return { persistUrl: remoteUrl, displayUrl: remoteUrl, notice: '' };
  }

  const slotId = `wardrobe-${crypto.randomUUID()}`;
  try {
    await saveEncryptedPhoto(slotId, dataUrl, { kind: 'wardrobe-item' });
  } catch {
    throw new Error('Could not store this photo on this device or in the cloud. The piece was not saved.');
  }

  const triedCloud = Boolean(userId) && (typeof navigator === 'undefined' || navigator.onLine !== false);
  return {
    persistUrl: `${VAULT_PREFIX}${slotId}`,
    displayUrl: dataUrl,
    notice: triedCloud
      ? 'Cloud photo storage is unavailable. Photo saved on this device.'
      : 'Photo saved on this device.',
  };
}

function savedPiece(row, imageUrl, photoRef = null) {
  return {
    id: row.id,
    category: row.category,
    brand: row.brand,
    name: row.name,
    hex: row.hex,
    vibe: row.vibe,
    weather: row.weather,
    lastWornDays: 99,
    imageUrl,
    photoRef,
  };
}

export default function AddClosetModal({ userId, currentCount, onClose, onSaved, onNotice, onTriggerPaywall }) {
  const { profile } = useAuth();
  const isPro = hasProAccess(profile);
  const [category, setCategory] = useState('top');
  const [brand, setBrand] = useState('');
  const [name, setName] = useState('');
  const [hex, setHex] = useState('#1B2A4A');
  const [vibe, setVibe] = useState('classic');
  const [weather, setWeather] = useState('all');
  const [photoBlob, setPhotoBlob] = useState(null);
  const [photoPreview, setPhotoPreview] = useState('');
  const [compressing, setCompressing] = useState(false);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const pickSeq = useRef(0);

  const handlePhotoSelect = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.type && !file.type.startsWith('image/')) {
      setFormError('Choose a photo.');
      return;
    }

    const pickId = pickSeq.current + 1;
    pickSeq.current = pickId;
    setCompressing(true);
    setFormError('');
    try {
      const compressed = await compressClosetPhoto(file);
      if (pickSeq.current !== pickId) return;
      setPhotoBlob(compressed.blob);
      setPhotoPreview(compressed.dataUrl);
    } catch (err) {
      if (pickSeq.current !== pickId) return;
      setPhotoBlob(null);
      setPhotoPreview('');
      setFormError(err?.message || 'Could not read that photo.');
    } finally {
      if (pickSeq.current === pickId) setCompressing(false);
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!isPro && currentCount >= 20) {
      onTriggerPaywall('Unlimited Closet Items (20-Item Clubhouse Cap Reached)');
      return;
    }
    if (compressing) {
      setFormError('Wait for the photo to finish, then save.');
      return;
    }

    setSaving(true);
    setFormError('');

    try {
      let persistUrl = null;
      let displayUrl = null;
      let photoNotice = '';

      if (photoBlob && photoPreview && isPro) {
        const stored = await storeClosetPhoto({ blob: photoBlob, dataUrl: photoPreview, userId });
        persistUrl = stored.persistUrl;
        displayUrl = stored.displayUrl;
        photoNotice = stored.notice;
      }

      const storedBrand = cleanBrand(brand);
      const piece = {
        category,
        brand: storedBrand,
        name: name.trim(),
        hex,
        vibe,
        weather,
      };
      const displayBrand = storedBrand || 'Custom';
      let status = photoNotice;

      const result = await insertWardrobeItem(userId, {
        ...piece,
        imageUrl: persistUrl,
      });

      if (result?.localFallback) {
        const saved = result.item || result.data;
        status = [WARDROBE_LOCAL_FALLBACK_NOTICE, photoNotice].filter(Boolean).join(' ');
        onSaved(savedPiece({
          id: saved?.id || crypto.randomUUID(),
          category: saved?.category || piece.category,
          brand: saved?.brand || displayBrand,
          name: saved?.name || piece.name,
          hex: saved?.hex || saved?.primary_color_hex || piece.hex,
          vibe: saved?.vibe || saved?.vibe_tag || piece.vibe,
          weather: saved?.weather || saved?.weather_tag || piece.weather,
        }, displayUrl, persistUrl), status);
      } else if (result?.data) {
        const skipped = skippedColumnNotice(result.stripped);
        status = [skipped, photoNotice].filter(Boolean).join(' ');
        onSaved(savedPiece({
          id: result.data.id,
          category: result.data.category || piece.category,
          brand: result.data.brand || displayBrand,
          name: result.data.name || piece.name,
          hex: result.data.primary_color_hex || piece.hex,
          vibe: result.data.vibe_tag || piece.vibe,
          weather: result.data.weather_tag || piece.weather,
        }, displayUrl || result.data.image_url, persistUrl || result.data.image_url), status);
      } else if (result?.schemaError) {
        status = [WARDROBE_SCHEMA_FALLBACK_NOTICE, photoNotice].filter(Boolean).join(' ');
        onSaved(savedPiece({
          id: crypto.randomUUID(),
          ...piece,
          brand: displayBrand,
        }, displayUrl, persistUrl), status);
      } else {
        throw new Error(result?.error?.message || 'Could not save this piece. Try again.');
      }

      if (status) onNotice?.(status);
      setSaving(false);
      onClose();
    } catch (err) {
      setFormError(err?.message || 'Could not save this piece. Try again.');
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/65 flex items-end sm:items-center justify-center p-4">
      <form
        onSubmit={handleSave}
        className="w-full max-w-md rounded-3xl p-5 border space-y-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-base">Add to Closet ({currentCount}/{isPro ? '∞' : '20'})</h3>
          <button type="button" onClick={onClose} className="p-1 opacity-75 hover:opacity-100"><X size={18} /></button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-xs block mb-1" style={{ color: 'var(--text-secondary)' }}>Category</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full rounded-xl px-3 py-2 text-sm border"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              <option value="top">Polo / Top</option>
              <option value="bottom">Pants / Shorts</option>
              <option value="layer">Quarter-Zip / Vest</option>
              <option value="shoes">Golf Shoes</option>
              <option value="hat">Hat / Visor</option>
              <option value="belt">Belt</option>
            </select>
          </div>
          <div>
            <label className="text-xs block mb-1" style={{ color: 'var(--text-secondary)' }}>Brand</label>
            <input
              type="text"
              placeholder="e.g., TravisMathew, Waddle"
              value={brand}
              onChange={(e) => setBrand(e.target.value)}
              className="w-full rounded-xl px-3 py-2 text-sm border"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            />
          </div>
        </div>

        <div>
          <label className="text-xs block mb-1" style={{ color: 'var(--text-secondary)' }}>Item Name</label>
          <input
            type="text"
            required
            placeholder="e.g., Navy Performance Polo"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-xl px-3 py-2 text-sm border"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          />
        </div>

        <div>
          <label className="text-xs block mb-1.5" style={{ color: 'var(--text-secondary)' }}>Color Swatch (No-Pictures Mode)</label>
          <div className="flex flex-wrap gap-2">
            {SWATCH_PRESETS.map((s) => (
              <button
                key={s.hex}
                type="button"
                onClick={() => setHex(s.hex)}
                title={s.name}
                className={`w-7 h-7 rounded-full border-2 transition ${hex === s.hex ? 'scale-110 border-emerald-500' : 'border-transparent'}`}
                style={{ backgroundColor: s.hex }}
              />
            ))}
          </div>
        </div>

        {isPro ? (
          <div className="space-y-2">
            {photoPreview ? (
              <img
                src={photoPreview}
                alt="Closet photo preview"
                className="h-20 w-20 rounded-xl border object-cover"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            ) : null}
            <div className="grid grid-cols-2 gap-2">
              <label
                className="flex min-h-[44px] cursor-pointer items-center justify-center rounded-xl px-3 text-sm font-semibold text-white"
                style={{ backgroundColor: 'var(--accent-emerald)' }}
              >
                Take Photo
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="sr-only"
                  onChange={handlePhotoSelect}
                />
              </label>
              <label
                className="flex min-h-[44px] cursor-pointer items-center justify-center rounded-xl border px-3 text-sm font-semibold"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
              >
                Choose Photo
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={handlePhotoSelect}
                />
              </label>
            </div>
            {compressing ? (
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Preparing photo…</p>
            ) : null}
          </div>
        ) : (
          <button
            type="button"
            onClick={() => onTriggerPaywall('Pictures Mode Flat-Lay Uploads')}
            className="flex min-h-[44px] w-full items-center justify-between rounded-xl border border-dashed p-3 text-left"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
          >
            <span className="flex items-center gap-2 text-xs">
              <Upload size={15} /> Photos
            </span>
            <span className="flex items-center gap-1 text-[11px] font-semibold text-amber-500">
              <Lock size={12} /> Tour Pro
            </span>
          </button>
        )}

        {formError ? (
          <p role="alert" className="text-sm font-medium text-red-400">{formError}</p>
        ) : null}

        <button
          type="submit"
          disabled={saving || compressing}
          className="min-h-[44px] w-full rounded-xl py-3 text-sm font-semibold text-white disabled:opacity-60"
          style={{ backgroundColor: 'var(--accent-emerald)' }}
        >
          {saving ? 'Saving...' : 'Save to Closet'}
        </button>
      </form>
    </div>
  );
}
