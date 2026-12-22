import { createApp } from 'vue';
import ElementPlus from 'element-plus';
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import 'element-plus/dist/index.css';
import './style.css';
import en from 'element-plus/es/locale/lang/en';
import App from './App.vue';
import { lang } from './i18n';
import { router } from './router';

createApp(App).use(router).use(ElementPlus, { locale: lang === 'zh' ? zhCn : en }).mount('#app');
