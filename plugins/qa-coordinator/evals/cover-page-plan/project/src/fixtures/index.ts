import { randomUUID } from 'node:crypto';
import { type APIRequestContext, test as base, expect, type Page } from '@playwright/test';
import { InvitationsPage } from '../pages/invitations.page';

export interface Invitation {
  id: number;
  email: string;
  expiresOn: string;
}

export const uniqueEmail = (): string => `qa-pw-${randomUUID()}@example.test`;

interface Fixtures {
  /** Signed in as the `admin` account from `.env`. */
  adminApi: APIRequestContext;
  /** A browser page with the admin's session. */
  adminPage: Page;
  invitationsPage: InvitationsPage;
  /** A pending invitation, cancelled after the test. */
  invitation: Invitation;
}

export const test = base.extend<Fixtures>({
  adminApi: async ({ playwright, baseURL }, use) => {
    const guest = await playwright.request.newContext({ baseURL });
    const login = await guest.post('/api/login', {
      data: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD },
    });
    expect(login.status(), 'the admin could not sign in').toBe(200);
    const { token } = (await login.json()) as { token: string };
    const api = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { Authorization: `Bearer ${token}` } });
    await use(api);
    await api.dispose();
    await guest.dispose();
  },

  adminPage: async ({ page }, use) => {
    const login = await page.request.post('/api/login', {
      data: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD, cookie: true },
    });
    expect(login.status(), 'the admin could not sign in').toBe(200);
    await use(page);
  },

  invitationsPage: async ({ adminPage }, use) => {
    await use(new InvitationsPage(adminPage));
  },

  invitation: async ({ adminApi }, use) => {
    const sent = await adminApi.post('/api/invitations', { data: { emails: [uniqueEmail()] } });
    expect(sent.status(), 'the invitation was not sent').toBe(201);
    const [invitation] = (await sent.json()) as Invitation[];
    await use(invitation);
    await adminApi.delete(`/api/invitations/${invitation.id}`);
  },
});

export { expect };
