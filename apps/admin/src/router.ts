import { createRouter, createWebHistory } from 'vue-router';
import { can, loadSession, session } from './api';

export const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    { path: '/login', component: () => import('./views/LoginView.vue') },
    { path: '/', redirect: '/quotes' },
    { path: '/dashboard', component: () => import('./views/DashboardView.vue') },
    { path: '/inbound', component: () => import('./views/InboundView.vue'), meta: { roles: ['sales'] } },
    { path: '/account', component: () => import('./views/AccountView.vue') },
    { path: '/quotes', component: () => import('./views/QuotesView.vue') },
    { path: '/quotes/:id(\\d+)', component: () => import('./views/QuoteView.vue') },
    { path: '/invoices', component: () => import('./views/InvoicesView.vue') },
    { path: '/invoices/:id(\\d+)', component: () => import('./views/InvoiceView.vue') },
    { path: '/customers', component: () => import('./views/CustomersView.vue') },
    { path: '/customers/view', component: () => import('./views/CustomerView.vue') },
    { path: '/products', component: () => import('./views/ProductsView.vue') },
    { path: '/products/:id(new|\\d+)', component: () => import('./views/ProductView.vue') },
    { path: '/taxonomy', component: () => import('./views/TaxonomyView.vue'), meta: { roles: [] } },
    { path: '/price-lists', component: () => import('./views/PriceListsView.vue'), meta: { roles: [] } },
    { path: '/content', component: () => import('./views/ContentView.vue'), meta: { roles: [] } },
    { path: '/settings', component: () => import('./views/SettingsView.vue'), meta: { roles: [] } },
    { path: '/:rest(.*)', redirect: '/quotes' },
  ],
});

router.beforeEach(async (to) => {
  if (!session.loaded) await loadSession().catch(() => undefined);
  if (!session.admin && to.path !== '/login') return { path: '/login', query: { next: to.fullPath } };
  if (session.admin && to.path === '/login') return '/quotes';
  if (to.meta.roles && !can(...(to.meta.roles as []))) return '/quotes';
  return true;
});
