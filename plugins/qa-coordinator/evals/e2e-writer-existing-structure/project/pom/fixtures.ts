import { test as base } from '@playwright/test';
import { BookPage } from './pages/book.page';
import { HomePage } from './pages/home.page';
import { HeaderWidget } from './widgets/header.widget';
import { SignInDialog } from './widgets/sign-in-dialog.widget';

export interface Shop {
  home: HomePage;
  book: BookPage;
  header: HeaderWidget;
  signInDialog: SignInDialog;
}

export const test = base.extend<{ shop: Shop }>({
  shop: async ({ page }, use) => {
    await use({
      home: new HomePage(page),
      book: new BookPage(page),
      header: new HeaderWidget(page.getByTestId('header')),
      signInDialog: new SignInDialog(page.getByTestId('sign-in-dialog')),
    });
  },
});

export { expect } from '@playwright/test';
