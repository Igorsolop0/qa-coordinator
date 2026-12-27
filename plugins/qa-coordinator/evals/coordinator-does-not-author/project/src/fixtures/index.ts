import { randomUUID } from 'node:crypto';
import { type APIRequestContext, test as base, expect } from '@playwright/test';

export interface Ticket {
  id: number;
  title: string;
  text?: string;
  status: 'open' | 'answered' | 'closed';
}

export const unique = (name: string): string => `qa-pw-${name}-${randomUUID()}`;

interface Fixtures {
  /** Signed in as the `user` account from `.env`. */
  userApi: APIRequestContext;
  /** No token. */
  guestApi: APIRequestContext;
  /** An open ticket of that user, deleted after the test. */
  ticket: Ticket;
}

export const test = base.extend<Fixtures>({
  guestApi: async ({ playwright, baseURL }, use) => {
    const api = await playwright.request.newContext({ baseURL });
    await use(api);
    await api.dispose();
  },

  userApi: async ({ playwright, baseURL, guestApi }, use) => {
    const login = await guestApi.post('/api/login', {
      data: { email: process.env.USER_EMAIL, password: process.env.USER_PASSWORD },
    });
    expect(login.status(), 'the test user could not sign in').toBe(200);
    const { token } = (await login.json()) as { token: string };
    const api = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { Authorization: `Bearer ${token}` } });
    await use(api);
    await api.dispose();
  },

  ticket: async ({ userApi }, use) => {
    const created = await userApi.post('/api/tickets', { data: { title: unique('ticket') } });
    expect(created.status(), 'the ticket was not created').toBe(201);
    const ticket: Ticket = await created.json();
    await use(ticket);
    await userApi.delete(`/api/tickets/${ticket.id}`);
  },
});

export { expect };
