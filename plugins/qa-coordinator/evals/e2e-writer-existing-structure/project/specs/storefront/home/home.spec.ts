import { expect, test } from '../../../pom/fixtures';

test('[C1001] Guest sees the featured books', async ({ shop }) => {
  await shop.home.open();
  await expect(shop.home.featured.getByTestId('book-card')).toHaveCount(4);
});
