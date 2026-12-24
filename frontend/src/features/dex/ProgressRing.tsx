export interface ProgressRingProps {
  label: string;
  unlocked: number;
  total: number;
  strokeColorClass: string;
  testId?: string;
}

export function ProgressRing({
  label,
  unlocked,
  total,
  strokeColorClass,
  testId,
}: ProgressRingProps) {
  const safeTotal = Math.max(total, 0);
  const ratio = safeTotal > 0 ? Math.min(unlocked / safeTotal, 1) : 0;
  const percent = Math.round(ratio * 100);

  const radius = 26;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference * (1 - ratio);

  return (
    <div
      data-testid={testId}
      className="flex items-center gap-3 rounded-2xl border-2 border-border-coastal bg-sand px-3.5 py-2.5"
    >
      <div className="relative h-16 w-16 shrink-0">
        <svg
          viewBox="0 0 64 64"
          className="h-full w-full -rotate-90"
          role="img"
          aria-label={`${label}: ${unlocked} of ${safeTotal} unlocked (${percent}%)`}
        >
          <circle
            cx="32"
            cy="32"
            r={radius}
            fill="none"
            strokeWidth="6"
            className="stroke-border-coastal"
          />
          <circle
            cx="32"
            cy="32"
            r={radius}
            fill="none"
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={strokeDashoffset}
            className={strokeColorClass}
          />
        </svg>
        <span className="absolute inset-0 flex items-center justify-center text-xs font-extrabold text-ink">
          {percent}%
        </span>
      </div>

      <div className="min-w-0">
        <p className="text-xs font-bold uppercase tracking-wider text-ink-muted">
          {label}
        </p>
        <p className="text-lg font-extrabold leading-tight text-gulf-deep">
          {unlocked}
          <span className="text-sm font-bold text-ink-muted"> / {safeTotal}</span>
        </p>
      </div>
    </div>
  );
}
