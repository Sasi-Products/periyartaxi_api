import _pkg_sequelize from "sequelize";
const { Model, DataTypes } = _pkg_sequelize;
class Branch extends Model {}
export default (sequelize) => {
 Branch.init({
  name: { type: DataTypes.STRING(150), allowNull: false },
  code: { type: DataTypes.STRING(32), allowNull: false, unique: true },
  centerLat: DataTypes.DOUBLE,
  centerLng: DataTypes.DOUBLE,
  depotLat: DataTypes.DOUBLE,
  depotLng: DataTypes.DOUBLE,
  depotAddress: DataTypes.STRING(500),
  polygon: {type: DataTypes.JSON, defaultValue: [], get() { const value=this.getDataValue("polygon"); return typeof value==="string" ? JSON.parse(value) : value; }},
  active: {type: DataTypes.BOOLEAN, defaultValue: true}
 }, { sequelize, modelName: 'Branch', tableName: 'branches' });
 return Branch;
};
