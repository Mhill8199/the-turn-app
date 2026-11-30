import { useMemo, useState } from 'react';
import {
  CUSTOM_GOLF_BALL,
  filterPopularGolfBalls,
  findPopularGolfBall,
  normalizeGolfBallFinish,
} from '../data/popularGolfBalls';

function Badge({ children, active = false }) {
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${active ? 'border-turn bg-turn text-[var(--on-accent)]' : 'border-line text-muted'}`}>
      {children}
    </span>
  );
}

function BallBadges({ ball, finish, selected }) {
  return (
    <span className="mt-1 flex flex-wrap gap-1">
      <Badge>{ball.category}</Badge>
      <Badge>{ball.feel}</Badge>
      <Badge>{`Compression ${ball.compression}`}</Badge>
      {selected ? <Badge active>{finish}</Badge> : null}
    </span>
  );
}

export default function GolfBallPicker({
  balls,
  categories,
  finishes,
  model,
  onModelChange,
  customBrand,
  onCustomBrand,
  customModel,
  onCustomModel,
  finish,
  onFinish,
}) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const finishLabel = normalizeGolfBallFinish(finish);
  const catalog = Array.isArray(balls) ? balls : [];
  const categoryNames = Array.isArray(categories) ? categories : [];
  const finishNames = Array.isArray(finishes) ? finishes : [];
  const matches = useMemo(
    () => filterPopularGolfBalls(catalog, { query, category }),
    [catalog, query, category],
  );
  const groups = categoryNames
    .map((name) => ({ name, balls: matches.filter((ball) => ball.category === name) }))
    .filter((group) => group.balls.length > 0);
  const selected = model === CUSTOM_GOLF_BALL ? null : findPopularGolfBall(model);
  const savedOutsideList = model && model !== CUSTOM_GOLF_BALL && !selected;

  return (
    <div>
      <label className="block text-xs text-muted">
        Select Golf Ball
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search balls, e.g. supersoft"
          aria-label="Select Golf Ball"
          className="mt-1 min-h-[44px] w-full rounded-2xl border border-line bg-canvas px-3 text-sm text-ink"
        />
      </label>
      <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Ball category">
        <button
          type="button"
          onClick={() => {
            setCategory('all');
            setQuery('');
          }}
          className={`min-h-[44px] rounded-full border px-3 text-xs font-semibold active:scale-[0.98] ${category === 'all' && !query.trim() ? 'border-turn bg-turn text-[var(--on-accent)]' : 'border-line text-ink'}`}
        >
          All
        </button>
        {categoryNames.map((name) => (
          <button
            key={name}
            type="button"
            onClick={() => {
              setCategory(name);
              setQuery('');
            }}
            className={`min-h-[44px] rounded-full border px-3 text-xs font-semibold active:scale-[0.98] ${category === name && !query.trim() ? 'border-turn bg-turn text-[var(--on-accent)]' : 'border-line text-ink'}`}
          >
            {name}
          </button>
        ))}
      </div>
      {selected ? (
        <div className="mt-2">
          <BallBadges ball={selected} finish={finishLabel} selected />
        </div>
      ) : null}
      <div className="mt-2 max-h-80 space-y-3 overflow-y-auto">
        {groups.map((group) => (
          <div key={group.name}>
            <p className="px-1 text-[10px] font-semibold uppercase tracking-wider text-muted">{group.name}</p>
            <div className="mt-1 space-y-1">
              {group.balls.map((ball) => {
                const active = model === ball.name;
                return (
                  <button
                    key={ball.name}
                    type="button"
                    onClick={() => onModelChange(ball.name)}
                    className={`min-h-[44px] w-full rounded-2xl border px-3 py-2 text-left text-ink active:scale-[0.98] ${active ? 'border-turn bg-canvas ring-1 ring-turn' : 'border-line bg-canvas'}`}
                  >
                    <span className="block text-sm font-semibold">{ball.name}</span>
                    <BallBadges ball={ball} finish={finishLabel} selected={active} />
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        {groups.length === 0 ? <p className="px-1 text-sm text-muted">No matching balls. Add a custom ball below.</p> : null}
      </div>
      {savedOutsideList ? (
        <button
          type="button"
          onClick={() => onModelChange(model)}
          className="mt-2 min-h-[44px] w-full rounded-2xl border border-turn bg-turn px-3 text-left text-sm font-semibold text-[var(--on-accent)] active:scale-[0.98]"
        >
          {model}
          <span className="mt-1 flex"><Badge active>{finishLabel}</Badge></span>
        </button>
      ) : null}
      <button
        type="button"
        onClick={() => onModelChange(CUSTOM_GOLF_BALL)}
        className={`mt-2 min-h-[44px] w-full rounded-2xl border px-3 text-sm font-semibold active:scale-[0.98] ${model === CUSTOM_GOLF_BALL ? 'border-turn bg-turn text-[var(--on-accent)]' : 'border-line bg-canvas text-ink'}`}
      >
        Custom brand / model
      </button>
      {model === CUSTOM_GOLF_BALL ? (
        <div className="mt-2 grid grid-cols-2 gap-2">
          <input value={customBrand} onChange={(event) => onCustomBrand(event.target.value)} placeholder="Brand" aria-label="Custom ball brand" className="min-h-[44px] rounded-2xl border border-line bg-canvas px-3 text-sm text-ink" />
          <input value={customModel} onChange={(event) => onCustomModel(event.target.value)} placeholder="Model" aria-label="Custom ball model" className="min-h-[44px] rounded-2xl border border-line bg-canvas px-3 text-sm text-ink" />
        </div>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Ball finish">
        {finishNames.map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => onFinish(item)}
            className={`min-h-[44px] rounded-full border px-3 text-xs font-semibold active:scale-[0.98] ${finishLabel === item ? 'border-turn bg-turn text-[var(--on-accent)]' : 'border-line text-ink'}`}
          >
            {item}
          </button>
        ))}
      </div>
    </div>
  );
}
