import { createRouter, createWebHistory } from 'vue-router';
import LoginView from './views/LoginView.vue';
import ProductsView from './views/ProductsView.vue';
import PlaceholderView from './views/PlaceholderView.vue';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/login', component: LoginView },
    { path: '/', redirect: '/products' },
    { path: '/products', component: ProductsView },
    { path: '/inquiries', component: PlaceholderView, props: { title: '询价' } },
    { path: '/quotes', component: PlaceholderView, props: { title: '报价' } },
    { path: '/invoices', component: PlaceholderView, props: { title: '发票' } },
    { path: '/customers', component: PlaceholderView, props: { title: '客户' } },
    { path: '/settings', component: PlaceholderView, props: { title: '设置' } },
  ],
});
