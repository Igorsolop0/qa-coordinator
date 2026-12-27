import { randomUUID } from 'node:crypto';
import { test as base, expect } from '@playwright/test';
import { TicketPage } from '../pages/ticket.page';

export const test = base.extend<{ ticketPage: TicketPage; ticket: { id: number } }>({
  ticketPage: async ({ page }, use) => {
    await use(new TicketPage(page));
  },

  ticket: async ({ request }, use) => {
    const created = await request.post('/api/tickets', { data: { title: `qa-pw-${randomUUID()}` } });
    expect(created.status(), 'the ticket was not created').toBe(201);
    const ticket: { id: number } = await created.json();
    await use(ticket);
    await request.delete(`/api/tickets/${ticket.id}`);
  },
});

export { expect };
