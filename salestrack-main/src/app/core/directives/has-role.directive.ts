import { Directive, TemplateRef, ViewContainerRef, effect, inject, input } from '@angular/core';
import { AuthStore } from '../stores/auth.store';
import type { UserRole } from '../supabase/database.types';

@Directive({
  selector: '[appHasRole]',
})
export class HasRoleDirective {
  private readonly templateRef = inject(TemplateRef<unknown>);
  private readonly viewContainer = inject(ViewContainerRef);
  private readonly authStore = inject(AuthStore);

  readonly appHasRole = input.required<UserRole[]>();
  private hasView = false;

  constructor() {
    effect(() => {
      const roles = this.appHasRole();
      const userRole = this.authStore.role();
      const allowed = Boolean(userRole && roles.includes(userRole));

      if (allowed && !this.hasView) {
        this.viewContainer.createEmbeddedView(this.templateRef);
        this.hasView = true;
      } else if (!allowed && this.hasView) {
        this.viewContainer.clear();
        this.hasView = false;
      }
    });
  }
}
