import { Routes } from '@angular/router';
import { authGuard, passwordChangeGuard, roleGuard } from './core/guards/auth.guard';
import { AppShellComponent } from './layout/app-shell.component';

export const routes: Routes = [
  {
    path: 'login',
    loadComponent: () =>
      import('./features/auth/login.component').then((m) => m.LoginComponent),
  },
  {
    path: 'force-change-password',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/auth/force-change-password.component').then(
        (m) => m.ForceChangePasswordComponent
      ),
  },
  {
    path: '',
    component: AppShellComponent,
    canActivate: [authGuard, passwordChangeGuard],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
      {
        path: 'dashboard',
        loadComponent: () =>
          import('./features/dashboard/dashboard.component').then((m) => m.DashboardComponent),
      },
      {
        path: 'leads',
        canActivate: [
          roleGuard(['Admin', 'Sales Representative', 'Sales Manager', 'Senior Approver']),
        ],
        loadComponent: () =>
          import('./features/leads/leads.component').then((m) => m.LeadsComponent),
      },
      {
        path: 'deals',
        canActivate: [
          roleGuard(['Admin', 'Sales Representative', 'Sales Manager', 'Senior Approver']),
        ],
        loadComponent: () =>
          import('./features/deals/deals-kanban.component').then((m) => m.DealsKanbanComponent),
      },
      {
        path: 'expenses',
        canActivate: [
          roleGuard(['Admin', 'Sales Representative', 'Sales Manager', 'Senior Approver']),
        ],
        loadComponent: () =>
          import('./features/expenses/expenses.component').then((m) => m.ExpensesComponent),
      },
      {
        path: 'finance',
        canActivate: [roleGuard(['Admin', 'Finance Executive'])],
        loadComponent: () =>
          import('./features/finance/finance.component').then((m) => m.FinanceComponent),
      },
      {
        path: 'analytics-reports',
        canActivate: [
          roleGuard(['Admin', 'Sales Manager', 'Senior Approver', 'Finance Executive']),
        ],
        loadComponent: () =>
          import('./features/analytics-reports/analytics-reports.component').then(
            (m) => m.AnalyticsReportsComponent
          ),
      },
      {
        path: 'admin',
        canActivate: [roleGuard(['Admin'])],
        loadComponent: () =>
          import('./features/admin/admin.component').then((m) => m.AdminComponent),
      },
    ],
  },
  { path: '**', redirectTo: 'dashboard' },
];
