import { useRef, useState } from 'react';
import VerificationBadge from './VerificationBadge';
import CourseAddressLine from './CourseAddressLine';
import { divisionLabel, formatIndex } from '../utils/matchmaking';

const JOIN_AT = 100;

function messageAuthor(message) {
  return String(message?.user_id || message?.author_id || message?.profile_id || '').trim();
}

function PeopleAndChat({ card, renderMenu }) {
  const members = Array.isArray(card?.members) ? card.members : [];
  const messages = Array.isArray(card?.messages) ? card.messages : (Array.isArray(card?.chat) ? card.chat : []);
  if (!members.length && !messages.length) return null;
  return (
    <div className="mt-3 space-y-1">
      {members.map((member, index) => (
        <div key={member.id || member.user_id || `member-${index}`} className="flex items-center justify-between gap-2">
          <p className="text-sm">{member.display_name || 'Golfer'}</p>
          {typeof renderMenu === 'function' ? renderMenu({
            id: member.id || member.user_id,
            user_id: member.user_id,
            content_type: 'member',
          }) : null}
        </div>
      ))}
      {messages.map((message, index) => (
        <div key={message.id || `chat-${index}`} className="flex items-start justify-between gap-2">
          <p className="text-sm text-white/80">{message.body || message.text || message.message || 'Message'}</p>
          {typeof renderMenu === 'function' ? renderMenu({
            id: message.id,
            user_id: messageAuthor(message),
            content_type: 'chat',
          }) : null}
        </div>
      ))}
    </div>
  );
}

function stampStyle(amount, side) {
  const progress = Math.max(0, Math.min(1, amount));
  return {
    opacity: progress,
    transform: `scale(${0.86 + progress * 0.14}) rotate(${side === 'join' ? -8 : 8}deg)`,
  };
}

export default function FoursomeSwipeDeck({
  cards = [],
  matchActive = false,
  onJoin,
  onPass,
  joined = null,
  onLaunch,
  renderMenu,
}) {
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const startRef = useRef(null);
  const card = cards[0] || null;

  const finish = (x) => {
    setDragging(false);
    startRef.current = null;
    if (!card) {
      setDragX(0);
      return;
    }
    if (x >= JOIN_AT) {
      setDragX(0);
      onJoin?.(card);
      return;
    }
    if (x <= -JOIN_AT) {
      setDragX(0);
      onPass?.(card);
      return;
    }
    setDragX(0);
  };

  if (joined) {
    return (
      <div className="rounded-3xl border border-[#10B981] bg-[#131715] p-5 text-white">
        <div className="flex items-start justify-between gap-2">
          <p className="text-lg font-bold text-[#10B981]">You&apos;re In!</p>
          {typeof renderMenu === 'function' ? (
            <div onPointerDown={(event) => event.stopPropagation()}>{renderMenu(joined)}</div>
          ) : null}
        </div>
        <p className="mt-1 text-sm text-white/70">{joined.courseName || 'Foursome'} is on your card.</p>
        <CourseAddressLine course={{ ...joined, name: joined.courseName }} tone="dark" className="mt-2" />
        <PeopleAndChat card={joined} renderMenu={renderMenu} />
        <button
          type="button"
          onClick={() => onLaunch?.(joined)}
          className="mt-4 min-h-[44px] w-full rounded-full bg-[#10B981] text-sm font-semibold text-[#0B0D0C]"
        >
          Launch into Round
        </button>
      </div>
    );
  }

  if (!card) {
    return (
      <div className="rounded-3xl border border-white/10 bg-[#131715] p-4 text-sm text-white/70">
        No open foursomes match this division and course.
      </div>
    );
  }

  const openSpots = Math.max(0, Number(card.spotsTotal) - Number(card.spotsFilled));
  const tilt = Math.max(-12, Math.min(12, dragX / 12));
  const joinAmount = Math.max(0, dragX / JOIN_AT);
  const passAmount = Math.max(0, -dragX / JOIN_AT);

  return (
    <article
      className="relative touch-none select-none rounded-3xl border border-white/10 bg-[#131715] p-4 text-white"
      style={{
        transform: `translateX(${dragX}px) rotate(${tilt}deg)`,
        transition: dragging ? 'none' : 'transform 180ms ease',
      }}
      onPointerDown={(event) => {
        startRef.current = { x: event.clientX, id: event.pointerId };
        setDragging(true);
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!startRef.current || startRef.current.id !== event.pointerId) return;
        setDragX(event.clientX - startRef.current.x);
      }}
      onPointerUp={(event) => finish(event.clientX - (startRef.current?.x || event.clientX))}
      onPointerCancel={() => finish(0)}
    >
      <div
        className="pointer-events-none absolute left-4 top-4 rounded-xl border-2 border-[#10B981] px-2 py-1 text-xs font-black tracking-wider text-[#10B981]"
        style={stampStyle(joinAmount, 'join')}
      >
        JOIN FOURSOME
      </div>
      <div
        className="pointer-events-none absolute right-4 top-4 rounded-xl border-2 border-[#FF7F6E] px-2 py-1 text-xs font-black tracking-wider text-[#FF7F6E]"
        style={stampStyle(passAmount, 'pass')}
      >
        PASS
      </div>
      <div className="relative z-10 flex items-start justify-between gap-2">
        <h2 className="text-lg font-semibold">{card.courseName || 'Course name pending'}</h2>
        {typeof renderMenu === 'function' ? (
          <div onPointerDown={(event) => event.stopPropagation()}>{renderMenu(card)}</div>
        ) : null}
      </div>
      <CourseAddressLine course={{ ...card, name: card.courseName }} tone="dark" className="mt-2" />
      {Number.isFinite(Number(card.distanceMiles)) ? (
        <p className="mt-1 text-sm tabular-nums text-white/70">{Number(card.distanceMiles).toFixed(1)} mi</p>
      ) : null}
      <p className="mt-1 text-sm tabular-nums text-white/80">{card.teeTime || 'Tee time pending'}</p>
      <p className="mt-2 text-sm font-semibold tabular-nums text-[#10B981]">
        {openSpots} of {card.spotsTotal || 4} Spots Open
      </p>
      <p className="mt-2 text-sm">Host {card.hostName || 'Host pending'}</p>
      <PeopleAndChat card={card} renderMenu={renderMenu} />
      <p className="text-sm tabular-nums text-white/70">
        Handicap {formatIndex(card.handicap) || '—'}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <span className="inline-flex min-h-[28px] items-center rounded-full border border-white/15 bg-[#0B0D0C] px-2 text-[10px] font-semibold uppercase tracking-wider text-white">
          {divisionLabel(card.division)}
        </span>
        {matchActive ? (
          <span className="inline-flex min-h-[28px] items-center rounded-full border border-[#10B981] bg-[#10B981]/15 px-2 text-[10px] font-semibold uppercase tracking-wider text-[#10B981]">
            ±15% Skill Match
          </span>
        ) : null}
        <VerificationBadge label={card.verification || 'Vouched'} />
      </div>
      <div className="mt-4 flex gap-2">
        <button
          type="button"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => finish(-JOIN_AT)}
          className="min-h-[44px] flex-1 rounded-full border border-[#FF7F6E] text-sm font-semibold text-[#FF7F6E]"
        >
          Pass
        </button>
        <button
          type="button"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => finish(JOIN_AT)}
          className="min-h-[44px] flex-1 rounded-full bg-[#10B981] text-sm font-semibold text-[#0B0D0C]"
        >
          Join
        </button>
      </div>
    </article>
  );
}
