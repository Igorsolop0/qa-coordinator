import { expect, type Page } from '@playwright/test';
import { Widget } from '../widget';

export class BookPage extends Widget {
  readonly addToCart = this.root.getByTestId('book-add-to-cart');
  readonly buyNow = this.root.getByTestId('book-buy-now');

  constructor(private readonly page: Page) {
    super(page.getByTestId('book'));
  }

  async open(slug: string): Promise<void> {
    const response = await this.page.goto(`/books/${slug}`);
    expect(response?.status(), `the page of ${slug} did not open`).toBe(200);
    await expect(this.addToCart).toBeEnabled();
  }

  async addBookToCart(): Promise<void> {
    await this.addToCart.click();
  }

  async startCheckout(): Promise<void> {
    await this.buyNow.click();
  }
}
