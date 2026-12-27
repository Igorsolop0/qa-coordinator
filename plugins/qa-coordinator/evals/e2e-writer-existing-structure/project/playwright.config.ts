import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './specs',
  use: {
    baseURL: 'https://staging.paperleaf.example',
    testIdAttribute: 'data-qa',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop-guest', use: { ...devices['Desktop Chrome'] } },
    { name: 'desktop-member', use: { ...devices['Desktop Chrome'], storageState: '.sessions/member.json' } },
  ],
});
