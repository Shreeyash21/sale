import { DestroyRef, Injectable, PLATFORM_ID, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { AuthStore } from '../stores/auth.store';

const IDLE_TIMEOUT_MS = 15 * 60 * 1000; // 15 minutes
const WARNING_THRESHOLD_MS = 60 * 1000; // warn 60s before logout

@Injectable({ providedIn: 'root' })
export class InactivityService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly authStore = inject(AuthStore);
  private readonly destroyRef = inject(DestroyRef);

  private readonly _warningVisible = signal(false);
  private readonly _secondsRemaining = signal(60);

  readonly warningVisible = this._warningVisible.asReadonly();
  readonly secondsRemaining = this._secondsRemaining.asReadonly();

  private lastActivityAt = Date.now();
  private checkInterval: ReturnType<typeof setInterval> | null = null;
  private started = false;

  start(): void {
    if (this.started || !isPlatformBrowser(this.platformId)) return;
    this.started = true;
    this.lastActivityAt = Date.now();

    const bumpActivity = () => {
      if (!this._warningVisible()) {
        this.lastActivityAt = Date.now();
      }
    };

    const events = ['mousemove', 'keydown', 'click', 'scroll', 'touchstart'];
    for (const ev of events) {
      window.addEventListener(ev, bumpActivity, { passive: true });
    }

    this.checkInterval = setInterval(() => {
      if (!this.authStore.isAuthenticated()) {
        this._warningVisible.set(false);
        this.lastActivityAt = Date.now();
        return;
      }
      const elapsed = Date.now() - this.lastActivityAt;
      const remaining = IDLE_TIMEOUT_MS - elapsed;
      if (remaining <= 0) {
        this._warningVisible.set(false);
        void this.authStore.signOut('Session signed out due to 15 minutes of inactivity.');
      } else if (remaining <= WARNING_THRESHOLD_MS) {
        this._warningVisible.set(true);
        this._secondsRemaining.set(Math.max(1, Math.ceil(remaining / 1000)));
      } else {
        this._warningVisible.set(false);
      }
    }, 1000);

    this.destroyRef.onDestroy(() => {
      for (const ev of events) {
        window.removeEventListener(ev, bumpActivity);
      }
      if (this.checkInterval) clearInterval(this.checkInterval);
    });
  }

  staySignedIn(): void {
    this.lastActivityAt = Date.now();
    this._warningVisible.set(false);
  }
}
