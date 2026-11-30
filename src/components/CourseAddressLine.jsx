import { useEffect, useState } from 'react';
import { formatCourseAddress } from '../utils/courseGeometryService';

export default function CourseAddressLine({ course, tone = 'ink', className = '' }) {
  const address = formatCourseAddress(course);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);

  if (!address) return null;

  const dark = tone === 'dark';
  const copy = async (event) => {
    event.preventDefault();
    event.stopPropagation();
    try {
      if (!navigator.clipboard?.writeText) return;
      await navigator.clipboard.writeText(address);
      setCopied(true);
    } catch {
      // The address stays on the card when the clipboard is unavailable.
    }
  };

  return (
    <div
      className={`flex items-start gap-2 ${className}`}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <p className={`min-w-0 flex-1 select-text text-sm font-medium leading-snug ${dark ? 'text-white' : 'text-ink'}`}>
        {address}
      </p>
      <button
        type="button"
        onClick={copy}
        className={`inline-flex min-h-[36px] shrink-0 items-center rounded-full border px-2.5 text-[11px] font-semibold active:scale-[0.98] ${dark ? 'border-white/30 text-white' : 'border-line text-ink'}`}
      >
        {copied ? 'Copied \u2713' : 'Copy address'}
      </button>
    </div>
  );
}
