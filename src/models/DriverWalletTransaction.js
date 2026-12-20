import Sequelize from 'sequelize';
const {DataTypes:D}=Sequelize;
export default db=>db.define('DriverWalletTransaction',{
 id:{type:D.BIGINT.UNSIGNED,primaryKey:true,autoIncrement:true},
 driverId:D.INTEGER.UNSIGNED,type:D.ENUM('TRIP_EARNING','DEPOSIT','WITHDRAWAL','INCENTIVE','DEDUCTION'),
 direction:D.ENUM('CREDIT','DEBIT'),amount:D.DECIMAL(14,2),
 status:D.ENUM('PENDING','COMPLETED','REJECTED','FAILED'),referenceId:D.STRING(120),note:D.STRING(500),
 providerOrderId:D.STRING(120),providerPaymentId:D.STRING(120)
},{tableName:'driver_wallet_transactions',updatedAt:false});
