import { expect } from '@playwright/test';
import { Widget } from '../widget';

export class HeaderWidget extends Widget {
  readonly signInButton = this.root.getByTestId('header-sign-in');
  readonly cartCount = this.root.getByTestId('header-cart-count');

  async expectCartCount(count: number): Promise<void> {
    await expect(this.cartCount).toHaveText(String(count));
  }
}
