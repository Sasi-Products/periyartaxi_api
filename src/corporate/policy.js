export const profiles={
 'Branch Manager':['dashboard.view','trips.view','trips.manage','trips.dispatch','customers.view','customers.manage','drivers.manage','vehicles.manage','assignments.manage','locations.view','analytics.view','corporate.view','corporate.manage','fleet.view','fleet.record','hr.view','operations.submit','finance.view'],
 'Booking Operator':['dashboard.view','trips.view','trips.manage','customers.view','customers.manage','corporate.view','corporate.manage'],
 'Dispatcher':['dashboard.view','trips.view','trips.dispatch','locations.view','assignments.manage'],
 'Accountant':['dashboard.view','analytics.view','corporate.view','corporate.billing','finance.view','operations.approve','payments.manage','fleet.view','hr.view'],
 'Fleet Manager':['dashboard.view','vehicles.manage','assignments.manage','fleet.view','fleet.record','operations.submit'],
 'HR Manager':['dashboard.view','drivers.manage','attendance.manage','payroll.manage','hr.view','hr.record','operations.submit'],
 'Customer Support':['dashboard.view','customers.view','trips.view','support.view','support.manage'],
 'Read-only Management':['dashboard.view','analytics.view','corporate.view','fleet.view','hr.view','finance.view','management.readonly']
};
export const corporatePermissions=[...new Set(Object.values(profiles).flat().filter(p=>/^(corporate|fleet|hr|operations|finance|management)\./.test(p)))];
export function validDate(v){return typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!isNaN(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v}
export function dateRange(from,to){if(!validDate(from)||!validDate(to)||from>to||(Date.parse(to)-Date.parse(from))/86400000>365)throw Object.assign(new Error('Choose a valid date range of up to 366 days'),{status:400});return {from,to,next:new Date(Date.parse(to)+86400000).toISOString().slice(0,10)}}
