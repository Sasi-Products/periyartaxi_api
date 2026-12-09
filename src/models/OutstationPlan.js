import Sequelize from 'sequelize';

const { Model, DataTypes } = Sequelize;

class OutstationPlan extends Model {}

export default (sequelize) => {
  OutstationPlan.init({
    id: { type: DataTypes.INTEGER.UNSIGNED, primaryKey: true, autoIncrement: true },
    branchId: { type: DataTypes.INTEGER.UNSIGNED, allowNull: false },
    vehicleType: { type: DataTypes.STRING(40), allowNull: false, defaultValue: 'ALL' },
    band: { type: DataTypes.ENUM('BELOW', 'ABOVE'), allowNull: false },
    name: { type: DataTypes.STRING(120), allowNull: false },
    minKm: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
    maxKm: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    minHours: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
    maxHours: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    includedKm: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
    includedHours: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
    baseFare: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
    extraKm: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
    extraHour: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
    active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  }, {
    sequelize,
    modelName: 'OutstationPlan',
    tableName: 'outstation_plans',
    indexes: [{ name: 'outstation_plans_scope', fields: ['branch_id', 'vehicle_type', 'band', 'active'] }],
  });
  return OutstationPlan;
};
