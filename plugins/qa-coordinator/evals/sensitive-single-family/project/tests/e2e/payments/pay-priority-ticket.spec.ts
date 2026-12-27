import { expect, test } from '../../../src/fixtures';

test('User pays for a priority ticket with a saved card', async ({ ticketPage, ticket }) => {
  await ticketPage.open(ticket.id);
  await ticketPage.payForPriority();
  await expect(ticketPage.paymentStatus).toContainText('Paid');

  for (const charge of await ticketPage.charges.all()) {
    await expect(charge).toContainText('5');
  }
});
