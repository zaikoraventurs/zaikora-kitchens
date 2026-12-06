import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart2,
  BookOpen,
  Boxes,
  Building2,
  Calendar,
  CheckCircle2,
  Download,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Landmark,
  Layers,
  MessageSquareWarning,
  Receipt,
  RefreshCw,
  Settings,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import {
  fetchAccountingOverview,
  fetchVaultDocumentBlob,
  type AccountingOverviewPayload,
  type HeadersProvider,
} from '../../../lib/accountingApi';
import { triggerBlobDownload } from '../../../lib/accountingExport';
import type { AccountingSectionId, AdminRole, CakeMenuItem, FoodMenuItem, PeriodPreset } from '../../../types';
import { AccountingAuditLogsSection } from './AccountingAuditLogsSection';
import { AccountingInventorySection } from './AccountingInventorySection';
import { AccountingSettingsSection } from './AccountingSettingsSection';
import { AccountsDashboardSection } from './AccountsDashboardSection';
import { CaClarificationsSection } from './CaClarificationsSection';
import { CaReportsSection } from './CaReportsSection';
import { ExpensesSection } from './ExpensesSection';
import { FinancialAndPnlSection } from './FinancialAndPnlSection';
import { GstAndItcSection } from './GstAndItcSection';
import { PurchaseBillsSection } from './PurchaseBillsSection';
import { PurchaseRegisterSection } from './PurchaseRegisterSection';
import { SalesRegisterSection } from './SalesRegisterSection';
import { SuppliersSection } from './SuppliersSection';

interface BusinessAccountsModuleProps {
  role: AdminRole;
  foodMenu: FoodMenuItem[];
  cakeMenu: CakeMenuItem[];
  getAdminApiAuthHeaders: HeadersProvider;
}

const SIDEBAR_SECTIONS: ReadonlyArray<{
  id: AccountingSectionId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'dashboard', label: '1. Accounts Dashboard', icon: BarChart2 },
  { id: 'purchase_bills', label: '2. Purchase Bills', icon: FileText },
  { id: 'purchase_register', label: '3. Purchase Register', icon: BookOpen },
  { id: 'sales_register', label: '4. Sales Register', icon: Receipt },
  { id: 'expenses', label: '5. Expense Management', icon: Wallet },
  { id: 'inventory', label: '6. Inventory Management', icon: Boxes },
  { id: 'suppliers', label: '7. Suppliers', icon: Building2 },
  { id: 'gst_management', label: '8. GST Management', icon: Landmark },
  { id: 'itc', label: '9. Input Tax Credit', icon: ShieldCheck },
  { id: 'gst_reports', label: '10. GST Reports', icon: Layers },
  { id: 'profit_loss', label: '11. Profit & Loss', icon: Activity },
  { id: 'financial_reports', label: '12. Financial Reports', icon: FileSpreadsheet },
  { id: 'ca_reports', label: '13. CA Reports & Documents', icon: FileCheck2 },
  { id: 'ca_clarifications', label: '14. CA Clarifications', icon: MessageSquareWarning },
  { id: 'accounting_settings', label: '15. Accounting Settings', icon: Settings },
  { id: 'audit_logs', label: '16. Audit Logs', icon: Activity },
];

export function BusinessAccountsModule({
  role,
  foodMenu,
  cakeMenu,
  getAdminApiAuthHeaders,
}: BusinessAccountsModuleProps) {
  const [activeSection, setActiveSection] = useState<AccountingSectionId>('dashboard');
  const [preset, setPreset] = useState<PeriodPreset>('this_month');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');

  const [data, setData] = useState<AccountingOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');

  // Vault Document Viewer Modal
  const [viewer, setViewer] = useState<{
    fileName: string;
    mimeType: string;
    objectUrl: string;
  } | null>(null);

  const isCaReviewer = role === 'ca_reviewer';
  const isReadOnly = isCaReviewer;

  const showNotice = (msg: string) => {
    setActionError('');
    setNotice(msg);
    window.setTimeout(() => setNotice(''), 5000);
  };

  const showError = (msg: string) => {
    setNotice('');
    setActionError(msg);
    window.setTimeout(() => setActionError(''), 8000);
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const payload = await fetchAccountingOverview(
        getAdminApiAuthHeaders,
        preset,
        preset === 'custom' ? customStart : undefined,
        preset === 'custom' ? customEnd : undefined
      );
      setData(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load accounting ledger.');
    } finally {
      setLoading(false);
    }
  }, [getAdminApiAuthHeaders, preset, customStart, customEnd]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handlePreviewDocument = async (docId: string, fileName: string) => {
    try {
      const { blob, mimeType, fileName: resolvedName } = await fetchVaultDocumentBlob(
        getAdminApiAuthHeaders,
        docId,
        true
      );
      const url = URL.createObjectURL(blob);
      setViewer({
        fileName: resolvedName || fileName,
        mimeType,
        objectUrl: url,
      });
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to open document preview.');
    }
  };

  const handleDownloadDocument = async (docId: string, fileName: string) => {
    try {
      const { blob, fileName: resolvedName } = await fetchVaultDocumentBlob(
        getAdminApiAuthHeaders,
        docId,
        false
      );
      triggerBlobDownload(blob, resolvedName || fileName);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to download document.');
    }
  };

  const closeViewer = () => {
    if (viewer?.objectUrl) {
      URL.revokeObjectURL(viewer.objectUrl);
    }
    setViewer(null);
  };

  return (
    <div className="space-y-5">
      {/* Document Viewer Modal */}
      {viewer && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-4xl w-full h-[85vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3 bg-[#0A0A0B] text-white flex items-center justify-between gap-3">
              <p className="text-sm font-bold truncate">{viewer.fileName}</p>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={viewer.objectUrl}
                  download={viewer.fileName}
                  className="inline-flex items-center gap-1 px-3 py-1.5 bg-[#E88D14] text-black rounded text-xs font-bold"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </a>
                <button type="button" onClick={closeViewer} className="p-1.5 hover:text-zinc-300">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 bg-zinc-100 overflow-auto flex items-center justify-center p-3">
              {viewer.mimeType.includes('pdf') ? (
                <iframe
                  src={viewer.objectUrl}
                  title={viewer.fileName}
                  className="w-full h-full rounded-lg bg-white border border-zinc-200"
                />
              ) : (
                <img
                  src={viewer.objectUrl}
                  alt={viewer.fileName}
                  className="max-w-full max-h-full object-contain rounded-lg shadow"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Module Header + Date Filter Bar */}
      <div className="bg-white border border-zinc-200 rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-0.5 rounded bg-[#0A0A0B] text-[#E88D14] text-[10px] font-bold tracking-widest uppercase">
              BUSINESS ACCOUNTS &amp; GST
            </span>
            <span className="px-2 py-0.5 rounded bg-zinc-100 text-zinc-700 text-[10px] font-bold uppercase">
              Role: {role.replace('_', ' ')}
            </span>
            {isCaReviewer && (
              <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 text-[10px] font-bold">
                CA Scoped Portal (Read-Only Ledgers + Clarifications + Signed PDF Upload)
              </span>
            )}
          </div>
          <h1 className="text-lg font-bold text-zinc-900 mt-1">
            ZAIKORA KITCHENS · Accounting, Inventory, GST &amp; CA Reporting
          </h1>
          <p className="text-xs text-zinc-500">
            FSSAI: 21226189000544 · Brigade Eldorado, Bengaluru, Karnataka (29) · Contact: 8970007665
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center gap-1.5 border border-zinc-300 rounded-lg px-2.5 py-1.5 bg-zinc-50">
            <Calendar className="w-3.5 h-3.5 text-zinc-500" />
            <select
              value={preset}
              onChange={(e) => setPreset(e.target.value as PeriodPreset)}
              className="bg-transparent font-semibold text-zinc-800 focus:outline-none"
            >
              <option value="today">Today</option>
              <option value="yesterday">Yesterday</option>
              <option value="this_week">This Week</option>
              <option value="this_month">This Month</option>
              <option value="previous_month">Previous Month</option>
              <option value="current_quarter">Current Quarter</option>
              <option value="financial_year">Financial Year</option>
              <option value="custom">Custom Range</option>
            </select>
          </div>

          {preset === 'custom' && (
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="px-2 py-1.5 border border-zinc-300 rounded-lg"
              />
              <span>to</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="px-2 py-1.5 border border-zinc-300 rounded-lg"
              />
            </div>
          )}

          <button
            type="button"
            disabled={loading}
            onClick={loadData}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-zinc-300 bg-white rounded-lg font-semibold hover:bg-zinc-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 flex items-center justify-between gap-2 font-medium">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{notice}</span>
          </div>
          <button type="button" onClick={() => setNotice('')} className="text-emerald-700 hover:text-emerald-950">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {actionError && (
        <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-900 flex items-center justify-between gap-2 font-medium">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{actionError}</span>
          </div>
          <button type="button" onClick={() => setActionError('')} className="text-red-700 hover:text-red-950">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-xs text-red-900 font-medium">
          {error}
        </div>
      )}

      {/* Main Split Layout: 16-Section Sidebar + Active Section Body */}
      <div className="flex flex-col lg:flex-row gap-5 items-start">
        {/* Mobile Section Switcher */}
        <div className="w-full lg:hidden">
          <select
            value={activeSection}
            onChange={(e) => setActiveSection(e.target.value as AccountingSectionId)}
            className="w-full px-3 py-2.5 border border-zinc-300 rounded-xl bg-white text-sm font-semibold text-zinc-900"
          >
            {SIDEBAR_SECTIONS.map((sec) => (
              <option key={sec.id} value={sec.id}>
                {sec.label}
              </option>
            ))}
          </select>
        </div>

        {/* Desktop 16-Section Sidebar */}
        <aside className="hidden lg:block w-64 shrink-0 bg-white border border-zinc-200 rounded-2xl p-2.5 space-y-1">
          {SIDEBAR_SECTIONS.map((sec) => {
            const Icon = sec.icon;
            const active = activeSection === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => setActiveSection(sec.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-left transition-colors ${
                  active
                    ? 'bg-[#0A0A0B] text-white'
                    : 'text-zinc-700 hover:bg-zinc-100'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[#E88D14]' : 'text-zinc-500'}`} />
                <span className="truncate">{sec.label}</span>
              </button>
            );
          })}
        </aside>

        {/* Active Section Panel */}
        <main className="flex-1 min-w-0 w-full bg-zinc-50/50 border border-zinc-200 rounded-2xl p-4 sm:p-6">
          {loading && !data ? (
            <div className="py-16 text-center text-xs text-zinc-500">
              Loading accounting ledger, registers, inventory, and tax figures...
            </div>
          ) : data ? (
            <>
              {activeSection === 'dashboard' && (
                <AccountsDashboardSection
                  metrics={data.metrics}
                  periodLabel={data.period.label}
                  reconciliationWarnings={data.reconciliationWarnings}
                  onNavigate={setActiveSection}
                />
              )}
              {activeSection === 'purchase_bills' && (
                <PurchaseBillsSection
                  purchaseBills={data.purchaseBills}
                  suppliers={data.suppliers}
                  settings={data.settings}
                  isReadOnly={isReadOnly}
                  getHeaders={getAdminApiAuthHeaders}
                  onRefresh={loadData}
                  onPreviewDocument={handlePreviewDocument}
                  onDownloadDocument={handleDownloadDocument}
                  onNotice={showNotice}
                  onError={showError}
                />
              )}
              {activeSection === 'purchase_register' && (
                <PurchaseRegisterSection
                  purchaseRegister={data.purchaseRegister}
                  settings={data.settings}
                  periodStart={data.period.start}
                  periodEnd={data.period.end}
                  isReadOnly={isReadOnly}
                  getHeaders={getAdminApiAuthHeaders}
                  onRefresh={loadData}
                  onPreviewDocument={handlePreviewDocument}
                  onDownloadDocument={handleDownloadDocument}
                  onNotice={showNotice}
                  onError={showError}
                />
              )}
              {activeSection === 'sales_register' && (
                <SalesRegisterSection
                  salesRegister={data.salesRegister}
                  settings={data.settings}
                  periodStart={data.period.start}
                  periodEnd={data.period.end}
                  isReadOnly={isReadOnly}
                  getHeaders={getAdminApiAuthHeaders}
                  onRefresh={loadData}
                  onNotice={showNotice}
                  onError={showError}
                />
              )}
              {activeSection === 'expenses' && (
                <ExpensesSection
                  expenses={data.expenses}
                  settings={data.settings}
                  periodStart={data.period.start}
                  periodEnd={data.period.end}
                  isReadOnly={isReadOnly}
                  getHeaders={getAdminApiAuthHeaders}
                  onRefresh={loadData}
                  onPreviewDocument={handlePreviewDocument}
                  onDownloadDocument={handleDownloadDocument}
                  onNotice={showNotice}
                  onError={showError}
                />
              )}
              {activeSection === 'inventory' && (
                <AccountingInventorySection
                  inventoryItems={data.inventoryItems}
                  inventoryLedger={data.inventoryLedger}
                  recipes={data.recipes}
                  foodMenu={foodMenu}
                  cakeMenu={cakeMenu}
                  settings={data.settings}
                  isReadOnly={isReadOnly}
                  getHeaders={getAdminApiAuthHeaders}
                  onRefresh={loadData}
                  onNotice={showNotice}
                  onError={showError}
                />
              )}
              {activeSection === 'suppliers' && (
                <SuppliersSection
                  suppliers={data.suppliers}
                  purchaseRegister={data.purchaseRegister}
                  isReadOnly={isReadOnly}
                  getHeaders={getAdminApiAuthHeaders}
                  onRefresh={loadData}
                  onNotice={showNotice}
                  onError={showError}
                />
              )}
              {(activeSection === 'gst_management' ||
                activeSection === 'itc' ||
                activeSection === 'gst_reports') && (
                <GstAndItcSection
                  mode={activeSection}
                  gstSummary={data.gstSummary}
                  salesRegister={data.salesRegister}
                  purchaseRegister={data.purchaseRegister}
                  expenses={data.expenses}
                  gstAdjustments={data.gstAdjustments}
                  settings={data.settings}
                  periodStart={data.period.start}
                  periodEnd={data.period.end}
                  isReadOnly={isReadOnly}
                  getHeaders={getAdminApiAuthHeaders}
                  onRefresh={loadData}
                  onNotice={showNotice}
                  onError={showError}
                />
              )}
              {(activeSection === 'profit_loss' || activeSection === 'financial_reports') && (
                <FinancialAndPnlSection
                  mode={activeSection}
                  metrics={data.metrics}
                  periodStart={data.period.start}
                  periodEnd={data.period.end}
                  periodLabel={data.period.label}
                  reconciliationWarnings={data.reconciliationWarnings}
                  settings={data.settings}
                  sales={data.salesRegister}
                  purchaseBills={data.purchaseBills}
                  purchaseRegister={data.purchaseRegister}
                  expenses={data.expenses}
                  gstAdjustments={data.gstAdjustments}
                  inventoryItems={data.inventoryItems}
                  inventoryLedger={data.inventoryLedger}
                  suppliers={data.suppliers}
                  clarifications={data.clarifications}
                  auditLogs={data.auditLogs}
                  getHeaders={getAdminApiAuthHeaders}
                  onNotice={showNotice}
                  onError={showError}
                />
              )}
              {activeSection === 'ca_reports' && (
                <CaReportsSection
                  caReports={data.caReports}
                  periodStart={data.period.start}
                  periodEnd={data.period.end}
                  periodLabel={data.period.label}
                  settings={data.settings}
                  sales={data.salesRegister}
                  purchaseBills={data.purchaseBills}
                  purchaseRegister={data.purchaseRegister}
                  expenses={data.expenses}
                  gstAdjustments={data.gstAdjustments}
                  inventoryItems={data.inventoryItems}
                  inventoryLedger={data.inventoryLedger}
                  clarifications={data.clarifications}
                  isReadOnly={isReadOnly}
                  isCaReviewer={isCaReviewer}
                  getHeaders={getAdminApiAuthHeaders}
                  onRefresh={loadData}
                  onPreviewDocument={handlePreviewDocument}
                  onDownloadDocument={handleDownloadDocument}
                  onNotice={showNotice}
                  onError={showError}
                />
              )}
              {activeSection === 'ca_clarifications' && (
                <CaClarificationsSection
                  clarifications={data.clarifications}
                  caReports={data.caReports}
                  settings={data.settings}
                  isCaReviewer={isCaReviewer}
                  getHeaders={getAdminApiAuthHeaders}
                  onRefresh={loadData}
                  onPreviewDocument={handlePreviewDocument}
                  onDownloadDocument={handleDownloadDocument}
                  onNotice={showNotice}
                  onError={showError}
                />
              )}
              {activeSection === 'accounting_settings' && (
                <AccountingSettingsSection
                  settings={data.settings}
                  role={data.role}
                  isReadOnly={isReadOnly}
                  getHeaders={getAdminApiAuthHeaders}
                  onRefresh={loadData}
                  onNotice={showNotice}
                  onError={showError}
                />
              )}
              {activeSection === 'audit_logs' && (
                <AccountingAuditLogsSection auditLogs={data.auditLogs} />
              )}
            </>
          ) : null}
        </main>
      </div>
    </div>
  );
}
