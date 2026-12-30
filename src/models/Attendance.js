import _pkg_sequelize from "sequelize";
const { Model, DataTypes } = _pkg_sequelize;
class Attendance extends Model {}
export default (sequelize) => {
 Attendance.init({
  userId: {type:DataTypes.INTEGER.UNSIGNED,allowNull:false},
  branchId: DataTypes.INTEGER.UNSIGNED,
  day: {type:DataTypes.DATEONLY,allowNull:false},
  checkInAt: DataTypes.DATE,
  checkOutAt: DataTypes.DATE,
  status: {type:DataTypes.ENUM('PRESENT','ABSENT','LEAVE','HALF_DAY'),defaultValue:'PRESENT'},
  approvalStatus: {type:DataTypes.STRING(16),allowNull:false,defaultValue:'PENDING'},
  approvedBreakMinutes: {type:DataTypes.INTEGER,allowNull:false,defaultValue:0},
  approvedBy: DataTypes.INTEGER,
  approvedAt: DataTypes.DATE,
  scheduleSnapshot: {type:DataTypes.JSON,get(){const v=this.getDataValue('scheduleSnapshot');return typeof v==='string'?JSON.parse(v):v;}},
  notes: DataTypes.TEXT
 }, { sequelize, modelName: 'Attendance', tableName: 'attendance' });
 return Attendance;
};
