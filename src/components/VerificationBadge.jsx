const EM = '\u2014';

/** Official GHIN only when ghin_verified is true. A stored number is not verification. */
export function resolveVerification(source) {
  const profile = source && typeof source === 'object' ? source : {};
  if (profile.ghin_verified === true) return 'Official GHIN Verified';
  const gpsRounds = Number(profile.gps_verified_rounds ?? profile.gps_round_count);
  if (profile.handicap_source === 'turn_gps' || (Number.isFinite(gpsRounds) && gpsRounds >= 3)) {
    return 'Turn GPS-Verified';
  }
  return 'Vouched Casual';
}

export function verificationRank(source) {
  const label = typeof source === 'string' ? source : resolveVerification(source);
  if (label.includes('GHIN') && label !== 'Vouched Casual') return 2;
  if (label.includes('GPS')) return 1;
  return 0;
}

export function meetsVerificationTier(profile, required) {
  const need = required === 'ghin' || required === 'official' ? 2 : (required === 'turn_gps' ? 1 : 0);
  return verificationRank(profile) >= need;
}

export function indexLabel(profile) {
  const keys = ['handicap_index', 'handicapIndex', 'ghin_index', 'player_index', 'index'];
  for (const key of keys) {
    const value = Number(profile?.[key]);
    if (Number.isFinite(value)) return value.toFixed(1);
  }
  return EM;
}

export default function VerificationBadge({ label = 'Vouched Casual' }) {
  const ghin = String(label).includes('GHIN');
  const gps = String(label).includes('GPS');
  const tone = ghin ? '#F59E0B' : gps ? '#10B981' : '#94A3B8';
  const background = ghin ? 'rgba(245, 158, 11, 0.16)' : gps ? 'rgba(16, 185, 129, 0.16)' : '#1E293B';
  const border = ghin || gps ? tone : '#64748B';
  return (
    <span
      className="inline-flex min-h-[28px] max-w-full items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider"
      style={{ borderColor: border, color: tone, backgroundColor: background }}
    >
      {label}
    </span>
  );
}
