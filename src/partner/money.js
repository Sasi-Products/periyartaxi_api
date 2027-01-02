export function parsePaise(value){
 const s=String(value);
 if(!/^\d{1,7}(\.\d{1,2})?$/.test(s))throw Object.assign(new Error('Enter a valid amount with up to two decimals'),{status:400});
 const [w,f='']=s.split('.');return BigInt(w)*100n+BigInt(f.padEnd(2,'0'));
}
export const formatPaise=n=>{n=BigInt(n);const sign=n<0n?'-':'';if(n<0n)n=-n;return sign+(n/100n)+'.'+String(n%100n).padStart(2,'0');};
export function commissionSplit(total,commission){total=BigInt(total);commission=BigInt(commission);if(commission<0n||total<commission)throw new Error('Invalid commission split');return {partner:commission,driver:total-commission};}
