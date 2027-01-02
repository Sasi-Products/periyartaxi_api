import Sequelize from 'sequelize';
const {DataTypes:D}=Sequelize;
export function businessModels(db){
 const Owner=db.define('AttachedVehicleOwner',{name:{type:D.STRING(140),allowNull:false},mobile:{type:D.STRING(20),allowNull:false},branchId:{type:D.INTEGER,allowNull:false},partnerDetails:{type:D.JSON,get(){const v=this.getDataValue('partnerDetails');return typeof v==='string'?JSON.parse(v):v;}},active:{type:D.BOOLEAN,allowNull:false,defaultValue:true}},{tableName:'attached_vehicle_owners'});
 const Version=db.define('BusinessFinancialSettingsVersion',{effectiveAt:{type:D.DATE,allowNull:false},config:{type:D.JSON,allowNull:false,get(){const v=this.getDataValue('config');return typeof v==='string'?JSON.parse(v):v;}},previousVersionId:D.INTEGER,updatedBy:D.INTEGER,reason:{type:D.STRING(500),allowNull:false}},{tableName:'business_financial_settings_versions',updatedAt:false});
 const History=db.define('DriverBusinessModelHistory',{driverProfileId:{type:D.INTEGER,allowNull:false},businessModel:{type:D.STRING(32),allowNull:false},attachedOwnerId:D.INTEGER,dailyWorkMinutes:D.INTEGER,companyOvertimeRate:D.DECIMAL(12,2),updatedBy:{type:D.INTEGER,allowNull:false},effectiveAt:{type:D.DATE,allowNull:false}},{tableName:'driver_business_model_history',updatedAt:false});
 return {Owner,Version,History};
}
