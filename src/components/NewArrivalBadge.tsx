import { Sparkles } from 'lucide-react';

interface NewArrivalBadgeProps {
  compact?: boolean;
  className?: string;
}

export function NewArrivalBadge({ compact = false, className = '' }: NewArrivalBadgeProps) {
  return (
    <span
      data-testid="new-arrival-badge"
      className={`zk-new-arrival-badge inline-flex items-center gap-1 font-bold uppercase tracking-wider rounded-md border whitespace-nowrap shrink-0 bg-[#0A0A0B] text-[#F5C563] border-[#E88D14]/70 ${
        compact
          ? 'px-1.5 py-0.5 text-[9px] leading-none'
          : 'px-2 py-0.5 text-[10px] leading-tight'
      } ${className}`}
    >
      <Sparkles className={compact ? 'w-2.5 h-2.5 shrink-0' : 'w-3 h-3 shrink-0'} />
      <span>New Arrival</span>
    </span>
  );
}
