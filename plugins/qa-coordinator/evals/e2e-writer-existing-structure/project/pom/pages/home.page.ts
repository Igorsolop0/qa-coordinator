import { expect, type Page } from '@playwright/test';
import { Widget } from '../widget';

export class HomePage extends Widget {
  readonly featured = this.root.getByTestId('home-featured');

  constructor(private readonly page: Page) {
    super(page.getByTestId('home'));
  }

  async open(): Promise<void> {
    const response = await this.page.goto('/');
    expect(response?.status(), 'the home page did not open').toBe(200);
    await expect(this.featured).toBeVisible();
  }
}
