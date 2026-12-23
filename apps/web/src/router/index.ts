import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from '../stores/auth';
import AppShell from '../components/AppShell.vue';
import LoginView from '../views/LoginView.vue';
import HomeView from '../views/HomeView.vue';
import InboxView from '../views/InboxView.vue';
import TimelineView from '../views/TimelineView.vue';
import SearchView from '../views/SearchView.vue';
import DocumentsView from '../views/DocumentsView.vue';
import ProfileView from '../views/ProfileView.vue';
import JianweiView from '../views/JianweiView.vue';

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
        { path: 'profile', name: 'profile', component: ProfileView },
        { path: 'jianwei', name: 'jianwei', component: JianweiView },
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
