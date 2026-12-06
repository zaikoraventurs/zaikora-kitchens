import React, { useMemo, useState } from 'react';
import {
  Download,
  Eye,
  FileText,
  MessageSquarePlus,
  Send,
  Upload,
  X,
} from 'lucide-react';
import {
  createCaClarification,
  fileToBase64,
  replyToCaClarification,
  uploadVaultDocument,
  type HeadersProvider,
} from '../../../lib/accountingApi';
import { generateClarificationsPdf, triggerBlobDownload } from '../../../lib/accountingExport';
import type {
  AccountingSettingsRecord,
  CaClarificationRecord,
  CaClarificationStatus,
  CaReportRecord,
} from '../../../types';

interface CaClarificationsSectionProps {
  clarifications: CaClarificationRecord[];
  caReports: CaReportRecord[];
  settings: AccountingSettingsRecord;
  isCaReviewer: boolean;
  getHeaders: HeadersProvider;
  onRefresh: () => Promise<void>;
  onPreviewDocument: (docId: string, fileName: string) => void;
  onDownloadDocument: (docId: string, fileName: string) => void;
  onNotice: (msg: string) => void;
  onError?: (msg: string) => void;
}

export function CaClarificationsSection({
  clarifications,
  caReports,
  settings,
  isCaReviewer,
  getHeaders,
  onRefresh,
  onPreviewDocument,
  onDownloadDocument,
  onNotice,
  onError,
}: CaClarificationsSectionProps) {
  const reportError = onError ?? onNotice;
  const [statusFilter, setStatusFilter] = useState<'all' | CaClarificationStatus>('all');
  const [creating, setCreating] = useState(false);
  const [newForm, setNewForm] = useState<{
    reportRefId: string;
    linkedEntityType: CaClarificationRecord['linkedEntityType'];
    linkedEntityId: string;
    issueCategory: string;
    title: string;
    description: string;
    supportingDocId?: string;
    supportingFileName?: string;
  }>({
    reportRefId: '',
    linkedEntityType: 'purchase_bill',
    linkedEntityId: '',
    issueCategory: 'ITC / GST Verification',
    title: '',
    description: '',
  });
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [replyStatuses, setReplyStatuses] = useState<Record<string, CaClarificationStatus>>({});
  const [saving, setSaving] = useState(false);

  const filtered = useMemo(() => {
    if (statusFilter === 'all') return clarifications;
    return clarifications.filter((c) => c.status === statusFilter);
  }, [clarifications, statusFilter]);

  const handleUploadSupporting = async (file: File) => {
    try {
      const base64Data = await fileToBase64(file);
      const res = await uploadVaultDocument(getHeaders, {
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        base64Data,
        category: 'clarification_attachment',
      });
      setNewForm((prev) => ({
        ...prev,
        supportingDocId: res.document.docId,
        supportingFileName: res.document.fileName,
      }));
      onNotice(`Supporting attachment "${file.name}" uploaded.`);
    } catch (err) {
      reportError(err instanceof Error ? err.message : 'Attachment upload failed.');
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newForm.title.trim() || !newForm.description.trim()) return;
    setSaving(true);
    try {
      await createCaClarification(getHeaders, newForm);
      setCreating(false);
      setNewForm({
        reportRefId: '',
        linkedEntityType: 'purchase_bill',
        linkedEntityId: '',
        issueCategory: 'ITC / GST Verification',
        title: '',
        description: '',
      });
      await onRefresh();
      onNotice('CA clarification thread created.');
    } catch (err) {
      reportError(err instanceof Error ? err.message : 'Unable to create clarification.');
    } finally {
      setSaving(false);
    }
  };

  const handleReply = async (c: CaClarificationRecord) => {
    const msg = (replyDrafts[c.clarificationId] || '').trim();
    const nextStatus =
      replyStatuses[c.clarificationId] ||
      (isCaReviewer ? 'under_ca_review' : 'admin_responded');
    if (!msg && nextStatus === c.status) return;
    setSaving(true);
    try {
      await replyToCaClarification(getHeaders, c.clarificationId, {
        message: msg || undefined,
        status: nextStatus,
      });
      setReplyDrafts((prev) => ({ ...prev, [c.clarificationId]: '' }));
      await onRefresh();
      onNotice('Clarification response saved.');
    } catch (err) {
      reportError(err instanceof Error ? err.message : 'Unable to save reply.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-zinc-900">CA Clarifications &amp; Audit Query Log</h2>
          <p className="text-xs text-zinc-500">
            Threaded communication between ZAIKORA KITCHENS Admin and Chartered Accountant linked to Report Ref IDs, invoices, or orders.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0A0A0B] text-white text-xs font-semibold rounded-lg hover:bg-zinc-800"
          >
            <MessageSquarePlus className="w-3.5 h-3.5 text-[#E88D14]" />
            <span>Raise Clarification</span>
          </button>
          <button
            type="button"
            onClick={async () => {
              try {
                const res = await generateClarificationsPdf({
                  settings,
                  clarifications: filtered,
                });
                triggerBlobDownload(res.blob, res.fileName);
              } catch (err) {
                reportError(err instanceof Error ? err.message : 'Unable to export Clarifications PDF.');
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-zinc-300 bg-white text-zinc-800 text-xs font-semibold rounded-lg hover:bg-zinc-50"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Export PDF Log</span>
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        {(['all', 'open', 'admin_responded', 'under_ca_review', 'resolved', 'closed'] as const).map(
          (st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg font-semibold uppercase text-[11px] ${
                statusFilter === st
                  ? 'bg-zinc-900 text-white'
                  : 'bg-white border border-zinc-300 text-zinc-700'
              }`}
            >
              {st.replace(/_/g, ' ')}
            </button>
          )
        )}
      </div>

      {creating && (
        <form onSubmit={handleCreate} className="bg-zinc-50 border border-zinc-300 rounded-xl p-5 space-y-3">
          <div className="flex justify-between items-center">
            <h3 className="text-sm font-bold text-zinc-900">New CA Clarification Request</h3>
            <button type="button" onClick={() => setCreating(false)}>
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <select
              value={newForm.reportRefId}
              onChange={(e) => setNewForm({ ...newForm, reportRefId: e.target.value })}
              className="px-3 py-2 border border-zinc-300 rounded-lg bg-white"
            >
              <option value="">Linked Report Ref ID (Optional)</option>
              {caReports.map((r) => (
                <option key={r.reportId} value={r.reportRefId}>
                  {r.reportRefId} ({r.monthKey})
                </option>
              ))}
            </select>
            <select
              value={newForm.linkedEntityType}
              onChange={(e) =>
                setNewForm({
                  ...newForm,
                  linkedEntityType: e.target.value as CaClarificationRecord['linkedEntityType'],
                })
              }
              className="px-3 py-2 border border-zinc-300 rounded-lg bg-white"
            >
              <option value="purchase_bill">Purchase Bill / Invoice</option>
              <option value="sales_order">Sales Order / Refund</option>
              <option value="expense">Expense Entry</option>
              <option value="gst">GST / ITC Return Working</option>
              <option value="report">Monthly CA Report</option>
              <option value="other">Other</option>
            </select>
            <input
              type="text"
              placeholder="Linked Invoice / Order / Ref No"
              value={newForm.linkedEntityId}
              onChange={(e) => setNewForm({ ...newForm, linkedEntityId: e.target.value })}
              className="px-3 py-2 border border-zinc-300 rounded-lg bg-white font-mono"
            />
            <input
              type="text"
              placeholder="Issue Category (e.g., Missing GSTIN, Section 17(5))"
              value={newForm.issueCategory}
              onChange={(e) => setNewForm({ ...newForm, issueCategory: e.target.value })}
              className="px-3 py-2 border border-zinc-300 rounded-lg bg-white"
            />
            <input
              type="text"
              required
              placeholder="Clarification Title / Subject *"
              value={newForm.title}
              onChange={(e) => setNewForm({ ...newForm, title: e.target.value })}
              className="sm:col-span-2 px-3 py-2 border border-zinc-300 rounded-lg bg-white"
            />
            <textarea
              rows={3}
              required
              placeholder="Detailed question or clarification description *"
              value={newForm.description}
              onChange={(e) => setNewForm({ ...newForm, description: e.target.value })}
              className="sm:col-span-3 px-3 py-2 border border-zinc-300 rounded-lg bg-white"
            />
            <div className="sm:col-span-3 flex items-center justify-between gap-3">
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-zinc-300 rounded-lg bg-white cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>{newForm.supportingFileName || 'Attach Supporting Document (PDF/JPG/PNG)'}</span>
                <input
                  type="file"
                  accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) handleUploadSupporting(f);
                  }}
                />
              </label>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 bg-[#E88D14] text-black rounded-lg text-xs font-bold"
              >
                {saving ? 'Submitting...' : 'Submit Clarification'}
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="space-y-4">
        {filtered.length === 0 ? (
          <div className="bg-white border border-zinc-200 rounded-xl p-8 text-center text-xs text-zinc-500">
            No clarifications found for this filter.
          </div>
        ) : (
          filtered.map((c) => (
            <div key={c.clarificationId} className="bg-white border border-zinc-200 rounded-xl p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-zinc-900 text-white">
                      {c.status.replace(/_/g, ' ')}
                    </span>
                    <span className="text-[11px] font-semibold text-amber-800">{c.issueCategory}</span>
                    {c.reportRefId && (
                      <span className="text-[11px] font-mono text-zinc-600">Ref: {c.reportRefId}</span>
                    )}
                    {c.linkedEntityId && (
                      <span className="text-[11px] font-mono text-zinc-600">Item: {c.linkedEntityId}</span>
                    )}
                  </div>
                  <h3 className="text-sm font-bold text-zinc-900">{c.title}</h3>
                  <p className="text-xs text-zinc-700">{c.description}</p>
                  <p className="text-[11px] text-zinc-400">
                    Raised on {c.dateRaised} by {c.raisedByRole}
                  </p>
                </div>
                {c.supportingDocId && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        onPreviewDocument(c.supportingDocId!, c.supportingFileName || 'attachment')
                      }
                      className="px-2.5 py-1 border border-zinc-300 rounded text-xs inline-flex items-center gap-1"
                    >
                      <Eye className="w-3 h-3" />
                      <span>Attachment</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onDownloadDocument(c.supportingDocId!, c.supportingFileName || 'attachment')
                      }
                      className="p-1.5 border border-zinc-300 rounded"
                    >
                      <Download className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>

              {c.comments.length > 0 && (
                <div className="bg-zinc-50 border border-zinc-200 rounded-lg p-3 space-y-2">
                  {c.comments.map((cm) => (
                    <div key={cm.id} className="text-xs border-b last:border-b-0 border-zinc-200 pb-1.5 last:pb-0">
                      <div className="flex items-center justify-between text-[11px] text-zinc-500">
                        <span className="font-semibold text-zinc-800">
                          {cm.authorName} ({cm.authorRole})
                        </span>
                        <span>{new Date(cm.createdAt).toLocaleString('en-IN')}</span>
                      </div>
                      <p className="text-zinc-800 mt-0.5">{cm.message}</p>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-2 pt-1">
                <input
                  type="text"
                  value={replyDrafts[c.clarificationId] || ''}
                  onChange={(e) =>
                    setReplyDrafts((prev) => ({ ...prev, [c.clarificationId]: e.target.value }))
                  }
                  placeholder="Write a reply or explanation..."
                  className="flex-1 px-3 py-2 border border-zinc-300 rounded-lg text-xs"
                />
                <select
                  value={replyStatuses[c.clarificationId] || c.status}
                  onChange={(e) =>
                    setReplyStatuses((prev) => ({
                      ...prev,
                      [c.clarificationId]: e.target.value as CaClarificationStatus,
                    }))
                  }
                  className="px-2.5 py-2 border border-zinc-300 rounded-lg text-xs bg-white"
                >
                  <option value="open">Open</option>
                  <option value="admin_responded">Admin Responded</option>
                  <option value="under_ca_review">Under CA Review</option>
                  <option value="resolved">Resolved</option>
                  <option value="closed">Closed</option>
                </select>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleReply(c)}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-[#0A0A0B] text-white rounded-lg text-xs font-semibold hover:bg-zinc-800 disabled:opacity-60"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Send / Update</span>
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
