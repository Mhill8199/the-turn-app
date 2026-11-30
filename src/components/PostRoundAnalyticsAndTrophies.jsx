import { useEffect, useState } from 'react';
import { Trophy, Award, Crosshair, Flame } from 'lucide-react';
import SocialScorecardGenerator from './SocialScorecardGenerator';
import { useAuth } from '../context/AuthContext';
import { hasProAccess } from '../utils/entitlements';
import { saveCompletedRound, updateCompletedRound } from '../utils/completedRounds';
import { postScoreToGhin } from '../utils/ghinSync';

export function persistPostRound(round, userId) {
  if (!round || typeof round !== 'object') return null;
  return saveCompletedRound(round, userId);
}

function RadialGauge({ label, valueText, percent, strokeColor = '#10B981', sublabel }) {
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, percent));
  const dashOffset = circumference - (clamped / 100) * circumference;

  return (
    <div className="flex flex-col items-center p-3 rounded-3xl bg-zinc-900/80 border border-zinc-800">
      <div className="relative w-22 h-22 flex items-center justify-center">
        <svg className="w-20 h-20 -rotate-90" viewBox="0 0 84 84">
          <circle cx="42" cy="42" r={radius} stroke="#27272A" strokeWidth="7" fill="none" />
          <circle
            cx="42"
            cy="42"
            r={radius}
            stroke={strokeColor}
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            fill="none"
          />
        </svg>
        <span className="absolute text-sm font-black text-white tabular-nums">{valueText}</span>
      </div>
      <span className="mt-1 text-[11px] font-bold text-zinc-200">{label}</span>
      {sublabel && <span className="text-[10px] text-zinc-400">{sublabel}</span>}
    </div>
  );
}

export default function PostRoundAnalyticsAndTrophies({
  strokesGainedTotal = null,
  girPercent = null,
  firPercent = null,
  topClubs = [],
  completedRound = null,
  onOpenPaywall,
}) {
  const { user, profile } = useAuth();
  const proAccess = hasProAccess(profile);
  const achievements = Array.isArray(completedRound?.achievements) ? completedRound.achievements : [];
  const [posted, setPosted] = useState(Boolean(completedRound?.ghinPosted));
  const [postError, setPostError] = useState('');
  const [posting, setPosting] = useState(false);
  const postGhin = async () => {
    if (!completedRound) return;
    setPosting(true);
    setPostError('');
    const result = await postScoreToGhin(completedRound);
    setPosting(false);
    if (result?.error || result?.posted !== true) {
      setPostError(result?.error || 'Could not post this score to GHIN.');
      return;
    }
    setPosted(true);
    await updateCompletedRound({
      ...completedRound,
      ghinPosted: true,
      ghinPostedAt: result.ghin_posted_at || new Date().toISOString(),
      ghinReceipt: result.receipt || null,
    }, user?.id);
  };

  useEffect(() => {
    if (completedRound) persistPostRound(completedRound, user?.id);
  }, [completedRound, user?.id]);

  return (
    <div className="space-y-5 pb-6">
      {/* Radial Performance Gauges */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-extrabold uppercase tracking-wider flex items-center gap-1.5">
            <Crosshair size={15} className="text-emerald-400" /> Round Dispersion & Strokes Gained
          </h3>
          <span className="text-[11px] font-mono text-emerald-400">VS 10 HCP</span>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          {proAccess ? (
          <RadialGauge
            label="Strokes Gained"
            valueText={strokesGainedTotal == null ? '—' : strokesGainedTotal}
            percent={0}
            strokeColor="#10B981"
            sublabel={strokesGainedTotal == null ? 'Not recorded' : 'Total Round'}
          />
          ) : (
            <button
              type="button"
              onClick={() => onOpenPaywall?.('Advanced Strokes Gained')}
              className="flex min-h-[44px] flex-col items-center justify-center rounded-3xl border border-zinc-800 bg-zinc-900/80 p-3 text-xs font-bold text-zinc-200"
            >
              Advanced Strokes Gained
            </button>
          )}
          <RadialGauge
            label="Greens (GIR)"
            valueText={girPercent == null ? '—' : `${girPercent}%`}
            percent={girPercent == null ? 0 : girPercent}
            strokeColor="#38BDF8"
            sublabel={girPercent == null ? 'Not recorded' : 'Recorded holes'}
          />
          <RadialGauge
            label="Fairways (FIR)"
            valueText={firPercent == null ? '—' : `${firPercent}%`}
            percent={firPercent == null ? 0 : firPercent}
            strokeColor="#F59E0B"
            sublabel={firPercent == null ? 'Not recorded' : 'Recorded drives'}
          />
        </div>
      </section>

      {/* Top-Two Clubs Highlight */}
      {topClubs.length > 0 ? (
      <section className="p-4 rounded-3xl bg-zinc-900/90 border border-zinc-800 space-y-2.5">
        <div className="text-xs font-extrabold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
          <Flame size={14} /> Top-Two Money Clubs Today
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          {topClubs.map((item, idx) => (
            <div key={idx} className="p-3 rounded-xl bg-black/60 border border-zinc-800">
              <div className="text-[10px] font-mono text-zinc-400">#{idx + 1} PERFORMER</div>
              <div className="text-xs font-black text-white mt-0.5">{item.club}</div>
              <div className="text-[11px] font-bold mt-1 tabular-nums" style={{ color: '#10B981' }}>
                {item.proximity} • {item.strokesGained}
              </div>
            </div>
          ))}
        </div>
      </section>
      ) : null}

      {/* 3D Foil Trophy Room Cards */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-extrabold uppercase tracking-wider flex items-center gap-1.5">
            <Trophy size={15} style={{ color: '#D4AF37' }} /> Trophy Room
          </h3>
        </div>

        <div className="space-y-3">
          {achievements.length ? achievements.map((card) => (
            <div key={card.id} className="rounded-3xl border border-[#D4AF37]/60 bg-zinc-950/95 p-4 flex items-center justify-between">
              <div>
                <span className="text-[9px] font-mono font-black tracking-widest uppercase px-2 py-0.5 rounded bg-white/10" style={{ color: '#D4AF37' }}>
                  {card.isNew ? 'NEW' : 'EARNED'}
                </span>
                <div className="text-base font-black text-white mt-1.5">{card.title}</div>
              </div>
              <Award size={32} style={{ color: '#D4AF37' }} />
            </div>
          )) : (
            <p className="text-xs text-zinc-400">No achievements on this round.</p>
          )}
        </div>
      </section>

      {profile?.ghin_verified === true && completedRound ? (
        posted ? (
          <p className="text-center text-sm font-semibold text-gold">Posted to GHIN</p>
        ) : (
          <button type="button" disabled={posting} onClick={postGhin} className="min-h-[44px] w-full rounded-full bg-turn text-sm font-semibold text-[var(--on-accent)] active:scale-[0.98]">
            {posting ? 'Posting...' : 'Post to GHIN'}
          </button>
        )
      ) : null}
      {postError ? <p className="text-sm text-[#EF4444]">{postError}</p> : null}
      <SocialScorecardGenerator />
    </div>
  );
}