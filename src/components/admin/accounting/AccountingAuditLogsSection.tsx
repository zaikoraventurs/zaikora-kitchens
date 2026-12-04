import React, { useMemo, useState } from 'react';
import { FileSpreadsheet, Search } from 'lucide-react';
import { exportCsvRows } from '../../../lib/accountingExport';
import type { AccountingAuditLogRecord } from '../../../types';

interface AccountingAuditLogsSectionProps {
  auditLogs: AccountingAuditLogRecord[];
}

export function AccountingAuditLogsSection({ auditLogs }: AccountingAuditLogsSectionProps) {
  const [search, setSearch] = useState('');
  const [moduleFilter, setModuleFilter] = useState('all');

  const modules = useMemo(() => {
    const set = new Set<string>();
    auditLogs.forEach((l) => set.add(l.module));
    return Array.from(set).sort();
  }, [auditLogs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return auditLogs.filter((l) => {
      if (moduleFilter !== 'all' && l.module !== moduleFilter) return false;
      if (!q) return true;
      return (
        l.action.toLowerCase().includes(q) ||
        l.entityId.toLowerCase().includes(q) ||
        l.actorName.toLowerCase().includes(q) ||
        (l.reason || '').toLowerCase().includes(q)
      );
    });
  }, [auditLogs, moduleFilter, search]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-zinc-900">Immutable Accounting Audit Logs</h2>
          <p className="text-xs text-zinc-500">
            Chronological append-only trail of bill approvals, overrides, audited Purchase Register corrections, inventory adjustments, CA reviews, and sales sync events.
          </p>
        </div>
        <button
          type="button"
          onClick={() =>
            exportCsvRows(
              ['Timestamp', 'Actor', 'Role', 'Module', 'Action', 'Entity Type', 'Entity ID', 'Reason', 'Before', 'After'],
              filtered.map((l) => [
                l.timestamp,
                l.actorName,
                l.actorRole,
                l.module,
                l.action,
                l.entityType,
                l.entityId,
                l.reason || '',
                l.beforeValue ? JSON.stringify(l.beforeValue) : '',
                l.afterValue ? JSON.stringify(l.afterValue) : '',
              ]),
              `ZAIKORA_Accounting_Audit_Logs_${Date.now()}.csv`
            )
          }
          className="inline-flex items-center gap-1.5 px-3 py-2 border border-zinc-300 bg-white text-zinc-800 text-xs font-semibold rounded-lg hover:bg-zinc-50"
        >
          <FileSpreadsheet className="w-3.5 h-3.5" />
          <span>Export Audit CSV</span>
        </button>
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search action, actor, invoice/order ID, reason..."
            className="w-full pl-9 pr-3 py-2 border border-zinc-300 rounded-lg text-xs"
          />
        </div>
        <select
          value={moduleFilter}
          onChange={(e) => setModuleFilter(e.target.value)}
          className="px-3 py-2 border border-zinc-300 rounded-lg text-xs bg-white"
        >
          <option value="all">All Modules</option>
          {modules.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      </div>

      <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-600">
              <tr>
                <th className="px-3 py-3 font-semibold">Timestamp</th>
                <th className="px-3 py-3 font-semibold">Actor &amp; Role</th>
                <th className="px-3 py-3 font-semibold">Module / Action</th>
                <th className="px-3 py-3 font-semibold">Entity &amp; Reason</th>
                <th className="px-3 py-3 font-semibold">Change Values</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-zinc-500">
                    No audit log entries match the current filter.
                  </td>
                </tr>
              ) : (
                filtered.map((l) => (
                  <tr key={l.logId} className="align-top hover:bg-zinc-50/70">
                    <td className="px-3 py-2.5 font-mono text-[11px] text-zinc-500 whitespace-nowrap">
                      {new Date(l.timestamp).toLocaleString('en-IN')}
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="font-semibold text-zinc-900">{l.actorName}</p>
                      <p className="text-[10px] uppercase font-bold text-zinc-500">{l.actorRole}</p>
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="font-mono font-bold text-zinc-900">{l.action}</p>
                      <p className="text-[11px] text-zinc-500">{l.module}</p>
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="font-mono text-[11px] text-zinc-800">
                        {l.entityType}/{l.entityId}
                      </p>
                      {l.reason && <p className="text-[11px] text-amber-900 font-medium mt-0.5">Reason: {l.reason}</p>}
                    </td>
                    <td className="px-3 py-2.5 max-w-xs text-[10px] font-mono text-zinc-600 break-words">
                      {l.beforeValue !== undefined && (
                        <p className="text-red-700">Before: {JSON.stringify(l.beforeValue)}</p>
                      )}
                      {l.afterValue !== undefined && (
                        <p className="text-emerald-800">After: {JSON.stringify(l.afterValue)}</p>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
