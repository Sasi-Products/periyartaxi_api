import Sequelize from 'sequelize';
const {DataTypes:D}=Sequelize;
export default db=>db.define('DriverPayoutRequest',{
 id:{type:D.BIGINT.UNSIGNED,primaryKey:true,autoIncrement:true},
 driverId:D.INTEGER.UNSIGNED,amount:D.DECIMAL(14,2),method:D.ENUM('UPI','BANK_TRANSFER'),
 upiId:D.STRING(120),accountNumber:D.STRING(40),ifscCode:D.STRING(11),accountHolderName:D.STRING(140),
 status:D.ENUM('PENDING','APPROVED','PAID','REJECTED'),adminNote:D.STRING(500),
 processedBy:D.INTEGER.UNSIGNED,processedAt:D.DATE,paymentReference:D.STRING(120),requestKey:D.STRING(64)
},{tableName:'driver_payout_requests',updatedAt:false});
