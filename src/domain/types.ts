export type UserRole = 'OWNER' | 'KITCHEN_STAFF';

export type TableStatus = 'AVAILABLE' | 'OCCUPIED' | 'BILL_REQUESTED' | 'CLOSED';
export type SessionStatus = 'ACTIVE' | 'BILL_REQUESTED' | 'CLOSED';

export type OrderStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'READY'
  | 'SERVED'
  | 'COMPLETED'
  | 'CANCELLED';

export type OrderItemStatus =
  | 'SUBMITTED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'READY'
  | 'SERVED'
  | 'CANCELLED';

export type OrderSource = 'STAFF' | 'QR';

export type PaymentMethod =
  | 'CASH'
  | 'BANK_QR'
  | 'FONEPAY'
  | 'ESEWA'
  | 'KHALTI'
  | 'OTHER';

export type PaymentRecordType = 'PAYMENT' | 'REFUND';

export type MeasurementUnit = 'g' | 'kg' | 'ml' | 'l' | 'pcs';
export type BaseUnit = 'g' | 'ml' | 'pcs';

export type InventoryTxType =
  | 'OPENING'
  | 'PURCHASE'
  | 'RESERVE'
  | 'CONSUME'
  | 'RELEASE'
  | 'WASTAGE'
  | 'ADJUSTMENT';

export type ReservationStatus = 'RESERVED' | 'CONSUMED' | 'RELEASED';

export interface RestaurantConfig {
  id: string;
  name: string;
  logoUrl?: string;
  address?: string;
  phone?: string;
  ownerUid: string;
  ownerEmail: string;
  timezone: string;
  currency: string;
  vatRateBps: number; // 1300 = 13.00%
  serviceChargeBps: number; // 1000 = 10.00%
  pricesIncludeVat: boolean;
  roundCashToRupee: boolean;
  allowNegativeStockOverride: boolean;
  qrOrderingEnabled: boolean;
  tableCount: number;
  orderSeq: number;
}

export interface StaffMember {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  active: boolean;
}

export interface StaffInvite {
  id: string;
  email: string;
  role: UserRole;
  invitedByUid: string;
  status: 'PENDING' | 'ACCEPTED' | 'REVOKED';
}

export interface RestaurantTable {
  id: string;
  tableNumber: number;
  label: string;
  capacity: number;
  status: TableStatus;
  activeSessionId: string;
  qrToken: string;
}

export interface TableSession {
  id: string;
  tableId: string;
  tableLabel: string;
  status: SessionStatus;
  customerCount: number;
  customerName?: string;
  customerPhone?: string;
  customerPan?: string;
  customerAddress?: string;
  roundCount: number;
  subtotalPaisa: number;
  discountPaisa: number;
  discountReason?: string;
  serviceChargePaisa: number;
  vatPaisa: number;
  grandTotalPaisa: number;
  paidPaisa: number;
  refundedPaisa: number;
  outstandingPaisa: number;
  openedByUid: string;
  closedByUid?: string;
  closeOverrideReason?: string;
  nepaliDate: string;
  openedAtMs?: number;
  closedAtMs?: number;
}

export interface MenuCategory {
  id: string;
  name: string;
  sortOrder: number;
  active: boolean;
  isPublic: boolean;
}

export interface MenuModifier {
  id: string;
  name: string;
  pricePaisa: number;
}

export interface MenuItem {
  id: string;
  categoryId: string;
  name: string;
  description: string;
  imageUrl?: string;
  pricePaisa: number;
  available: boolean;
  isPublic: boolean;
  prepNotes?: string;
  prepMinutes: number;
  modifiers: MenuModifier[];
}

export interface Order {
  id: string;
  sessionId: string;
  tableId: string;
  tableLabel: string;
  roundNumber: number;
  orderNumber: string;
  source: OrderSource;
  status: OrderStatus;
  idempotencyKey: string;
  specialInstructions?: string;
  cancelReason?: string;
  subtotalPaisa: number;
  itemCount: number;
  createdByUid: string;
  acceptedByUid?: string;
  nepaliDate: string;
  createdAtMs: number;
  updatedAtMs: number;
  readyAtMs?: number;
}

export interface OrderItem {
  id: string;
  orderId: string;
  sessionId: string;
  menuItemId: string;
  name: string;
  qty: number;
  unitPricePaisa: number;
  modifierTotalPaisa: number;
  lineTotalPaisa: number;
  status: OrderItemStatus;
  notes?: string;
  modifierSummary?: string;
  inventoryConsumed: boolean;
  createdAtMs: number;
}

export interface QrOrderItemSummary {
  menuItemId: string;
  name: string;
  qty: number;
  notes?: string;
  modifierSummary?: string;
}

export interface QrOrderRequest {
  id: string;
  qrToken: string;
  tableId: string;
  tableLabel: string;
  idempotencyKey: string;
  specialInstructions?: string;
  itemsSummary: QrOrderItemSummary[];
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED';
  linkedOrderId?: string;
  createdAtMs: number;
}

export interface Ingredient {
  id: string;
  name: string;
  displayUnit: MeasurementUnit;
  baseUnit: BaseUnit;
  currentBaseQty: number;
  reservedBaseQty: number;
  minThresholdBaseQty: number;
  avgCostPerBaseUnitPaisa: number;
}

export interface RecipeLine {
  id: string;
  ingredientId: string;
  ingredientName: string;
  baseUnit: BaseUnit;
  baseQtyPerServing: number;
}

export interface Recipe {
  menuItemId: string;
  menuItemName: string;
  lines: RecipeLine[];
}

export interface Supplier {
  id: string;
  name: string;
  phone?: string;
  notes?: string;
}

export interface PurchaseRecord {
  id: string;
  supplierId?: string;
  supplierName: string;
  ingredientId: string;
  ingredientName: string;
  enteredQty: number;
  enteredUnit: MeasurementUnit;
  baseQty: number;
  totalCostPaisa: number;
  invoiceRef?: string;
  nepaliDate: string;
  recordedByUid: string;
  createdAtMs: number;
}

export interface StockReservation {
  id: string;
  orderId: string;
  orderItemId: string;
  ingredientId: string;
  baseQty: number;
  status: ReservationStatus;
}

export interface InventoryTransaction {
  id: string;
  ingredientId: string;
  ingredientName: string;
  type: InventoryTxType;
  deltaBaseQty: number;
  referenceId: string;
  reason: string;
  nepaliDate: string;
  actorUid: string;
  createdAtMs: number;
}

export interface PaymentRecord {
  id: string;
  sessionId: string;
  tableLabel: string;
  type: PaymentRecordType;
  method: PaymentMethod;
  amountPaisa: number;
  reference?: string;
  notes?: string;
  nepaliDate: string;
  recordedByUid: string;
  createdAtMs: number;
}

export interface ExpenseRecord {
  id: string;
  category: string;
  description: string;
  amountPaisa: number;
  nepaliDate: string;
  recordedByUid: string;
  createdAtMs: number;
}

export interface AuditLogEntry {
  id: string;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
  createdAtMs: number;
}
