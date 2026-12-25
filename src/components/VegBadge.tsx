interface VegBadgeProps {
  className?: string;
  size?: 'sm' | 'md';
  showLabel?: boolean;
}

/**
 * Standard Indian green vegetarian dietary indicator symbol.
 */
export function VegBadge({ className = '', size = 'md', showLabel = false }: VegBadgeProps) {
  const outer = size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4';
  const dot = size === 'sm' ? 'w-1.5 h-1.5' : 'w-2 h-2';

  return (
    <span
      className={`inline-flex items-center gap-1 shrink-0 ${className}`}
      title="Vegetarian"
      aria-label="Vegetarian"
    >
      <span
        data-preserve-light="true"
        className={`${outer} rounded-[3px] border-[1.5px] border-[#16a34a] bg-white inline-flex items-center justify-center`}
      >
        <span className={`${dot} rounded-full bg-[#16a34a]`} />
      </span>
      {showLabel && (
        <span className="text-[11px] font-semibold text-emerald-700">Veg</span>
      )}
    </span>
  );
}
