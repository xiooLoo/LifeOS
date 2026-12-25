import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from '../stores/auth';
import AppShell from '../components/AppShell.vue';
import LoginView from '../views/LoginView.vue';
import SearchView from '../views/SearchView.vue';
import HomeView from '../views/workbench/HomeView.vue';
import InboxView from '../views/workbench/InboxView.vue';
import TimelineView from '../views/past/TimelineView.vue';
import DocumentsView from '../views/past/DocumentsView.vue';
import JianweiView from '../views/present/JianweiView.vue';
import JqQuantView from '../views/present/JqQuantView.vue';
import ProfileView from '../views/system/ProfileView.vue';
import SettingsView from '../views/system/SettingsView.vue';
import BlueprintView from '../views/blueprint/BlueprintView.vue';
import PlannedModuleView from '../views/blueprint/PlannedModuleView.vue';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/login',
      name: 'login',
      component: LoginView,
      meta: { public: true },
    },
    {
      path: '/',
      component: AppShell,
      children: [
        { path: '', name: 'home', component: HomeView },
        { path: 'inbox', name: 'inbox', component: InboxView },
        { path: 'timeline', name: 'timeline', component: TimelineView },
        { path: 'search', name: 'search', component: SearchView },
        { path: 'documents', name: 'documents', component: DocumentsView },
        { path: 'jianwei', name: 'jianwei', component: JianweiView },
        { path: 'jq-quant', name: 'jq-quant', component: JqQuantView },
        { path: 'profile', name: 'profile', component: ProfileView },
        { path: 'settings', name: 'settings', component: SettingsView },
        { path: 'blueprint', name: 'blueprint', component: BlueprintView },
        { path: 'planned/:moduleId', name: 'planned', component: PlannedModuleView },
      ],
    },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
  scrollBehavior() {
    return { top: 0 };
  },
});

router.beforeEach(async (to) => {
  const auth = useAuthStore();
  if (!auth.ready) {
    await auth.load();
  }
  if (to.meta['public'] === true) {
    return auth.isAuthenticated ? { name: 'home' } : true;
  }
  if (!auth.isAuthenticated) {
    return { name: 'login', query: to.fullPath === '/' ? {} : { redirect: to.fullPath } };
  }
  return true;
});
