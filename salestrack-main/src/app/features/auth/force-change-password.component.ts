import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthStore } from '../../core/stores/auth.store';

@Component({
  selector: 'app-force-change-password',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule],
  template: `
    <div class="min-h-screen bg-body text-primary flex items-center justify-center p-4">
      <section class="w-full max-w-md bg-card border border-border rounded-lg p-6 sm:p-8 space-y-5">
        <div>
          <p class="text-xs font-medium text-secondary">First-Login Security Policy</p>
          <h1 class="text-xl font-semibold text-primary mt-1">Update Temporary Password</h1>
          <p class="text-sm text-secondary mt-1.5">
            Signed in as <span class="font-medium text-primary">{{ authStore.user()?.full_name }}</span>.
            You must set a permanent password (minimum 8 characters) before accessing SalesTrack.
          </p>
        </div>

        @if (localError() || authStore.error()) {
          <div class="px-3.5 py-2.5 rounded-md bg-error-muted text-on-error-muted text-sm border border-error" role="alert">
            {{ localError() || authStore.error() }}
          </div>
        }

        <form [formGroup]="form" (ngSubmit)="submit()" class="space-y-4">
          <div>
            <label for="new-pw" class="block text-sm font-medium text-primary mb-1">New Password</label>
            <input
              id="new-pw"
              type="password"
              formControlName="newPassword"
              placeholder="At least 8 characters"
              class="w-full h-10 px-3 rounded-md border border-border-strong bg-surface text-primary text-sm focus:outline-none focus:ring-2 focus:ring-accent"
            />
          </div>

          <div>
            <label for="confirm-pw" class="block text-sm font-medium text-primary mb-1">Confirm Password</label>
            <input
              id="confirm-pw"
              type="password"
              formControlName="confirmPassword"
              placeholder="Re-enter new password"
              class="w-full h-10 px-3 rounded-md border border-border-strong bg-surface text-primary text-sm focus:outline-none focus:ring-2 focus:ring-accent"
            />
          </div>

          <div class="flex items-center justify-between gap-3 pt-2">
            <button
              type="button"
              (click)="authStore.signOut()"
              class="px-4 h-10 rounded-md border border-border-strong text-sm font-medium text-secondary hover:bg-overlay-hover"
            >
              Sign Out
            </button>
            <button
              type="submit"
              [disabled]="authStore.loading() || form.invalid"
              class="px-5 h-10 rounded-md bg-accent-bg text-on-accent text-sm font-medium hover:opacity-90 disabled:opacity-50"
            >
              {{ authStore.loading() ? 'Updating...' : 'Save & Continue' }}
            </button>
          </div>
        </form>
      </section>
    </div>
  `,
})
export class ForceChangePasswordComponent {
  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  readonly authStore = inject(AuthStore);

  readonly localError = signal<string | null>(null);

  readonly form = this.fb.nonNullable.group({
    newPassword: ['', [Validators.required, Validators.minLength(8)]],
    confirmPassword: ['', [Validators.required, Validators.minLength(8)]],
  });

  async submit(): Promise<void> {
    this.localError.set(null);
    const { newPassword, confirmPassword } = this.form.getRawValue();
    if (newPassword !== confirmPassword) {
      this.localError.set('Passwords do not match.');
      return;
    }
    const ok = await this.authStore.changeFirstLoginPassword(newPassword);
    if (ok) {
      await this.router.navigate(['/dashboard']);
    }
  }
}
