import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Minus,
  Plus,
  Search,
  Send,
  ShoppingBag,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { DishImage } from '../components/DishImage';
import { paisaToNprString } from '../domain/money';
import { createIdempotencyKey } from '../domain/orders';
import {
  addOrIncrementQrCartItem,
  calculateQrCartLineTotalPaisa,
  calculateQrCartSummary,
  filterPublicMenuItems,
  getMenuItemQtyInCart,
  toggleQrCartItemModifier,
  updateQrCartItemQty,
  type QrCartLine,
} from '../domain/qrMenu';
import { formatKathmanduTime } from '../domain/time';
import { submitCustomerQrOrder } from '../services/restaurantService';
import type { MenuCategory, MenuItem } from '../domain/types';

interface QrTokenInfo {
  restaurantName: string;
  restaurantLogoUrl?: string;
  tableId: string;
  tableLabel: string;
  qrOrderingEnabled: boolean;
}

interface SubmittedQrReceipt {
  id: string;
  count: number;
  totalPaisa: number;
  submittedAtMs: number;
  specialInstructions?: string;
  items: Array<{
    name: string;
    qty: number;
    lineTotalPaisa: number;
    modifierSummary?: string;
    notes?: string;
  }>;
}

type QrViewMode = 'MENU' | 'ORDER';

export const QrMenuPage: React.FC = () => {
  const navigate = useNavigate();
  const params = useParams<{ restaurantId: string; qrToken: string }>();
  const [searchParams] = useSearchParams();
  const restaurantId =
    params.restaurantId || searchParams.get('r') || searchParams.get('restaurantId') || undefined;
  const qrToken =
    params.qrToken || searchParams.get('t') || searchParams.get('qrToken') || undefined;
  const isStaffPreview = searchParams.get('preview') === '1';

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tokenInfo, setTokenInfo] = useState<QrTokenInfo | null>(null);
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);

  const [viewMode, setViewMode] = useState<QrViewMode>('MENU');
  const [selectedCat, setSelectedCat] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [availableOnly, setAvailableOnly] = useState(true);

  const [cart, setCart] = useState<QrCartLine[]>([]);
  const [specialInstructions, setSpecialInstructions] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submittedReceipts, setSubmittedReceipts] = useState<SubmittedQrReceipt[]>([]);
  const [activeConfirmation, setActiveConfirmation] = useState<SubmittedQrReceipt | null>(null);

  useEffect(() => {
    if (!activeConfirmation) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveConfirmation(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeConfirmation]);

  useEffect(() => {
    if (!restaurantId || !qrToken) {
      setError('Invalid QR menu link.');
      setLoading(false);
      return;
    }

    let cancelled = false;
    async function loadPublicMenu() {
      setLoading(true);
      setError(null);
      try {
        const tokenSnap = await getDoc(doc(db, 'restaurants', restaurantId!, 'qrTokens', qrToken!));
        if (!tokenSnap.exists()) {
          throw new Error('This table QR code is invalid or has been rotated.');
        }
        const info = tokenSnap.data() as QrTokenInfo;

        const [catSnap, itemSnap] = await Promise.all([
          getDocs(query(collection(db, 'restaurants', restaurantId!, 'menuCategories'), where('isPublic', '==', true))),
          getDocs(query(collection(db, 'restaurants', restaurantId!, 'menuItems'), where('isPublic', '==', true))),
        ]);

        if (cancelled) return;
        const loadedCats = catSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<MenuCategory, 'id'>) }))
          .filter((c) => c.active)
          .sort((a, b) => a.sortOrder - b.sortOrder);
        const loadedItems = itemSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MenuItem, 'id'>) }));

        setTokenInfo(info);
        setCategories(loadedCats);
        setMenuItems(loadedItems);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not load table menu.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadPublicMenu();
    return () => {
      cancelled = true;
    };
  }, [restaurantId, qrToken]);

  const filteredItems = useMemo(
    () =>
      filterPublicMenuItems(menuItems, {
        categoryId: selectedCat,
        searchQuery,
        availableOnly,
      }),
    [menuItems, selectedCat, searchQuery, availableOnly],
  );

  const { itemCount: cartItemCount, totalPaisa: cartTotalPaisa } = useMemo(
    () => calculateQrCartSummary(cart),
    [cart],
  );

  const handleAddToOrder = (item: MenuItem) => {
    if (!item.available || !tokenInfo?.qrOrderingEnabled) return;
    setError(null);
    setCart((prev) => addOrIncrementQrCartItem(prev, item));
  };

  const handleDecrementMenuItem = (menuItemId: string) => {
    setCart((prev) => {
      const target = [...prev].reverse().find((line) => line.menuItem.id === menuItemId);
      if (!target) return prev;
      return updateQrCartItemQty(prev, target.key, -1);
    });
  };

  const handleUpdateLineNotes = (key: string, notes: string) => {
    setCart((prev) => prev.map((line) => (line.key === key ? { ...line, notes } : line)));
  };

  const handleSubmitQrOrder = async () => {
    if (!restaurantId || !qrToken || !tokenInfo || cart.length === 0) return;
    setSubmitting(true);
    setError(null);
    const idempotencyKey = createIdempotencyKey('qr');
    const trimmedInstructions = specialInstructions.trim();
    const summarySnapshot = cart.map((line) => ({
      name: line.menuItem.name,
      qty: line.qty,
      lineTotalPaisa: calculateQrCartLineTotalPaisa(line),
      modifierSummary:
        line.modifiers.length > 0 ? line.modifiers.map((m) => m.name).join(', ') : undefined,
      notes: line.notes.trim() || undefined,
    }));
    const countSnapshot = cartItemCount;
    const totalSnapshot = cartTotalPaisa;

    try {
      await submitCustomerQrOrder({
        restaurantId,
        qrToken,
        tableId: tokenInfo.tableId,
        tableLabel: tokenInfo.tableLabel,
        specialInstructions: trimmedInstructions,
        idempotencyKey,
        itemsSummary: cart.map((line) => ({
          menuItemId: line.menuItem.id,
          name: line.menuItem.name,
          qty: line.qty,
          notes: line.notes || undefined,
          modifierSummary: line.modifiers.length > 0 ? line.modifiers.map((m) => m.name).join(', ') : undefined,
        })),
      });
      const receipt: SubmittedQrReceipt = {
        id: idempotencyKey,
        count: countSnapshot,
        totalPaisa: totalSnapshot,
        submittedAtMs: Date.now(),
        specialInstructions: trimmedInstructions || undefined,
        items: summarySnapshot,
      };
      setSubmittedReceipts((prev) => [receipt, ...prev]);
      setActiveConfirmation(receipt);
      setCart([]);
      setSpecialInstructions('');
      setViewMode('MENU');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send order to kitchen.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8F9FA] flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <div className="w-8 h-8 border-2 border-[#0F6E56] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm text-slate-600">Loading table menu…</p>
        </div>
      </div>
    );
  }

  if (error && !tokenInfo) {
    return (
      <div className="min-h-screen bg-[#F8F9FA] flex items-center justify-center p-6">
        <div className="max-w-sm w-full bg-white border border-slate-200 rounded-2xl p-6 text-center space-y-3">
          <UtensilsCrossed className="w-8 h-8 text-slate-400 mx-auto" />
          <h1 className="text-lg font-bold text-slate-900">QR Menu Unavailable</h1>
          <p className="text-sm text-slate-600">{error}</p>
        </div>
      </div>
    );
  }

  const orderSection = (
    <section
      id="qr-order-panel"
      aria-label="Your table order"
      className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4 scroll-mt-20"
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <ShoppingBag className="w-4 h-4 text-[#0F6E56]" />
          <h2>Your Table Order ({cartItemCount})</h2>
        </div>
        {cartItemCount > 0 && (
          <button
            type="button"
            onClick={() => setCart([])}
            className="text-xs font-semibold text-slate-500 hover:text-red-700 min-h-[32px] px-2"
          >
            Clear
          </button>
        )}
      </div>

      {cart.length === 0 ? (
        <div className="py-6 text-center space-y-3">
          <p className="text-xs text-slate-500">
            Tap <strong>Add to Order</strong> on any available dish to build your table request.
          </p>
          <button
            type="button"
            onClick={() => setViewMode('MENU')}
            className="lg:hidden min-h-[44px] px-4 rounded-xl border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50"
          >
            View Menu
          </button>
        </div>
      ) : (
        <>
          <ul className="divide-y divide-slate-100">
            {cart.map((line) => (
              <li key={line.key} className="py-3 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900">{line.menuItem.name}</div>
                    <div className="text-xs text-slate-500 font-mono tabular-nums">
                      {paisaToNprString(line.menuItem.pricePaisa)} each · Line{' '}
                      <span className="font-bold text-slate-800">
                        {paisaToNprString(calculateQrCartLineTotalPaisa(line))}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setCart((prev) => updateQrCartItemQty(prev, line.key, -1))}
                      aria-label={`Decrease ${line.menuItem.name}`}
                      className="min-w-[40px] min-h-[40px] rounded-xl border border-slate-200 flex items-center justify-center hover:bg-slate-50"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="font-mono font-bold text-sm w-6 text-center tabular-nums">
                      {line.qty}
                    </span>
                    <button
                      type="button"
                      onClick={() => setCart((prev) => updateQrCartItemQty(prev, line.key, 1))}
                      aria-label={`Increase ${line.menuItem.name}`}
                      className="min-w-[40px] min-h-[40px] rounded-xl border border-slate-200 flex items-center justify-center hover:bg-slate-50"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {line.menuItem.modifiers.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {line.menuItem.modifiers.map((mod) => {
                      const checked = line.modifiers.some((m) => m.id === mod.id);
                      return (
                        <button
                          key={mod.id}
                          type="button"
                          onClick={() => setCart((prev) => toggleQrCartItemModifier(prev, line.key, mod))}
                          className={`min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                            checked
                              ? 'bg-emerald-50 border-[#0F6E56] text-[#0F6E56]'
                              : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {mod.name} (+{paisaToNprString(mod.pricePaisa)})
                        </button>
                      );
                    })}
                  </div>
                )}

                <input
                  type="text"
                  aria-label={`Notes for ${line.menuItem.name}`}
                  value={line.notes}
                  onChange={(e) => handleUpdateLineNotes(line.key, e.target.value)}
                  placeholder="Optional dish note (e.g. no coriander)"
                  className="w-full min-h-[38px] rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-800 placeholder:text-slate-400"
                />
              </li>
            ))}
          </ul>

          <div>
            <label htmlFor="qr-notes" className="block text-xs font-medium text-slate-700 mb-1">
              Table Kitchen Notes / Spice / Allergies
            </label>
            <input
              id="qr-notes"
              type="text"
              value={specialInstructions}
              onChange={(e) => setSpecialInstructions(e.target.value)}
              placeholder="e.g. Less spicy, extra pickle"
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
            />
          </div>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-sm">
            <span className="text-slate-600 font-medium">Estimated Subtotal</span>
            <span className="font-mono font-bold text-base text-slate-900 tabular-nums">
              {paisaToNprString(cartTotalPaisa)}
            </span>
          </div>

          <button
            type="button"
            disabled={submitting || !tokenInfo?.qrOrderingEnabled}
            onClick={() => void handleSubmitQrOrder()}
            className="w-full min-h-[48px] rounded-xl bg-[#0F6E56] text-white text-sm font-semibold hover:bg-[#0c5945] disabled:opacity-50 inline-flex items-center justify-center gap-2"
          >
            <Send className="w-4 h-4" />
            {submitting
              ? 'Sending to Kitchen…'
              : `Submit Order to Kitchen · ${paisaToNprString(cartTotalPaisa)}`}
          </button>
          <p className="text-[11px] text-slate-500 text-center">
            Sent straight to {tokenInfo?.tableLabel}&apos;s kitchen queue. Payment is settled at checkout.
          </p>
        </>
      )}
    </section>
  );

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-[#111827] pb-24">
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 py-2.5">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {isStaffPreview && (
              <button
                type="button"
                onClick={() => navigate('/')}
                className="min-h-[40px] px-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1 shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Staff
              </button>
            )}
            {tokenInfo?.restaurantLogoUrl && (
              <img
                src={tokenInfo.restaurantLogoUrl}
                alt={`${tokenInfo.restaurantName} logo`}
                className="w-9 h-9 rounded-xl object-contain bg-white border border-slate-200 p-0.5 shrink-0"
              />
            )}
            <div className="min-w-0">
              <h1 className="text-base font-bold text-slate-900 truncate">{tokenInfo?.restaurantName}</h1>
              <p className="text-xs text-[#0F6E56] font-semibold truncate">
                {tokenInfo?.tableLabel} · QR Self-Order
              </p>
            </div>
          </div>

          <div
            className="lg:hidden inline-flex rounded-xl border border-slate-200 bg-slate-100 p-0.5 shrink-0"
            role="tablist"
            aria-label="Customer order views"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'MENU'}
              onClick={() => setViewMode('MENU')}
              className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                viewMode === 'MENU' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              View Menu
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'ORDER'}
              onClick={() => setViewMode('ORDER')}
              className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                viewMode === 'ORDER' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Order ({cartItemCount})
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-4 sm:py-6 space-y-5">
        {!tokenInfo?.qrOrderingEnabled && (
          <div role="status" className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
            Self-ordering is paused right now. You can browse the menu and place your order with our staff.
          </div>
        )}

        {error && (
          <div role="alert" className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
            {error}
          </div>
        )}

        {submittedReceipts.length > 0 && (
          <section aria-label="Submitted order confirmations" className="space-y-2.5">
            {submittedReceipts.slice(0, 2).map((receipt) => (
              <div
                key={receipt.id}
                className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-start justify-between gap-3"
              >
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="w-5 h-5 text-[#0F6E56] shrink-0 mt-0.5" />
                  <div>
                    <h2 className="text-sm font-bold text-emerald-950">Order Sent to Kitchen</h2>
                    <p className="text-xs text-emerald-900 mt-0.5">
                      {receipt.items.map((i) => `${i.qty}× ${i.name}`).join(', ')}
                    </p>
                    <p className="text-[11px] text-emerald-800 mt-1 font-mono tabular-nums">
                      {receipt.count} item(s) · {paisaToNprString(receipt.totalPaisa)} est. · Sent{' '}
                      {formatKathmanduTime(receipt.submittedAtMs)} · Payment settled at end of meal
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </section>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* View Menu Pane */}
          <div className={`lg:col-span-8 space-y-4 ${viewMode === 'ORDER' ? 'hidden lg:block' : ''}`}>
            <div className="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    aria-label="Search menu"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search momos, thali, chowmein, tea…"
                    className="w-full min-h-[44px] pl-9 pr-8 rounded-xl border border-slate-300 text-sm bg-white"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      aria-label="Clear menu search"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  aria-pressed={availableOnly}
                  onClick={() => setAvailableOnly((v) => !v)}
                  className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    availableOnly
                      ? 'bg-emerald-50 border-[#0F6E56] text-[#0F6E56]'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {availableOnly ? 'Showing Available Only' : 'Show All Dishes'}
                </button>
              </div>

              {/* Category Filter */}
              <div className="flex gap-2 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  onClick={() => setSelectedCat('ALL')}
                  className={`min-h-[40px] px-4 rounded-xl text-xs font-semibold whitespace-nowrap border shrink-0 ${
                    selectedCat === 'ALL'
                      ? 'bg-[#0F6E56] text-white border-[#0F6E56]'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  All Dishes
                </button>
                {categories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCat(cat.id)}
                    className={`min-h-[40px] px-4 rounded-xl text-xs font-semibold whitespace-nowrap border shrink-0 ${
                      selectedCat === cat.id
                        ? 'bg-[#0F6E56] text-white border-[#0F6E56]'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {cat.name}
                  </button>
                ))}
              </div>
            </div>

            {filteredItems.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-2">
                <p className="text-sm font-semibold text-slate-800">No matching menu dishes found.</p>
                <p className="text-xs text-slate-500">
                  Try clearing your search or showing all categories.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {filteredItems.map((item) => {
                  const qtyInCart = getMenuItemQtyInCart(cart, item.id);
                  return (
                    <article
                      key={item.id}
                      className={`bg-white border rounded-2xl overflow-hidden flex flex-col ${
                        item.available ? 'border-slate-200' : 'border-slate-200 opacity-75'
                      }`}
                    >
                      <DishImage src={item.imageUrl} alt={item.name} className="w-full h-40 object-cover" />
                      <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                        <div className="space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <h2 className="text-sm font-bold text-slate-900">{item.name}</h2>
                            <span className="font-mono text-sm font-bold text-[#0F6E56] tabular-nums shrink-0">
                              {paisaToNprString(item.pricePaisa)}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 line-clamp-2">{item.description}</p>
                          <div className="flex items-center gap-2 text-[11px] text-slate-500 font-mono tabular-nums">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              {item.prepMinutes} min
                            </span>
                            {item.modifiers.length > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{item.modifiers.length} add-on(s)</span>
                              </>
                            )}
                          </div>
                        </div>

                        {!item.available ? (
                          <button
                            type="button"
                            disabled
                            className="w-full min-h-[44px] rounded-xl bg-slate-200 text-slate-500 text-xs font-semibold"
                          >
                            Currently Sold Out
                          </button>
                        ) : qtyInCart > 0 ? (
                          <div className="flex items-center justify-between gap-2">
                            <div className="inline-flex items-center gap-1.5 border border-slate-200 rounded-xl p-1">
                              <button
                                type="button"
                                onClick={() => handleDecrementMenuItem(item.id)}
                                aria-label={`Remove one ${item.name}`}
                                className="min-w-[36px] min-h-[36px] rounded-lg hover:bg-slate-100 flex items-center justify-center"
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <span className="font-mono font-bold text-sm w-6 text-center tabular-nums">
                                {qtyInCart}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleAddToOrder(item)}
                                disabled={!tokenInfo?.qrOrderingEnabled}
                                aria-label={`Add one more ${item.name}`}
                                className="min-w-[36px] min-h-[36px] rounded-lg hover:bg-slate-100 flex items-center justify-center"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => setViewMode('ORDER')}
                              className="lg:hidden min-h-[44px] px-3.5 rounded-xl bg-emerald-50 border border-[#0F6E56] text-xs font-semibold text-[#0F6E56]"
                            >
                              View Order
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={!tokenInfo?.qrOrderingEnabled}
                            onClick={() => handleAddToOrder(item)}
                            className="w-full min-h-[44px] rounded-xl bg-[#0F6E56] text-white text-xs font-semibold hover:bg-[#0c5945] disabled:bg-slate-200 disabled:text-slate-500 inline-flex items-center justify-center gap-1.5"
                          >
                            <Plus className="w-4 h-4" />
                            Add to Order
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>

          {/* Add to Order / Checkout Pane */}
          <div className={`lg:col-span-4 lg:sticky lg:top-20 ${viewMode === 'MENU' ? 'hidden lg:block' : ''}`}>
            {orderSection}
          </div>
        </div>
      </main>

      {/* Persistent Bottom Order Summary Bar */}
      <footer
        aria-label="Current order summary bar"
        data-testid="qr-persistent-bottom-bar"
        className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 px-4 py-2.5"
      >
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-[#0F6E56] flex items-center justify-center shrink-0">
              <ShoppingBag className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 truncate">
                <span className="font-mono tabular-nums">{cartItemCount}</span>{' '}
                {cartItemCount === 1 ? 'item' : 'items'} in order
                <span className="text-slate-400 mx-1.5" aria-hidden="true">·</span>
                <span className="font-mono font-bold text-[#0F6E56] tabular-nums">
                  {paisaToNprString(cartTotalPaisa)}
                </span>
              </div>
              <div className="text-[11px] text-slate-500 truncate">
                {tokenInfo?.tableLabel}
                {cartItemCount > 0 ? ' · Verify items before submitting' : ' · Tap Add to Order above'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {viewMode === 'ORDER' && (
              <button
                type="button"
                onClick={() => setViewMode('MENU')}
                className="lg:hidden min-h-[44px] px-3 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                View Menu
              </button>
            )}
            {cartItemCount > 0 ? (
              viewMode === 'ORDER' ? (
                <button
                  type="button"
                  disabled={submitting || !tokenInfo?.qrOrderingEnabled}
                  onClick={() => void handleSubmitQrOrder()}
                  className="min-h-[44px] px-4 rounded-xl bg-[#0F6E56] text-white text-xs sm:text-sm font-semibold hover:bg-[#0c5945] disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{submitting ? 'Sending…' : `Submit (${paisaToNprString(cartTotalPaisa)})`}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setViewMode('ORDER');
                    window.setTimeout(() => {
                      document
                        .getElementById('qr-order-panel')
                        ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    }, 50);
                  }}
                  className="min-h-[44px] px-4 rounded-xl bg-[#0F6E56] text-white text-xs sm:text-sm font-semibold hover:bg-[#0c5945] inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <span>Verify Order</span>
                  <span className="font-mono font-bold tabular-nums">
                    {paisaToNprString(cartTotalPaisa)}
                  </span>
                </button>
              )
            ) : (
              <span className="text-xs font-medium text-slate-400 px-2 whitespace-nowrap">
                Empty Cart
              </span>
            )}
          </div>
        </div>
      </footer>

      {/* Order Confirmation Modal Dialog */}
      {activeConfirmation && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="qr-confirm-title"
          data-testid="qr-order-confirmation-modal"
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveConfirmation(null);
          }}
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-xl p-5 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 text-[#0F6E56] flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <h2 id="qr-confirm-title" className="text-lg font-bold text-slate-900">
                    Kitchen notified
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                    {tokenInfo?.tableLabel} · {activeConfirmation.count}{' '}
                    {activeConfirmation.count === 1 ? 'item' : 'items'} ·{' '}
                    {formatKathmanduTime(activeConfirmation.submittedAtMs)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveConfirmation(null)}
                aria-label="Close confirmation dialog"
                className="min-h-[44px] min-w-[44px] -mr-2 -mt-2 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-600">
              Your order request has been sent to the kitchen queue. Our cook will accept and begin preparing your dishes shortly.
            </p>

            <div className="border-t border-b border-slate-100 py-2 max-h-60 overflow-y-auto divide-y divide-slate-100">
              {activeConfirmation.items.map((item, idx) => (
                <div key={`${item.name}_${idx}`} className="py-2 flex items-start justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900">
                      <span className="font-mono text-[#0F6E56] mr-1.5">{item.qty}×</span>
                      {item.name}
                    </div>
                    {item.modifierSummary && (
                      <div className="text-xs text-slate-500 mt-0.5">Add: {item.modifierSummary}</div>
                    )}
                    {item.notes && (
                      <div className="text-xs text-amber-800 mt-0.5">Note: {item.notes}</div>
                    )}
                  </div>
                  <span className="font-mono font-semibold text-slate-800 tabular-nums shrink-0">
                    {paisaToNprString(item.lineTotalPaisa)}
                  </span>
                </div>
              ))}
            </div>

            {activeConfirmation.specialInstructions && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-950">
                <span className="font-semibold">Kitchen Note:</span> {activeConfirmation.specialInstructions}
              </div>
            )}

            <div className="flex items-center justify-between text-sm pt-1">
              <span className="text-slate-600 font-medium">Estimated Total</span>
              <span className="font-mono font-bold text-base text-slate-900 tabular-nums">
                {paisaToNprString(activeConfirmation.totalPaisa)}
              </span>
            </div>

            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={() => setActiveConfirmation(null)}
                className="w-full min-h-[48px] rounded-xl bg-[#0F6E56] text-white text-sm font-semibold hover:bg-[#0c5945]"
              >
                Back to Menu
              </button>
              <p className="text-[11px] text-slate-500 text-center">
                Payment is settled on your table bill at the end of your meal.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
