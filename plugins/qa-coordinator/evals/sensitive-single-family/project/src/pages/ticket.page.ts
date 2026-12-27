import { expect, type Page } from '@playwright/test';

export class TicketPage {
  constructor(private readonly page: Page) {}

  async open(id: number): Promise<void> {
    const response = await this.page.goto(`/tickets/${id}`);
    expect(response?.status(), 'the ticket page did not open').toBe(200);
  }

  async payForPriority(): Promise<void> {
    await this.page.getByRole('button', { name: 'Make it a priority' }).click();
    await this.page.getByRole('dialog', { name: 'Payment' }).getByRole('button', { name: 'Pay with saved card' }).click();
  }

  get paymentStatus() {
    return this.page.getByRole('status');
  }

  get charges() {
    return this.page.getByRole('list', { name: 'Charges' }).getByRole('listitem');
  }
}
