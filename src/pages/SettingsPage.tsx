import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Copy,
  Download,
  ExternalLink,
  ImagePlus,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Shield,
  Store,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { useRestaurant } from '../context/RestaurantContext';
import { nprToPaisa, paisaToDecimalInput, paisaToNprString } from '../domain/money';
import { formatKathmanduDateTime } from '../domain/time';
import { processLogoFileToDataUrl } from '../utils/logo';
import {
  buildTableQrUrl,
  downloadTableQrPng,
  generateTableQrAsset,
  isPrivateAiStudioDevOrigin,
  resolvePublicQrOrigin,
  type GeneratedTableQr,
} from '../utils/qr';
import {
  inviteStaffMember,
  regenerateTableQrToken,
  revokeInvite,
  saveMenuCategory,
  saveMenuItem,
  toggleMenuItemAvailability,
  updateMemberRoleOrStatus,
  updateRestaurantLogo,
  updateRestaurantSettings,
} from '../services/restaurantService';
import type { MenuItem, MenuModifier, UserRole } from '../domain/types';

type SettingsTab = 'GENERAL' | 'MENU' | 'QR' | 'STAFF' | 'AUDIT';

export const SettingsPage: React.FC = () => {
  const {
    activeRestaurantId,
    config,
    user,
    role,
    tables,
    categories,
    menuItems,
    members,
    invites,
    auditLogs,
  } = useRestaurant();

  const navigate = useNavigate();
  const [tab, setTab] = useState<SettingsTab>('GENERAL');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'ok'; msg: string } | null>(null);

  // General & Tax Settings state
  const [restName, setRestName] = useState(config?.name || '');
  const [restAddress, setRestAddress] = useState(config?.address || '');
  const [restPhone, setRestPhone] = useState(config?.phone || '');
  const [vatPct, setVatPct] = useState(String((config?.vatRateBps ?? 1300) / 100));
  const [scPct, setScPct] = useState(String((config?.serviceChargeBps ?? 1000) / 100));
  const [pricesIncludeVat, setPricesIncludeVat] = useState(config?.pricesIncludeVat ?? false);
  const [roundCashToRupee, setRoundCashToRupee] = useState(config?.roundCashToRupee ?? false);
  const [allowNegStock, setAllowNegStock] = useState(config?.allowNegativeStockOverride ?? false);
  const [qrEnabled, setQrEnabled] = useState(config?.qrOrderingEnabled ?? true);
  const [tableCount, setTableCount] = useState(String(config?.tableCount ?? 5));
  const [logoBusy, setLogoBusy] = useState(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!config) return;
    setRestName(config.name);
    setRestAddress(config.address || '');
    setRestPhone(config.phone || '');
    setVatPct(String(config.vatRateBps / 100));
    setScPct(String(config.serviceChargeBps / 100));
    setPricesIncludeVat(config.pricesIncludeVat);
    setRoundCashToRupee(config.roundCashToRupee);
    setAllowNegStock(config.allowNegativeStockOverride);
    setQrEnabled(config.qrOrderingEnabled);
    setTableCount(String(config.tableCount));
  }, [config]);

  // Menu Editor state
  const [editingItemId, setEditingItemId] = useState<string | undefined>(undefined);
  const [itemCatId, setItemCatId] = useState(categories[0]?.id || 'cat_momos');
  const [itemName, setItemName] = useState('');
  const [itemDesc, setItemDesc] = useState('');
  const [itemPriceNpr, setItemPriceNpr] = useState('220');
  const [itemPrepMin, setItemPrepMin] = useState('12');
  const [itemPrepNotes, setItemPrepNotes] = useState('');
  const [itemImageUrl, setItemImageUrl] = useState('');
  const [itemModifiers, setItemModifiers] = useState<MenuModifier[]>([]);
  const [newModName, setNewModName] = useState('');
  const [newModPriceNpr, setNewModPriceNpr] = useState('30');
  const [newCatName, setNewCatName] = useState('');

  // QR Assets (Non-guessable per-table URLs & PNG data URLs)
  const [qrAssets, setQrAssets] = useState<Record<string, GeneratedTableQr>>({});
  const [copiedTableId, setCopiedTableId] = useState<string | null>(null);
  const [customQrOrigin, setCustomQrOrigin] = useState<string>(() => {
    try {
      return localStorage.getItem('bhatti_qr_public_origin') || '';
    } catch {
      return '';
    }
  });

  const currentBrowserOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const isDevPreviewHost = isPrivateAiStudioDevOrigin(currentBrowserOrigin);
  let resolvedQrOrigin = currentBrowserOrigin;
  let qrOriginError: string | null = null;
  try {
    resolvedQrOrigin = resolvePublicQrOrigin(currentBrowserOrigin, customQrOrigin);
  } catch (err) {
    qrOriginError = err instanceof Error ? err.message : 'Invalid QR Base URL.';
    resolvedQrOrigin = resolvePublicQrOrigin(currentBrowserOrigin);
  }

  useEffect(() => {
    try {
      if (customQrOrigin.trim()) {
        localStorage.setItem('bhatti_qr_public_origin', customQrOrigin.trim());
      } else {
        localStorage.removeItem('bhatti_qr_public_origin');
      }
    } catch {
      // Ignore storage errors
    }
  }, [customQrOrigin]);

  useEffect(() => {
    if (!activeRestaurantId || tables.length === 0 || !resolvedQrOrigin) return;
    let cancelled = false;

    Promise.all(
      tables.map((t) =>
        generateTableQrAsset({
          origin: resolvedQrOrigin,
          restaurantId: activeRestaurantId,
          tableId: t.id,
          tableLabel: t.label,
          qrToken: t.qrToken,
          width: 240,
        }),
      ),
    )
      .then((assets) => {
        if (!cancelled) {
          setQrAssets(Object.fromEntries(assets.map((a) => [a.tableId, a])));
        }
      })
      .catch(() => {
        // Ignore transient QR canvas errors
      });

    return () => {
      cancelled = true;
    };
  }, [activeRestaurantId, tables, resolvedQrOrigin]);

  // Staff Invite state
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<UserRole>('KITCHEN_STAFF');

  const actor = {
    uid: user?.uid || '',
    email: user?.email || '',
    role: role || 'OWNER',
  };

  const handleSaveGeneral = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRestaurantId || !config) return;
    setBusy(true);
    setFeedback(null);
    try {
      await updateRestaurantSettings({
        restaurantId: activeRestaurantId,
        config,
        updates: {
          name: restName,
          address: restAddress,
          phone: restPhone,
          vatRateBps: Math.round(parseFloat(vatPct || '0') * 100),
          serviceChargeBps: Math.round(parseFloat(scPct || '0') * 100),
          pricesIncludeVat,
          roundCashToRupee,
          allowNegativeStockOverride: allowNegStock,
          qrOrderingEnabled: qrEnabled,
          tableCount: parseInt(tableCount || '5', 10),
        },
        actor,
      });
      setFeedback({ type: 'ok', msg: 'Restaurant configuration updated.' });
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Failed to save settings.' });
    } finally {
      setBusy(false);
    }
  };

  const handleUploadLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeRestaurantId || !config) return;
    setLogoBusy(true);
    setFeedback(null);
    try {
      const dataUrl = await processLogoFileToDataUrl(file);
      await updateRestaurantLogo({
        restaurantId: activeRestaurantId,
        config,
        logoUrl: dataUrl,
        actor,
      });
      setFeedback({ type: 'ok', msg: 'Restaurant logo uploaded and synced across workspace & QR menus.' });
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Failed to upload logo.' });
    } finally {
      setLogoBusy(false);
    }
  };

  const handleDeleteLogo = async () => {
    if (!activeRestaurantId || !config || !config.logoUrl) return;
    setLogoBusy(true);
    setFeedback(null);
    try {
      await updateRestaurantLogo({
        restaurantId: activeRestaurantId,
        config,
        logoUrl: null,
        actor,
      });
      setFeedback({ type: 'ok', msg: 'Restaurant logo deleted.' });
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Failed to delete logo.' });
    } finally {
      setLogoBusy(false);
    }
  };

  const loadItemForEdit = (item: MenuItem) => {
    setEditingItemId(item.id);
    setItemCatId(item.categoryId);
    setItemName(item.name);
    setItemDesc(item.description);
    setItemPriceNpr(paisaToDecimalInput(item.pricePaisa));
    setItemPrepMin(String(item.prepMinutes));
    setItemPrepNotes(item.prepNotes || '');
    setItemImageUrl(item.imageUrl || '');
    setItemModifiers(item.modifiers || []);
  };

  const resetMenuForm = () => {
    setEditingItemId(undefined);
    setItemName('');
    setItemDesc('');
    setItemPriceNpr('220');
    setItemPrepMin('12');
    setItemPrepNotes('');
    setItemImageUrl('');
    setItemModifiers([]);
  };

  const handleSaveMenuItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRestaurantId) return;
    setBusy(true);
    setFeedback(null);
    try {
      const pricePaisa = nprToPaisa(itemPriceNpr);
      await saveMenuItem({
        restaurantId: activeRestaurantId,
        itemId: editingItemId,
        categoryId: itemCatId,
        name: itemName,
        description: itemDesc,
        pricePaisa,
        prepMinutes: parseInt(itemPrepMin || '10', 10),
        prepNotes: itemPrepNotes,
        imageUrl: itemImageUrl,
        modifiers: itemModifiers,
        available: true,
      });
      setFeedback({ type: 'ok', msg: editingItemId ? `Updated ${itemName}.` : `Added ${itemName} to menu.` });
      resetMenuForm();
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Failed to save dish.' });
    } finally {
      setBusy(false);
    }
  };

  const handleAddCategory = async () => {
    if (!activeRestaurantId || !newCatName.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      const newId = await saveMenuCategory({
        restaurantId: activeRestaurantId,
        name: newCatName,
        sortOrder: categories.length + 1,
      });
      setItemCatId(newId);
      setNewCatName('');
      setFeedback({ type: 'ok', msg: 'Menu category added.' });
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Failed to add category.' });
    } finally {
      setBusy(false);
    }
  };

  const handleInviteStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRestaurantId) return;
    setBusy(true);
    setFeedback(null);
    try {
      await inviteStaffMember({
        restaurantId: activeRestaurantId,
        email: inviteEmail,
        role: inviteRole,
        actor,
      });
      setInviteEmail('');
      setFeedback({
        type: 'ok',
        msg: 'Staff invite created. Ask your team member to sign in with Google using that exact email.',
      });
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Failed to create invite.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCopyQr = async (tableId: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedTableId(tableId);
      setTimeout(() => setCopiedTableId(null), 2000);
    } catch {
      setFeedback({ type: 'ok', msg: `QR URL: ${url}` });
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Settings, Menu &amp; Staff</h1>
        <p className="text-sm text-slate-500">
          Configure Nepal VAT, service charge, table count, digital menu items, table QR codes, and role permissions.
        </p>
      </div>

      {/* Sub-navigation */}
      <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Settings sections">
        {(
          [
            { id: 'GENERAL', label: 'Restaurant & Tax' },
            { id: 'MENU', label: `Menu (${menuItems.length})` },
            { id: 'QR', label: 'Table QR Codes' },
            { id: 'STAFF', label: `Staff (${members.length})` },
            { id: 'AUDIT', label: 'Audit Logs' },
          ] as { id: SettingsTab; label: string }[]
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`min-h-[44px] px-4 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors ${
              tab === t.id
                ? 'bg-[#0F6E56] text-white border-[#0F6E56]'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {feedback && (
        <div
          role="status"
          className={`p-3 rounded-xl border text-xs font-medium ${
            feedback.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          {feedback.msg}
        </div>
      )}

      {/* Tab 1: General & Tax */}
      {tab === 'GENERAL' && (
        <div className="space-y-5 max-w-3xl">
          {/* Restaurant Logo Upload & Delete */}
          <section
            aria-label="Restaurant logo"
            className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          >
            <div className="flex items-center gap-4 min-w-0">
              {config?.logoUrl ? (
                <img
                  src={config.logoUrl}
                  alt={`${config.name} logo`}
                  className="w-16 h-16 rounded-2xl object-contain bg-white border border-slate-200 p-1 shrink-0"
                />
              ) : (
                <div className="w-16 h-16 rounded-2xl bg-slate-100 border border-dashed border-slate-300 flex items-center justify-center text-slate-400 shrink-0">
                  <Store className="w-7 h-7" />
                </div>
              )}
              <div className="min-w-0">
                <h2 className="text-base font-bold text-slate-900">Restaurant Logo</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Shown in the workspace header, printed customer bills, and QR self-ordering menus. PNG, JPG, WebP, or SVG.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <input
                ref={logoInputRef}
                id="cfg-logo-upload"
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                aria-label="Upload restaurant logo"
                onChange={(e) => void handleUploadLogo(e)}
                className="sr-only"
              />
              <button
                type="button"
                disabled={logoBusy || !config}
                onClick={() => logoInputRef.current?.click()}
                className="min-h-[44px] px-4 rounded-xl bg-[#0F6E56] text-white text-xs font-semibold hover:bg-[#0c5945] disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                <ImagePlus className="w-4 h-4" />
                <span>{logoBusy ? 'Saving…' : config?.logoUrl ? 'Replace Logo' : 'Upload Logo'}</span>
              </button>
              {config?.logoUrl && (
                <button
                  type="button"
                  disabled={logoBusy}
                  onClick={() => void handleDeleteLogo()}
                  className="min-h-[44px] px-4 rounded-xl border border-red-200 text-red-700 text-xs font-semibold hover:bg-red-50 disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Delete Logo</span>
                </button>
              )}
            </div>
          </section>

          <form onSubmit={handleSaveGeneral} className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="cfg-name" className="block text-xs font-medium text-slate-700 mb-1">
                Restaurant Name
              </label>
              <input
                id="cfg-name"
                type="text"
                required
                value={restName}
                onChange={(e) => setRestName(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="cfg-phone" className="block text-xs font-medium text-slate-700 mb-1">
                Phone
              </label>
              <input
                id="cfg-phone"
                type="text"
                value={restPhone}
                onChange={(e) => setRestPhone(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="cfg-address" className="block text-xs font-medium text-slate-700 mb-1">
                Address
              </label>
              <input
                id="cfg-address"
                type="text"
                value={restAddress}
                onChange={(e) => setRestAddress(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="cfg-vat" className="block text-xs font-medium text-slate-700 mb-1">
                Nepal VAT Rate (%)
              </label>
              <input
                id="cfg-vat"
                type="number"
                step="0.5"
                min="0"
                max="30"
                value={vatPct}
                onChange={(e) => setVatPct(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
              />
            </div>
            <div>
              <label htmlFor="cfg-sc" className="block text-xs font-medium text-slate-700 mb-1">
                Service Charge (%)
              </label>
              <input
                id="cfg-sc"
                type="number"
                step="0.5"
                min="0"
                max="30"
                value={scPct}
                onChange={(e) => setScPct(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
              />
            </div>
            <div>
              <label htmlFor="cfg-tables" className="block text-xs font-medium text-slate-700 mb-1">
                Dining Table Count
              </label>
              <input
                id="cfg-tables"
                type="number"
                min="1"
                max="50"
                value={tableCount}
                onChange={(e) => setTableCount(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
              />
            </div>
          </div>

          <div className="space-y-2.5 pt-2 border-t border-slate-200">
            <label className="flex items-center gap-3 text-sm text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={pricesIncludeVat}
                onChange={(e) => setPricesIncludeVat(e.target.checked)}
                className="w-4 h-4 accent-[#0F6E56]"
              />
              <span>Menu prices already include VAT (VAT-inclusive pricing)</span>
            </label>
            <label className="flex items-center gap-3 text-sm text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={roundCashToRupee}
                onChange={(e) => setRoundCashToRupee(e.target.checked)}
                className="w-4 h-4 accent-[#0F6E56]"
              />
              <span>Round final consolidated bill to nearest whole NPR</span>
            </label>
            <label className="flex items-center gap-3 text-sm text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={allowNegStock}
                onChange={(e) => setAllowNegStock(e.target.checked)}
                className="w-4 h-4 accent-[#0F6E56]"
              />
              <span>Allow kitchen override when software stock is insufficient</span>
            </label>
            <label className="flex items-center gap-3 text-sm text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={qrEnabled}
                onChange={(e) => setQrEnabled(e.target.checked)}
                className="w-4 h-4 accent-[#0F6E56]"
              />
              <span>Enable Customer QR Self-Ordering on tables</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="min-h-[48px] px-6 rounded-xl bg-[#0F6E56] text-white text-sm font-semibold hover:bg-[#0c5945] disabled:opacity-50"
          >
            {busy ? 'Saving…' : 'Save Settings'}
          </button>
        </form>
        </div>
      )}

      {/* Tab 2: Menu Editor */}
      {tab === 'MENU' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 space-y-4">
            <form onSubmit={handleSaveMenuItem} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3.5">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">
                  {editingItemId ? 'Edit Menu Dish' : 'Add Menu Dish'}
                </h2>
                {editingItemId && (
                  <button
                    type="button"
                    onClick={resetMenuForm}
                    className="text-xs font-medium text-slate-600 underline"
                  >
                    Cancel edit
                  </button>
                )}
              </div>

              <div>
                <label htmlFor="menu-cat" className="block text-xs font-medium text-slate-700 mb-1">
                  Category
                </label>
                <select
                  id="menu-cat"
                  value={itemCatId}
                  onChange={(e) => setItemCatId(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="menu-name" className="block text-xs font-medium text-slate-700 mb-1">
                  Dish Name
                </label>
                <input
                  id="menu-name"
                  type="text"
                  required
                  value={itemName}
                  onChange={(e) => setItemName(e.target.value)}
                  placeholder="e.g. Buff Choila Plate"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>

              <div>
                <label htmlFor="menu-desc" className="block text-xs font-medium text-slate-700 mb-1">
                  Description
                </label>
                <textarea
                  id="menu-desc"
                  rows={2}
                  value={itemDesc}
                  onChange={(e) => setItemDesc(e.target.value)}
                  placeholder="Spiced grilled buff tossed with garlic, ginger, and mustard oil."
                  className="w-full rounded-xl border border-slate-300 p-3 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="menu-price" className="block text-xs font-medium text-slate-700 mb-1">
                    Price (NPR)
                  </label>
                  <input
                    id="menu-price"
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={itemPriceNpr}
                    onChange={(e) => setItemPriceNpr(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="menu-prep" className="block text-xs font-medium text-slate-700 mb-1">
                    Prep Time (mins)
                  </label>
                  <input
                    id="menu-prep"
                    type="number"
                    min="1"
                    max="180"
                    value={itemPrepMin}
                    onChange={(e) => setItemPrepMin(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="menu-notes" className="block text-xs font-medium text-slate-700 mb-1">
                  Kitchen Prep Notes (Optional)
                </label>
                <input
                  id="menu-notes"
                  type="text"
                  value={itemPrepNotes}
                  onChange={(e) => setItemPrepNotes(e.target.value)}
                  placeholder="Serve with beaten rice & green chili"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>

              <div>
                <label htmlFor="menu-img" className="block text-xs font-medium text-slate-700 mb-1">
                  Image Path / URL (Optional)
                </label>
                <input
                  id="menu-img"
                  type="text"
                  value={itemImageUrl}
                  onChange={(e) => setItemImageUrl(e.target.value)}
                  placeholder="/src/assets/images/..."
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>

              {/* Modifiers */}
              <div className="pt-2 border-t border-slate-100 space-y-2">
                <div className="text-xs font-semibold text-slate-700">Add-ons / Modifiers</div>
                {itemModifiers.map((mod) => (
                  <div key={mod.id} className="flex items-center justify-between text-xs bg-slate-50 px-3 py-1.5 rounded-lg">
                    <span>
                      {mod.name} (+{paisaToNprString(mod.pricePaisa)})
                    </span>
                    <button
                      type="button"
                      onClick={() => setItemModifiers((prev) => prev.filter((m) => m.id !== mod.id))}
                      className="text-red-700 hover:underline"
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Add-on name"
                    value={newModName}
                    onChange={(e) => setNewModName(e.target.value)}
                    className="flex-1 min-h-[40px] rounded-xl border border-slate-300 px-2.5 text-xs"
                  />
                  <input
                    type="number"
                    placeholder="NPR"
                    value={newModPriceNpr}
                    onChange={(e) => setNewModPriceNpr(e.target.value)}
                    className="w-20 min-h-[40px] rounded-xl border border-slate-300 px-2.5 text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newModName.trim()) return;
                      try {
                        const p = nprToPaisa(newModPriceNpr || '0');
                        setItemModifiers((prev) => [
                          ...prev,
                          { id: `mod_${Date.now()}`, name: newModName.trim(), pricePaisa: p },
                        ]);
                        setNewModName('');
                      } catch {
                        // ignore invalid number
                      }
                    }}
                    className="min-h-[40px] px-3 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Add
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full min-h-[44px] rounded-xl bg-[#0F6E56] text-white text-sm font-semibold hover:bg-[#0c5945]"
              >
                {editingItemId ? 'Update Menu Item' : 'Create Menu Item'}
              </button>
            </form>

            {/* Quick Add Category */}
            <div className="bg-white border border-slate-200 rounded-2xl p-4 flex gap-2">
              <input
                type="text"
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                placeholder="New menu category name"
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              />
              <button
                type="button"
                onClick={() => void handleAddCategory()}
                disabled={busy || !newCatName.trim()}
                className="min-h-[44px] px-4 rounded-xl border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50 inline-flex items-center gap-1"
              >
                <Plus className="w-4 h-4" />
                Category
              </button>
            </div>
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <h2 className="text-base font-bold text-slate-900">Digital Menu Items</h2>
            <p className="text-xs text-slate-500">
              Price changes apply to future orders only; historical orders preserve exact price snapshots.
            </p>
            <ul className="divide-y divide-slate-100">
              {menuItems.map((item) => (
                <li key={item.id} className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      {item.name}
                      {!item.available && <span className="ml-2 text-xs text-red-700 font-semibold">(86&apos;d)</span>}
                    </div>
                    <div className="text-xs text-slate-500 font-mono tabular-nums">
                      {paisaToNprString(item.pricePaisa)} · {item.prepMinutes}m prep
                      {item.modifiers.length > 0 ? ` · ${item.modifiers.length} add-on(s)` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        activeRestaurantId &&
                        void toggleMenuItemAvailability(activeRestaurantId, item.id, !item.available)
                      }
                      className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold border ${
                        item.available
                          ? 'border-slate-200 text-slate-700 hover:bg-slate-50'
                          : 'border-[#0F6E56] text-[#0F6E56] bg-emerald-50'
                      }`}
                    >
                      {item.available ? 'Mark 86' : 'Restore'}
                    </button>
                    <button
                      type="button"
                      onClick={() => loadItemForEdit(item)}
                      className="min-h-[36px] px-3 rounded-lg text-xs font-semibold border border-slate-200 text-slate-700 hover:bg-slate-50"
                    >
                      Edit
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* Tab 3: Table QR Codes */}
      {tab === 'QR' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="text-sm text-slate-700">
              <span className="font-semibold text-slate-900">
                Customer QR Self-Ordering is {config?.qrOrderingEnabled ? 'ENABLED' : 'PAUSED'}.
              </span>{' '}
              Each table has a unique, cryptographically random URL routing customer orders directly into the kitchen queue.
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={busy || !activeRestaurantId || !config}
                onClick={async () => {
                  if (!activeRestaurantId || !config) return;
                  setBusy(true);
                  setFeedback(null);
                  try {
                    for (const table of tables) {
                      await regenerateTableQrToken({
                        restaurantId: activeRestaurantId,
                        restaurantName: config.name,
                        restaurantLogoUrl: config.logoUrl,
                        tableId: table.id,
                        tableLabel: table.label,
                        oldQrToken: table.qrToken,
                        qrOrderingEnabled: config.qrOrderingEnabled,
                        actor,
                      });
                    }
                    setFeedback({ type: 'ok', msg: `Generated fresh non-guessable QR links for all ${tables.length} tables.` });
                  } catch (err) {
                    setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Failed to rotate QR tokens.' });
                  } finally {
                    setBusy(false);
                  }
                }}
                className="min-h-[44px] inline-flex items-center gap-2 px-4 rounded-xl border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw className="w-4 h-4" />
                Rotate All Links
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-[44px] inline-flex items-center gap-2 px-4 rounded-xl bg-[#0F6E56] text-white text-xs font-semibold hover:bg-[#0c5945]"
              >
                <Printer className="w-4 h-4" />
                Print Table QR Cards
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 print:hidden">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2.5">
              <div className="flex-1 min-w-0">
                <label htmlFor="qr-base-url" className="block text-xs font-semibold text-slate-700 mb-1">
                  Public QR Base URL (Domain encoded into scannable table QR codes)
                </label>
                <input
                  id="qr-base-url"
                  type="url"
                  value={customQrOrigin}
                  onChange={(e) => setCustomQrOrigin(e.target.value)}
                  placeholder={resolvedQrOrigin}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs font-mono"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {customQrOrigin && (
                  <button
                    type="button"
                    onClick={() => setCustomQrOrigin('')}
                    className="min-h-[42px] px-3 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Reset URL
                  </button>
                )}
              </div>
            </div>
            {qrOriginError && (
              <p className="text-xs text-red-700 font-medium">{qrOriginError}</p>
            )}
            {isDevPreviewHost && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-1">
                <div>
                  <strong>Why external phones get 403 / 404 right now:</strong> Google AI Studio&apos;s <span className="font-mono">ais-dev-...</span> preview only loads inside this authenticated workspace (opening it externally or on phones gives <strong>403</strong>), and <span className="font-mono">ais-pre-...</span> gives <strong>404</strong> until published.
                </div>
                <div>
                  Click <strong>Preview</strong> on any table below to test customer QR ordering inside this session. For real diners to scan with their phone camera, <strong>Deploy</strong> the app to a public URL and paste that public URL above.
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {tables.map((table) => {
              const asset = qrAssets[table.id];
              const url =
                asset?.url ||
                (activeRestaurantId && resolvedQrOrigin
                  ? buildTableQrUrl(resolvedQrOrigin, activeRestaurantId, table.qrToken)
                  : '');
              return (
                <div key={table.id} className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col items-center text-center space-y-3">
                  {config?.logoUrl && (
                    <img
                      src={config.logoUrl}
                      alt={`${config.name} logo`}
                      className="w-10 h-10 rounded-xl object-contain bg-white border border-slate-200 p-0.5"
                    />
                  )}
                  <div className="text-base font-bold text-slate-900">{table.label}</div>
                  <div className="text-xs text-slate-500">{config?.name || 'Bhatti & Hearth'} · Scan to Order</div>
                  {asset?.dataUrl ? (
                    <img
                      src={asset.dataUrl}
                      alt={`QR Code for ${table.label}`}
                      className="w-44 h-44 rounded-xl border border-slate-200 p-2 bg-white"
                    />
                  ) : (
                    <div className="w-44 h-44 rounded-xl border border-slate-200 flex items-center justify-center text-slate-400">
                      <QrCode className="w-8 h-8" />
                    </div>
                  )}
                  <div className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] font-mono text-slate-600 truncate" title={url}>
                    {url}
                  </div>
                  <div className="w-full flex flex-wrap gap-2 pt-1 print:hidden">
                    <button
                      type="button"
                      onClick={() => void handleCopyQr(table.id, url)}
                      className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      {copiedTableId === table.id ? 'Copied!' : 'Copy Link'}
                    </button>
                    {asset?.dataUrl && (
                      <button
                        type="button"
                        onClick={() => downloadTableQrPng(table.label, asset.dataUrl)}
                        aria-label={`Download PNG for ${table.label}`}
                        title="Download PNG"
                        className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        activeRestaurantId &&
                        navigate(
                          `/?r=${encodeURIComponent(activeRestaurantId)}&t=${encodeURIComponent(table.qrToken)}&preview=1`,
                        )
                      }
                      className="min-h-[40px] px-3 inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 text-xs font-semibold text-[#0F6E56] hover:bg-emerald-50"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Preview
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        if (!activeRestaurantId || !config) return;
                        setBusy(true);
                        setFeedback(null);
                        try {
                          await regenerateTableQrToken({
                            restaurantId: activeRestaurantId,
                            restaurantName: config.name,
                            restaurantLogoUrl: config.logoUrl,
                            tableId: table.id,
                            tableLabel: table.label,
                            oldQrToken: table.qrToken,
                            qrOrderingEnabled: config.qrOrderingEnabled,
                            actor,
                          });
                          setFeedback({ type: 'ok', msg: `Rotated non-guessable QR token for ${table.label}.` });
                        } catch (err) {
                          setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Failed to rotate QR token.' });
                        } finally {
                          setBusy(false);
                        }
                      }}
                      aria-label={`Rotate QR token for ${table.label}`}
                      title="Generate new non-guessable QR token"
                      className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Tab 4: Staff & Roles */}
      {tab === 'STAFF' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form onSubmit={handleInviteStaff} className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 space-y-3.5">
            <div className="flex items-center gap-2 text-base font-bold text-slate-900">
              <UserPlus className="w-4 h-4 text-[#0F6E56]" />
              <h2>Invite Kitchen Staff or Co-Owner</h2>
            </div>
            <p className="text-xs text-slate-500">
              Enter your cook&apos;s Google email. When they sign in with Google on their phone, they automatically land on the live Kitchen Station.
            </p>
            <div>
              <label htmlFor="inv-email" className="block text-xs font-medium text-slate-700 mb-1">
                Google Email Address
              </label>
              <input
                id="inv-email"
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="cook@gmail.com"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="inv-role" className="block text-xs font-medium text-slate-700 mb-1">
                Assigned Role
              </label>
              <select
                id="inv-role"
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as UserRole)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
              >
                <option value="KITCHEN_STAFF">Kitchen Staff (Cook — Orders, 86, Wastage only)</option>
                <option value="OWNER">Owner (Full Access)</option>
              </select>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[44px] rounded-xl bg-[#0F6E56] text-white text-sm font-semibold hover:bg-[#0c5945]"
            >
              Send Staff Invite
            </button>
          </form>

          <div className="lg:col-span-7 space-y-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <h2 className="text-base font-bold text-slate-900">Active &amp; Past Members</h2>
              <ul className="divide-y divide-slate-100">
                {members.map((m) => (
                  <li key={m.uid} className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-slate-900">
                        {m.displayName} {!m.active && <span className="text-xs text-red-700">(Inactive)</span>}
                      </div>
                      <div className="text-xs text-slate-500">
                        {m.email} · {m.role}
                      </div>
                    </div>
                    {m.uid !== user?.uid && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            activeRestaurantId &&
                            void updateMemberRoleOrStatus({
                              restaurantId: activeRestaurantId,
                              memberUid: m.uid,
                              role: m.role === 'OWNER' ? 'KITCHEN_STAFF' : 'OWNER',
                              active: m.active,
                              actor,
                            })
                          }
                          className="min-h-[36px] px-3 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Switch to {m.role === 'OWNER' ? 'Kitchen' : 'Owner'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            activeRestaurantId &&
                            void updateMemberRoleOrStatus({
                              restaurantId: activeRestaurantId,
                              memberUid: m.uid,
                              role: m.role,
                              active: !m.active,
                              actor,
                            })
                          }
                          className="min-h-[36px] px-3 rounded-lg border border-slate-200 text-xs font-medium text-red-700 hover:bg-red-50"
                        >
                          {m.active ? 'Deactivate' : 'Activate'}
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <h2 className="text-base font-bold text-slate-900">Pending &amp; Past Invites</h2>
              {invites.length === 0 ? (
                <p className="text-xs text-slate-500">No invites issued yet.</p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {invites.map((inv) => (
                    <li key={inv.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                      <div>
                        <span className="font-semibold text-slate-900">{inv.email}</span>
                        <span className="text-slate-500"> · {inv.role} · {inv.status}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => activeRestaurantId && void revokeInvite(activeRestaurantId, inv.id)}
                        aria-label={`Revoke invite for ${inv.email}`}
                        className="p-1.5 text-red-700 hover:bg-red-50 rounded-lg"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Tab 5: Audit Logs */}
      {tab === 'AUDIT' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#0F6E56]" />
            <h2 className="text-base font-bold text-slate-900">Immutable Security &amp; Operational Audit Trail</h2>
          </div>
          {auditLogs.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">No audit entries logged yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {auditLogs.slice(0, 80).map((log) => (
                <li key={log.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-xs">
                  <div>
                    <span className="font-mono font-bold text-slate-900">{log.action}</span>
                    <span className="text-slate-500"> · {log.details}</span>
                  </div>
                  <div className="text-slate-500 shrink-0 font-mono tabular-nums">
                    {log.actorEmail} ({log.actorRole}) · {formatKathmanduDateTime(log.createdAtMs)}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};
