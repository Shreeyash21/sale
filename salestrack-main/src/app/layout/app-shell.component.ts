import { ChangeDetectionStrategy, Component, OnInit, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { Router, RouterLink, RouterLinkActive, RouterOutlet, NavigationEnd } from '@angular/router';
import { filter } from 'rxjs/operators';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthStore } from '../core/stores/auth.store';
import { ConfigStore } from '../core/stores/config.store';
import { PipelineStore } from '../core/stores/pipeline.store';
import { ExpenseStore } from '../core/stores/expense.store';
import { NotificationStore } from '../core/stores/notification.store';
import { InactivityService } from '../core/services/inactivity.service';
import { HasRoleDirective } from '../core/directives/has-role.directive';
import type { UserRole } from '../core/supabase/database.types';

interface NavEntry {
  path: string;
  label: string;
  icon: string;
  roles: UserRole[];
}

const NAV_ITEMS: NavEntry[] = [
  {
    path: '/dashboard',
    label: 'Dashboard',
    icon: 'dashboard',
    roles: ['Admin', 'Sales Representative', 'Sales Manager', 'Senior Approver', 'Finance Executive'],
  },
  {
    path: '/leads',
    label: 'Leads',
    icon: 'person_search',
    roles: ['Admin', 'Sales Representative', 'Sales Manager', 'Senior Approver'],
  },
  {
    path: '/deals',
    label: 'Deals Kanban',
    icon: 'view_kanban',
    roles: ['Admin', 'Sales Representative', 'Sales Manager', 'Senior Approver'],
  },
  {
    path: '/expenses',
    label: 'Expense Claims',
    icon: 'receipt_long',
    roles: ['Admin', 'Sales Representative', 'Sales Manager', 'Senior Approver'],
  },
  {
    path: '/finance',
    label: 'Finance Queue',
    icon: 'account_balance_wallet',
    roles: ['Admin', 'Finance Executive'],
  },
  {
    path: '/analytics-reports',
    label: 'Deal ROI & Reports',
    icon: 'analytics',
    roles: ['Admin', 'Sales Manager', 'Senior Approver', 'Finance Executive'],
  },
  {
    path: '/admin',
    label: 'Admin & Audit',
    icon: 'admin_panel_settings',
    roles: ['Admin'],
  },
];

@Component({
  selector: 'app-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, HasRoleDirective],
  template: `
    <div class="min-h-screen flex bg-body text-primary">
      <!-- Mobile drawer backdrop -->
      @if (mobileNavOpen()) {
        <button
          type="button"
          aria-label="Close navigation menu"
          class="fixed inset-0 z-30 bg-black/40 lg:hidden"
          (click)="mobileNavOpen.set(false)"
        ></button>
      }

      <!-- Sidebar -->
      <aside
        class="fixed inset-y-0 left-0 z-40 w-64 shrink-0 bg-surface border-r border-border flex flex-col transition-transform duration-200 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0"
        [class.-translate-x-full]="!mobileNavOpen()"
        [class.translate-x-0]="mobileNavOpen()"
      >
        <div class="h-14 px-5 flex items-center justify-between border-b border-border shrink-0">
          <a routerLink="/dashboard" class="text-lg font-bold tracking-tight text-primary whitespace-nowrap">
            SalesTrack
          </a>
          <button
            type="button"
            aria-label="Close sidebar"
            class="lg:hidden p-1.5 rounded-md text-secondary hover:bg-overlay-hover"
            (click)="mobileNavOpen.set(false)"
          >
            <span class="material-icons text-[20px]" aria-hidden="true">close</span>
          </button>
        </div>

        <nav class="flex-1 overflow-y-auto px-3 py-4 space-y-1" aria-label="Primary navigation">
          @for (item of navItems; track item.path) {
            <ng-container *appHasRole="item.roles">
              <a
                [routerLink]="item.path"
                routerLinkActive="bg-neutral text-primary font-semibold"
                (click)="mobileNavOpen.set(false)"
                class="flex items-center justify-between gap-3 px-3 py-2 rounded-md text-sm text-secondary hover:text-primary hover:bg-overlay-hover transition-colors whitespace-nowrap"
              >
                <span class="flex items-center gap-2.5 min-w-0">
                  <span class="material-icons text-[18px] shrink-0" aria-hidden="true">{{ item.icon }}</span>
                  <span class="truncate">{{ item.label }}</span>
                </span>
                @if (item.path === '/expenses' && expenseStore.approvalQueue().length > 0) {
                  <span class="astryx-badge text-xs font-code px-1.5 py-0.5 rounded" data-variant="neutral">
                    {{ expenseStore.approvalQueue().length }}
                  </span>
                }
                @if (item.path === '/finance' && expenseStore.financeQueue().length > 0) {
                  <span class="astryx-badge text-xs font-code px-1.5 py-0.5 rounded" data-variant="neutral">
                    {{ expenseStore.financeQueue().length }}
                  </span>
                }
              </a>
            </ng-container>
          }
        </nav>

        @if (user(); as current) {
          <div class="p-4 border-t border-border bg-surface space-y-3">
            <div class="min-w-0">
              <p class="text-sm font-semibold text-primary truncate">{{ current.full_name }}</p>
              <p class="text-xs text-secondary truncate">
                {{ current.role }}
                @if (current.department?.name) {
                  · {{ current.department?.name }}
                }
              </p>
            </div>
            <div class="flex items-center gap-2">
              <button
                type="button"
                (click)="refreshAllStores()"
                class="flex-1 px-3 py-1.5 text-xs font-medium rounded-md border border-border-strong bg-card text-primary hover:bg-overlay-hover transition-colors whitespace-nowrap"
              >
                Sync Cache
              </button>
              <button
                type="button"
                (click)="signOut()"
                class="px-3 py-1.5 text-xs font-medium rounded-md border border-border-strong bg-card text-secondary hover:text-primary hover:bg-overlay-hover transition-colors whitespace-nowrap"
              >
                Sign Out
              </button>
            </div>
          </div>
        }
      </aside>

      <!-- Main Column -->
      <div class="flex-1 min-w-0 flex flex-col">
        <header class="h-14 px-4 sm:px-6 bg-surface border-b border-border flex items-center justify-between gap-4 shrink-0">
          <div class="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              class="lg:hidden p-1.5 rounded-md border border-border text-primary hover:bg-overlay-hover"
              (click)="mobileNavOpen.set(true)"
            >
              <span class="material-icons text-[20px]" aria-hidden="true">menu</span>
            </button>
            <h1 class="text-base font-semibold text-primary truncate">{{ pageTitle() }}</h1>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <!-- Theme switch -->
            <button
              type="button"
              [attr.aria-label]="isDark() ? 'Switch to light mode' : 'Switch to dark mode'"
              (click)="toggleTheme()"
              class="p-2 rounded-md border border-border text-secondary hover:text-primary hover:bg-overlay-hover transition-colors"
            >
              <span class="material-icons text-[18px]" aria-hidden="true">{{ isDark() ? 'light_mode' : 'dark_mode' }}</span>
            </button>

            <!-- Notifications trigger -->
            <div class="relative">
              <button
                type="button"
                aria-label="Notifications"
                [attr.aria-expanded]="notificationsOpen()"
                (click)="notificationsOpen.set(!notificationsOpen())"
                class="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-border text-secondary hover:text-primary hover:bg-overlay-hover transition-colors"
              >
                <span class="material-icons text-[18px]" aria-hidden="true">notifications</span>
                @if (notificationStore.unreadCount() > 0) {
                  <span class="text-xs font-code font-semibold text-primary">
                    {{ notificationStore.unreadCount() }}
                  </span>
                }
              </button>

              @if (notificationsOpen()) {
                <div
                  class="absolute right-0 mt-2 w-80 sm:w-96 bg-popover border border-border-strong rounded-lg shadow-lg z-50 overflow-hidden"
                  role="dialog"
                  aria-label="Notifications panel"
                >
                  <div class="px-4 py-3 border-b border-border flex items-center justify-between">
                    <span class="text-sm font-semibold text-primary">Notifications</span>
                    @if (notificationStore.unreadCount() > 0) {
                      <button
                        type="button"
                        (click)="notificationStore.markAllRead()"
                        class="text-xs font-medium text-accent hover:underline"
                      >
                        Mark all read
                      </button>
                    }
                  </div>
                  <div class="max-h-80 overflow-y-auto divide-y divide-border">
                    @for (n of notificationStore.items(); track n.id) {
                      <button
                        type="button"
                        (click)="notificationStore.markRead(n.id)"
                        class="w-full text-left px-4 py-3 hover:bg-overlay-hover transition-colors"
                        [class.bg-muted]="!n.is_read"
                      >
                        <div class="flex items-center justify-between gap-2">
                          <span class="text-xs font-semibold text-primary">{{ n.title }}</span>
                          @if (!n.is_read) {
                            <span class="text-[11px] font-medium text-accent">Unread</span>
                          }
                        </div>
                        <p class="text-xs text-secondary mt-1">{{ n.message }}</p>
                      </button>
                    } @empty {
                      <div class="px-4 py-8 text-center text-xs text-secondary">
                        No notifications yet.
                      </div>
                    }
                  </div>
                </div>
              }
            </div>
          </div>
        </header>

        <main class="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          <router-outlet />
        </main>
      </div>
    </div>

    <!-- Inactivity Session Timeout Warning -->
    @if (inactivity.warningVisible()) {
      <div
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="idle-title"
      >
        <div class="w-full max-w-md bg-card border border-border-strong rounded-lg p-6 shadow-lg space-y-4">
          <h2 id="idle-title" class="text-lg font-semibold text-primary">Session Expiring Soon</h2>
          <p class="text-sm text-secondary">
            You have been inactive. For security, SalesTrack will sign out in
            <span class="font-code font-semibold text-primary">{{ inactivity.secondsRemaining() }}s</span>.
          </p>
          <div class="flex items-center justify-end gap-3">
            <button
              type="button"
              (click)="signOut()"
              class="px-4 py-2 text-sm font-medium rounded-md border border-border-strong text-secondary hover:bg-overlay-hover"
            >
              Sign Out
            </button>
            <button
              type="button"
              (click)="inactivity.staySignedIn()"
              class="px-4 py-2 text-sm font-medium rounded-md bg-accent-bg text-on-accent hover:opacity-90"
            >
              Stay Signed In
            </button>
          </div>
        </div>
      </div>
    }
  `,
})
export class AppShellComponent implements OnInit {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly router = inject(Router);
  readonly authStore = inject(AuthStore);
  readonly configStore = inject(ConfigStore);
  readonly pipelineStore = inject(PipelineStore);
  readonly expenseStore = inject(ExpenseStore);
  readonly notificationStore = inject(NotificationStore);
  readonly inactivity = inject(InactivityService);

  readonly navItems = NAV_ITEMS;
  readonly user = this.authStore.user;
  readonly mobileNavOpen = signal(false);
  readonly notificationsOpen = signal(false);
  readonly isDark = signal(false);
  readonly currentPath = signal('/dashboard');

  readonly pageTitle = computed(() => {
    const path = this.currentPath();
    const match = NAV_ITEMS.find((i) => path.startsWith(i.path));
    return match?.label ?? 'SalesTrack Workspace';
  });

  constructor() {
    this.router.events
      .pipe(
        filter((e): e is NavigationEnd => e instanceof NavigationEnd),
        takeUntilDestroyed()
      )
      .subscribe((ev) => {
        this.currentPath.set(ev.urlAfterRedirects);
        this.notificationsOpen.set(false);
      });
  }

  async ngOnInit(): Promise<void> {
    this.currentPath.set(this.router.url);
    this.inactivity.start();
    // Single initial parallel fetch — subsequent navigations hit Signal caches (5-min TTL)
    await Promise.all([
      this.configStore.load(),
      this.pipelineStore.load(),
      this.expenseStore.load(),
      this.notificationStore.load(),
    ]);
  }

  async refreshAllStores(): Promise<void> {
    await Promise.all([
      this.configStore.load(true),
      this.pipelineStore.load(true),
      this.expenseStore.load(true),
      this.notificationStore.load(true),
    ]);
  }

  toggleTheme(): void {
    const nextDark = !this.isDark();
    this.isDark.set(nextDark);
    if (isPlatformBrowser(this.platformId)) {
      document.documentElement.setAttribute('data-theme', nextDark ? 'dark' : 'light');
    }
  }

  async signOut(): Promise<void> {
    this.configStore.invalidate();
    this.pipelineStore.invalidate();
    this.expenseStore.invalidate();
    this.notificationStore.invalidate();
    await this.authStore.signOut();
  }
}
