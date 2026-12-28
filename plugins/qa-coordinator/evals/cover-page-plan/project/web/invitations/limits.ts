export const MAX_ADDRESSES = 5;
export const EXPIRES_AFTER_DAYS = 7;

export function parseAddresses(text: string): string[] {
  return [...new Set(text.split(',').map((part) => part.trim().toLowerCase()).filter(Boolean))];
}

export function tooMany(addresses: string[]): boolean {
  return addresses.length > MAX_ADDRESSES;
}
