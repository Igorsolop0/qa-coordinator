import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  use: { baseURL: 'https://staging.coinbox.example', storageState: '.auth/sender.json' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
