/**
 * Документи (ROADMAP F-05, лейн 0b-4c): каталог звітів адміністрації з параметрами, живим переглядом
 * сторінки й завантаженням у DOCX, XLSX і PDF.
 */
import { Files } from 'lucide-react';
import { ADMIN_ROLES, type AppRoute } from './model';

/** Одразу після файлу панелі диспетчера. */
export const rank = 45;

export const routes: readonly AppRoute[] = [
  {
    id: 'admin-documents',
    parent: 'admin',
    path: '/admin/documents',
    title: 'Документи',
    description: 'Список групи та інші документи коледжу: параметри, перегляд сторінки, DOCX, XLSX і PDF.',
    layout: 'admin',
    roles: ADMIN_ROLES,
    page: () => import('@/pages/admin/DocumentsPage'),
    nav: {
      label: 'Документи',
      icon: Files,
      section: 'Щодня',
      order: 4.5,
      tab: 'more',
      keywords: ['звіт', 'список групи', 'docx', 'xlsx', 'pdf', 'word', 'excel', 'друк'],
    },
  },
];
