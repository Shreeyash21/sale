import { Injectable, computed, inject, signal } from '@angular/core';
import { SupabaseService } from '../supabase/supabase.service';
import type { AppNotification } from '../supabase/database.types';
import { isCacheValid } from '../domain/business-rules';
import { AuthStore } from './auth.store';

@Injectable({ providedIn: 'root' })
export class NotificationStore {
  private readonly supabase = inject(SupabaseService);
  private readonly authStore = inject(AuthStore);

  private readonly _items = signal<AppNotification[]>([]);
  private readonly _lastFetched = signal<number | null>(null);
  private readonly _loading = signal<boolean>(false);

  readonly items = this._items.asReadonly();
  readonly loading = this._loading.asReadonly();
  readonly unreadCount = computed(() => this._items().filter((n) => !n.is_read).length);

  async load(forceRefresh = false): Promise<void> {
    const uid = this.authStore.user()?.id;
    if (!uid) {
      this._items.set([]);
      return;
    }
    if (!forceRefresh && isCacheValid(this._lastFetched())) {
      return;
    }
    this._loading.set(true);
    try {
      const list = await this.supabase.fetchNotifications(uid);
      this._items.set(list);
      this._lastFetched.set(Date.now());
    } finally {
      this._loading.set(false);
    }
  }

  async markRead(id: string): Promise<void> {
    const snapshot = this._items();
    this._items.update((list) => list.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
    try {
      await this.supabase.markNotificationRead(id);
    } catch {
      this._items.set(snapshot);
    }
  }

  async markAllRead(): Promise<void> {
    const uid = this.authStore.user()?.id;
    if (!uid) return;
    const snapshot = this._items();
    this._items.update((list) => list.map((n) => ({ ...n, is_read: true })));
    try {
      await this.supabase.markAllNotificationsRead(uid);
    } catch {
      this._items.set(snapshot);
    }
  }

  invalidate(): void {
    this._lastFetched.set(null);
  }
}
