import { expect, type Invitation, test, uniqueEmail } from '../../../src/fixtures';

test('201: the admin invites one address', async ({ adminApi }) => {
  const email = uniqueEmail();
  const response = await adminApi.post('/api/invitations', { data: { emails: [email] } });

  expect(response.status()).toBe(201);
  const body: Invitation[] = await response.json();
  expect(body.map((item) => item.email)).toEqual([email]);
  await adminApi.delete(`/api/invitations/${body[0].id}`);
});

test('422: an address without a domain is refused', async ({ adminApi }) => {
  const response = await adminApi.post('/api/invitations', { data: { emails: ['anna@'] } });

  expect(response.status()).toBe(422);
  expect(((await response.json()) as { code: string }).code).toBe('VALIDATION_ERROR');
});
