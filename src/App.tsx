/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { BrowserRouter, Route, Routes, useSearchParams } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AppShell, type AppTab } from './components/AppShell';
import { RestaurantProvider, useRestaurant } from './context/RestaurantContext';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { TablesPage } from './pages/TablesPage';
import { OrdersPage } from './pages/OrdersPage';
import { KitchenPage } from './pages/KitchenPage';
import { BillingPage } from './pages/BillingPage';
import { InventoryPage } from './pages/InventoryPage';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsPage } from './pages/SettingsPage';
import { QrMenuPage } from './pages/QrMenuPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
    },
  },
});

const StaffWorkspace: React.FC = () => {
  const { user, authReady, activeRestaurantId, role, loadingWorkspace } = useRestaurant();
  const [activeTab, setActiveTab] = useState<AppTab>('tables');
  const [peakMode, setPeakMode] = useState(false);
  const [selectedTableId, setSelectedTableId] = useState<string | undefined>(undefined);

  if (!authReady || loadingWorkspace) {
    return <LoginPage />;
  }

  if (!user || !activeRestaurantId || !role) {
    return <LoginPage />;
  }

  // Kitchen staff are strictly scoped to the Kitchen Station view
  const effectiveTab: AppTab = role === 'KITCHEN_STAFF' ? 'kitchen' : activeTab;

  const handleNavigate = (tab: AppTab, tableId?: string) => {
    if (role === 'KITCHEN_STAFF') {
      setActiveTab('kitchen');
      return;
    }
    if (tableId) setSelectedTableId(tableId);
    setActiveTab(tab);
  };

  const handleTogglePeakMode = () => {
    setPeakMode((prev) => {
      const next = !prev;
      if (next && !['tables', 'orders', 'kitchen', 'billing'].includes(activeTab)) {
        setActiveTab('tables');
      }
      return next;
    });
  };

  return (
    <AppShell
      activeTab={effectiveTab}
      onSelectTab={(tab) => handleNavigate(tab)}
      peakMode={peakMode}
      onTogglePeakMode={handleTogglePeakMode}
    >
      {effectiveTab === 'dashboard' && <DashboardPage onNavigate={handleNavigate} />}
      {effectiveTab === 'tables' && <TablesPage onNavigate={handleNavigate} />}
      {effectiveTab === 'orders' && <OrdersPage initialTableId={selectedTableId} />}
      {effectiveTab === 'kitchen' && <KitchenPage />}
      {effectiveTab === 'billing' && <BillingPage />}
      {effectiveTab === 'inventory' && <InventoryPage />}
      {effectiveTab === 'reports' && <ReportsPage />}
      {effectiveTab === 'settings' && <SettingsPage />}
    </AppShell>
  );
};

const RootEntry: React.FC = () => {
  const [searchParams] = useSearchParams();
  const hasQrQuery =
    Boolean(searchParams.get('r') || searchParams.get('restaurantId')) &&
    Boolean(searchParams.get('t') || searchParams.get('qrToken'));

  if (hasQrQuery) {
    return <QrMenuPage />;
  }
  return <StaffWorkspace />;
};

export default function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <RestaurantProvider>
          <BrowserRouter>
            <Routes>
              <Route path="/qr/:restaurantId/:qrToken" element={<QrMenuPage />} />
              <Route path="*" element={<RootEntry />} />
            </Routes>
          </BrowserRouter>
        </RestaurantProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
