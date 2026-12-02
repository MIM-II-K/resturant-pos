import React, { useState } from 'react';
import { AlertTriangle, Plus, Trash2 } from 'lucide-react';
import { useRestaurant } from '../context/RestaurantContext';
import { nprToPaisa, paisaToNprString } from '../domain/money';
import { computeInventoryValuationPaisa, formatBaseQty, getAvailableBaseQty } from '../domain/inventory';
import { formatKathmanduDateTime } from '../domain/time';
import {
  createIngredient,
  recordIngredientPurchase,
  recordWastageOrAdjustment,
  saveRecipeForMenuItem,
} from '../services/restaurantService';
import type { MeasurementUnit } from '../domain/types';

type InvTab = 'STOCK' | 'PURCHASE' | 'RECIPES' | 'ADJUST' | 'LEDGER';

export const InventoryPage: React.FC = () => {
  const {
    activeRestaurantId,
    user,
    role,
    ingredients,
    menuItems,
    recipeLinesByMenuItem,
    suppliers,
    purchases,
    inventoryTransactions,
  } = useRestaurant();

  const [tab, setTab] = useState<InvTab>('STOCK');
  const [feedback, setFeedback] = useState<{ type: 'error' | 'ok'; msg: string } | null>(null);

  // Add ingredient state
  const [newIngName, setNewIngName] = useState('');
  const [newIngUnit, setNewIngUnit] = useState<MeasurementUnit>('kg');
  const [newIngOpening, setNewIngOpening] = useState('5');
  const [newIngMin, setNewIngMin] = useState('1');
  const [newIngCost, setNewIngCost] = useState('250');

  // Purchase state
  const [purSupplierName, setPurSupplierName] = useState(suppliers[0]?.name || 'Kalimati Fresh Agro');
  const [purIngId, setPurIngId] = useState(ingredients[0]?.id || '');
  const [purQty, setPurQty] = useState('2');
  const [purUnit, setPurUnit] = useState<MeasurementUnit>('kg');
  const [purCostNpr, setPurCostNpr] = useState('900');
  const [purInvoice, setPurInvoice] = useState('');

  // Wastage / Adjustment state
  const [adjType, setAdjType] = useState<'WASTAGE' | 'ADJUSTMENT'>('WASTAGE');
  const [adjIngId, setAdjIngId] = useState(ingredients[0]?.id || '');
  const [adjQty, setAdjQty] = useState('100');
  const [adjUnit, setAdjUnit] = useState<MeasurementUnit>('g');
  const [adjReason, setAdjReason] = useState('');

  // Recipe editor state
  const [selectedMenuId, setSelectedMenuId] = useState(menuItems[0]?.id || '');
  const [draftRecipeLines, setDraftRecipeLines] = useState<
    { ingredientId: string; ingredientName: string; baseUnit: 'g' | 'ml' | 'pcs'; baseQtyPerServing: number }[] | null
  >(null);

  const actor = {
    uid: user?.uid || '',
    email: user?.email || '',
    role: role || 'OWNER',
  };

  const totalValuationPaisa = computeInventoryValuationPaisa(ingredients);

  const handleAddIngredient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRestaurantId) return;
    setFeedback(null);
    try {
      await createIngredient({
        restaurantId: activeRestaurantId,
        name: newIngName,
        displayUnit: newIngUnit,
        openingQty: Number(newIngOpening),
        minThresholdQty: Number(newIngMin),
        avgCostPerDisplayUnitPaisa: nprToPaisa(newIngCost),
        actor,
      });
      setNewIngName('');
      setFeedback({ type: 'ok', msg: 'Ingredient created with opening stock.' });
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Failed to add ingredient.' });
    }
  };

  const handleRecordPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRestaurantId) return;
    const targetIng = ingredients.find((i) => i.id === (purIngId || ingredients[0]?.id));
    if (!targetIng) return;
    setFeedback(null);
    try {
      await recordIngredientPurchase({
        restaurantId: activeRestaurantId,
        supplierName: purSupplierName,
        ingredientId: targetIng.id,
        enteredQty: Number(purQty),
        enteredUnit: purUnit,
        totalCostPaisa: nprToPaisa(purCostNpr),
        invoiceRef: purInvoice,
        actor,
      });
      setPurInvoice('');
      setFeedback({ type: 'ok', msg: `Recorded stock purchase for ${targetIng.name}.` });
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Purchase failed.' });
    }
  };

  const handleRecordAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRestaurantId) return;
    const targetIng = ingredients.find((i) => i.id === (adjIngId || ingredients[0]?.id));
    if (!targetIng) return;
    setFeedback(null);
    try {
      await recordWastageOrAdjustment({
        restaurantId: activeRestaurantId,
        ingredientId: targetIng.id,
        type: adjType,
        deltaQty: Number(adjQty),
        unit: adjUnit,
        reason: adjReason,
        actor,
      });
      setAdjReason('');
      setFeedback({ type: 'ok', msg: `${adjType} recorded for ${targetIng.name}.` });
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Adjustment failed.' });
    }
  };

  const activeMenuItem = menuItems.find((m) => m.id === (selectedMenuId || menuItems[0]?.id));
  const currentRecipeLines =
    draftRecipeLines ??
    (activeMenuItem ? recipeLinesByMenuItem[activeMenuItem.id] || [] : []).map((l) => ({
      ingredientId: l.ingredientId,
      ingredientName: l.ingredientName,
      baseUnit: l.baseUnit,
      baseQtyPerServing: l.baseQtyPerServing,
    }));

  const handleSaveRecipe = async () => {
    if (!activeRestaurantId || !activeMenuItem) return;
    setFeedback(null);
    try {
      await saveRecipeForMenuItem({
        restaurantId: activeRestaurantId,
        menuItemId: activeMenuItem.id,
        menuItemName: activeMenuItem.name,
        lines: currentRecipeLines,
      });
      setDraftRecipeLines(null);
      setFeedback({ type: 'ok', msg: `Saved recipe for ${activeMenuItem.name}.` });
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Failed to save recipe.' });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Recipe &amp; Stock Inventory</h1>
          <p className="text-sm text-slate-500">
            Physical stock vs. kitchen reservations · Valuation{' '}
            <span className="font-mono font-semibold text-slate-900 tabular-nums">
              {paisaToNprString(totalValuationPaisa)}
            </span>
          </p>
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`p-3.5 rounded-xl border text-sm ${
            feedback.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-900'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          {feedback.msg}
        </div>
      )}

      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {(
          [
            { id: 'STOCK', label: 'Stock Levels' },
            { id: 'PURCHASE', label: 'Purchases' },
            { id: 'RECIPES', label: 'Recipes' },
            { id: 'ADJUST', label: 'Wastage & Adjust' },
            { id: 'LEDGER', label: 'Movement Ledger' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 ${
              tab === t.id ? 'bg-[#0F6E56] text-white' : 'bg-white border border-slate-200 text-slate-700'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'STOCK' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <section className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Ingredient</th>
                    <th className="py-3 px-4 font-semibold">Physical</th>
                    <th className="py-3 px-4 font-semibold">Reserved</th>
                    <th className="py-3 px-4 font-semibold">Available</th>
                    <th className="py-3 px-4 font-semibold text-right">Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ingredients.map((ing) => {
                    const avail = getAvailableBaseQty(ing);
                    const isLow = avail <= ing.minThresholdBaseQty;
                    const valuePaisa = Math.round(Math.max(0, ing.currentBaseQty) * ing.avgCostPerBaseUnitPaisa);
                    return (
                      <tr key={ing.id}>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                            {isLow && <AlertTriangle className="w-3.5 h-3.5 text-red-700 shrink-0" />}
                            <span>{ing.name}</span>
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Min {formatBaseQty(ing.minThresholdBaseQty, ing.displayUnit)}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-800">
                          {formatBaseQty(ing.currentBaseQty, ing.displayUnit)}
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-amber-700">
                          {formatBaseQty(ing.reservedBaseQty, ing.displayUnit)}
                        </td>
                        <td className={`py-3 px-4 font-mono tabular-nums font-semibold ${isLow ? 'text-red-700' : 'text-[#0F6E56]'}`}>
                          {formatBaseQty(avail, ing.displayUnit)}
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-right text-slate-900">
                          {paisaToNprString(valuePaisa)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <form onSubmit={handleAddIngredient} className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl p-5 space-y-3.5 h-fit">
            <h2 className="text-base font-bold text-slate-900">Add Ingredient</h2>
            <div>
              <label htmlFor="ing-name" className="block text-xs font-medium text-slate-700 mb-1">Name</label>
              <input
                id="ing-name"
                type="text"
                required
                value={newIngName}
                onChange={(e) => setNewIngName(e.target.value)}
                placeholder="e.g., Cooking Oil"
                className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="ing-unit" className="block text-xs font-medium text-slate-700 mb-1">Unit</label>
                <select
                  id="ing-unit"
                  value={newIngUnit}
                  onChange={(e) => setNewIngUnit(e.target.value as MeasurementUnit)}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
                >
                  <option value="kg">kg</option>
                  <option value="g">g</option>
                  <option value="l">l</option>
                  <option value="ml">ml</option>
                  <option value="pcs">pcs</option>
                </select>
              </div>
              <div>
                <label htmlFor="ing-open" className="block text-xs font-medium text-slate-700 mb-1">Opening Stock</label>
                <input
                  id="ing-open"
                  type="number"
                  step="any"
                  min="0"
                  required
                  value={newIngOpening}
                  onChange={(e) => setNewIngOpening(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="ing-min" className="block text-xs font-medium text-slate-700 mb-1">Min Alert</label>
                <input
                  id="ing-min"
                  type="number"
                  step="any"
                  min="0"
                  required
                  value={newIngMin}
                  onChange={(e) => setNewIngMin(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
                />
              </div>
              <div>
                <label htmlFor="ing-cost" className="block text-xs font-medium text-slate-700 mb-1">Cost / Unit (NPR)</label>
                <input
                  id="ing-cost"
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={newIngCost}
                  onChange={(e) => setNewIngCost(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
                />
              </div>
            </div>
            <button type="submit" className="w-full min-h-[44px] rounded-xl bg-[#0F6E56] text-white text-sm font-semibold">
              Add Ingredient
            </button>
          </form>
        </div>
      )}

      {tab === 'PURCHASE' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form onSubmit={handleRecordPurchase} className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 space-y-3.5 h-fit">
            <h2 className="text-base font-bold text-slate-900">Record Stock Purchase</h2>
            <div>
              <label htmlFor="pur-sup" className="block text-xs font-medium text-slate-700 mb-1">Supplier</label>
              <input
                id="pur-sup"
                type="text"
                required
                value={purSupplierName}
                onChange={(e) => setPurSupplierName(e.target.value)}
                list="supplier-list"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
              />
              <datalist id="supplier-list">
                {suppliers.map((s) => (
                  <option key={s.id} value={s.name} />
                ))}
              </datalist>
            </div>
            <div>
              <label htmlFor="pur-ing" className="block text-xs font-medium text-slate-700 mb-1">Ingredient</label>
              <select
                id="pur-ing"
                value={purIngId || ingredients[0]?.id || ''}
                onChange={(e) => {
                  const chosen = ingredients.find((i) => i.id === e.target.value);
                  setPurIngId(e.target.value);
                  if (chosen) setPurUnit(chosen.displayUnit);
                }}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
              >
                {ingredients.map((i) => (
                  <option key={i.id} value={i.id}>{i.name} (base: {i.baseUnit})</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="pur-qty" className="block text-xs font-medium text-slate-700 mb-1">Quantity</label>
                <input
                  id="pur-qty"
                  type="number"
                  step="any"
                  min="0.01"
                  required
                  value={purQty}
                  onChange={(e) => setPurQty(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
                />
              </div>
              <div>
                <label htmlFor="pur-unit" className="block text-xs font-medium text-slate-700 mb-1">Unit</label>
                <select
                  id="pur-unit"
                  value={purUnit}
                  onChange={(e) => setPurUnit(e.target.value as MeasurementUnit)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
                >
                  <option value="kg">kg</option>
                  <option value="g">g</option>
                  <option value="l">l</option>
                  <option value="ml">ml</option>
                  <option value="pcs">pcs</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="pur-cost" className="block text-xs font-medium text-slate-700 mb-1">Total Cost (NPR)</label>
                <input
                  id="pur-cost"
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={purCostNpr}
                  onChange={(e) => setPurCostNpr(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
                />
              </div>
              <div>
                <label htmlFor="pur-inv" className="block text-xs font-medium text-slate-700 mb-1">Invoice Ref</label>
                <input
                  id="pur-inv"
                  type="text"
                  value={purInvoice}
                  onChange={(e) => setPurInvoice(e.target.value)}
                  placeholder="Optional bill #"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
            </div>
            <button type="submit" className="w-full min-h-[48px] rounded-xl bg-[#0F6E56] text-white text-sm font-semibold">
              Save Purchase &amp; Update Avg Cost
            </button>
          </form>

          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5">
            <h2 className="text-base font-bold text-slate-900 mb-3">Recent Purchases</h2>
            {purchases.length === 0 ? (
              <p className="text-xs text-slate-500">No purchase batches recorded yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {purchases.slice(0, 20).map((p) => (
                  <li key={p.id} className="py-2.5 flex items-center justify-between text-xs">
                    <div>
                      <span className="font-semibold text-slate-900">
                        {p.ingredientName} ({p.enteredQty} {p.enteredUnit})
                      </span>
                      <div className="text-slate-500">
                        {p.supplierName} · {p.nepaliDate}
                      </div>
                    </div>
                    <span className="font-mono font-bold tabular-nums text-slate-900">
                      {paisaToNprString(p.totalCostPaisa)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {tab === 'RECIPES' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">Menu Item Recipe Mapping</h2>
              <p className="text-xs text-slate-500">Quantities are deducted per 1 serving when accepted and prepared.</p>
            </div>
            <select
              aria-label="Select menu item for recipe"
              value={activeMenuItem?.id || ''}
              onChange={(e) => {
                setSelectedMenuId(e.target.value);
                setDraftRecipeLines(null);
              }}
              className="min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm font-semibold bg-white"
            >
              {menuItems.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </select>
          </div>

          <div className="space-y-2.5">
            {currentRecipeLines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <select
                  aria-label="Recipe ingredient"
                  value={line.ingredientId}
                  onChange={(e) => {
                    const ing = ingredients.find((i) => i.id === e.target.value);
                    if (!ing) return;
                    const next = [...currentRecipeLines];
                    next[idx] = {
                      ...next[idx],
                      ingredientId: ing.id,
                      ingredientName: ing.name,
                      baseUnit: ing.baseUnit,
                    };
                    setDraftRecipeLines(next);
                  }}
                  className="col-span-6 min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
                >
                  {ingredients.map((i) => (
                    <option key={i.id} value={i.id}>{i.name} ({i.baseUnit})</option>
                  ))}
                </select>
                <input
                  aria-label="Quantity per serving"
                  type="number"
                  min={1}
                  value={line.baseQtyPerServing}
                  onChange={(e) => {
                    const next = [...currentRecipeLines];
                    next[idx] = { ...next[idx], baseQtyPerServing: Math.max(1, Number(e.target.value) || 1) };
                    setDraftRecipeLines(next);
                  }}
                  className="col-span-4 min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
                />
                <button
                  type="button"
                  onClick={() => setDraftRecipeLines(currentRecipeLines.filter((_, i) => i !== idx))}
                  aria-label="Remove ingredient line"
                  className="col-span-2 min-h-[42px] flex items-center justify-center rounded-xl border border-red-200 text-red-700 hover:bg-red-50"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                const first = ingredients[0];
                if (!first) return;
                setDraftRecipeLines([
                  ...currentRecipeLines,
                  {
                    ingredientId: first.id,
                    ingredientName: first.name,
                    baseUnit: first.baseUnit,
                    baseQtyPerServing: 50,
                  },
                ]);
              }}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Plus className="w-4 h-4" />
              <span>Add Ingredient Line</span>
            </button>
            <button
              type="button"
              onClick={() => void handleSaveRecipe()}
              className="min-h-[44px] rounded-xl bg-[#0F6E56] text-white px-5 text-xs font-semibold hover:bg-[#0c5945]"
            >
              Save Recipe
            </button>
          </div>
        </div>
      )}

      {tab === 'ADJUST' && (
        <form onSubmit={handleRecordAdjustment} className="max-w-lg bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <h2 className="text-base font-bold text-slate-900">Record Wastage or Stock Adjustment</h2>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setAdjType('WASTAGE')}
              className={`flex-1 min-h-[42px] rounded-xl text-xs font-semibold border ${
                adjType === 'WASTAGE' ? 'bg-amber-700 border-amber-700 text-white' : 'bg-white border-slate-200 text-slate-700'
              }`}
            >
              Wastage (Deduct)
            </button>
            <button
              type="button"
              onClick={() => setAdjType('ADJUSTMENT')}
              className={`flex-1 min-h-[42px] rounded-xl text-xs font-semibold border ${
                adjType === 'ADJUSTMENT' ? 'bg-[#0F6E56] border-[#0F6E56] text-white' : 'bg-white border-slate-200 text-slate-700'
              }`}
            >
              Physical Audit Adjustment
            </button>
          </div>
          <div>
            <label htmlFor="adj-ing" className="block text-xs font-medium text-slate-700 mb-1">Ingredient</label>
            <select
              id="adj-ing"
              value={adjIngId || ingredients[0]?.id || ''}
              onChange={(e) => {
                const chosen = ingredients.find((i) => i.id === e.target.value);
                setAdjIngId(e.target.value);
                if (chosen) setAdjUnit(chosen.baseUnit);
              }}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
            >
              {ingredients.map((i) => (
                <option key={i.id} value={i.id}>{i.name} ({i.baseUnit})</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="adj-qty" className="block text-xs font-medium text-slate-700 mb-1">
                {adjType === 'ADJUSTMENT' ? 'Delta Qty (+/-)' : 'Wasted Qty'}
              </label>
              <input
                id="adj-qty"
                type="number"
                step="any"
                required
                value={adjQty}
                onChange={(e) => setAdjQty(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
              />
            </div>
            <div>
              <label htmlFor="adj-unit" className="block text-xs font-medium text-slate-700 mb-1">Unit</label>
              <select
                id="adj-unit"
                value={adjUnit}
                onChange={(e) => setAdjUnit(e.target.value as MeasurementUnit)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
              >
                <option value="g">g</option>
                <option value="kg">kg</option>
                <option value="ml">ml</option>
                <option value="l">l</option>
                <option value="pcs">pcs</option>
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="adj-reason" className="block text-xs font-medium text-slate-700 mb-1">Reason (Audited)</label>
            <input
              id="adj-reason"
              type="text"
              required
              value={adjReason}
              onChange={(e) => setAdjReason(e.target.value)}
              placeholder="e.g., Physical end-of-day count or spoilage"
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
            />
          </div>
          <button type="submit" className="w-full min-h-[48px] rounded-xl bg-[#0F6E56] text-white text-sm font-semibold">
            Submit Stock Movement
          </button>
        </form>
      )}

      {tab === 'LEDGER' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5">
          <h2 className="text-base font-bold text-slate-900 mb-3">Traceable Inventory Movement History</h2>
          <ul className="divide-y divide-slate-100">
            {inventoryTransactions.slice(0, 40).map((tx) => (
              <li key={tx.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-semibold text-slate-900">
                    {tx.type} · {tx.ingredientName}
                  </span>
                  <div className="text-slate-500">
                    {tx.reason} · {formatKathmanduDateTime(tx.createdAtMs)}
                  </div>
                </div>
                <span
                  className={`font-mono font-bold tabular-nums ${
                    tx.deltaBaseQty >= 0 ? 'text-[#0F6E56]' : 'text-red-700'
                  }`}
                >
                  {tx.deltaBaseQty >= 0 ? '+' : ''}
                  {tx.deltaBaseQty}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};
