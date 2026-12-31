import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthStore } from '../stores/auth.store';
import type { UserRole } from '../supabase/database.types';

export const authGuard: CanActivateFn = async () => {
  const auth = inject(AuthStore);
  const router = inject(Router);
  const user = await auth.ensureInitialized();
  if (!user) {
    return router.createUrlTree(['/login']);
  }
  return true;
};

export const passwordChangeGuard: CanActivateFn = async () => {
  const auth = inject(AuthStore);
  const router = inject(Router);
  const user = await auth.ensureInitialized();
  if (!user) {
    return router.createUrlTree(['/login']);
  }
  if (user.must_change_password) {
    return router.createUrlTree(['/force-change-password']);
  }
  return true;
};

export function roleGuard(allowedRoles: UserRole[]): CanActivateFn {
  return async () => {
    const auth = inject(AuthStore);
    const router = inject(Router);
    const user = await auth.ensureInitialized();
    if (!user) {
      return router.createUrlTree(['/login']);
    }
    if (user.must_change_password) {
      return router.createUrlTree(['/force-change-password']);
    }
    if (!allowedRoles.includes(user.role)) {
      return router.createUrlTree(['/dashboard']);
    }
    return true;
  };
}
