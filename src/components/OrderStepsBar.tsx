import { CheckCircle2, CreditCard, MapPin, UtensilsCrossed } from 'lucide-react';

interface OrderStepsBarProps {
  currentStep: 1 | 2 | 3;
  className?: string;
}

export function OrderStepsBar({ currentStep, className = '' }: OrderStepsBarProps) {
  const steps = [
    { step: 1 as const, label: '1. Choose Food', Icon: UtensilsCrossed },
    { step: 2 as const, label: '2. Select Address', Icon: MapPin },
    { step: 3 as const, label: '3. Place Order', Icon: CreditCard },
  ];

  return (
    <nav
      aria-label="Ordering steps"
      className={`zk-steps-bar rounded-2xl border border-[#e3d3bf] bg-[#fffaf4] p-2.5 sm:p-3 shadow-xs ${className}`}
    >
      <ol className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
        {steps.map(({ step, label, Icon }, idx) => {
          const isActive = step === currentStep;
          const isDone = step < currentStep;

          return (
            <li
              key={step}
              className="flex flex-1 items-center gap-2 min-w-0"
              aria-current={isActive ? 'step' : undefined}
            >
              <div
                className={`flex items-center gap-2 w-full rounded-xl px-3 py-2 text-xs sm:text-sm font-semibold transition-colors ${
                  isActive
                    ? 'bg-[#171210] text-[#fff8f0] shadow-xs'
                    : isDone
                      ? 'bg-[#ecfdf5] text-[#065f46] border border-[#a7f3d0]'
                      : 'bg-white/80 text-[#6e5f56] border border-[#eadfce]'
                }`}
              >
                {isDone ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[#059669]" aria-hidden="true" />
                ) : (
                  <Icon
                    className={`h-4 w-4 shrink-0 ${isActive ? 'text-[#e5b877]' : 'text-[#b98b55]'}`}
                    aria-hidden="true"
                  />
                )}
                <span className="truncate">{label}</span>
              </div>
              {idx < steps.length - 1 && (
                <span
                  aria-hidden="true"
                  className="hidden sm:inline-block h-0.5 w-3 shrink-0 rounded bg-[#d9c7b0]"
                />
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
