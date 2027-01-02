import db from '../src/config/dbConfig.js';
try {
 const [rows]=await db.query("SHOW COLUMNS FROM attached_vehicle_owners LIKE 'partner_details'");
 if(!rows.length){await db.query('ALTER TABLE attached_vehicle_owners ADD COLUMN partner_details JSON NULL');console.log('Added partner_details');}
 else console.log('partner_details already exists — no change');
} finally {await db.close();}
