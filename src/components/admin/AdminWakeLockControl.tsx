import React, { useState } from 'react';
import { Info, Monitor, MonitorOff } from 'lucide-react';
import type { ScreenWakeLockStatus } from '../../hooks/useAdminScreenWakeLock';

interface AdminWakeLockControlProps {
  enabled: boolean;
  status: ScreenWakeLockStatus;
  statusLabel: string;
  reason?: string;
  onToggle: () => void;
}

export function AdminWakeLockControl({
  enabled,
  status,
  statusLabel,
  reason,
  onToggle,
}: AdminWakeLockControlProps) {
  const [showHelp, setShowHelp] = useState(false);

  const isUnsupported = status === 'unsupported';
  const isActive = status === 'active';

  const statusDotClass = isActive
    ? 'bg-emerald-400'
    : isUnsupported
    ? 'bg-zinc-400'
    : 'bg-amber-400';

  const statusTextClass = isActive
    ? 'text-emerald-300'
    : isUnsupported
    ? 'text-zinc-300'
    : 'text-amber-200';

  return (
    <div className="flex flex-col items-start gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          role="switch"
          aria-checked={enabled && !isUnsupported}
          aria-label="Keep Screen Awake"
          disabled={isUnsupported}
          onClick={onToggle}
          data-testid="admin-wake-lock-toggle"
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-semibold transition-colors whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed ${
            isUnsupported
              ? 'border-zinc-700 bg-zinc-900 text-zinc-400'
              : enabled
              ? 'border-emerald-700 bg-emerald-950/60 text-emerald-200 hover:bg-emerald-900/60'
              : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-zinc-500'
          }`}
        >
          {enabled && !isUnsupported ? (
            <Monitor className="w-3.5 h-3.5" />
          ) : (
            <MonitorOff className="w-3.5 h-3.5" />
          )}
          <span>Keep Screen Awake – {enabled && !isUnsupported ? 'ON' : 'OFF'}</span>
        </button>

        <span
          data-testid="admin-wake-lock-status"
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-zinc-800 bg-zinc-950/90 text-[11px] font-medium whitespace-nowrap ${statusTextClass}`}
        >
          <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusDotClass}`} />
          <span>{statusLabel}</span>
        </span>

        {isUnsupported && (
          <button
            type="button"
            onClick={() => setShowHelp((prev) => !prev)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-zinc-700 bg-zinc-900 text-[11px] text-zinc-300 hover:text-white transition-colors"
          >
            <Info className="w-3 h-3" />
            <span>{showHelp ? 'Hide Steps' : 'How to Keep Awake'}</span>
          </button>
        )}
      </div>

      {!isUnsupported && reason && status === 'inactive' && (
        <p className="text-[11px] text-amber-200/80 max-w-md leading-snug">{reason}</p>
      )}

      {isUnsupported && (
        <div
          data-testid="admin-wake-lock-unsupported-help"
          className={`text-[11px] text-zinc-300 bg-zinc-900/90 border border-zinc-700 rounded-lg px-3 py-2 max-w-md leading-relaxed ${
            showHelp ? 'block' : 'block'
          }`}
        >
          <p className="font-semibold text-amber-200 mb-1">
            To prevent missed orders, disable automatic screen sleep manually:
          </p>
          <ul className="space-y-0.5 list-disc pl-4 text-zinc-300">
            <li>
              <strong className="text-white">Android:</strong> Settings → Display → Screen timeout
              → set to 30 min (or use Chrome).
            </li>
            <li>
              <strong className="text-white">iPhone/iPad:</strong> Settings → Display &amp;
              Brightness → Auto-Lock → Never.
            </li>
            <li>
              <strong className="text-white">Windows / Mac:</strong> Power / Energy settings → set
              Screen Sleep to Never while plugged in.
            </li>
          </ul>
        </div>
      )}
    </div>
  );
}
