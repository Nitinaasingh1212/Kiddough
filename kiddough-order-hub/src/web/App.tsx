import { Navigate, Route, Routes } from 'react-router';
import { useAuth } from './auth';
import { Layout } from './components/Layout';
import { Spinner } from './components/ui';
import { AuditPage } from './pages/Audit';
import { CatalogPage } from './pages/Catalog';
import { HomePage } from './pages/Home';
import { ImportPage } from './pages/Import';
import { IssueDetailPage, IssuesPage } from './pages/Issues';
import { ListingsPage } from './pages/Listings';
import { InventoryPage } from './pages/Inventory';
import { ReturnsPage } from './pages/Returns';
import { ReportsPage } from './pages/Reports';
import { AccountDetailPage, IntegrationsPage } from './pages/Integrations';
import { LoginPage } from './pages/Login';
import { MappingPage, OrderDetailPage, OrdersPage } from './pages/Orders';
import { SettingsPage } from './pages/Settings';
import { SkuDetailPage } from './pages/SkuDetail';
import { UsersPage } from './pages/Users';

function Guard({ perm, children }: { perm: string; children: React.ReactNode }) {
  const { can } = useAuth();
  if (!can(perm)) return <p className="text-sm text-slate-500">You do not have access to this page.</p>;
  return <>{children}</>;
}

export function App() {
  const { user, loading } = useAuth();
  if (loading) return <Spinner />;
  if (!user) return <LoginPage />;
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<HomePage />} />
        <Route path="orders" element={<Guard perm="orders.view"><OrdersPage /></Guard>} />
        <Route path="orders/mapping" element={<Guard perm="orders.view"><MappingPage /></Guard>} />
        <Route path="orders/:id" element={<Guard perm="orders.view"><OrderDetailPage /></Guard>} />
        <Route path="returns" element={<Guard perm="orders.view"><ReturnsPage /></Guard>} />
        <Route path="reports" element={<Guard perm="reports.view"><ReportsPage /></Guard>} />
        <Route path="issues" element={<Guard perm="issues.view"><IssuesPage /></Guard>} />
        <Route path="issues/:id" element={<Guard perm="issues.view"><IssueDetailPage /></Guard>} />
        <Route path="listings" element={<Guard perm="catalog.view"><ListingsPage /></Guard>} />
        <Route path="inventory" element={<Guard perm="inventory.view"><InventoryPage /></Guard>} />
        <Route path="catalog" element={<Guard perm="catalog.view"><CatalogPage /></Guard>} />
        <Route path="catalog/sku" element={<Guard perm="catalog.view"><SkuDetailPage /></Guard>} />
        <Route path="import" element={<Guard perm="import.run"><ImportPage /></Guard>} />
        <Route path="integrations" element={<Guard perm="integrations.view"><IntegrationsPage /></Guard>} />
        <Route path="integrations/:id" element={<Guard perm="integrations.view"><AccountDetailPage /></Guard>} />
        <Route path="users" element={<Guard perm="users.manage"><UsersPage /></Guard>} />
        <Route path="settings" element={<Guard perm="settings.manage"><SettingsPage /></Guard>} />
        <Route path="audit" element={<Guard perm="audit.view"><AuditPage /></Guard>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
