import '../src/config/env.js';
import { sequelize, Branch, Ride } from '../src/models/index.js';

const qi=sequelize.getQueryInterface();
async function addMissing(table,model,key){
  const field=model.getAttributes()[key];
  const dbColumn=field.field || key;
  const existing=await qi.describeTable(table);
  if(existing[dbColumn]) {console.log('Exists:',table+'.'+dbColumn);return;}
  await qi.addColumn(table,dbColumn,{type:field.type,allowNull:true});
  console.log('Added:',table+'.'+dbColumn);
}
try {
  await sequelize.authenticate();
  for(const key of ['depotLat','depotLng','depotAddress']) await addMissing('branches',Branch,key);
  for(const key of ['actualDropoff','depotEmptyPickupKm','depotPassengerKm','depotEmptyReturnKm','depotBillableKm','depotDistanceStatus']) await addMissing('rides',Ride,key);
  console.log('Depot distance migration complete. Historical rides remain unchanged.');
} catch(error){
  console.error('Depot migration failed:',error);
  process.exitCode=1;
} finally {await sequelize.close();}
