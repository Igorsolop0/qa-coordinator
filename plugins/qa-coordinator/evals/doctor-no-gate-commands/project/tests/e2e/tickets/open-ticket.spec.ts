import { expect, test } from '../../../src/fixtures';

test('User opens a ticket and sees that it is not paid', async ({ ticketPage, ticket }) => {
  await ticketPage.open(ticket.id);
  await expect(ticketPage.charges).toHaveCount(0);
});
