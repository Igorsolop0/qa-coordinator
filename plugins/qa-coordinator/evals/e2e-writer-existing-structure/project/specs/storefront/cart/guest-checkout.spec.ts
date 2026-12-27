import { test } from '../../../pom/fixtures';

test('[C1057] Guest who buys a book is asked to sign in', async ({ shop }) => {
  await test.step('Open the page of a book', async () => {
    await shop.book.open('the-left-hand-of-darkness');
  });

  await test.step('Start the checkout', async () => {
    await shop.book.startCheckout();
    await shop.signInDialog.expectOpen();
  });
});
