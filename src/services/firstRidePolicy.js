// Count all non-cancelled bookings (completed or still reserved).
// The caller queries inside the booking transaction after locking the customer.
export function firstNAvailable(limit, bookedCount) {
 if(!Number.isSafeInteger(limit)||limit<1||limit>100)return false;
 const count=Number(bookedCount);
 return Number.isSafeInteger(count)&&count>=0&&count<limit;
}
