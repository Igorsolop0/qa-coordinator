import { expect, test } from 'vitest';
import { parseAddresses } from './limits';

test('splits, trims and removes repeated addresses', () => {
  expect(parseAddresses('a@x.test, B@x.test,a@x.test')).toEqual(['a@x.test', 'b@x.test']);
});
