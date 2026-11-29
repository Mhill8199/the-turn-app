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
  const tone = label.startsWith('GHIN') ? '#10B981' : label.includes('GPS') ? '#FACC15' : '#D4AF37';
  return (
    <span
      className="inline-flex min-h-[28px] max-w-full items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider"
      style={{ borderColor: tone, color: tone }}
    >
      {label}
    </span>
  );
}
