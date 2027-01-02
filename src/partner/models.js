import Sequelize from 'sequelize';
const {DataTypes:D}=Sequelize;
export function partnerModels(db){
 const table=(name,columns,options={})=>db.define(name,columns,{tableName:options.tableName,underscored:true,...options});
 const Account=table('PartnerAccount',{ownerId:{type:D.INTEGER,primaryKey:true},passwordHash:{type:D.STRING(100),allowNull:false},version:{type:D.INTEGER,allowNull:false,defaultValue:1},active:{type:D.BOOLEAN,defaultValue:true,allowNull:false}},{tableName:'partner_accounts'});
 const Entry=table('PartnerWalletEntry',{ownerId:{type:D.INTEGER,allowNull:false},rideId:D.INTEGER,reference:{type:D.STRING(100),allowNull:false,unique:true},kind:{type:D.STRING(32),allowNull:false},amountPaise:{type:D.BIGINT,allowNull:false},note:D.STRING(500),actorId:D.INTEGER},{tableName:'partner_wallet_entries',updatedAt:false});
 for(const event of ['beforeUpdate','beforeDestroy','beforeBulkUpdate','beforeBulkDestroy'])Entry.addHook(event,()=>{throw Object.assign(new Error('Partner wallet entries are append-only'),{status:409});});
 const Topup=table('PartnerTopup',{ownerId:{type:D.INTEGER,allowNull:false},amountPaise:{type:D.BIGINT,allowNull:false},method:{type:D.STRING(12),allowNull:false},reference:{type:D.STRING(80),allowNull:false,unique:true},requestKey:{type:D.STRING(64),allowNull:false,unique:true},status:{type:D.STRING(16),allowNull:false,defaultValue:'PENDING'},note:D.STRING(500),proofData:D.TEXT('medium'),decisionNote:D.STRING(500),decidedBy:D.INTEGER,decidedAt:D.DATE},{tableName:'partner_topups'});
 const Application=table('PartnerVehicleApplication',{ownerId:{type:D.INTEGER,allowNull:false},registration:{type:D.STRING(30),allowNull:false},details:{type:D.JSON,allowNull:false},status:{type:D.STRING(20),defaultValue:'PENDING',allowNull:false},decisionNote:D.STRING(500),decidedBy:D.INTEGER},{tableName:'partner_vehicle_applications'});
 return {Account,Entry,Topup,Application};
}
