import React, { useState } from 'react';
import {
  BarChart3,
  ChefHat,
  ClipboardList,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Receipt,
  RefreshCw,
  Settings,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useRestaurant } from '../context/RestaurantContext';
import { PWAInstallButton } from './PWAInstallButton';
import { OfflineIndicator } from './OfflineIndicator';
import { formatKathmanduTime } from '../domain/time';

export type AppTab =
  | 'dashboard'
  | 'tables'
  | 'orders'
  | 'kitchen'
  | 'billing'
  | 'inventory'
  | 'reports'
  | 'settings';

interface AppShellProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  peakMode: boolean;
  onTogglePeakMode: () => void;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  activeTab,
  onSelectTab,
  peakMode,
  onTogglePeakMode,
  children,
}) => {
  const { config, role, user, orders, qrOrders, logout, refreshSync, lastSyncedAtMs } = useRestaurant();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const pendingKitchenCount =
    orders.filter((o) => o.status === 'SUBMITTED' || o.status === 'ACCEPTED' || o.status === 'PREPARING').length +
    qrOrders.filter((q) => q.status === 'PENDING').length;

  const ownerNavItems: { id: AppTab; label: string; icon: React.FC<{ className?: string }>; badge?: number }[] = [
    { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
    { id: 'tables', label: 'Tables', icon: UtensilsCrossed },
    { id: 'orders', label: 'Orders', icon: ClipboardList },
    { id: 'kitchen', label: 'Kitchen', icon: ChefHat, badge: pendingKitchenCount || undefined },
    { id: 'billing', label: 'Billing', icon: Receipt },
    { id: 'inventory', label: 'Inventory', icon: Package },
    { id: 'reports', label: 'Reports', icon: BarChart3 },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  const visibleOwnerNav = peakMode
    ? ownerNavItems.filter((item) => ['tables', 'orders', 'kitchen', 'billing'].includes(item.id))
    : ownerNavItems;

  const mobileBottomNav =
    role === 'KITCHEN_STAFF'
      ? [{ id: 'kitchen' as AppTab, label: 'Kitchen', icon: ChefHat, badge: pendingKitchenCount || undefined }]
      : visibleOwnerNav.slice(0, 4);

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-[#111827] flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-slate-200 z-30 print:hidden">
        <div className="px-5 py-5 border-b border-slate-200 flex items-center gap-3">
          {config?.logoUrl && (
            <img
              src={config.logoUrl}
              alt={`${config.name} logo`}
              className="w-9 h-9 rounded-xl object-contain bg-white border border-slate-200 p-0.5 shrink-0"
            />
          )}
          <div className="min-w-0">
            <div className="text-base font-bold tracking-tight text-slate-900 truncate">
              {config?.name || 'Bhatti & Hearth'}
            </div>
            <div className="mt-1 text-xs text-slate-500 flex items-center gap-1.5">
              <span>{role === 'OWNER' ? 'Owner Workspace' : 'Kitchen Station'}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{formatKathmanduTime(lastSyncedAtMs)}</span>
            </div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="Primary navigation">
          {(role === 'OWNER' ? visibleOwnerNav : mobileBottomNav).map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`w-full min-h-[44px] flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#0F6E56] text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.badge ? (
                  <span
                    className={`font-mono text-xs px-2 py-0.5 rounded-md tabular-nums ${
                      active ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-2.5">
          {role === 'OWNER' && (
            <button
              type="button"
              onClick={onTogglePeakMode}
              className={`w-full min-h-[40px] px-3 py-2 rounded-xl text-xs font-medium border transition-colors ${
                peakMode
                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {peakMode ? 'Peak-Hour Mode: ON' : 'Switch to Peak-Hour Mode'}
            </button>
          )}
          <PWAInstallButton variant="full" />
          <div className="flex items-center justify-between pt-1">
            <span className="text-xs text-slate-500 truncate max-w-[150px]">{user?.email}</span>
            <button
              type="button"
              onClick={() => void logout()}
              aria-label="Sign out"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:text-red-700 hover:bg-red-50 transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Sticky Top Header (<= 56px height) */}
      <header className="lg:hidden sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 flex items-center justify-between gap-4 print:hidden">
        <div className="flex items-center gap-2 min-w-0">
          {config?.logoUrl && (
            <img
              src={config.logoUrl}
              alt={`${config.name} logo`}
              className="w-7 h-7 rounded-lg object-contain bg-white border border-slate-200 p-0.5 shrink-0"
            />
          )}
          <span className="text-base font-bold text-slate-900 truncate whitespace-nowrap">
            {config?.name || 'Bhatti & Hearth'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {role === 'OWNER' && (
            <button
              type="button"
              onClick={onTogglePeakMode}
              className={`min-h-[36px] px-2.5 rounded-lg text-xs font-medium border whitespace-nowrap ${
                peakMode
                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              {peakMode ? 'Peak ON' : 'Peak'}
            </button>
          )}
          <button
            type="button"
            onClick={refreshSync}
            aria-label="Sync now"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
          {role === 'OWNER' && (
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open menu"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100"
            >
              <Menu className="w-5 h-5" />
            </button>
          )}
          {role === 'KITCHEN_STAFF' && (
            <button
              type="button"
              onClick={() => void logout()}
              aria-label="Sign out"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-600 hover:text-red-700"
            >
              <LogOut className="w-4 h-4" />
            </button>
          )}
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 lg:pl-64 pb-24 lg:pb-10 print:pl-0 print:pb-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 sm:py-6">{children}</div>
      </main>

      {/* Mobile Bottom Navigation Bar (Natural Thumb Zone, <= 64px) */}
      {role === 'OWNER' && (
        <nav
          aria-label="Mobile bottom navigation"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe print:hidden"
        >
          <div className="grid grid-cols-5 items-center h-14">
            {mobileBottomNav.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`relative h-full flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                    active ? 'text-[#0F6E56]' : 'text-slate-500'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                  <span className="truncate max-w-full px-1">{item.label}</span>
                  {item.badge ? (
                    <span className="absolute top-1.5 right-3 min-w-[16px] h-4 px-1 rounded-full bg-amber-600 text-white text-[10px] font-mono flex items-center justify-center tabular-nums">
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className={`h-full flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                ['dashboard', 'inventory', 'reports', 'settings'].includes(activeTab)
                  ? 'text-[#0F6E56]'
                  : 'text-slate-500'
              }`}
            >
              <Menu className="w-5 h-5" />
              <span>More</span>
            </button>
          </div>
        </nav>
      )}

      {/* Mobile More Drawer for Owner */}
      {drawerOpen && role === 'OWNER' && (
        <div className="lg:hidden fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex justify-end" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <div className="w-72 max-w-[85vw] bg-white h-full p-5 flex flex-col justify-between shadow-xl">
            <div>
              <div className="flex items-center justify-between pb-4 border-b border-slate-200">
                <span className="font-semibold text-slate-900">All Modules</span>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close menu"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="mt-4 space-y-1">
                {ownerNavItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onSelectTab(item.id);
                        setDrawerOpen(false);
                      }}
                      className={`w-full min-h-[44px] flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-medium ${
                        active ? 'bg-[#0F6E56] text-white' : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <span className="flex items-center gap-3">
                        <Icon className="w-4 h-4" />
                        <span>{item.label}</span>
                      </span>
                      {item.badge ? (
                        <span className="font-mono text-xs px-2 py-0.5 rounded bg-amber-100 text-amber-900">
                          {item.badge}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 space-y-3">
              <PWAInstallButton variant="full" />
              <div className="text-xs text-slate-500 truncate">{user?.email}</div>
              <button
                type="button"
                onClick={() => void logout()}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-red-200 text-red-700 text-sm font-medium hover:bg-red-50"
              >
                <LogOut className="w-4 h-4" />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
};
