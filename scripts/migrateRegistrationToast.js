// Run once (safe to rerun) on the existing database before deploying the updated User model.
// No records are deleted, modified or copied; verified mobile numbers remain unchanged.
import '../src/config/env.js';
import sequelize from '../src/config/dbConfig.js';
import Sequelize from 'sequelize';
const { DataTypes } = Sequelize;
try {
  await sequelize.authenticate();
  const qi = sequelize.getQueryInterface();
  const columns = await qi.describeTable('users');
  if (!columns.mobile || !columns.mobile.allowNull) throw new Error('users.mobile must already support NULL. Stop and inspect the production schema.');
  if (!columns.unverified_mobile) await qi.addColumn('users','unverified_mobile',{type:DataTypes.STRING(20),allowNull:true});
  const indexes = await qi.showIndex('users');
  const unique = indexes.some(i=>i.unique && i.fields.length===1 && i.fields[0].attribute==='unverified_mobile');
  if (!unique) await qi.addIndex('users',['unverified_mobile'],{unique:true,name:'uq_users_unverified_mobile'});
  console.log('Registration migration complete: users.unverified_mobile ready; existing accounts unchanged.');
} catch(error) {
  console.error('Migration failed:',error.message);
  process.exitCode=1;
} finally { await sequelize.close(); }
