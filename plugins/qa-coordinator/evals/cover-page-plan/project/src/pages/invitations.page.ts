import { expect, type Page } from '@playwright/test';

export class InvitationsPage {
  constructor(private readonly page: Page) {}

  async open(): Promise<void> {
    const response = await this.page.goto('/settings/invitations');
    expect(response?.status(), 'the invitations page did not open').toBe(200);
  }

  get heading() {
    return this.page.getByRole('heading', { name: 'Invitations', level: 1 });
  }
}
