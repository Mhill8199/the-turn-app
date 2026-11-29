const EM = '\u2014';

function textOf(value) {
  if (value == null) return '';
  return String(value).trim();
}

/** One of the three real tiers. Never invents a GHIN number. */
export function resolveVerification(source, { gpsOnDevice = false } = {}) {
  const profile = source && typeof source === 'object' ? source : {};
  const tier = textOf(profile.verification_tier || profile.verify_tier || profile.verification || profile.badge).toLowerCase();
  const hasGhin = profile.ghin_verified === true
    || Boolean(textOf(profile.ghin_id))
    || Boolean(textOf(profile.ghin_number))
    || Boolean(textOf(profile.ghin))
    || tier.includes('ghin');
  if (hasGhin) return 'GHIN Verified';
  const hasGps = profile.gps_verified === true
    || profile.turn_gps_verified === true
    || Boolean(textOf(profile.gps_verified_at))
    || tier.includes('gps')
    || gpsOnDevice;
  if (hasGps) return 'Turn GPS-Verified';
  return 'Vouched';
}

export function indexLabel(profile) {
  const keys = ['handicap_index', 'handicapIndex', 'ghin_index', 'player_index', 'index'];
  for (const key of keys) {
    const value = Number(profile?.[key]);
    if (Number.isFinite(value)) return value.toFixed(1);
  }
  return EM;
}

export default function VerificationBadge({ label = 'Vouched' }) {
  const ghin = label.startsWith('GHIN');
  const gps = label.includes('GPS');
  const tone = ghin ? '#D4AF37' : gps ? '#10B981' : '#F4F7F5';
  const background = ghin ? 'rgba(212, 175, 55, 0.16)' : gps ? 'rgba(16, 185, 129, 0.16)' : '#131715';
  const border = ghin || gps ? tone : 'rgba(255,255,255,0.22)';
  return (
    <span
      className="inline-flex min-h-[28px] max-w-full items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider"
      style={{ borderColor: border, color: tone, backgroundColor: background }}
    >
      {label}
    </span>
  );
}
