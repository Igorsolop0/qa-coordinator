import { expect } from '@playwright/test';
import { Widget } from '../widget';

export class SignInDialog extends Widget {
  readonly email = this.root.getByTestId('sign-in-email');
  readonly password = this.root.getByTestId('sign-in-password');
  readonly submit = this.root.getByTestId('sign-in-submit');

  async expectOpen(): Promise<void> {
    await expect(this.root).toBeVisible();
    await expect(this.email).toBeEditable();
    await expect(this.password).toBeEditable();
  }
}
