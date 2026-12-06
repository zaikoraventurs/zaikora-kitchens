import React, { useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Camera,
  CheckCircle2,
  Download,
  Eye,
  FilePlus2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  DuplicateBillConflictError,
  approvePurchaseBill,
  createPurchaseBill,
  deleteUnapprovedPurchaseBill,
  fileToBase64,
  runPurchaseBillOcr,
  updatePurchaseBill,
  uploadVaultDocument,
  type HeadersProvider,
} from '../../../lib/accountingApi';
import {
  INDIAN_STATE_CODES,
  determineSupplyType,
  formatInr,
  getGstinStateCode,
  isValidGstin,
  normalizeGstin,
  recalculatePurchaseLine,
  round2,
  toIstDateStr,
} from '../../../lib/accountingEngine';
import type {
  AccountingSettingsRecord,
  DuplicateMatchSummary,
  OcrConfidenceLevel,
  PurchaseBillItemLine,
  PurchaseBillRecord,
  SupplierRecord,
} from '../../../types';

interface PurchaseBillsSectionProps {
  purchaseBills: PurchaseBillRecord[];
  suppliers: SupplierRecord[];
  settings: AccountingSettingsRecord;
  isReadOnly: boolean;
  getHeaders: HeadersProvider;
  onRefresh: () => Promise<void>;
  onPreviewDocument: (docId: string, fileName: string) => void;
  onDownloadDocument: (docId: string, fileName: string) => void;
  onNotice: (msg: string) => void;
  onError?: (msg: string) => void;
}

export function PurchaseBillsSection({
  purchaseBills,
  suppliers,
  settings,
  isReadOnly,
  getHeaders,
  onRefresh,
  onPreviewDocument,
  onDownloadDocument,
  onNotice,
  onError,
}: PurchaseBillsSectionProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'approved'>('all');
  const [supplierFilter, setSupplierFilter] = useState('all');
  const [monthFilter, setMonthFilter] = useState('');
  const [fyFilter, setFyFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('');

  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [uploadProgressText, setUploadProgressText] = useState('');

  // Desktop WebRTC camera capture modal
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Selected bill verification modal/panel
  const [editingBill, setEditingBill] = useState<PurchaseBillRecord | null>(null);
  const [savingBill, setSavingBill] = useState(false);
  const [runningOcr, setRunningOcr] = useState(false);
  const [billError, setBillError] = useState('');

  // Duplicate override & delete reason dialogs
  const [duplicateConflict, setDuplicateConflict] = useState<{
    bill: PurchaseBillRecord;
    warning: DuplicateMatchSummary;
  } | null>(null);
  const [duplicateOverrideReason, setDuplicateOverrideReason] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<PurchaseBillRecord | null>(null);
  const [deleteReason, setDeleteReason] = useState('');

  const fyOptions = useMemo(() => {
    const s = new Set<string>();
    purchaseBills.forEach((b) => {
      if (b.financialYear) s.add(b.financialYear);
    });
    return Array.from(s).sort().reverse();
  }, [purchaseBills]);

  const filteredBills = useMemo(() => {
    const q = search.trim().toLowerCase();
    return purchaseBills.filter((b) => {
      if (statusFilter === 'pending' && b.status === 'approved') return false;
      if (statusFilter === 'approved' && b.status !== 'approved') return false;
      if (supplierFilter !== 'all' && b.supplierName !== supplierFilter) return false;
      if (dateFilter && b.invoiceDate !== dateFilter) return false;
      if (monthFilter && !(b.invoiceDate || '').startsWith(monthFilter)) return false;
      if (fyFilter !== 'all' && b.financialYear !== fyFilter) return false;
      if (!q) return true;
      return (
        b.supplierName.toLowerCase().includes(q) ||
        b.supplierGstin.toLowerCase().includes(q) ||
        b.invoiceNumber.toLowerCase().includes(q) ||
        b.fileName.toLowerCase().includes(q)
      );
    });
  }, [purchaseBills, search, statusFilter, supplierFilter, dateFilter, monthFilter, fyFilter]);

  const prepareBillFileForUpload = async (file: File): Promise<File> => {
    const isImage = file.type.startsWith('image/') || /\.(jpg|jpeg|png|webp)$/i.test(file.name);
    // Keep PDFs and moderate images untouched; compress large mobile photos (>1.8 MB) for fast upload/OCR
    if (!isImage || file.size <= 1.8 * 1024 * 1024 || typeof document === 'undefined') {
      return file;
    }
    try {
      const objectUrl = URL.createObjectURL(file);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Image load failed'));
          el.src = objectUrl;
        });
        const maxDim = 2200;
        const scale = Math.min(1, maxDim / Math.max(img.width || maxDim, img.height || maxDim));
        const targetW = Math.max(1, Math.round((img.width || 1280) * scale));
        const targetH = Math.max(1, Math.round((img.height || 960) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) return file;
        ctx.drawImage(img, 0, 0, targetW, targetH);
        const compressedBlob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, 'image/jpeg', 0.86)
        );
        if (!compressedBlob || compressedBlob.size >= file.size) return file;
        const baseName = file.name.replace(/\.[^.]+$/, '') || 'bill_photo';
        return new File([compressedBlob], `${baseName}.jpg`, { type: 'image/jpeg' });
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    } catch {
      return file;
    }
  };

  const resolveUploadMimeType = (file: File): string => {
    const raw = (file.type || '').toLowerCase().split(';')[0].trim();
    if (raw === 'image/jpg') return 'image/jpeg';
    if (raw) return raw;
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.pdf')) return 'application/pdf';
    if (lower.endsWith('.png')) return 'image/png';
    if (lower.endsWith('.webp')) return 'image/webp';
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
    return 'application/octet-stream';
  };

  const processUploadedFile = async (rawFile: File, replaceBillId?: string) => {
    const file = await prepareBillFileForUpload(rawFile);
    const mimeType = resolveUploadMimeType(file);
    const base64Data = await fileToBase64(file);
    const uploaded = await uploadVaultDocument(getHeaders, {
      fileName: file.name,
      mimeType,
      base64Data,
      category: 'purchase_bill',
    });

    if (replaceBillId) {
      const updatedRes = await updatePurchaseBill(getHeaders, replaceBillId, {
        documentId: uploaded.document.docId,
        fileName: uploaded.document.fileName,
        fileMimeType: uploaded.document.mimeType,
        fileSize: uploaded.document.fileSize,
      });
      setEditingBill(updatedRes.bill);
      return updatedRes.bill;
    }

    // Attempt automatic Gemini OCR extraction (pass inline base64 when <= 4.5 MB to skip chunk roundtrip)
    let ocrFields: Record<string, unknown> = {};
    let ocrExtracted = false;
    let ocrProvider: string | undefined;
    try {
      const ocrRes = await runPurchaseBillOcr(getHeaders, {
        documentId: uploaded.document.docId,
        mimeType: uploaded.document.mimeType,
        ...(base64Data.length <= 4_500_000 ? { base64Data } : {}),
      });
      if (ocrRes.ok && ocrRes.extracted) {
        ocrExtracted = true;
        ocrProvider = ocrRes.ocrProvider;
        ocrFields = { ...ocrRes.extracted };
      }
    } catch (err) {
      ocrFields = {
        ocrWarnings: [
          err instanceof Error
            ? err.message
            : 'Automatic OCR unavailable — please enter bill details manually.',
        ],
      };
    }

    const created = await createPurchaseBill(getHeaders, {
      ...ocrFields,
      documentId: uploaded.document.docId,
      fileName: uploaded.document.fileName,
      fileMimeType: uploaded.document.mimeType,
      fileSize: uploaded.document.fileSize,
      status: 'pending_verification',
      ocrExtracted,
      ocrProvider,
    });
    return created.bill;
  };

  const handleMultiFileUpload = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploadingFiles(true);
    setBillError('');
    const files = Array.from(fileList);
    let firstCreated: PurchaseBillRecord | null = null;
    let uploadedCount = 0;
    try {
      for (let i = 0; i < files.length; i += 1) {
        setUploadProgressText(`Uploading & scanning ${i + 1} of ${files.length}: ${files[i].name}...`);
        const createdBill = await processUploadedFile(files[i]);
        if (!firstCreated) firstCreated = createdBill;
        uploadedCount += 1;
      }
      await onRefresh();
      if (firstCreated) {
        setEditingBill(firstCreated);
      }
      onNotice(
        `${uploadedCount} purchase bill(s) uploaded and ready for verification. Review extracted details below and approve before posting to Purchase Register.`
      );
    } catch (err) {
      if (uploadedCount > 0) {
        await onRefresh().catch(() => {});
        if (firstCreated) setEditingBill(firstCreated);
      }
      const msg = err instanceof Error ? err.message : 'Purchase bill upload failed.';
      setBillError(msg);
      onError?.(msg);
    } finally {
      setUploadingFiles(false);
      setUploadProgressText('');
    }
  };

  const startDesktopCamera = async () => {
    setCameraError('');
    setCameraOpen(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
    } catch {
      setCameraError('Camera access denied or unavailable on this browser. Use file upload or mobile camera instead.');
    }
  };

  const stopDesktopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraOpen(false);
  };

  const captureCameraPhoto = async () => {
    if (!videoRef.current) return;
    const video = videoRef.current;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 960;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    stopDesktopCamera();
    if (!blob) return;
    const file = new File([blob], `camera_bill_${Date.now()}.jpg`, { type: 'image/jpeg' });
    setUploadingFiles(true);
    setBillError('');
    setUploadProgressText('Uploading captured bill photo & extracting details...');
    try {
      const created = await processUploadedFile(file);
      await onRefresh();
      setEditingBill(created);
      onNotice('Captured photo uploaded and queued for verification.');
    } catch (err) {
      setBillError(err instanceof Error ? err.message : 'Camera capture upload failed.');
    } finally {
      setUploadingFiles(false);
      setUploadProgressText('');
    }
  };

  const handleReRunOcr = async () => {
    if (!editingBill) return;
    setRunningOcr(true);
    setBillError('');
    try {
      const ocrRes = await runPurchaseBillOcr(getHeaders, {
        documentId: editingBill.documentId,
        mimeType: editingBill.fileMimeType,
      });
      const ex = ocrRes.extracted;
      setEditingBill({
        ...editingBill,
        supplierName: ex.supplierName || editingBill.supplierName,
        supplierGstin: ex.supplierGstin || editingBill.supplierGstin,
        supplierAddress: ex.supplierAddress || editingBill.supplierAddress,
        supplierState: ex.supplierState || editingBill.supplierState,
        supplierStateCode: ex.supplierStateCode || editingBill.supplierStateCode,
        supplierContact: ex.supplierContact || editingBill.supplierContact,
        invoiceNumber: ex.invoiceNumber || editingBill.invoiceNumber,
        invoiceDate: ex.invoiceDate || editingBill.invoiceDate,
        invoiceType: ex.invoiceType || editingBill.invoiceType,
        poReference: ex.poReference || editingBill.poReference,
        invoiceDescription: ex.invoiceDescription || editingBill.invoiceDescription,
        supplyType: ex.supplyType,
        items: ex.items.length > 0 ? ex.items : editingBill.items,
        taxableAmount: ex.taxableAmount || editingBill.taxableAmount,
        cgstAmount: ex.cgstAmount || editingBill.cgstAmount,
        sgstAmount: ex.sgstAmount || editingBill.sgstAmount,
        igstAmount: ex.igstAmount || editingBill.igstAmount,
        otherCharges: ex.otherCharges || editingBill.otherCharges,
        totalAmount: ex.totalAmount || editingBill.totalAmount,
        paymentMethod: ex.paymentMethod || editingBill.paymentMethod,
        paymentStatus: ex.paymentStatus,
        amountPaid: ex.amountPaid || editingBill.amountPaid,
        paymentReference: ex.paymentReference || editingBill.paymentReference,
        ocrExtracted: true,
        ocrProvider: ocrRes.ocrProvider,
        ocrConfidences: ex.ocrConfidences,
        ocrWarnings: ex.ocrWarnings,
        duplicateWarning: ocrRes.duplicateWarning,
      });
      onNotice('OCR re-extraction complete. Review all highlighted fields carefully before saving.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'OCR re-run failed.';
      setBillError(msg);
      onError?.(msg);
    } finally {
      setRunningOcr(false);
    }
  };

  const handleSaveVerificationDraft = async () => {
    if (!editingBill) return;
    setSavingBill(true);
    setBillError('');
    try {
      const res = await updatePurchaseBill(getHeaders, editingBill.billId, editingBill);
      setEditingBill(res.bill);
      await onRefresh();
      onNotice('Verification draft saved.');
    } catch (err) {
      setBillError(err instanceof Error ? err.message : 'Unable to save draft.');
    } finally {
      setSavingBill(false);
    }
  };

  const handleApproveBill = async (overrideReason?: string) => {
    if (!editingBill) return;
    if (
      !editingBill.supplierName.trim() ||
      !editingBill.invoiceNumber.trim() ||
      !editingBill.invoiceDate.trim()
    ) {
      setBillError(
        'Supplier Name, Invoice Number, and Invoice Date are required before approval. Fill them in and try again.'
      );
      return;
    }
    setSavingBill(true);
    setBillError('');
    try {
      const saved = await updatePurchaseBill(getHeaders, editingBill.billId, editingBill);
      await approvePurchaseBill(getHeaders, saved.bill.billId, {
        duplicateOverrideReason: overrideReason,
        addItemsToInventory: Boolean(editingBill.addItemsToInventory),
      });
      setDuplicateConflict(null);
      setDuplicateOverrideReason('');
      setEditingBill(null);
      await onRefresh();
      onNotice(`Purchase Bill ${saved.bill.invoiceNumber} approved & posted to Purchase Register.`);
    } catch (err) {
      if (err instanceof DuplicateBillConflictError) {
        setDuplicateConflict({ bill: editingBill, warning: err.duplicateWarning });
      } else {
        setBillError(err instanceof Error ? err.message : 'Unable to approve bill.');
      }
    } finally {
      setSavingBill(false);
    }
  };

  const handleDeleteUnapproved = async () => {
    if (!deleteTarget || deleteReason.trim().length < 3) return;
    try {
      await deleteUnapprovedPurchaseBill(getHeaders, deleteTarget.billId, deleteReason.trim());
      setDeleteTarget(null);
      setDeleteReason('');
      if (editingBill?.billId === deleteTarget.billId) setEditingBill(null);
      await onRefresh();
      onNotice('Unapproved bill deleted with recorded audit reason.');
    } catch (err) {
      setDeleteTarget(null);
      setBillError(err instanceof Error ? err.message : 'Unable to delete bill.');
    }
  };

  const getFieldHighlightClass = (fieldKey: string, isMissingValue: boolean) => {
    const conf: OcrConfidenceLevel | undefined = editingBill?.ocrConfidences?.[fieldKey];
    if (isMissingValue || conf === 'missing' || conf === 'low') {
      return 'border-amber-500 bg-amber-50/70';
    }
    return 'border-zinc-300 bg-white';
  };

  const syncHeaderNumbers = (
    patch: Partial<
      Pick<
        PurchaseBillRecord,
        'taxableAmount' | 'cgstAmount' | 'sgstAmount' | 'igstAmount' | 'otherCharges'
      >
    >
  ) => {
    if (!editingBill) return;
    const taxableAmount = patch.taxableAmount !== undefined ? patch.taxableAmount : editingBill.taxableAmount;
    const cgstAmount = patch.cgstAmount !== undefined ? patch.cgstAmount : editingBill.cgstAmount;
    const sgstAmount = patch.sgstAmount !== undefined ? patch.sgstAmount : editingBill.sgstAmount;
    const igstAmount = patch.igstAmount !== undefined ? patch.igstAmount : editingBill.igstAmount;
    const otherCharges = patch.otherCharges !== undefined ? patch.otherCharges : editingBill.otherCharges;
    const totalAmount = round2(taxableAmount + cgstAmount + sgstAmount + igstAmount + otherCharges);
    const outstandingAmount = round2(Math.max(0, totalAmount - (editingBill.amountPaid || 0)));
    setEditingBill({
      ...editingBill,
      taxableAmount,
      cgstAmount,
      sgstAmount,
      igstAmount,
      otherCharges,
      totalAmount,
      outstandingAmount,
    });
  };

  const applyItemsRecalculation = (
    rawItems: PurchaseBillItemLine[],
    baseBill: PurchaseBillRecord,
    overrideSupplyType?: PurchaseBillRecord['supplyType']
  ): PurchaseBillRecord => {
    const supplyType =
      overrideSupplyType ||
      determineSupplyType(settings.stateCode || '29', baseBill.supplierStateCode || '29', 'taxable');
    const nextItems = rawItems.map((it) => recalculatePurchaseLine(it, supplyType));
    const taxableAmount = round2(nextItems.reduce((s, i) => s + i.taxableValue, 0));
    const cgstAmount = round2(nextItems.reduce((s, i) => s + i.cgstAmount, 0));
    const sgstAmount = round2(nextItems.reduce((s, i) => s + i.sgstAmount, 0));
    const igstAmount = round2(nextItems.reduce((s, i) => s + i.igstAmount, 0));
    const totalAmount = round2(
      taxableAmount + cgstAmount + sgstAmount + igstAmount + (baseBill.otherCharges || 0)
    );
    const outstandingAmount = round2(Math.max(0, totalAmount - (baseBill.amountPaid || 0)));
    return {
      ...baseBill,
      supplyType,
      items: nextItems,
      taxableAmount,
      cgstAmount,
      sgstAmount,
      igstAmount,
      totalAmount,
      outstandingAmount,
    };
  };

  const updateLineItem = (idx: number, patch: Partial<PurchaseBillItemLine>) => {
    if (!editingBill) return;
    const supplyType = determineSupplyType(
      settings.stateCode || '29',
      editingBill.supplierStateCode || '29',
      'taxable'
    );
    const nextItems = [...editingBill.items];
    nextItems[idx] = recalculatePurchaseLine({ ...nextItems[idx], ...patch }, supplyType);
    const taxableAmount = round2(nextItems.reduce((s, i) => s + i.taxableValue, 0));
    const cgstAmount = round2(nextItems.reduce((s, i) => s + i.cgstAmount, 0));
    const sgstAmount = round2(nextItems.reduce((s, i) => s + i.sgstAmount, 0));
    const igstAmount = round2(nextItems.reduce((s, i) => s + i.igstAmount, 0));
    const totalAmount = round2(
      taxableAmount + cgstAmount + sgstAmount + igstAmount + (editingBill.otherCharges || 0)
    );
    const outstandingAmount = round2(Math.max(0, totalAmount - (editingBill.amountPaid || 0)));
    setEditingBill({
      ...editingBill,
      supplyType,
      items: nextItems,
      taxableAmount,
      cgstAmount,
      sgstAmount,
      igstAmount,
      totalAmount,
      outstandingAmount,
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-zinc-900">Daily Purchase Bills &amp; OCR Auditor</h2>
          <p className="text-xs text-zinc-500">
            Upload PDF/JPG/JPEG/PNG/WEBP invoices or capture photos via camera. All OCR fields remain editable and require approval before posting to the Purchase Register.
          </p>
        </div>
        {!isReadOnly && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0A0A0B] text-white text-xs font-semibold rounded-lg hover:bg-zinc-800 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>Upload Bills (Multi-File)</span>
              <input
                type="file"
                multiple
                accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp"
                className="hidden"
                onChange={(e) => {
                  handleMultiFileUpload(e.target.files);
                  e.target.value = '';
                }}
              />
            </label>
            <label className="inline-flex items-center gap-1.5 px-3 py-2 border border-zinc-300 bg-white text-zinc-800 text-xs font-semibold rounded-lg hover:bg-zinc-50 cursor-pointer sm:hidden">
              <Camera className="w-3.5 h-3.5" />
              <span>Mobile Camera</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  handleMultiFileUpload(e.target.files);
                  e.target.value = '';
                }}
              />
            </label>
            <button
              type="button"
              onClick={startDesktopCamera}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 border border-zinc-300 bg-white text-zinc-800 text-xs font-semibold rounded-lg hover:bg-zinc-50"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>Capture via Camera</span>
            </button>
          </div>
        )}
      </div>

      {uploadingFiles && (
        <div className="p-4 bg-amber-50 border border-amber-300 rounded-xl flex items-center gap-3 text-xs font-semibold text-amber-950">
          <RefreshCw className="w-4 h-4 animate-spin text-amber-700" />
          <span>{uploadProgressText || 'Uploading & running OCR extraction...'}</span>
        </div>
      )}

      {billError && !editingBill && (
        <div className="p-3.5 bg-red-50 border border-red-300 rounded-xl flex items-start justify-between gap-3 text-xs text-red-900 font-medium">
          <div className="flex items-start gap-2">
            <AlertOctagon className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <span>{billError}</span>
          </div>
          <button
            type="button"
            onClick={() => setBillError('')}
            className="text-red-700 hover:text-red-950 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Desktop Camera Modal */}
      {cameraOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full overflow-hidden shadow-xl">
            <div className="px-5 py-3 bg-[#0A0A0B] text-white flex items-center justify-between">
              <span className="text-sm font-bold">Capture Purchase Bill Photo</span>
              <button type="button" onClick={stopDesktopCamera}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              {cameraError ? (
                <p className="text-xs text-red-700">{cameraError}</p>
              ) : (
                <video ref={videoRef} autoPlay playsInline className="w-full rounded-xl bg-black max-h-80 object-contain" />
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={stopDesktopCamera}
                  className="px-4 py-2 border border-zinc-300 rounded-lg text-xs font-semibold"
                >
                  Cancel
                </button>
                {!cameraError && (
                  <button
                    type="button"
                    onClick={captureCameraPhoto}
                    className="px-4 py-2 bg-[#E88D14] text-black rounded-lg text-xs font-bold"
                  >
                    Capture &amp; Extract Bill
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Unapproved Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4">
            <h3 className="text-sm font-bold text-red-900">Delete Unapproved Bill</h3>
            <p className="text-xs text-zinc-600">
              Deleting <strong>{deleteTarget.fileName}</strong> requires a recorded audit reason (minimum 3 characters).
            </p>
            <input
              type="text"
              value={deleteReason}
              onChange={(e) => setDeleteReason(e.target.value)}
              placeholder="e.g., Blurry upload / wrong invoice uploaded..."
              className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setDeleteTarget(null);
                  setDeleteReason('');
                }}
                className="px-4 py-2 border border-zinc-300 rounded-lg text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteReason.trim().length < 3}
                onClick={handleDeleteUnapproved}
                className="px-4 py-2 bg-red-600 text-white rounded-lg text-xs font-bold disabled:opacity-50"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Duplicate Override Modal */}
      {duplicateConflict && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 border-2 border-red-400">
            <div className="flex items-start gap-3">
              <AlertOctagon className="w-6 h-6 text-red-600 shrink-0" />
              <div className="space-y-1">
                <h3 className="text-base font-bold text-red-950">Possible Duplicate Purchase Bill Detected</h3>
                <p className="text-xs text-red-800">{duplicateConflict.warning.matchReason}</p>
              </div>
            </div>
            <div className="p-3.5 bg-zinc-50 border border-zinc-200 rounded-xl text-xs space-y-1">
              <p className="font-bold text-zinc-900">Previously Saved Invoice:</p>
              <p>Supplier: {duplicateConflict.warning.matchedSupplierName} ({duplicateConflict.warning.matchedSupplierGstin || 'No GSTIN'})</p>
              <p>Invoice No: <span className="font-mono font-semibold">{duplicateConflict.warning.matchedInvoiceNumber}</span> | Date: {duplicateConflict.warning.matchedInvoiceDate}</p>
              <p>Total: <span className="font-mono font-bold">{formatInr(duplicateConflict.warning.matchedTotalAmount)}</span> (Bill ID: {duplicateConflict.warning.matchedBillId})</p>
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-zinc-800">
                Authorised Duplicate Override Reason (logged in immutable audit trail):
              </label>
              <input
                type="text"
                value={duplicateOverrideReason}
                onChange={(e) => setDuplicateOverrideReason(e.target.value)}
                placeholder="Explain why this is a distinct genuine purchase (min 5 chars)..."
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setDuplicateConflict(null);
                  setDuplicateOverrideReason('');
                }}
                className="px-4 py-2 border border-zinc-300 rounded-lg text-xs font-semibold"
              >
                Cancel Approval
              </button>
              <button
                type="button"
                disabled={duplicateOverrideReason.trim().length < 5 || savingBill}
                onClick={() => handleApproveBill(duplicateOverrideReason.trim())}
                className="px-4 py-2 bg-red-700 text-white rounded-lg text-xs font-bold disabled:opacity-50"
              >
                Override &amp; Approve (Audit Logged)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Editable Verification Panel for Selected Bill */}
      {editingBill && (
        <div className="bg-white border-2 border-[#E88D14] rounded-2xl p-5 space-y-5 shadow-md">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-zinc-200 pb-3">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-amber-100 text-amber-900">
                {editingBill.status === 'approved' ? 'Approved Record (Read-Only)' : 'Editable OCR Verification Screen'}
              </span>
              <h3 className="text-base font-bold text-zinc-900 mt-1">
                {editingBill.fileName}{' '}
                <span className="text-xs font-normal text-zinc-500">({editingBill.billId})</span>
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onPreviewDocument(editingBill.documentId, editingBill.fileName)}
                className="inline-flex items-center gap-1 px-3 py-1.5 border border-zinc-300 rounded-lg text-xs font-semibold hover:bg-zinc-50"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>View Original Bill</span>
              </button>
              <button
                type="button"
                onClick={() => onDownloadDocument(editingBill.documentId, editingBill.fileName)}
                className="inline-flex items-center gap-1 px-3 py-1.5 border border-zinc-300 rounded-lg text-xs font-semibold hover:bg-zinc-50"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Original</span>
              </button>
              {!isReadOnly && editingBill.status !== 'approved' && (
                <>
                  <label className="inline-flex items-center gap-1 px-3 py-1.5 border border-zinc-300 rounded-lg text-xs font-semibold hover:bg-zinc-50 cursor-pointer">
                    <FilePlus2 className="w-3.5 h-3.5" />
                    <span>Replace File</span>
                    <input
                      type="file"
                      accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (!f) return;
                        setUploadingFiles(true);
                        setUploadProgressText(`Replacing bill file: ${f.name}...`);
                        setBillError('');
                        try {
                          await processUploadedFile(f, editingBill.billId);
                          await onRefresh();
                          onNotice('Unapproved bill file replaced cleanly.');
                        } catch (err) {
                          setBillError(err instanceof Error ? err.message : 'Replace failed.');
                        } finally {
                          setUploadingFiles(false);
                          setUploadProgressText('');
                        }
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    disabled={runningOcr}
                    onClick={handleReRunOcr}
                    className="inline-flex items-center gap-1 px-3 py-1.5 border border-amber-400 bg-amber-50 text-amber-950 rounded-lg text-xs font-semibold hover:bg-amber-100 disabled:opacity-60"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{runningOcr ? 'Extracting...' : 'Re-Run OCR'}</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setEditingBill(null)}
                className="p-1.5 text-zinc-500 hover:text-zinc-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {billError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-900 font-medium">
              {billError}
            </div>
          )}

          {editingBill.duplicateWarning && (
            <div className="p-3.5 bg-red-50 border border-red-300 rounded-xl text-xs text-red-900 flex items-start gap-2.5">
              <AlertOctagon className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Duplicate Invoice Warning: {editingBill.duplicateWarning.matchReason}</p>
                <p>
                  Matches saved invoice {editingBill.duplicateWarning.matchedInvoiceNumber} (
                  {editingBill.duplicateWarning.matchedSupplierName}, {formatInr(editingBill.duplicateWarning.matchedTotalAmount)}).
                </p>
              </div>
            </div>
          )}

          {editingBill.ocrWarnings && editingBill.ocrWarnings.length > 0 && (
            <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl text-xs text-amber-950 space-y-1">
              <p className="font-bold flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>OCR Verification Notes (Fields highlighted in amber require confirmation):</span>
              </p>
              <ul className="list-disc pl-5 space-y-0.5">
                {editingBill.ocrWarnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Supplier & Invoice Headers */}
          <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Supplier Name *</label>
              <input
                type="text"
                disabled={isReadOnly || editingBill.status === 'approved'}
                value={editingBill.supplierName}
                onChange={(e) => setEditingBill({ ...editingBill, supplierName: e.target.value })}
                className={`w-full px-3 py-2 border rounded-lg ${getFieldHighlightClass('supplierName', !editingBill.supplierName.trim())}`}
              />
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Supplier GSTIN</label>
              <input
                type="text"
                maxLength={15}
                disabled={isReadOnly || editingBill.status === 'approved'}
                value={editingBill.supplierGstin}
                onChange={(e) => {
                  const g = normalizeGstin(e.target.value);
                  const sc = getGstinStateCode(g);
                  const matched = sc ? INDIAN_STATE_CODES.find((x) => x.code === sc) : undefined;
                  const nextSc = matched ? matched.code : editingBill.supplierStateCode || '29';
                  const st = determineSupplyType(settings.stateCode || '29', nextSc, 'taxable');
                  const updatedBase: PurchaseBillRecord = {
                    ...editingBill,
                    supplierGstin: g,
                    supplierStateCode: nextSc,
                    supplierState: matched ? matched.name : editingBill.supplierState,
                    supplyType: st,
                  };
                  if (updatedBase.items.length > 0 && st !== editingBill.supplyType) {
                    setEditingBill(applyItemsRecalculation(updatedBase.items, updatedBase, st));
                  } else {
                    setEditingBill(updatedBase);
                  }
                }}
                className={`w-full px-3 py-2 border rounded-lg font-mono uppercase ${getFieldHighlightClass('supplierGstin', Boolean(editingBill.supplierGstin && !isValidGstin(editingBill.supplierGstin)))}`}
              />
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Supplier State</label>
              <select
                disabled={isReadOnly || editingBill.status === 'approved'}
                value={editingBill.supplierStateCode || '29'}
                onChange={(e) => {
                  const stObj = INDIAN_STATE_CODES.find((s) => s.code === e.target.value);
                  const nextSupply = determineSupplyType(settings.stateCode || '29', e.target.value, 'taxable');
                  const updatedBase: PurchaseBillRecord = {
                    ...editingBill,
                    supplierStateCode: e.target.value,
                    supplierState: stObj?.name || 'Karnataka',
                    supplyType: nextSupply,
                  };
                  if (updatedBase.items.length > 0 && nextSupply !== editingBill.supplyType) {
                    setEditingBill(applyItemsRecalculation(updatedBase.items, updatedBase, nextSupply));
                  } else {
                    setEditingBill(updatedBase);
                  }
                }}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
              >
                {INDIAN_STATE_CODES.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.code} - {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Supplier Contact</label>
              <input
                type="text"
                disabled={isReadOnly || editingBill.status === 'approved'}
                value={editingBill.supplierContact || ''}
                onChange={(e) => setEditingBill({ ...editingBill, supplierContact: e.target.value })}
                placeholder="Phone / email on bill"
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
              />
            </div>

            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Invoice Number *</label>
              <input
                type="text"
                disabled={isReadOnly || editingBill.status === 'approved'}
                value={editingBill.invoiceNumber}
                onChange={(e) => setEditingBill({ ...editingBill, invoiceNumber: e.target.value })}
                className={`w-full px-3 py-2 border rounded-lg font-mono ${getFieldHighlightClass('invoiceNumber', !editingBill.invoiceNumber.trim())}`}
              />
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Invoice Date *</label>
              <input
                type="date"
                disabled={isReadOnly || editingBill.status === 'approved'}
                value={editingBill.invoiceDate || ''}
                onChange={(e) => setEditingBill({ ...editingBill, invoiceDate: e.target.value })}
                className={`w-full px-3 py-2 border rounded-lg ${getFieldHighlightClass('invoiceDate', !editingBill.invoiceDate)}`}
              />
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Invoice Type</label>
              <select
                disabled={isReadOnly || editingBill.status === 'approved'}
                value={editingBill.invoiceType}
                onChange={(e) =>
                  setEditingBill({
                    ...editingBill,
                    invoiceType: e.target.value as PurchaseBillRecord['invoiceType'],
                  })
                }
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
              >
                <option value="tax_invoice">Tax Invoice (GST)</option>
                <option value="bill_of_supply">Bill of Supply (Non-GST)</option>
                <option value="cash_memo">Cash Memo</option>
                <option value="debit_note">Debit Note</option>
                <option value="credit_note">Credit Note</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">PO Reference</label>
              <input
                type="text"
                disabled={isReadOnly || editingBill.status === 'approved'}
                value={editingBill.poReference || ''}
                onChange={(e) => setEditingBill({ ...editingBill, poReference: e.target.value })}
                placeholder="Optional PO number"
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold text-zinc-700 mb-1">Supplier Address</label>
              <input
                type="text"
                disabled={isReadOnly || editingBill.status === 'approved'}
                value={editingBill.supplierAddress || ''}
                onChange={(e) => setEditingBill({ ...editingBill, supplierAddress: e.target.value })}
                placeholder="Registered address on invoice"
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold text-zinc-700 mb-1">Invoice Description</label>
              <input
                type="text"
                disabled={isReadOnly || editingBill.status === 'approved'}
                value={editingBill.invoiceDescription || ''}
                onChange={(e) => setEditingBill({ ...editingBill, invoiceDescription: e.target.value })}
                placeholder="Ingredients / Packaging / Kitchen supplies"
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
              />
            </div>
          </div>

          {/* Line Items */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-bold text-zinc-900">Itemized Purchase Lines ({editingBill.items.length})</h4>
              {!isReadOnly && editingBill.status !== 'approved' && (
                <div className="flex items-center gap-2">
                  {editingBill.items.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setEditingBill(applyItemsRecalculation(editingBill.items, editingBill))}
                      className="inline-flex items-center gap-1 px-2.5 py-1 border border-zinc-300 bg-white text-zinc-800 rounded text-[11px] font-semibold hover:bg-zinc-50"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Recalculate Totals from Items</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setEditingBill({
                        ...editingBill,
                        items: [
                          ...editingBill.items,
                          recalculatePurchaseLine(
                            { itemName: '', quantity: 1, unit: 'kg', unitPrice: 0, gstRate: 5 },
                            editingBill.supplyType
                          ),
                        ],
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-zinc-900 text-white rounded text-[11px] font-semibold"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add Item Line</span>
                  </button>
                </div>
              )}
            </div>
            {editingBill.items.length > 0 && (
              <div className="overflow-x-auto border border-zinc-200 rounded-xl">
                <table className="w-full text-[11px] text-left">
                  <thead className="bg-zinc-50 border-b border-zinc-200">
                    <tr>
                      <th className="p-2">Item Name</th>
                      <th className="p-2 w-16">Qty</th>
                      <th className="p-2 w-20">Unit</th>
                      <th className="p-2 w-24">Rate</th>
                      <th className="p-2 w-20">Disc.</th>
                      <th className="p-2 w-20">GST %</th>
                      <th className="p-2 w-24 text-right">Taxable</th>
                      <th className="p-2 w-24 text-right">Total</th>
                      {!isReadOnly && editingBill.status !== 'approved' && <th className="p-2 w-8" />}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {editingBill.items.map((line, idx) => (
                      <tr key={line.id}>
                        <td className="p-1.5">
                          <input
                            type="text"
                            disabled={isReadOnly || editingBill.status === 'approved'}
                            value={line.itemName}
                            onChange={(e) => updateLineItem(idx, { itemName: e.target.value })}
                            className="w-full px-2 py-1 border border-zinc-300 rounded"
                          />
                        </td>
                        <td className="p-1.5">
                          <input
                            type="number"
                            step="0.01"
                            disabled={isReadOnly || editingBill.status === 'approved'}
                            value={line.quantity}
                            onChange={(e) => updateLineItem(idx, { quantity: Number(e.target.value) || 0 })}
                            className="w-full px-2 py-1 border border-zinc-300 rounded font-mono"
                          />
                        </td>
                        <td className="p-1.5">
                          <select
                            disabled={isReadOnly || editingBill.status === 'approved'}
                            value={line.unit}
                            onChange={(e) => updateLineItem(idx, { unit: e.target.value })}
                            className="w-full px-1.5 py-1 border border-zinc-300 rounded bg-white"
                          >
                            {settings.inventoryUnits.map((u) => (
                              <option key={u} value={u}>
                                {u}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="p-1.5">
                          <input
                            type="number"
                            step="0.01"
                            disabled={isReadOnly || editingBill.status === 'approved'}
                            value={line.unitPrice}
                            onChange={(e) => updateLineItem(idx, { unitPrice: Number(e.target.value) || 0 })}
                            className="w-full px-2 py-1 border border-zinc-300 rounded font-mono"
                          />
                        </td>
                        <td className="p-1.5">
                          <input
                            type="number"
                            step="0.01"
                            disabled={isReadOnly || editingBill.status === 'approved'}
                            value={line.discount}
                            onChange={(e) => updateLineItem(idx, { discount: Number(e.target.value) || 0 })}
                            className="w-full px-2 py-1 border border-zinc-300 rounded font-mono"
                          />
                        </td>
                        <td className="p-1.5">
                          <input
                            type="number"
                            step="0.01"
                            disabled={isReadOnly || editingBill.status === 'approved'}
                            value={line.gstRate}
                            onChange={(e) => updateLineItem(idx, { gstRate: Number(e.target.value) || 0 })}
                            className="w-full px-2 py-1 border border-zinc-300 rounded font-mono"
                          />
                        </td>
                        <td className="p-2 text-right font-mono">{formatInr(line.taxableValue)}</td>
                        <td className="p-2 text-right font-mono font-semibold">{formatInr(line.lineTotal)}</td>
                        {!isReadOnly && editingBill.status !== 'approved' && (
                          <td className="p-1.5 text-center">
                            <button
                              type="button"
                              onClick={() => {
                                const remaining = editingBill.items.filter((_, i) => i !== idx);
                                if (remaining.length > 0) {
                                  setEditingBill(applyItemsRecalculation(remaining, editingBill));
                                } else {
                                  setEditingBill({ ...editingBill, items: remaining });
                                }
                              }}
                              className="text-red-600 hover:text-red-800"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Totals, GST Breakdown & Payment */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Taxable Amount</label>
              <input
                type="number"
                step="0.01"
                disabled={isReadOnly || editingBill.status === 'approved'}
                value={editingBill.taxableAmount}
                onChange={(e) => syncHeaderNumbers({ taxableAmount: Number(e.target.value) || 0 })}
                className={`w-full px-2.5 py-2 border rounded-lg font-mono ${getFieldHighlightClass('taxableAmount', editingBill.taxableAmount <= 0)}`}
              />
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">CGST</label>
              <input
                type="number"
                step="0.01"
                disabled={isReadOnly || editingBill.status === 'approved'}
                value={editingBill.cgstAmount}
                onChange={(e) => syncHeaderNumbers({ cgstAmount: Number(e.target.value) || 0 })}
                className="w-full px-2.5 py-2 border border-zinc-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">SGST</label>
              <input
                type="number"
                step="0.01"
                disabled={isReadOnly || editingBill.status === 'approved'}
                value={editingBill.sgstAmount}
                onChange={(e) => syncHeaderNumbers({ sgstAmount: Number(e.target.value) || 0 })}
                className="w-full px-2.5 py-2 border border-zinc-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">IGST</label>
              <input
                type="number"
                step="0.01"
                disabled={isReadOnly || editingBill.status === 'approved'}
                value={editingBill.igstAmount}
                onChange={(e) => syncHeaderNumbers({ igstAmount: Number(e.target.value) || 0 })}
                className="w-full px-2.5 py-2 border border-zinc-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Other Charges</label>
              <input
                type="number"
                step="0.01"
                disabled={isReadOnly || editingBill.status === 'approved'}
                value={editingBill.otherCharges}
                onChange={(e) => syncHeaderNumbers({ otherCharges: Number(e.target.value) || 0 })}
                className="w-full px-2.5 py-2 border border-zinc-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Final Total *</label>
              <input
                type="number"
                step="0.01"
                disabled={isReadOnly || editingBill.status === 'approved'}
                value={editingBill.totalAmount}
                onChange={(e) => {
                  const total = Number(e.target.value) || 0;
                  const paid = editingBill.amountPaid || 0;
                  setEditingBill({
                    ...editingBill,
                    totalAmount: total,
                    outstandingAmount: round2(Math.max(0, total - paid)),
                  });
                }}
                className={`w-full px-2.5 py-2 border rounded-lg font-mono font-bold ${getFieldHighlightClass('totalAmount', editingBill.totalAmount <= 0)}`}
              />
            </div>

            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Payment Status</label>
              <select
                disabled={isReadOnly || editingBill.status === 'approved'}
                value={editingBill.paymentStatus}
                onChange={(e) =>
                  setEditingBill({
                    ...editingBill,
                    paymentStatus: e.target.value as PurchaseBillRecord['paymentStatus'],
                  })
                }
                className="w-full px-2.5 py-2 border border-zinc-300 rounded-lg bg-white"
              >
                <option value="unpaid">Unpaid</option>
                <option value="partial">Partially Paid</option>
                <option value="paid">Paid</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Amount Paid</label>
              <input
                type="number"
                step="0.01"
                disabled={isReadOnly || editingBill.status === 'approved'}
                value={editingBill.amountPaid}
                onChange={(e) => {
                  const paid = Number(e.target.value) || 0;
                  const total = editingBill.totalAmount || 0;
                  const outstandingAmount = round2(Math.max(0, total - paid));
                  const paymentStatus: PurchaseBillRecord['paymentStatus'] =
                    paid >= total && total > 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid';
                  setEditingBill({ ...editingBill, amountPaid: paid, outstandingAmount, paymentStatus });
                }}
                className="w-full px-2.5 py-2 border border-zinc-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Payment Method</label>
              <input
                type="text"
                disabled={isReadOnly || editingBill.status === 'approved'}
                value={editingBill.paymentMethod}
                onChange={(e) => setEditingBill({ ...editingBill, paymentMethod: e.target.value })}
                className="w-full px-2.5 py-2 border border-zinc-300 rounded-lg bg-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-zinc-700 mb-1">Payment Reference</label>
              <input
                type="text"
                disabled={isReadOnly || editingBill.status === 'approved'}
                value={editingBill.paymentReference || ''}
                onChange={(e) => setEditingBill({ ...editingBill, paymentReference: e.target.value })}
                placeholder="UTR / Cheque / UPI ref"
                className="w-full px-2.5 py-2 border border-zinc-300 rounded-lg bg-white"
              />
            </div>
            <div className="sm:col-span-2 flex items-end pb-1">
              <label className="inline-flex items-center gap-2 font-semibold text-zinc-800 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={isReadOnly || editingBill.status === 'approved'}
                  checked={Boolean(editingBill.addItemsToInventory)}
                  onChange={(e) =>
                    setEditingBill({ ...editingBill, addItemsToInventory: e.target.checked })
                  }
                />
                <span>Stock-in itemized ingredients into Raw Inventory &amp; update average unit cost on approval</span>
              </label>
            </div>
          </div>

          {!isReadOnly && editingBill.status !== 'approved' && (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-zinc-200">
              <button
                type="button"
                onClick={() => setDeleteTarget(editingBill)}
                className="inline-flex items-center gap-1.5 px-3 py-2 border border-red-300 text-red-700 rounded-lg text-xs font-semibold hover:bg-red-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete Unapproved Bill</span>
              </button>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={savingBill}
                  onClick={handleSaveVerificationDraft}
                  className="px-4 py-2 border border-zinc-300 bg-white rounded-lg text-xs font-semibold hover:bg-zinc-50 disabled:opacity-60"
                >
                  {savingBill ? 'Saving Draft...' : 'Save Verification Draft'}
                </button>
                <button
                  type="button"
                  disabled={savingBill}
                  onClick={() => handleApproveBill()}
                  className="inline-flex items-center gap-1.5 px-5 py-2 bg-emerald-600 text-white rounded-lg text-xs font-bold hover:bg-emerald-700 disabled:opacity-60"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{savingBill ? 'Approving...' : 'Approve & Post to Purchase Register'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Search & Filter Controls */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
        <div className="relative lg:col-span-2">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search supplier, GSTIN, invoice no, filename..."
            className="w-full pl-9 pr-3 py-2 border border-zinc-300 rounded-lg"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | 'pending' | 'approved')}
          className="px-3 py-2 border border-zinc-300 rounded-lg bg-white"
        >
          <option value="all">All Statuses</option>
          <option value="pending">Pending Verification</option>
          <option value="approved">Approved</option>
        </select>
        <select
          value={supplierFilter}
          onChange={(e) => setSupplierFilter(e.target.value)}
          className="px-3 py-2 border border-zinc-300 rounded-lg bg-white"
        >
          <option value="all">All Suppliers</option>
          {suppliers.map((s) => (
            <option key={s.id} value={s.name}>
              {s.name}
            </option>
          ))}
        </select>
        <input
          type="date"
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
          title="Filter by exact invoice date"
          className="px-2.5 py-2 border border-zinc-300 rounded-lg bg-white"
        />
        <div className="flex gap-2">
          <input
            type="month"
            value={monthFilter}
            onChange={(e) => setMonthFilter(e.target.value)}
            className="flex-1 px-2 py-2 border border-zinc-300 rounded-lg bg-white"
          />
          <select
            value={fyFilter}
            onChange={(e) => setFyFilter(e.target.value)}
            className="px-2 py-2 border border-zinc-300 rounded-lg bg-white"
          >
            <option value="all">All FY</option>
            {fyOptions.map((fy) => (
              <option key={fy} value={fy}>
                {fy}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Bills List */}
      <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-600">
              <tr>
                <th className="px-3 py-3 font-semibold">Bill File &amp; Uploaded</th>
                <th className="px-3 py-3 font-semibold">Supplier &amp; GSTIN</th>
                <th className="px-3 py-3 font-semibold">Invoice No / Date</th>
                <th className="px-3 py-3 font-semibold text-right">Total</th>
                <th className="px-3 py-3 font-semibold">Status &amp; ITC</th>
                <th className="px-3 py-3 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {filteredBills.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-zinc-500">
                    No purchase bills match the current filters. Upload PDF/JPG/PNG bills above to begin.
                  </td>
                </tr>
              ) : (
                filteredBills.map((bill) => (
                  <tr key={bill.billId} className="hover:bg-zinc-50/70">
                    <td className="px-3 py-2.5">
                      <p className="font-semibold text-zinc-900 max-w-[180px] truncate">{bill.fileName}</p>
                      <p className="text-[11px] text-zinc-500">{toIstDateStr(bill.uploadedAt)}</p>
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="font-medium text-zinc-900">
                        {bill.supplierName || <span className="text-amber-700 font-semibold">Needs Verification</span>}
                      </p>
                      <p className="font-mono text-[11px] text-zinc-500">{bill.supplierGstin || 'No GSTIN'}</p>
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="font-mono text-zinc-900">
                        {bill.invoiceNumber || <span className="text-amber-700 font-semibold">Missing Inv No</span>}
                      </p>
                      <p className="text-[11px] text-zinc-500">
                        {bill.invoiceDate || 'Missing Date'} {bill.financialYear ? `· FY ${bill.financialYear}` : ''}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-bold text-zinc-900">
                      {formatInr(bill.totalAmount)}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-1">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                            bill.status === 'approved'
                              ? 'bg-emerald-100 text-emerald-900'
                              : 'bg-amber-100 text-amber-900'
                          }`}
                        >
                          {bill.status === 'approved' ? 'Approved' : 'Pending Review'}
                        </span>
                        {bill.duplicateWarning && (
                          <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-900 text-[10px] font-bold">
                            DUP RISK
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onPreviewDocument(bill.documentId, bill.fileName)}
                          className="p-1.5 border border-zinc-200 rounded hover:bg-zinc-100"
                          title="View Original Bill"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDownloadDocument(bill.documentId, bill.fileName)}
                          className="p-1.5 border border-zinc-200 rounded hover:bg-zinc-100"
                          title="Download Original Bill"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setBillError('');
                            setEditingBill({ ...bill });
                          }}
                          className="px-2.5 py-1 bg-[#0A0A0B] text-white rounded text-[11px] font-semibold hover:bg-zinc-800"
                        >
                          {bill.status === 'approved' || isReadOnly ? 'Inspect' : 'Verify / Approve'}
                        </button>
                      </div>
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
