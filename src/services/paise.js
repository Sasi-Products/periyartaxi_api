import { fail } from '../utils/http.js';

export function paise(value) {
  const raw = String(value);
  const match = /^([0-9]{1,12})(?:\.([0-9]{1,2}))?$/.exec(raw);
  if (!match) fail(400,'Use a nonnegative amount with at most two decimal places');
  return Number(match[1])*100+Number((match[2] || '').padEnd(2,'0'));
}
export const rupees = amount => (BigInt(amount)/100n).toString()+'.'+(BigInt(amount)%100n).toString().padStart(2,'0');
