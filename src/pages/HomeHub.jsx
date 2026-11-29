import { Compass, MapPin, Shirt, Users } from 'lucide-react';
import VeteranOwnedBadge from '../components/VeteranOwnedBadge';

const cardClass = 'w-full min-h-[44px] rounded-3xl border p-4 text-left';

export default function HomeHub({
  roundInProgress = false,
  courseName = '',
  onPlayRound,
  onFindCourse,
  onFoursome,
  onSocialClub,
  onPrep,
}) {
  return (
    <div className="space-y-3 pb-4 text-white">
      <section className="rounded-3xl border border-white/10 bg-[#0B0D0C] p-4">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-[#10B981]">The Turn</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">Where to next?</h1>
        <p className="mt-1 text-sm text-white/70">Pick a round, a course, or your group. Scoring stays on the play screen.</p>
      </section>

      <button
        type="button"
        onClick={onPlayRound}
        className={`${cardClass} bg-[#10B981] text-[#0B0D0C] border-[#10B981]`}
      >
        <div className="flex items-start gap-3">
          <Compass size={22} className="mt-0.5 shrink-0" />
          <span className="min-w-0">
            <span className="block text-[11px] font-semibold uppercase tracking-wider">Play Round</span>
            <span className="mt-0.5 block text-xl font-bold">
              {roundInProgress ? 'Resume round' : 'Open round setup'}
            </span>
            <span className="mt-1 block text-sm font-medium tabular-nums">
              {roundInProgress
                ? (courseName || 'In progress')
                : 'Tees, hole, and live scoring open on Play'}
            </span>
          </span>
        </div>
      </button>

      <button
        type="button"
        onClick={onFindCourse}
        className={`${cardClass} border-white/15 bg-[#0B0D0C]`}
      >
        <span className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[#10B981]">
          <MapPin size={16} /> Find a Course Nearby
        </span>
        <span className="mt-1 block text-lg font-semibold">Golf Intelligence</span>
        <span className="mt-1 block text-sm text-white/70">City, state, and mileage. Nearest courses first.</span>
      </button>

      <button
        type="button"
        onClick={onFoursome}
        className={`${cardClass} border-white/15 bg-[#0B0D0C]`}
      >
        <span className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[#D4AF37]">
          <Users size={16} /> Foursome & Tee Times
        </span>
        <span className="mt-1 block text-lg font-semibold">Open tee times</span>
        <span className="mt-1 block text-sm text-white/70">Post a time or claim a seat with a TURN- code.</span>
      </button>

      <button
        type="button"
        onClick={onSocialClub}
        className={`${cardClass} border-white/15 bg-[#0B0D0C]`}
      >
        <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#D4AF37]">Social Club</span>
        <span className="mt-1 block text-lg font-semibold">Clubhouse & playing partners</span>
        <span className="mt-1 block text-sm text-white/70">Completed rounds and people to invite.</span>
      </button>

      <button
        type="button"
        onClick={onPrep}
        className={`${cardClass} border-white/15 bg-[#0B0D0C]`}
      >
        <span className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[#10B981]">
          <Shirt size={16} /> Course Fit & Prep
        </span>
        <span className="mt-1 block text-lg font-semibold">Wardrobe and stock bag</span>
        <span className="mt-1 block text-sm text-white/70">Lay out the fit and check the bag before you tee off.</span>
      </button>

      <footer className="pt-2">
        <VeteranOwnedBadge />
      </footer>
    </div>
  );
}
