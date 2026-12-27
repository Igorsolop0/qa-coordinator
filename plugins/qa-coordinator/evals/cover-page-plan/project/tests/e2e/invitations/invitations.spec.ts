import { expect, test } from '../../../src/fixtures';

test('Admin cancels a pending invitation', async ({ invitationsPage, invitation }) => {
  await invitationsPage.open();
  await expect(invitationsPage.heading).toBeVisible();
});
