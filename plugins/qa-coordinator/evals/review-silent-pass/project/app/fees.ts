const FEE_RATE = 0.05;
const MIN_FEE = 1;

export function transferFee(amount: number): number {
  return Math.max(amount * FEE_RATE, MIN_FEE);
}

export function formatEuro(value: number): string {
  return `€${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
