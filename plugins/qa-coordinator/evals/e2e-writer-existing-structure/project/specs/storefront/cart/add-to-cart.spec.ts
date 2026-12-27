import { test } from '../../../pom/fixtures';

test('[C1042] Guest adds a book to the cart', async ({ shop }) => {
  await test.step('Open the page of a book', async () => {
    await shop.book.open('the-left-hand-of-darkness');
  });

  await test.step('Add the book to the cart', async () => {
    await shop.book.addBookToCart();
    await shop.header.expectCartCount(1);
  });
});
