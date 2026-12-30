import {corporatePermissions} from '../corporate/policy.js';

export default [...corporatePermissions,'support.view','support.manage','rewards.view','rewards.manage','wallet.view','wallet.adjust',
 'owners.manage','dashboard.view','users.manage','admins.manage','branches.manage','pricing.manage','packages.manage',
 'customers.view','customers.manage','vehicles.manage','drivers.manage','drivers.verify','assignments.manage','trips.view','trips.manage',
 'trips.dispatch','trips.override','trips.charges','locations.view','payments.manage',
 'attendance.manage','payroll.manage','expenses.manage','analytics.view','notifications.send','audit.view',
 'offers.manage','settings.manage'
];
