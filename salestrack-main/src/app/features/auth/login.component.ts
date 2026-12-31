import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthStore } from '../../core/stores/auth.store';
import { ConfigStore } from '../../core/stores/config.store';

interface DemoQuickAccount {
  id: string;
  name: string;
  email: string;
  role: string;
  note: string;
}

const DEMO_ACCOUNTS: DemoQuickAccount[] = [
  {
    id: 'u-rep',
    name: 'Aarav Mehta',
    email: 'aarav.mehta@salestrack.in',
    role: 'Sales Representative',
    note: 'Assigned leads, deals, expense claims',
  },
  {
    id: 'u-mgr',
    name: 'Priya Nair',
    email: 'priya.nair@salestrack.in',
    role: 'Sales Manager',
    note: 'Team pipeline & Level 1 approvals (up to ₹10,000)',
  },
  {
    id: 'u-dir',
    name: 'Vikramaditya Rao',
    email: 'vikram.rao@salestrack.in',
    role: 'Senior Approver',
    note: 'Level 2 approvals (> ₹10,000) & Deal ROI',
  },
  {
    id: 'u-fin',
    name: 'Kavita Deshmukh',
    email: 'kavita.deshmukh@salestrack.in',
    role: 'Finance Executive',
    note: 'Reimbursement disbursement, Hold & Monthly Reports',
  },
  {
    id: 'u-admin',
    name: 'Rohan Kulkarni',
    email: 'rohan.kulkarni@salestrack.in',
    role: 'Admin',
    note: 'Users, thresholds, categories & audit logs',
  },
  {
    id: 'u-rep2',
    name: 'Ananya Iyer',
    email: 'ananya.iyer@salestrack.in',
    role: 'Sales Representative',
    note: 'Enforces first-login password reset guard',
  },
];

@Component({
  selector: 'app-login',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule],
  template: `
    <div class="min-h-screen bg-body text-primary flex items-center justify-center p-4 sm:p-8">
      <div class="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <!-- Left Sign-In Form -->
        <section class="lg:col-span-6 bg-card border border-border rounded-lg p-6 sm:p-8 flex flex-col justify-between">
          <div>
            <div class="mb-6">
              <p class="text-xs font-medium text-secondary">Enterprise Revenue &amp; Expense Control</p>
              <h1 class="text-2xl font-semibold text-primary mt-1">Sign in to SalesTrack</h1>
              <p class="text-sm text-secondary mt-2">
                Track leads, deal pipelines, and multi-level INR expense reimbursements in one unified workspace.
              </p>
            </div>

            @if (authStore.error()) {
              <div
                class="mb-4 px-3.5 py-2.5 rounded-md bg-error-muted text-on-error-muted text-sm border border-error"
                role="alert"
              >
                {{ authStore.error() }}
              </div>
            }

            @if (resetFeedback()) {
              <div class="mb-4 px-3.5 py-2.5 rounded-md bg-info-muted text-on-info-muted text-sm border border-info">
                {{ resetFeedback() }}
              </div>
            }

            @if (!showResetForm() && authStore.isLiveMode) {
              <div class="flex items-center gap-4 mb-4 text-sm">
                <button
                  type="button"
                  (click)="selectAuthMode('password')"
                  [class.text-accent]="authMode() === 'password'"
                  [class.font-semibold]="authMode() === 'password'"
                  class="text-secondary hover:underline"
                >
                  Password
                </button>
                <button
                  type="button"
                  (click)="selectAuthMode('otp')"
                  [class.text-accent]="authMode() === 'otp'"
                  [class.font-semibold]="authMode() === 'otp'"
                  class="text-secondary hover:underline"
                >
                  Email code
                </button>
              </div>
            }

            @if (!showResetForm()) {
              @if (authMode() === 'password' || !authStore.isLiveMode) {
                <form [formGroup]="loginForm" (ngSubmit)="submitLogin()" class="space-y-4">
                <div>
                  <label for="login-email" class="block text-sm font-medium text-primary mb-1">
                    Corporate Email
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    formControlName="email"
                    placeholder="name@salestrack.in"
                    class="w-full h-10 px-3 rounded-md border border-border-strong bg-surface text-primary text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                  />
                </div>

                <div>
                  <label for="login-password" class="block text-sm font-medium text-primary mb-1">
                    Password
                  </label>
                  <input
                    id="login-password"
                    type="password"
                    formControlName="password"
                    placeholder="Enter password"
                    class="w-full h-10 px-3 rounded-md border border-border-strong bg-surface text-primary text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                  />
                </div>

                <div class="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    (click)="showResetForm.set(true)"
                    class="text-xs font-medium text-accent hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>

                <button
                  type="submit"
                  [disabled]="authStore.loading() || loginForm.invalid"
                  class="w-full h-10 px-4 rounded-md bg-accent-bg text-on-accent text-sm font-medium hover:opacity-90 disabled:opacity-50 transition-opacity"
                >
                  {{ authStore.loading() ? 'Signing in...' : 'Sign In' }}
                </button>
                </form>
              } @else {
                <form [formGroup]="otpForm" (ngSubmit)="submitOtp()" class="space-y-4">
                  <div>
                    <label for="otp-email" class="block text-sm font-medium text-primary mb-1">
                      Corporate Email
                    </label>
                    <input
                      id="otp-email"
                      type="email"
                      formControlName="email"
                      (input)="onOtpEmailChange()"
                      placeholder="name@salestrack.in"
                      autocomplete="email"
                      class="w-full h-10 px-3 rounded-md border border-border-strong bg-surface text-primary text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                    />
                  </div>

                  @if (otpRequested()) {
                    <div>
                      <label for="otp-code" class="block text-sm font-medium text-primary mb-1">
                        Six-digit code
                      </label>
                      <input
                        id="otp-code"
                        type="text"
                        formControlName="code"
                        inputmode="numeric"
                        autocomplete="one-time-code"
                        maxlength="6"
                        placeholder="Enter the code from your email"
                        class="w-full h-10 px-3 rounded-md border border-border-strong bg-surface text-primary text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                      />
                    </div>
                  }

                  @if (otpFeedback()) {
                    <p class="text-sm text-success" role="status">{{ otpFeedback() }}</p>
                  }

                  <div class="flex items-center justify-between gap-3">
                    <button
                      type="button"
                      (click)="sendOtp()"
                      [disabled]="authStore.loading() || otpForm.controls.email.invalid || otpCooldown() > 0"
                      class="px-4 h-10 rounded-md border border-border-strong text-sm font-medium text-secondary hover:bg-overlay-hover disabled:opacity-50"
                    >
                      @if (otpCooldown() > 0) {
                        Resend in {{ otpCooldown() }}s
                      } @else {
                        {{ otpRequested() ? 'Resend code' : 'Send code' }}
                      }
                    </button>
                    @if (otpRequested()) {
                      <button
                        type="submit"
                        [disabled]="authStore.loading() || otpForm.controls.code.invalid"
                        class="px-4 h-10 rounded-md bg-accent-bg text-on-accent text-sm font-medium hover:opacity-90 disabled:opacity-50"
                      >
                        {{ authStore.loading() ? 'Verifying...' : 'Verify & Sign In' }}
                      </button>
                    }
                  </div>
                </form>
              }
            } @else {
              <form [formGroup]="resetForm" (ngSubmit)="submitReset()" class="space-y-4">
                <div>
                  <label for="reset-email" class="block text-sm font-medium text-primary mb-1">
                    Registered Corporate Email
                  </label>
                  <input
                    id="reset-email"
                    type="email"
                    formControlName="email"
                    placeholder="name@salestrack.in"
                    class="w-full h-10 px-3 rounded-md border border-border-strong bg-surface text-primary text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                  />
                </div>

                <div class="flex items-center gap-3">
                  <button
                    type="submit"
                    [disabled]="resetForm.invalid"
                    class="px-4 h-10 rounded-md bg-accent-bg text-on-accent text-sm font-medium hover:opacity-90 disabled:opacity-50"
                  >
                    Send Reset Link
                  </button>
                  <button
                    type="button"
                    (click)="showResetForm.set(false)"
                    class="px-4 h-10 rounded-md border border-border-strong text-sm font-medium text-secondary hover:bg-overlay-hover"
                  >
                    Back to Sign In
                  </button>
                </div>
              </form>
            }
          </div>

          <p class="text-xs text-secondary pt-6 border-t border-border mt-6">
            Role-based access control and 15-minute inactivity protection are enforced across all routes.
          </p>
        </section>

        <!-- Right Panel: Live Supabase Info OR Local Sandbox Switcher -->
        @if (!authStore.isLiveMode) {
          <section class="lg:col-span-6 bg-surface border border-border rounded-lg p-6 sm:p-8">
            <div class="mb-4">
              <h2 class="text-base font-semibold text-primary">Workspace Role Accounts (Local Mode)</h2>
              <p class="text-xs text-secondary mt-1">
                Select a role profile to evaluate RBAC views, approval thresholds, and first-login enforcement.
              </p>
            </div>

            <div class="divide-y divide-border border border-border rounded-md bg-card overflow-hidden">
              @for (acct of demoAccounts; track acct.id) {
                <button
                  type="button"
                  (click)="quickSignIn(acct.id)"
                  class="w-full text-left px-4 py-3 hover:bg-overlay-hover transition-colors flex items-center justify-between gap-4"
                >
                  <div class="min-w-0">
                    <p class="text-sm font-semibold text-primary truncate">
                      {{ acct.name }} · <span class="font-medium text-secondary">{{ acct.role }}</span>
                    </p>
                    <p class="text-xs text-secondary truncate mt-0.5">{{ acct.note }}</p>
                  </div>
                  <span class="text-xs font-medium text-accent whitespace-nowrap shrink-0">Enter</span>
                </button>
              }
            </div>
          </section>
        } @else {
          <section class="lg:col-span-6 bg-surface border border-border rounded-lg p-6 sm:p-8 flex flex-col justify-between space-y-6">
            <div class="space-y-4">
              <div>
                <p class="text-xs font-semibold text-success">Live Supabase Connected</p>
                <h2 class="text-base font-semibold text-primary mt-1">Enterprise Authentication &amp; RLS Active</h2>
                <p class="text-xs text-secondary mt-1.5 leading-relaxed">
                  Sign in with your Supabase Auth email and password. Role permissions, approval limits, and deal visibility are enforced directly by PostgreSQL Row-Level Security.
                </p>
              </div>

              <div class="border border-border rounded-md bg-card p-4 space-y-2 text-xs text-secondary">
                <p class="font-semibold text-primary">System Admin Checklist</p>
                <p>1. Ensure the user exists in Supabase Auth (Auto Confirm enabled) and has a matching row in <span class="font-code text-primary">public.users_profile</span>.</p>
                <p>2. Deploy the <span class="font-code text-primary">admin-create-user</span> Edge Function before provisioning new team members from Admin &amp; Audit.</p>
              </div>
            </div>

            <p class="text-xs text-secondary">
              First-time users provisioned by Admin will automatically complete password setup before accessing the workspace.
            </p>
          </section>
        }
      </div>
    </div>
  `,
})
export class LoginComponent implements OnInit, OnDestroy {
  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly authStore = inject(AuthStore);
  private readonly configStore = inject(ConfigStore);

  readonly demoAccounts = DEMO_ACCOUNTS;
  readonly showResetForm = signal(false);
  readonly resetFeedback = signal<string | null>(null);
  readonly authMode = signal<'password' | 'otp'>('password');
  readonly otpRequested = signal(false);
  readonly otpFeedback = signal<string | null>(null);
  readonly otpCooldown = signal(0);
  private otpTimer: ReturnType<typeof setInterval> | null = null;

  readonly loginForm = this.fb.nonNullable.group({
    email: [
      this.authStore.isLiveMode ? '' : 'aarav.mehta@salestrack.in',
      [Validators.required, Validators.email],
    ],
    password: [
      this.authStore.isLiveMode ? '' : 'SalesTrack@2026',
      [Validators.required, Validators.minLength(4)],
    ],
  });

  readonly resetForm = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
  });

  readonly otpForm = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
    code: ['', [Validators.required, Validators.pattern(/^\d{6}$/)]],
  });

  ngOnDestroy(): void {
    if (this.otpTimer !== null) clearInterval(this.otpTimer);
  }

  async ngOnInit(): Promise<void> {
    const existing = await this.authStore.ensureInitialized();
    if (existing) {
      await this.routeAfterAuth();
      return;
    }
    const autostart = this.route.snapshot.queryParamMap.get('autostart');
    if (autostart === '1') {
      await this.quickSignIn('u-rep');
    }
  }

  async submitLogin(): Promise<void> {
    if (this.loginForm.invalid) return;
    const { email, password } = this.loginForm.getRawValue();
    const ok = await this.authStore.signIn(email, password);
    if (ok) {
      await this.routeAfterAuth();
    }
  }

  selectAuthMode(mode: 'password' | 'otp'): void {
    this.authMode.set(mode);
    this.authStore.clearError();
    this.otpFeedback.set(null);
    if (mode === 'otp' && !this.otpForm.controls.email.value) {
      this.otpForm.controls.email.setValue(this.loginForm.controls.email.value);
    }
  }

  onOtpEmailChange(): void {
    this.otpRequested.set(false);
    this.otpFeedback.set(null);
    this.otpForm.controls.code.reset('');
  }

  async sendOtp(): Promise<void> {
    if (this.otpForm.controls.email.invalid) return;
    const retryAfter = await this.authStore.requestLoginOtp(this.otpForm.controls.email.value);
    if (retryAfter === null) return;
    this.otpRequested.set(true);
    this.otpFeedback.set(
      'If an active account exists for this email, a sign-in code will arrive shortly.'
    );
    this.startOtpCountdown(retryAfter);
  }

  async submitOtp(): Promise<void> {
    if (this.otpForm.invalid) return;
    const { email, code } = this.otpForm.getRawValue();
    const ok = await this.authStore.signInWithOtp(email, code);
    if (ok) await this.routeAfterAuth();
  }

  private startOtpCountdown(seconds: number): void {
    if (this.otpTimer !== null) clearInterval(this.otpTimer);
    this.otpCooldown.set(seconds);
    this.otpTimer = setInterval(() => {
      const remaining = this.otpCooldown();
      if (remaining <= 1) {
        this.otpCooldown.set(0);
        if (this.otpTimer !== null) clearInterval(this.otpTimer);
        this.otpTimer = null;
      } else {
        this.otpCooldown.set(remaining - 1);
      }
    }, 1000);
  }

  async quickSignIn(userId: string): Promise<void> {
    const ok = await this.authStore.signInAsDemo(userId);
    if (ok) {
      this.configStore.invalidate();
      await this.routeAfterAuth();
    }
  }

  async submitReset(): Promise<void> {
    if (this.resetForm.invalid) return;
    const { email } = this.resetForm.getRawValue();
    const res = await this.authStore.requestPasswordReset(email);
    this.resetFeedback.set(res.message);
    if (res.ok) {
      this.showResetForm.set(false);
    }
  }

  private async routeAfterAuth(): Promise<void> {
    if (this.authStore.mustChangePassword()) {
      await this.router.navigate(['/force-change-password']);
    } else {
      await this.router.navigate(['/dashboard']);
    }
  }
}
