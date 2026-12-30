import {SNAPSHOT_AMOUNTS} from './engine.js';
import Sequelize from 'sequelize';
const {DataTypes:D}=Sequelize;
const jsonField={type:D.JSON,allowNull:false,get(){const v=this.getDataValue('calculation');return typeof v==='string'?JSON.parse(v):v;}};
export function financeModels(db){
 const Snapshot=db.define('TripFinancialSnapshot',{rideId:{type:D.INTEGER,allowNull:false,unique:true},configVersionId:{type:D.INTEGER,allowNull:false},driverId:D.INTEGER,ownerId:D.INTEGER,...Object.fromEntries(SNAPSHOT_AMOUNTS.map(k=>[k,D.DECIMAL(14,2)])),gstPercentage:D.DECIMAL(5,2),commissionPercentage:D.DECIMAL(5,2),paymentRecipient:D.STRING(16),bookingSource:D.STRING(40),calculation:jsonField,context:{type:D.JSON,allowNull:false},approvedBy:D.INTEGER},{tableName:'trip_financial_snapshots',updatedAt:false});
 const Obligation=db.define('TripWalletObligation',{snapshotId:{type:D.INTEGER,allowNull:false,unique:true},driverId:{type:D.INTEGER,allowNull:false},amount:{type:D.DECIMAL(14,2),allowNull:false},status:{type:D.ENUM('PENDING','SETTLED','CANCELLED'),allowNull:false,defaultValue:'PENDING'},ledgerId:D.BIGINT,settledAt:D.DATE},{tableName:'trip_wallet_obligations'});
 const Adjustment=db.define('TripFinancialAdjustment',{snapshotId:{type:D.INTEGER,allowNull:false},requestKey:{type:D.STRING(64),allowNull:false,unique:true},requestHash:{type:D.STRING(64),allowNull:false},kind:{type:D.ENUM('ADJUSTMENT','REVERSAL'),allowNull:false},reason:{type:D.STRING(1000),allowNull:false},delta:{type:D.JSON,allowNull:false},calculation:jsonField,createdBy:{type:D.INTEGER,allowNull:false},postingStatus:{type:D.STRING(32),allowNull:false,defaultValue:'PENDING_RECONCILIATION'}},{tableName:'trip_financial_adjustments',updatedAt:false});
 for(const model of [Snapshot,Adjustment]){for(const event of ['beforeUpdate','beforeDestroy','beforeBulkUpdate','beforeBulkDestroy'])model.addHook(event,()=>{throw Object.assign(new Error('Financial history is append-only'),{status:409});});}
 return {Snapshot,Obligation,Adjustment};
}
