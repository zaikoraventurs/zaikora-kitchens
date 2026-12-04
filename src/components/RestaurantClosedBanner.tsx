import { Store } from 'lucide-react';
import { useApp } from '../context/AppContext';

export function RestaurantClosedBanner({ compact = false }: { compact?: boolean }) {
  const { settings } = useApp();

  if (settings.isAcceptingOrders) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="restaurant-closed-banner"
      className={`bg-[#0A0A0B] text-white border-b-2 border-red-500/80 ${
        compact ? 'px-3.5 py-2.5 rounded-xl border-2' : 'px-4 sm:px-6 py-3'
      }`}
    >
      <div
        className={`${
          compact ? '' : 'max-w-7xl mx-auto'
        } flex items-start sm:items-center justify-between gap-3`}
      >
        <div className="flex items-start sm:items-center gap-2.5 min-w-0">
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-red-600 text-white text-[10px] font-bold tracking-wider uppercase shrink-0 mt-0.5 sm:mt-0">
            <Store className="w-3 h-3" />
            <span>CLOSED</span>
          </span>
          <p className={`${compact ? 'text-xs' : 'text-xs sm:text-sm'} text-zinc-100 leading-snug`}>
            <strong className="text-white">ZAIKORA KITCHENS is currently closed.</strong>{' '}
            <span className="text-zinc-300">
              You can browse the complete menu and prices freely, while ordering and checkout are temporarily disabled.
            </span>
          </p>
        </div>
      </div>
    </div>
  );
}
