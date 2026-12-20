import Sequelize from 'sequelize';
const {DataTypes:D}=Sequelize;
export default db=>db.define('DriverWallet',{
 driverId:{type:D.INTEGER.UNSIGNED,primaryKey:true},
 availableBalance:{type:D.DECIMAL(14,2),defaultValue:0},
 pendingPayoutBalance:{type:D.DECIMAL(14,2),defaultValue:0},
 totalEarned:{type:D.DECIMAL(14,2),defaultValue:0},
 currency:{type:D.CHAR(3),defaultValue:'INR'}
},{tableName:'driver_wallets',createdAt:false});
