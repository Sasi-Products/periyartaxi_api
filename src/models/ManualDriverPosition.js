import { DataTypes } from 'sequelize';
import sequelize from '../config/dbConfig.js';
export const ManualDriverPosition = sequelize.define('ManualDriverPosition', {
  driverId:{type:DataTypes.INTEGER.UNSIGNED,primaryKey:true},
  branchId:{type:DataTypes.INTEGER.UNSIGNED,allowNull:false},
  lat:{type:DataTypes.DOUBLE,allowNull:false},lng:{type:DataTypes.DOUBLE,allowNull:false},
  address:{type:DataTypes.STRING(500),allowNull:false},
  confirmedBy:{type:DataTypes.INTEGER.UNSIGNED,allowNull:false},
  confirmedAt:{type:DataTypes.DATE,allowNull:false},expiresAt:{type:DataTypes.DATE,allowNull:false},
}, {tableName:'manual_driver_positions',timestamps:false,underscored:true});
