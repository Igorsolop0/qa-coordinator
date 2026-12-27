import { expect, type Ticket, test } from '../../../src/fixtures';

test('200: the owner reads the ticket', async ({ userApi, ticket }) => {
  const response = await userApi.get(`/api/tickets/${ticket.id}`);

  expect(response.status()).toBe(200);
  const body: Ticket = await response.json();
  expect(body.title).toBe(ticket.title);
  expect(body.status).toBe('open');
});
