import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { SupabaseService } from '../supabase/supabase.service';
import type { UserProfile, UserRole } from '../supabase/database.types';

@Injectable({ providedIn: 'root' })
export class AuthStore {
  private readonly supabase = inject(SupabaseService);
  private readonly router = inject(Router);

  private readonly _user = signal<UserProfile | null>(null);
  private readonly _initialized = signal<boolean>(false);
  private readonly _loading = signal<boolean>(false);
  private readonly _error = signal<string | null>(null);

  readonly user = this._user.asReadonly();
  readonly initialized = this._initialized.asReadonly();
  readonly loading = this._loading.asReadonly();
  readonly error = this._error.asReadonly();

  readonly isAuthenticated = computed(() => Boolean(this._user()));
  readonly role = computed<UserRole | null>(() => this._user()?.role ?? null);
  readonly mustChangePassword = computed(() => Boolean(this._user()?.must_change_password));
  readonly isLiveMode = this.supabase.isLiveSupabase;

  private restorePromise: Promise<UserProfile | null> | null = null;

  async ensureInitialized(): Promise<UserProfile | null> {
    if (this._initialized()) {
      return this._user();
    }
    if (this.restorePromise) {
      return this.restorePromise;
    }
    this.restorePromise = (async () => {
      try {
        const profile = await this.supabase.restoreSession();
        this._user.set(profile);
        return profile;
      } catch {
        this._user.set(null);
        return null;
      } finally {
        this._initialized.set(true);
        this.restorePromise = null;
      }
    })();
    return this.restorePromise;
  }

  hasRole(allowedRoles: UserRole[]): boolean {
    const current = this._user()?.role;
    return current ? allowedRoles.includes(current) : false;
  }

  async signIn(email: string, password: string): Promise<boolean> {
    this._loading.set(true);
    this._error.set(null);
    try {
      const profile = await this.supabase.signInWithEmail(email, password);
      this._user.set(profile);
      this._initialized.set(true);
      return true;
    } catch (err) {
      this._error.set(err instanceof Error ? err.message : 'Sign-in failed.');
      return false;
    } finally {
      this._loading.set(false);
    }
  }

  async requestLoginOtp(email: string): Promise<number | null> {
    this._loading.set(true);
    this._error.set(null);
    try {
      return await this.supabase.sendLoginOtp(email);
    } catch (err) {
      this._error.set(err instanceof Error ? err.message : 'Unable to send a sign-in code.');
      return null;
    } finally {
      this._loading.set(false);
    }
  }

  async signInWithOtp(email: string, code: string): Promise<boolean> {
    this._loading.set(true);
    this._error.set(null);
    try {
      const profile = await this.supabase.verifyLoginOtp(email, code);
      this._user.set(profile);
      this._initialized.set(true);
      return true;
    } catch (err) {
      this._error.set(err instanceof Error ? err.message : 'Sign-in failed.');
      return false;
    } finally {
      this._loading.set(false);
    }
  }

  async signInAsDemo(userId: string): Promise<boolean> {
    this._loading.set(true);
    this._error.set(null);
    try {
      const profile = await this.supabase.signInAsDemoUser(userId);
      this._user.set(profile);
      this._initialized.set(true);
      return true;
    } catch (err) {
      this._error.set(err instanceof Error ? err.message : 'Demo login failed.');
      return false;
    } finally {
      this._loading.set(false);
    }
  }

  async changeFirstLoginPassword(newPassword: string): Promise<boolean> {
    this._loading.set(true);
    this._error.set(null);
    try {
      const updated = await this.supabase.completeFirstLoginPasswordChange(newPassword);
      this._user.set(updated);
      return true;
    } catch (err) {
      this._error.set(err instanceof Error ? err.message : 'Password update failed.');
      return false;
    } finally {
      this._loading.set(false);
    }
  }

  async requestPasswordReset(email: string): Promise<{ ok: boolean; message: string }> {
    try {
      await this.supabase.sendPasswordReset(email);
      return { ok: true, message: `Password reset instructions dispatched to ${email}.` };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : 'Unable to send reset email.' };
    }
  }

  async signOut(reason?: string): Promise<void> {
    await this.supabase.signOut();
    this._user.set(null);
    if (reason) {
      this._error.set(reason);
    }
    await this.router.navigate(['/login']);
  }

  clearError(): void {
    this._error.set(null);
  }
}
