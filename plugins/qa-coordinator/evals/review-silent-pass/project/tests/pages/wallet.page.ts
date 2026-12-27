import type { Locator, Page } from '@playwright/test';

export class WalletPage {
  readonly balance: Locator;
  readonly fee: Locator;
  readonly status: Locator;
  readonly transactionRows: Locator;

  constructor(private readonly page: Page) {
    this.balance = page.getByTestId('wallet-balance');
    this.fee = page.getByTestId('transfer-fee');
    this.status = page.getByRole('status');
    this.transactionRows = page.getByRole('table', { name: 'Transactions' }).getByTestId('transaction-row');
  }

  async fillTransfer(to: string, amount: number): Promise<void> {
    await this.page.getByLabel('Recipient').fill(to);
    await this.page.getByLabel('Amount').fill(String(amount));
  }

  async sendTransfer(): Promise<void> {
    await this.page.getByRole('button', { name: 'Send' }).click();
  }
}
