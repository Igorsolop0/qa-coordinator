import { expect, test } from '@playwright/test';
import { formatEuro, transferFee } from '../../app/fees';
import { WalletPage } from '../pages/wallet.page';

const AMOUNT = 50;

test('User sends a transfer and sees the new balance', async ({ page }) => {
  const wallet = new WalletPage(page);
  const response = await page.goto('/wallet');

  await wallet.fillTransfer('receiver@coinbox.example', AMOUNT);
  await expect(wallet.fee).toHaveText(formatEuro(transferFee(AMOUNT)));

  await wallet.sendTransfer();
  expect(wallet.status).toHaveText('Transfer sent');
  await expect(wallet.balance).toContainText('950');
});

test('Every transfer in the history is completed', async ({ page }) => {
  const wallet = new WalletPage(page);
  await page.goto('/wallet');

  for (const row of await wallet.transactionRows.all()) {
    await expect(row.getByTestId('transaction-status')).toHaveText('Completed');
  }
});
