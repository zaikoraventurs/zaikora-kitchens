import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  Eye,
  FileCheck2,
  FilePlus2,
  Stamp,
  Upload,
  X,
} from 'lucide-react';
import {
  createCaReportRecord,
  fileToBase64,
  updateCaReportStatus,
  uploadCaReviewedReport,
  uploadVaultDocument,
  type HeadersProvider,
} from '../../../lib/accountingApi';
import { formatInr, getFinancialYearForDate, getMonthKey } from '../../../lib/accountingEngine';
import {
  generateCompleteMonthlyCaReportPdf,
  triggerBlobDownload,
} from '../../../lib/accountingExport';
import type {
  AccountingSettingsRecord,
  CaClarificationRecord,
  CaReportRecord,
  CaReportStatus,
  ExpenseRecord,
  GstAdjustmentRecord,
  PurchaseBillRecord,
  PurchaseRegisterEntry,
  RawInventoryItem,
  RawInventoryLedgerEntry,
  SalesRegisterEntry,
} from '../../../types';

interface CaReportsSectionProps {
  caReports: CaReportRecord[];
  periodStart: string;
  periodEnd: string;
  periodLabel: string;
  settings: AccountingSettingsRecord;
  sales: SalesRegisterEntry[];
  purchaseBills: PurchaseBillRecord[];
  purchaseRegister: PurchaseRegisterEntry[];
  expenses: ExpenseRecord[];
  gstAdjustments: GstAdjustmentRecord[];
  inventoryItems: RawInventoryItem[];
  inventoryLedger: RawInventoryLedgerEntry[];
  clarifications: CaClarificationRecord[];
  isReadOnly: boolean;
  isCaReviewer: boolean;
  getHeaders: HeadersProvider;
  onRefresh: () => Promise<void>;
  onPreviewDocument: (docId: string, fileName: string) => void;
  onDownloadDocument: (docId: string, fileName: string) => void;
  onNotice: (msg: string) => void;
  onError?: (msg: string) => void;
}

export function CaReportsSection({
  caReports,
  periodStart,
  periodEnd,
  periodLabel,
  settings,
  sales,
  purchaseBills,
  purchaseRegister,
  expenses,
  gstAdjustments,
  inventoryItems,
  inventoryLedger,
  clarifications,
  isReadOnly,
  getHeaders,
  onRefresh,
  onPreviewDocument,
  onDownloadDocument,
  onNotice,
  onError,
}: CaReportsSectionProps) {
  const reportError = onError ?? onNotice;
  const [generating, setGenerating] = useState(false);
  const [reviewTarget, setReviewTarget] = useState<CaReportRecord | null>(null);
  const [revStatus, setRevStatus] = useState<CaReportStatus>('verified');
  const [caName, setCaName] = useState('');
  const [caMembershipNo, setCaMembershipNo] = useState('');
  const [udin, setUdin] = useState('');
  const [caComments, setCaComments] = useState('');
  const [reviewedFile, setReviewedFile] = useState<File | null>(null);
  const [savingReview, setSavingReview] = useState(false);

  const handleGenerateAndArchiveCaReport = async () => {
    setGenerating(true);
    try {
      const pdfRes = await generateCompleteMonthlyCaReportPdf({
        periodStart,
        periodEnd,
        periodLabel,
        settings,
        sales,
        purchaseBills,
        purchaseRegister,
        expenses,
        gstAdjustments,
        inventoryItems,
        inventoryLedger,
        clarifications,
      });

      // Download immediately for user + store immutable Original PDF in vault
      triggerBlobDownload(pdfRes.blob, pdfRes.fileName);

      const uploaded = await uploadVaultDocument(getHeaders, {
        fileName: pdfRes.fileName,
        mimeType: 'application/pdf',
        base64Data: pdfRes.base64,
        category: 'ca_report_original',
      });

      await createCaReportRecord(getHeaders, {
        reportRefId: pdfRes.reportRefId,
        reportType: 'monthly_ca_report',
        title: `Monthly CA Accounting & GST Report (${periodLabel})`,
        periodStart,
        periodEnd,
        monthKey: getMonthKey(periodStart),
        financialYear: getFinancialYearForDate(periodStart, settings.financialYearStartMonth || 4),
        originalPdfDocId: uploaded.document.docId,
        originalPdfFileName: uploaded.document.fileName,
        reconciliationWarnings: pdfRes.reconciliationWarnings,
        summarySnapshot: {
          netSalesRevenue: pdfRes.metrics.periodNetRevenueExGst,
          outputGst: pdfRes.metrics.periodOutputGst,
          purchasesTotal: pdfRes.metrics.periodPurchasesTotal,
          eligibleItc: pdfRes.metrics.periodEligibleItc,
          expensesTotal: pdfRes.metrics.periodExpensesTotal,
          estimatedNetProfit: pdfRes.metrics.estimatedNetProfit,
          isProfitEstimate: pdfRes.metrics.isProfitEstimate,
        },
      });

      await onRefresh();
      onNotice(
        `Complete Monthly CA Report (${pdfRes.reportRefId}) generated, downloaded, and archived cleanly.`
      );
    } catch (err) {
      reportError(err instanceof Error ? err.message : 'Unable to generate CA report.');
    } finally {
      setGenerating(false);
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewTarget) return;
    setSavingReview(true);
    try {
      if (reviewedFile) {
        const base64Data = await fileToBase64(reviewedFile);
        const uploaded = await uploadVaultDocument(getHeaders, {
          fileName: reviewedFile.name,
          mimeType: reviewedFile.type || 'application/pdf',
          base64Data,
          category: 'ca_report_reviewed',
        });
        await uploadCaReviewedReport(getHeaders, reviewTarget.reportId, {
          reviewedPdfDocId: uploaded.document.docId,
          reviewedPdfFileName: uploaded.document.fileName,
          status: revStatus,
          caName,
          caMembershipNo,
          udin,
          caComments,
        });
        onNotice(
          `Signed/stamped CA Reviewed PDF uploaded for ${reviewTarget.reportRefId}. Original system PDF remains preserved.`
        );
      } else {
        await updateCaReportStatus(getHeaders, reviewTarget.reportId, {
          status: revStatus,
          caName,
          caMembershipNo,
          udin,
          caComments,
        });
        onNotice(`CA verification status updated to "${revStatus}".`);
      }
      setReviewTarget(null);
      setReviewedFile(null);
      await onRefresh();
    } catch (err) {
      reportError(err instanceof Error ? err.message : 'Unable to save CA verification.');
    } finally {
      setSavingReview(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-zinc-900">CA Reports, Signed PDF Vault &amp; Verification</h2>
          <p className="text-xs text-zinc-500">
            Generate Complete Monthly CA Reports with a dedicated final CA Verification, Signature &amp; Stamp Page. Both original system PDF and signed CA-reviewed PDF are retained separately.
          </p>
        </div>
        {!isReadOnly && (
          <button
            type="button"
            disabled={generating}
            onClick={handleGenerateAndArchiveCaReport}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#0A0A0B] text-white text-xs font-bold rounded-lg hover:bg-zinc-800 disabled:opacity-60"
          >
            <FilePlus2 className="w-4 h-4 text-[#E88D14]" />
            <span>{generating ? 'Generating Report PDF...' : 'Generate Monthly CA Report PDF'}</span>
          </button>
        )}
      </div>

      {/* CA Signed Upload / Verification Modal */}
      {reviewTarget && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <form onSubmit={handleSubmitReview} className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-zinc-900">
                  CA Verification &amp; Signed PDF Upload
                </h3>
                <p className="text-xs font-mono text-zinc-500">{reviewTarget.reportRefId}</p>
              </div>
              <button type="button" onClick={() => setReviewTarget(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-zinc-700 mb-1">Verification Status *</label>
                <select
                  value={revStatus}
                  onChange={(e) => setRevStatus(e.target.value as CaReportStatus)}
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
                >
                  <option value="pending_review">Pending Review</option>
                  <option value="verified">Verified</option>
                  <option value="clarifications_requested">Clarifications Requested</option>
                  <option value="approved">Approved</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-zinc-700 mb-1">CA Name</label>
                <input
                  type="text"
                  value={caName}
                  onChange={(e) => setCaName(e.target.value)}
                  placeholder="CA Full Name"
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-zinc-700 mb-1">ICAI Membership No</label>
                <input
                  type="text"
                  value={caMembershipNo}
                  onChange={(e) => setCaMembershipNo(e.target.value)}
                  placeholder="e.g., 234567"
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-zinc-700 mb-1">UDIN (Optional)</label>
                <input
                  type="text"
                  value={udin}
                  onChange={(e) => setUdin(e.target.value.toUpperCase())}
                  placeholder="18-char UDIN"
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg font-mono uppercase"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-zinc-700 mb-1">
                  Upload Signed &amp; Stamped CA Reviewed PDF (Preserves Original System PDF)
                </label>
                <label className="flex items-center gap-2 px-3 py-2.5 border border-dashed border-zinc-400 rounded-lg cursor-pointer hover:bg-zinc-50">
                  <Upload className="w-4 h-4 text-zinc-600" />
                  <span>{reviewedFile ? reviewedFile.name : 'Choose Signed/Stamped PDF / Scanned Document'}</span>
                  <input
                    type="file"
                    accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp"
                    className="hidden"
                    onChange={(e) => {
                      const chosen = e.target.files?.[0] || null;
                      e.target.value = '';
                      setReviewedFile(chosen);
                    }}
                  />
                </label>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-zinc-700 mb-1">CA Observations / Comments</label>
                <textarea
                  rows={3}
                  value={caComments}
                  onChange={(e) => setCaComments(e.target.value)}
                  placeholder="Verification remarks, tax observations, or clarification references..."
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReviewTarget(null)}
                className="px-4 py-2 border border-zinc-300 rounded-lg text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingReview}
                className="px-4 py-2 bg-[#E88D14] text-black rounded-lg text-xs font-bold disabled:opacity-60"
              >
                {savingReview ? 'Uploading...' : 'Save Verification'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Archived Reports List */}
      <div className="space-y-3">
        {caReports.length === 0 ? (
          <div className="bg-white border border-zinc-200 rounded-xl p-8 text-center text-xs text-zinc-500">
            No CA Reports generated yet. Click "Generate Monthly CA Report PDF" above to build Pages 1–5 + final CA Sign-Off sheet for {periodLabel}.
          </div>
        ) : (
          caReports.map((rep) => (
            <div key={rep.reportId} className="bg-white border border-zinc-200 rounded-xl p-5 space-y-3">
              <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-zinc-900 text-white">
                      {rep.reportRefId}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                        rep.status === 'approved' || rep.status === 'verified'
                          ? 'bg-emerald-100 text-emerald-900'
                          : rep.status === 'clarifications_requested'
                            ? 'bg-red-100 text-red-900'
                            : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      {rep.status.replace('_', ' ')}
                    </span>
                    <span className="text-[11px] text-zinc-500">
                      Period: {rep.periodStart} to {rep.periodEnd} · Generated {new Date(rep.generatedAt).toLocaleString('en-IN')}
                    </span>
                  </div>
                  <h3 className="text-sm font-bold text-zinc-900">{rep.title}</h3>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-600">
                    <span>Net Sales: <strong className="font-mono">{formatInr(rep.summarySnapshot.netSalesRevenue)}</strong></span>
                    <span>Output GST: <strong className="font-mono">{formatInr(rep.summarySnapshot.outputGst)}</strong></span>
                    <span>Purchases: <strong className="font-mono">{formatInr(rep.summarySnapshot.purchasesTotal)}</strong></span>
                    <span>Eligible ITC: <strong className="font-mono">{formatInr(rep.summarySnapshot.eligibleItc)}</strong></span>
                    <span>
                      Net Profit{rep.summarySnapshot.isProfitEstimate ? ' (Est.)' : ''}:{' '}
                      <strong className="font-mono">{formatInr(rep.summarySnapshot.estimatedNetProfit)}</strong>
                    </span>
                  </div>
                  {rep.caName && (
                    <p className="text-xs text-emerald-900 font-medium pt-1">
                      CA Verification: {rep.caName}
                      {rep.caMembershipNo ? ` · ICAI Mem: ${rep.caMembershipNo}` : ''}
                      {rep.udin ? ` · UDIN: ${rep.udin}` : ''}
                      {rep.caComments ? ` — "${rep.caComments}"` : ''}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {rep.originalPdfDocId && (
                    <div className="inline-flex rounded-lg border border-zinc-300 overflow-hidden text-xs">
                      <button
                        type="button"
                        onClick={() =>
                          onPreviewDocument(
                            rep.originalPdfDocId!,
                            rep.originalPdfFileName || `${rep.reportRefId}_Original.pdf`
                          )
                        }
                        className="px-3 py-1.5 bg-white hover:bg-zinc-50 inline-flex items-center gap-1 font-semibold"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Original PDF</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onDownloadDocument(
                            rep.originalPdfDocId!,
                            rep.originalPdfFileName || `${rep.reportRefId}_Original.pdf`
                          )
                        }
                        className="px-2 py-1.5 bg-zinc-50 hover:bg-zinc-100 border-l border-zinc-300"
                        title="Download Original PDF"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {rep.reviewedPdfDocId && (
                    <div className="inline-flex rounded-lg border border-emerald-400 bg-emerald-50 overflow-hidden text-xs text-emerald-900">
                      <button
                        type="button"
                        onClick={() =>
                          onPreviewDocument(
                            rep.reviewedPdfDocId!,
                            rep.reviewedPdfFileName || `${rep.reportRefId}_CA_Signed.pdf`
                          )
                        }
                        className="px-3 py-1.5 hover:bg-emerald-100 inline-flex items-center gap-1 font-bold"
                      >
                        <FileCheck2 className="w-3.5 h-3.5" />
                        <span>CA Signed PDF</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onDownloadDocument(
                            rep.reviewedPdfDocId!,
                            rep.reviewedPdfFileName || `${rep.reportRefId}_CA_Signed.pdf`
                          )
                        }
                        className="px-2 py-1.5 border-l border-emerald-300 hover:bg-emerald-100"
                        title="Download CA Signed PDF"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setReviewTarget(rep);
                      setRevStatus(rep.status);
                      setCaName(rep.caName || '');
                      setCaMembershipNo(rep.caMembershipNo || '');
                      setUdin(rep.udin || '');
                      setCaComments(rep.caComments || '');
                      setReviewedFile(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#E88D14] text-black rounded-lg text-xs font-bold hover:bg-[#f39c25]"
                  >
                    <Stamp className="w-3.5 h-3.5" />
                    <span>Upload Signed PDF / Verify</span>
                  </button>
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
