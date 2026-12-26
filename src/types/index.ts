export type FoodCategory =
  | 'Starters'
  | 'Main Course – Lunch & Dinner'
  | 'Indian Breads'
  | 'Evening Snacks – Pizza Corner'
  | 'Burger Corner'
  | 'Fries Corner'
  | 'Pasta Corner'
  | 'Additional Snacks'
  | 'Desserts'
  | 'Cakes';

export type StockMode = 'unlimited' | 'limited';

export type AdminRole =
  | 'super_admin'
  | 'admin'
  | 'manager'
  | 'accounting_staff'
  | 'ca_reviewer';

export type PrepCalculationMethod = 'max' | 'sum' | 'max_plus_buffer';

export type StockHistoryAction =
  | 'manual_add'
  | 'manual_reduce'
  | 'manual_edit'
  | 'mode_change'
  | 'availability_toggle'
  | 'admin_reset'
  | 'order_deduction'
  | 'order_restore';

export interface CakeWeightOption {
  label: string;
  grams: number;
  multiplier: number;
}

export interface FoodPortionOption {
  id: string;
  label: string;
  shortLabel: string;
  pieces: number;
  price: number;
}

export interface FoodMenuItem {
  id: string;
  name: string;
  category: FoodCategory | string;
  categories?: string[];
  quantityLabel: string;
  originalPrice: number;
  portionOptions?: FoodPortionOption[];
  isNewArrival?: boolean;
  pricePending?: boolean;
  prepTimeMinutes?: number;
  isPreOrderOnly?: boolean;
  minAdvanceDays?: number;
  description?: string;
  imageUrl?: string;
  imageDerivativeUrl?: string;
  mediaId?: string;
  available: boolean;
  isVeg?: boolean;
  sortOrder: number;
  stockMode?: StockMode;
  stockQuantity?: number;
  stockUnit?: string;
  lowStockThreshold?: number;
  soldOut?: boolean;
  lastStockUpdatedAt?: unknown;
  lastStockUpdatedBy?: string;
  lastStockOrderId?: string;
  updatedAt?: unknown;
}

export type CakeType = 'bento' | 'sicle' | 'party' | 'truffle';

export interface CakeMenuItem {
  id: string;
  name: string;
  cakeType: CakeType;
  categories?: string[];
  quantityLabel: string;
  originalPrice: number;
  priceUnit?: string;
  weightOptions?: CakeWeightOption[];
  prepTimeMinutes?: number;
  isPreOrderOnly?: boolean;
  minAdvanceDays?: number;
  flavours?: string[];
  notice?: string;
  orderableOnline: boolean;
  eligibleForAutoDiscount: boolean;
  description?: string;
  imageUrl?: string;
  imageDerivativeUrl?: string;
  mediaId?: string;
  available: boolean;
  sortOrder: number;
  stockMode?: StockMode;
  stockQuantity?: number;
  stockUnit?: string;
  lowStockThreshold?: number;
  soldOut?: boolean;
  lastStockUpdatedAt?: unknown;
  lastStockUpdatedBy?: string;
  lastStockOrderId?: string;
  updatedAt?: unknown;
}

export interface StockHistoryRecord {
  historyId: string;
  productId: string;
  productType: 'food' | 'cake';
  productName: string;
  stockMode: StockMode;
  stockUnit: string;
  previousStock: number;
  changeDelta: number;
  newStock: number;
  actionType: StockHistoryAction;
  reason: string;
  orderId?: string;
  actorUid: string;
  createdAt?: unknown;
}

export type MediaType = 'image' | 'video';

export type MediaCategory = 'food' | 'cake' | 'homepage' | 'promotional' | 'other';

export type WebsiteSectionId =
  | 'homepage_hero'
  | 'homepage_cakes_banner'
  | 'cakes_hero'
  | 'promo_banner'
  | 'cat_starters'
  | 'cat_main_course'
  | 'cat_pizza'
  | 'cat_burger'
  | 'cat_fries'
  | 'cat_pasta'
  | 'cat_snacks'
  | 'cat_desserts';

export interface MediaAssetRecord {
  mediaId: string;
  displayLabel: string;
  originalFilename: string;
  mediaType: MediaType;
  mediaCategory: MediaCategory;
  storagePath: string;
  derivativeStoragePath?: string;
  downloadUrl: string;
  derivativeUrl?: string;
  mimeType: string;
  fileFormat: string;
  fileSize: number;
  width?: number;
  height?: number;
  assignedProductId?: string;
  assignedProductName?: string;
  assignedProductType?: 'food' | 'cake';
  websiteSection?: WebsiteSectionId | string;
  active: boolean;
  uploadedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SiteMediaSectionRecord {
  sectionId: WebsiteSectionId | string;
  label: string;
  mediaId: string;
  mediaUrl: string;
  derivativeUrl?: string;
  mediaType: MediaType;
  storagePath: string;
  updatedAt?: unknown;
}

export interface CartItem {
  cartKey: string;
  productId: string;
  productType: 'food' | 'cake';
  name: string;
  quantityLabel: string;
  selectedFlavour?: string;
  selectedWeightLabel?: string;
  selectedWeightGrams?: number;
  scheduledDeliveryDate?: string;
  prepTimeMinutes?: number;
  isPreOrderOnly?: boolean;
  minAdvanceDays?: number;
  originalPrice: number;
  eligibleForAutoDiscount: boolean;
  quantity: number;
  imageUrl?: string;
}

export type CommunityType = 'brigade_eldorado' | 'outside_eldorado';
export type FulfillmentType = 'delivery' | 'collection';
export type DeliveryMode = 'doorstep' | 'main_gate' | 'collection';
export type DeliveryLocationCategory =
  | 'apartment_community'
  | 'gated_community'
  | 'surrounding_area';
export type OrderDeliveryCommunity = CommunityType | 'collection_gate';

export interface DeliveryLocationRecord {
  id: string;
  name: string;
  subtitle?: string;
  category: DeliveryLocationCategory;
  zoneType: CommunityType;
  towers: string[];
  allTowersSupported: boolean;
  enabled: boolean;
  temporarilySuspended: boolean;
  suspendedReason?: string;
  deliveryCharge: number;
  freeDelivery: boolean;
  minOrderAmount: number;
  allowDoorstep: boolean;
  allowMainGate: boolean;
  allowSelfCollection: boolean;
  estimatedDeliveryTime: string;
  deliveryInstructions?: string;
  displayOrder: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DeliverySettingsRecord {
  id: 'config';
  otherNearbyEnabled: boolean;
  otherNearbyLabel: string;
  otherNearbyDeliveryCharge: number;
  otherNearbyFreeDelivery: boolean;
  otherNearbyMinOrderAmount: number;
  otherNearbyAllowDoorstep: boolean;
  otherNearbyAllowMainGate: boolean;
  otherNearbyEstimatedTime: string;
  otherNearbyInstructions: string;
  otherNearbySuspended: boolean;
  otherNearbySuspendedReason?: string;
  selfCollectionEnabled: boolean;
  selfCollectionNotice: string;
  updatedAt?: unknown;
}

export interface CustomerProfile {
  uid: string;
  phone: string;
  name: string;
  email?: string;
  marketingConsent?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PhoneAccountRecord {
  phoneId: string;
  phone: string;
  name: string;
  email?: string;
  marketingConsent?: boolean;
  pinSalt: string;
  pinHash: string;
  lastUid: string;
  loginCount: number;
  orderCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CustomerAddress {
  id: string;
  customerId: string;
  label: string;
  recipientName: string;
  phone: string;
  community: CommunityType;
  deliveryLocationId?: string;
  deliveryLocationName?: string;
  apartmentName: string;
  blockOrTower?: string;
  floorNumber?: string;
  flatNumber?: string;
  landmark?: string;
  completeAddress?: string;
  deliveryInstructions?: string;
  preferredDeliveryMode?: 'doorstep' | 'main_gate';
  isDefault: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CustomerNotification {
  id: string;
  customerId: string;
  orderId: string;
  title: string;
  message: string;
  smsSent: boolean;
  smsStatusDetail: string;
  read: boolean;
  createdAt?: unknown;
}

export type OrderStatus =
  | 'PAYMENT PENDING'
  | 'PAYMENT FAILED'
  | 'PAYMENT VERIFIED'
  | 'PAYMENT VERIFIED – ORDER UPDATE PENDING'
  | 'PENDING ADMIN APPROVAL'
  | 'CONFIRMED'
  | 'PREPARING'
  | 'READY'
  | 'OUT FOR DELIVERY'
  | 'READY FOR COLLECTION'
  | 'DELIVERED'
  | 'COLLECTED'
  | 'REJECTED'
  | 'REFUND PROCESSING'
  | 'REFUNDED'
  | 'Order Placed Successfully'
  | 'Payment Successful / Confirmed'
  | 'Preparing Your Order'
  | 'Order Ready'
  | 'Out for Delivery'
  | 'Ready for Collection'
  | 'Delivered / Collected'
  | 'Cancelled';

export type PaymentStatus =
  | 'pending'
  | 'verified'
  | 'successful'
  | 'failed'
  | 'refund_processing'
  | 'refunded';

export type RefundStatus =
  | 'Refund Requested'
  | 'Under Investigation'
  | 'Refund Approved'
  | 'Refund Processing'
  | 'Refund Completed'
  | 'Refund Rejected';

export type SpiceLevel =
  | 'non_spicy'
  | 'mild_spicy'
  | 'medium_spicy'
  | 'extra_spicy'
  | 'chefs_standard';

export interface OrderRecord {
  orderId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  idempotencyKey?: string;
  fulfillmentType: FulfillmentType;
  deliveryCommunity: OrderDeliveryCommunity;
  deliveryLocationId?: string;
  deliveryLocationName?: string;
  deliveryMode?: DeliveryMode;
  apartmentName?: string;
  blockOrTower?: string;
  floorNumber?: string;
  flatNumber?: string;
  landmark?: string;
  completeAddress?: string;
  deliveryInstructions?: string;
  spiceLevel?: SpiceLevel;
  spiceLevelLabel?: string;
  cookingInstructions?: string;
  estimatedDeliveryTimeText?: string;
  deliveryAddressSummary: string;
  deliveryRuleAcknowledged: boolean;
  displayedSubtotal: number;
  autoDiscountTotal: number;
  couponCode?: string;
  couponDiscount: number;
  festiveOfferId?: string;
  festiveOfferName?: string;
  festiveDiscountPercent?: number;
  festiveDiscountAmount?: number;
  deliveryCharge: number;
  handlingCharge: number;
  additionalChargesTotal?: number;
  appliedCharges?: AppliedOrderCharge[];
  finalAmount: number;
  totalItemCount: number;
  itemsPreview?: string;
  hasPreOrderItems?: boolean;
  preOrderDatesSummary?: string;
  paymentStatus: PaymentStatus;
  paymentId?: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  paymentVerifiedAt?: unknown;
  status: OrderStatus;
  estimatedPrepMinutes: number;
  prepCalculationMethod?: PrepCalculationMethod;
  readySoonerNotice?: string;
  reviewFlagged?: boolean;
  reviewFlagReason?: string;
  suspiciousScore?: number;
  adminAccepted?: boolean;
  adminAcceptedBy?: string;
  adminAcceptedAt?: unknown;
  adminRejected?: boolean;
  adminRejectedBy?: string;
  adminRejectedAt?: unknown;
  rejectionReason?: string;
  refundId?: string;
  refundStatus?: RefundStatus;
  refundAmount?: number;
  refundInitiatedAt?: unknown;
  refundCompletedAt?: unknown;
  inventoryDeducted?: boolean;
  inventoryDeductedAt?: unknown;
  inventoryRestored?: boolean;
  inventoryRestoredAt?: unknown;
  isDeleted?: boolean;
  deletedAt?: unknown;
  deletedBy?: string;
  adminArchived?: boolean;
  adminArchivedAt?: unknown;
  adminArchivedBy?: string;
  restoredAt?: unknown;
  restoredBy?: string;
  firestoreDocId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OrderItemRecord {
  id: string;
  orderId: string;
  customerId: string;
  productId: string;
  productType: 'food' | 'cake';
  name: string;
  quantityLabel?: string;
  selectedFlavour?: string;
  selectedWeightLabel?: string;
  selectedWeightGrams?: number;
  scheduledDeliveryDate?: string;
  prepTimeMinutes?: number;
  quantity: number;
  originalPrice: number;
  displayedPrice: number;
  autoDiscountPerUnit: number;
  lineTotal: number;
}

export interface OrderStatusHistoryRecord {
  id: string;
  orderId: string;
  customerId: string;
  status: string;
  note: string;
  updatedBy: string;
  createdAt?: unknown;
}

export interface PaymentRecord {
  paymentId: string;
  orderId: string;
  customerId: string;
  amount: number;
  currency: 'INR';
  status: PaymentStatus;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  signatureVerified: boolean;
  verifiedByServer?: boolean;
  refundId?: string;
  refundStatus?: RefundStatus;
  refundAmount?: number;
  failureReason?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CouponRecord {
  code: string;
  discountType: 'percentage' | 'fixed';
  discountValue: number;
  minOrderAmount: number;
  validFrom: unknown;
  validUntil: unknown;
  usageLimit: number;
  usedCount: number;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AdminUserRecord {
  uid: string;
  phone?: string;
  name: string;
  role: AdminRole;
  active: boolean;
  teamMemberId?: string;
  proofDigest?: string;
  createdAt?: unknown;
}

export type CheckoutChargeType = 'fixed' | 'percentage';
export type CheckoutChargeAppliesOn = 'all' | 'delivery_only';

export interface CheckoutChargeRecord {
  id: string;
  name: string;
  description?: string;
  amount: number;
  type: CheckoutChargeType;
  appliesOn: CheckoutChargeAppliesOn;
  enabled: boolean;
  displayOrder: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AppliedOrderCharge {
  id: string;
  name: string;
  type: CheckoutChargeType;
  appliesOn: CheckoutChargeAppliesOn;
  rate: number;
  calculatedAmount: number;
  isFree: boolean;
}

export interface AutomaticOfferTier {
  id: string;
  minSubtotal: number;
  discountPercent: number;
  label?: string;
}

export interface AutomaticOfferConfig {
  id: string;
  name: string;
  enabled: boolean;
  startDate: string; // YYYY-MM-DD (IST)
  endDate: string; // YYYY-MM-DD (IST)
  allowCouponStacking: boolean;
  freeChargesEnabled: boolean;
  freeChargesThreshold: number;
  bannerMessage: string;
  unlockedTopMessage: string;
  tiers: AutomaticOfferTier[];
  updatedAt?: unknown;
  updatedBy?: string;
}

export interface RestaurantSettings {
  brandName: string;
  tagline: string;
  whatsappNumber: string;
  contactPhone: string;
  contactEmail: string;
  defaultPrepMinutes: number;
  prepCalculationMethod?: PrepCalculationMethod;
  prepBufferMinutes?: number;
  deliveryCharge: number;
  handlingCharge: number;
  autoDiscountPerItem: number;
  isAcceptingOrders: boolean;
  checkoutChargesConfigured?: boolean;
  feldsparFreeDeliveryEnabled?: boolean;
  checkoutNoticeEnabled?: boolean;
  checkoutNoticeHeading?: string;
  checkoutNoticeBody?: string;
  collectionNotice: string;
  studioPhone?: string;
  studioEmail?: string;
  studioInstagram?: string;
  deletedFoodIds?: string[];
  deletedCakeIds?: string[];
  updatedAt?: unknown;
}

export interface ServerConfigStatus {
  razorpayConfigured: boolean;
  razorpayWebhookConfigured: boolean;
  razorpayMode?: 'live' | 'test' | 'configured' | 'unconfigured';
  isProductionEnv?: boolean;
}

export type SecurityEventCategory =
  | 'auth'
  | 'payment'
  | 'database'
  | 'api'
  | 'upload'
  | 'admin';

export type SecurityEventSeverity = 'info' | 'warning' | 'critical';

export interface SecurityEventRecord {
  id: string;
  timestamp: string;
  category: SecurityEventCategory;
  eventType: string;
  severity: SecurityEventSeverity;
  ip: string;
  browser: string;
  device: string;
  userAgent: string;
  endpoint: string;
  method: string;
  accountIdentifier: string;
  actionTaken: string;
  result: string;
  suspicious: boolean;
  details?: string;
}

export interface AdminLoginAttemptRecord {
  id: string;
  timestamp: string;
  success: boolean;
  ip: string;
  browser: string;
  device: string;
  accountIdentifier: string;
  consecutiveFailuresAtTime: number;
  reason: string;
}

export interface AdminLockoutRecord {
  id: string;
  key: string;
  uid: string;
  ip: string;
  browser: string;
  device: string;
  failedCount: number;
  lockedAt: string;
  expiresAt: string;
  active: boolean;
  unblockedAt?: string;
  unblockedBy?: string;
  cybercrimeWarningIssued: boolean;
}

export interface ActiveAdminSessionRecord {
  sessionId: string;
  uid: string;
  ip: string;
  browser: string;
  device: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  revokedAt?: string;
  revokedBy?: string;
  active: boolean;
}

export interface SecurityNotificationRecord {
  id: string;
  timestamp: string;
  eventType: string;
  severity: SecurityEventSeverity;
  title: string;
  message: string;
  ip: string;
  accountIdentifier: string;
  read: boolean;
}

export interface AdminAuditActionRecord {
  id: string;
  timestamp: string;
  adminUid: string;
  action: string;
  target: string;
  ip: string;
  browser: string;
  device: string;
  details: string;
}

export interface SecurityConfigurationStatus {
  razorpaySecretConfigured: boolean;
  razorpayWebhookConfigured: boolean;
  adminPasswordEnvOverrides: boolean;
  maxConsecutiveFailedLogins: number;
  lockoutDurationMinutes: number;
  sessionTtlHours: number;
  cspEnabled: boolean;
  rateLimiterEnabled: boolean;
  strictSameOriginCors: boolean;
  fileUploadValidationEnabled: boolean;
  persistenceMode: string;
}

export interface SecurityOverviewPayload {
  events: SecurityEventRecord[];
  loginAttempts: AdminLoginAttemptRecord[];
  lockouts: AdminLockoutRecord[];
  activeSessions: ActiveAdminSessionRecord[];
  notifications: SecurityNotificationRecord[];
  auditLogs: AdminAuditActionRecord[];
  suspiciousAlerts: SecurityEventRecord[];
  configStatus: SecurityConfigurationStatus;
}

// ============================================================================
// ZAIKORA KITCHENS — BUSINESS ACCOUNTS, GST, INVENTORY & CA REPORTING TYPES
// ============================================================================

export type AccountingSectionId =
  | 'dashboard'
  | 'purchase_bills'
  | 'purchase_register'
  | 'sales_register'
  | 'expenses'
  | 'inventory'
  | 'suppliers'
  | 'gst_management'
  | 'itc'
  | 'gst_reports'
  | 'profit_loss'
  | 'financial_reports'
  | 'ca_reports'
  | 'ca_clarifications'
  | 'accounting_settings'
  | 'audit_logs';

export type PeriodPreset =
  | 'today'
  | 'yesterday'
  | 'this_week'
  | 'this_month'
  | 'previous_month'
  | 'current_quarter'
  | 'financial_year'
  | 'custom';

export type GstClassification = 'taxable' | 'exempt' | 'nil_rated' | 'non_gst';
export type GstSupplyType = 'intra_state' | 'inter_state' | 'exempt' | 'nil_rated' | 'non_gst';
export type GstRegistrationStatus = 'registered' | 'composition' | 'unregistered';

export interface GstRateConfig {
  id: string;
  label: string;
  rate: number;
  cgstRate: number;
  sgstRate: number;
  igstRate: number;
  classification: GstClassification;
  active: boolean;
}

export interface ExpenseCategoryConfig {
  id: string;
  name: string;
  defaultGstRate: number;
  itcEligibleDefault: boolean;
  active: boolean;
  isSystem: boolean;
}

export interface AccountingSettingsRecord {
  id: string;
  businessName: string;
  tradeName: string;
  proprietorName: string;
  businessType: string;
  businessAddress: string;
  stateName: string;
  stateCode: string;
  gstin: string;
  gstRegistrationStatus: GstRegistrationStatus;
  fssaiNumber: string;
  contactPhone: string;
  contactEmail: string;
  financialYearStartMonth: number;
  invoicePrefix: string;
  creditNotePrefix: string;
  defaultFoodGstRate: number;
  defaultCakeGstRate: number;
  defaultSalesGstClassification: GstClassification;
  pricesIncludeGst: boolean;
  gstRates: GstRateConfig[];
  expenseCategories: ExpenseCategoryConfig[];
  inventoryUnits: string[];
  prepCalculationMethod: PrepCalculationMethod;
  prepBufferMinutes: number;
  updatedAt?: string;
  updatedBy?: string;
}

export interface AccountingTeamMember {
  id: string;
  name: string;
  email: string;
  role: AdminRole;
  active: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierRecord {
  id: string;
  name: string;
  gstin: string;
  address: string;
  stateName: string;
  stateCode: string;
  contactPhone: string;
  contactEmail: string;
  category: string;
  notes?: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export type OcrConfidenceLevel = 'high' | 'medium' | 'low' | 'missing';

export interface OcrFieldConfidence {
  field: string;
  confidence: OcrConfidenceLevel;
  note?: string;
}

export interface PurchaseBillItemLine {
  id: string;
  itemName: string;
  description?: string;
  hsnOrSac?: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  discount: number;
  taxableValue: number;
  gstClassification: GstClassification;
  gstRate: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  lineTotal: number;
  inventoryItemId?: string;
  addToInventory?: boolean;
}

export type PurchaseBillStatus =
  | 'uploaded'
  | 'pending_verification'
  | 'approved'
  | 'rejected'
  | 'deleted';

export type BillPaymentStatus = 'paid' | 'partial' | 'unpaid';

export type ItcEligibilityStatus = 'eligible' | 'ineligible' | 'needs_review';

export interface ItcCheckFlag {
  code: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
}

export interface DuplicateMatchSummary {
  matchedBillId: string;
  matchedInvoiceNumber: string;
  matchedInvoiceDate: string;
  matchedSupplierName: string;
  matchedSupplierGstin: string;
  matchedTotalAmount: number;
  matchReason: string;
}

export interface PurchaseBillRecord {
  billId: string;
  documentId: string;
  fileName: string;
  fileMimeType: string;
  fileSize: number;
  uploadedAt: string;
  uploadedBy: string;
  status: PurchaseBillStatus;
  supplierId?: string;
  supplierName: string;
  supplierGstin: string;
  supplierAddress: string;
  supplierState: string;
  supplierStateCode: string;
  supplierContact: string;
  invoiceNumber: string;
  invoiceDate: string;
  financialYear: string;
  invoiceType: 'tax_invoice' | 'bill_of_supply' | 'credit_note' | 'debit_note' | 'cash_memo' | 'other';
  poReference?: string;
  invoiceDescription: string;
  supplyType: GstSupplyType;
  items: PurchaseBillItemLine[];
  taxableAmount: number;
  discountTotal: number;
  gstRateSummary: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  otherCharges: number;
  totalAmount: number;
  paymentMethod: string;
  paymentStatus: BillPaymentStatus;
  amountPaid: number;
  outstandingAmount: number;
  paymentReference?: string;
  ocrExtracted: boolean;
  ocrProvider?: string;
  ocrWarnings?: string[];
  ocrConfidences?: Record<string, OcrConfidenceLevel>;
  ocrRawNotes?: string;
  duplicateWarning?: DuplicateMatchSummary | null;
  duplicateOverrideReason?: string;
  duplicateOverriddenBy?: string;
  duplicateOverriddenAt?: string;
  itcStatus: ItcEligibilityStatus;
  itcFlags: ItcCheckFlag[];
  itcVerifiedByCa: boolean;
  itcCaNote?: string;
  addItemsToInventory?: boolean;
  inventorySynced?: boolean;
  approvedAt?: string;
  approvedBy?: string;
  rejectedReason?: string;
  deleteReason?: string;
  deletedBy?: string;
  deletedAt?: string;
  updatedAt: string;
  updatedBy: string;
}

export interface PurchaseRegisterEntry {
  registerId: string;
  billId: string;
  documentId: string;
  fileName: string;
  supplierId?: string;
  supplierName: string;
  supplierGstin: string;
  supplierState: string;
  supplierStateCode: string;
  invoiceNumber: string;
  invoiceDate: string;
  financialYear: string;
  monthKey: string;
  supplyType: GstSupplyType;
  itemsSummary: string;
  items: PurchaseBillItemLine[];
  taxableAmount: number;
  discountTotal: number;
  gstRate: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  totalGst: number;
  otherCharges: number;
  totalAmount: number;
  paymentStatus: BillPaymentStatus;
  amountPaid: number;
  outstandingAmount: number;
  verificationStatus: 'verified' | 'needs_review' | 'corrected';
  itcStatus: ItcEligibilityStatus;
  itcEligibleAmount: number;
  itcIneligibleAmount: number;
  itcVerifiedByCa: boolean;
  itcFlags: ItcCheckFlag[];
  approvedBy: string;
  approvedAt: string;
  updatedAt: string;
  updatedBy: string;
}

export type SalesRecordType = 'sale' | 'credit_note' | 'refund_adjustment';

export interface SalesRegisterLineItem {
  productId: string;
  productType: 'food' | 'cake';
  name: string;
  quantity: number;
  unitPrice: number;
  lineGross: number;
  taxableValue: number;
  gstRate: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
}

export interface SalesRegisterEntry {
  salesId: string;
  recordType: SalesRecordType;
  orderId: string;
  referenceSalesId?: string;
  invoiceNumber: string;
  orderDate: string;
  financialYear: string;
  monthKey: string;
  customerId: string;
  customerSummary: string;
  fulfillmentType: FulfillmentType;
  paymentMethod: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  refundId?: string;
  gstClassification: GstClassification;
  supplyType: GstSupplyType;
  gstRate: number;
  taxableValue: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  outputGstTotal: number;
  autoDiscountTotal: number;
  couponDiscount: number;
  deliveryCharge: number;
  handlingCharge: number;
  additionalChargesTotal: number;
  grossAmount: number;
  paymentCollectedAmount: number;
  refundAmount: number;
  orderStatus: string;
  paymentStatus: string;
  items: SalesRegisterLineItem[];
  syncedAt: string;
  updatedAt: string;
  notes?: string;
}

export interface ExpenseRecord {
  expenseId: string;
  date: string;
  monthKey: string;
  financialYear: string;
  categoryId: string;
  categoryName: string;
  vendorName: string;
  vendorGstin?: string;
  description: string;
  paymentMethod: string;
  paymentStatus: BillPaymentStatus;
  paymentReference?: string;
  amountBeforeGst: number;
  gstApplicable: boolean;
  gstClassification: GstClassification;
  gstRate: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  totalAmount: number;
  itcEligible: boolean;
  documentId?: string;
  documentFileName?: string;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
}

export interface RawInventoryItem {
  itemId: string;
  name: string;
  category: string;
  unit: string;
  openingStock: number;
  purchasedQty: number;
  usedQty: number;
  wastageQty: number;
  adjustmentQty: number;
  currentStock: number;
  minStockThreshold: number;
  lastCostPerUnit?: number;
  averageCostPerUnit?: number;
  hasReliableCost: boolean;
  active: boolean;
  updatedAt: string;
  updatedBy: string;
}

export type RawInventoryAction =
  | 'opening_balance'
  | 'purchase_in'
  | 'recipe_consumption'
  | 'manual_usage'
  | 'wastage'
  | 'stock_adjustment';

export interface RawInventoryLedgerEntry {
  ledgerId: string;
  itemId: string;
  itemName: string;
  unit: string;
  action: RawInventoryAction;
  deltaQty: number;
  previousStock: number;
  newStock: number;
  unitCost?: number;
  totalCost?: number;
  referenceType?: 'purchase_bill' | 'order' | 'manual';
  referenceId?: string;
  reason: string;
  actorUid: string;
  createdAt: string;
}

export interface ProductRecipeIngredient {
  inventoryItemId: string;
  inventoryItemName: string;
  unit: string;
  quantityPerOrderUnit: number;
}

export interface ProductRecipe {
  recipeId: string;
  productId: string;
  productType: 'food' | 'cake';
  productName: string;
  ingredients: ProductRecipeIngredient[];
  updatedAt: string;
  updatedBy: string;
}

export interface GstAdjustmentRecord {
  adjustmentId: string;
  date: string;
  financialYear: string;
  monthKey: string;
  type: 'output_gst_adjustment' | 'input_itc_reversal' | 'credit_note' | 'debit_note';
  description: string;
  referenceNumber?: string;
  taxableImpact: number;
  cgstImpact: number;
  sgstImpact: number;
  igstImpact: number;
  createdBy: string;
  createdAt: string;
}

export type CaReportStatus =
  | 'pending_review'
  | 'verified'
  | 'clarifications_requested'
  | 'approved';

export interface CaReportRecord {
  reportId: string;
  reportRefId: string;
  reportType: 'monthly_ca_report' | 'sales_register_pdf' | 'purchase_register_pdf' | 'expense_register_pdf' | 'financial_summary';
  title: string;
  periodStart: string;
  periodEnd: string;
  monthKey: string;
  financialYear: string;
  originalPdfDocId?: string;
  originalPdfFileName?: string;
  reviewedPdfDocId?: string;
  reviewedPdfFileName?: string;
  reviewedUploadedAt?: string;
  reviewedUploadedBy?: string;
  status: CaReportStatus;
  caName?: string;
  caMembershipNo?: string;
  udin?: string;
  caComments?: string;
  reconciliationWarnings: string[];
  summarySnapshot: {
    netSalesRevenue: number;
    outputGst: number;
    purchasesTotal: number;
    eligibleItc: number;
    expensesTotal: number;
    estimatedNetProfit: number;
    isProfitEstimate: boolean;
  };
  generatedBy: string;
  generatedAt: string;
  updatedAt: string;
}

export type CaClarificationStatus =
  | 'open'
  | 'admin_responded'
  | 'under_ca_review'
  | 'resolved'
  | 'closed';

export interface CaClarificationComment {
  id: string;
  authorUid: string;
  authorName: string;
  authorRole: AdminRole;
  message: string;
  attachmentDocId?: string;
  attachmentFileName?: string;
  createdAt: string;
}

export interface CaClarificationRecord {
  clarificationId: string;
  reportRefId?: string;
  linkedEntityType?: 'purchase_bill' | 'sales_order' | 'expense' | 'gst' | 'report' | 'other';
  linkedEntityId?: string;
  dateRaised: string;
  issueCategory: string;
  title: string;
  description: string;
  status: CaClarificationStatus;
  raisedBy: string;
  raisedByRole: AdminRole;
  supportingDocId?: string;
  supportingFileName?: string;
  comments: CaClarificationComment[];
  createdAt: string;
  updatedAt: string;
}

export interface AccountingDocumentRecord {
  docId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  sha256: string;
  category: 'purchase_bill' | 'expense_receipt' | 'ca_report_original' | 'ca_report_reviewed' | 'clarification_attachment';
  chunkCount: number;
  uploadedBy: string;
  uploadedByRole: AdminRole;
  locked: boolean;
  createdAt: string;
}

export interface AccountingAuditLogRecord {
  logId: string;
  timestamp: string;
  actorUid: string;
  actorName: string;
  actorRole: AdminRole | string;
  module: AccountingSectionId | 'auth' | 'sales_sync';
  action: string;
  entityType: string;
  entityId: string;
  reason?: string;
  beforeValue?: unknown;
  afterValue?: unknown;
  metadata?: Record<string, unknown>;
}

export interface DashboardMetricsSummary {
  periodStart: string;
  periodEnd: string;
  financialYear: string;
  todaySalesRevenue: number;
  todayPurchases: number;
  todayExpenses: number;
  monthSalesRevenue: number;
  monthPurchases: number;
  monthExpenses: number;
  fySalesRevenue: number;
  fyPurchases: number;
  fyExpenses: number;
  periodGrossSalesCollected: number;
  periodRefunds: number;
  periodNetRevenueExGst: number;
  periodOutputGst: number;
  periodPurchasesTaxable: number;
  periodPurchasesTotal: number;
  periodInputGst: number;
  periodEligibleItc: number;
  periodIneligibleItc: number;
  periodEstimatedGstLiability: number;
  periodExpensesTotal: number;
  periodExpenseItc: number;
  periodCogsCost: number;
  hasReliableCogs: boolean;
  isProfitEstimate: boolean;
  estimatedGrossProfit: number;
  estimatedNetProfit: number;
  pendingPurchaseBillsCount: number;
  pendingInvoiceVerificationCount: number;
  missingPurchaseInvoicesCount: number;
  pendingCaClarificationsCount: number;
  lowStockProductsCount: number;
  lowStockInventoryCount: number;
  inventoryValue: number | null;
  inventoryValuationCoverageNote: string;
}

// ============================================================================
// ZAIKORA KITCHENS — MULTI-BRAND ADVERTISING PLATFORM & ARCHIVE TYPES
// ============================================================================

export type AdBusinessCategory =
  | 'Restaurant'
  | 'Hotel & Hospitality'
  | 'Hospital & Healthcare'
  | 'Clinic & Diagnostics'
  | 'Clothing & Fashion'
  | 'Jewellery'
  | 'Shopping Centre & Mall'
  | 'Supermarket & Grocery'
  | 'Real Estate & Builders'
  | 'Educational Institution'
  | 'Coaching & Training'
  | 'Electronics & Appliances'
  | 'Automobile & Showroom'
  | 'Travel & Tourism'
  | 'Salon & Beauty'
  | 'Furniture & Home Decor'
  | 'Fitness & Wellness'
  | 'Professional Services'
  | 'Local Business'
  | 'Other';

export type AdPriority = 'standard' | 'premium' | 'exclusive';

export type AdStatus =
  | 'draft'
  | 'pending_approval'
  | 'active'
  | 'paused'
  | 'expired'
  | 'rejected'
  | 'deleted';

export type AdPaymentStatus =
  | 'pending'
  | 'paid'
  | 'partially_paid'
  | 'refunded'
  | 'cancelled';

export type AdPrimaryLinkType = 'website' | 'whatsapp' | 'instagram' | 'none';

export interface AdPaymentRecord {
  paymentRecordId: string;
  amount: number;
  paidDate: string;
  method: string;
  transactionRef?: string;
  notes?: string;
  recordedBy: string;
  recordedAt: string;
}

export interface AdvertisementRecord {
  advertisementId: string;
  businessName: string;
  advertisementTitle: string;
  description?: string;
  category: AdBusinessCategory | string;
  contactPerson?: string;
  contactNumber?: string;
  websiteUrl?: string;
  whatsappUrl?: string;
  instagramUrl?: string;
  primaryLinkType?: AdPrimaryLinkType;
  imageStoragePath: string;
  imageDownloadUrl: string;
  imageDerivativeStoragePath?: string;
  imageDerivativeUrl?: string;
  imageMimeType?: string;
  imageFileSize?: number;
  imageWidth?: number;
  imageHeight?: number;
  packageId?: string;
  packageName: string;
  packageDurationDays?: number;
  price: number;
  amountPaid: number;
  outstandingAmount: number;
  requiresPayment: boolean;
  startDate: string; // YYYY-MM-DD (IST)
  expiryDate: string; // YYYY-MM-DD (IST)
  priority: AdPriority;
  status: AdStatus;
  approvalStatus: 'approved' | 'pending' | 'rejected';
  paymentStatus: AdPaymentStatus;
  paymentHistory?: AdPaymentRecord[];
  internalNotes?: string;
  impressionsCount: number;
  clicksCount: number;
  brokenImageErrors?: number;
  lastBrokenImageAt?: string;
  createdBy: string;
  updatedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PublicAdvertisementRecord {
  advertisementId: string;
  businessName: string;
  advertisementTitle: string;
  description?: string;
  category: string;
  websiteUrl?: string;
  whatsappUrl?: string;
  instagramUrl?: string;
  primaryLinkType?: AdPrimaryLinkType;
  imageStoragePath: string;
  imageDownloadUrl: string;
  imageDerivativeStoragePath?: string;
  imageDerivativeUrl?: string;
  priority: AdPriority;
  status: 'active';
  startDate: string;
  expiryDate: string;
  requiresPayment: boolean;
  paymentStatus: AdPaymentStatus;
  updatedAt?: unknown;
}

export interface AdPackageRecord {
  packageId: string;
  name: string;
  durationDays: number;
  price: number;
  defaultPriority: AdPriority;
  description?: string;
  active: boolean;
  sortOrder: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AdSettingsRecord {
  id: 'config';
  sectionVisible: boolean;
  rotationPaused: boolean;
  displayDurationSeconds: number;
  standardWeight: number;
  premiumWeight: number;
  exclusiveWeight: number;
  exclusiveSlotMode: 'weighted' | 'spotlight_first';
  maxImageUploadMb: number;
  updatedBy?: string;
  updatedAt?: unknown;
}

export interface AdAnalyticsSummary {
  advertisementId: string;
  impressionsCount: number;
  clicksCount: number;
  brokenImageCount: number;
  lastImpressionAt?: string;
  lastClickAt?: string;
  lastBrokenImageAt?: string;
  lastBrokenImageUrl?: string;
}

export interface CustomerHistoryArchiveRecord {
  orderId: string;
  customerId: string;
  customerPhone: string;
  customerName: string;
  finalAmount: number;
  paymentStatus: PaymentStatus;
  orderStatus: string;
  totalItemCount: number;
  itemsPreview?: string;
  orderCreatedAt?: string;
  archivedAt?: unknown;
  archivedBy: string;
}
