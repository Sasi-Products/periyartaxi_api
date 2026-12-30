import _pkg_sequelize from "sequelize";
const { Model, DataTypes } = _pkg_sequelize;
class Payment extends Model {}
export default (sequelize) => {
 Payment.init({
  rideId: {type:DataTypes.INTEGER.UNSIGNED,allowNull:false},
  customerId: DataTypes.INTEGER.UNSIGNED,
  collectedBy: DataTypes.INTEGER.UNSIGNED,
  amount: {type:DataTypes.DECIMAL(12,2),allowNull:false},
  method: {type:DataTypes.ENUM('CASH','RAZORPAY','WALLET','UPI'),allowNull:false},
  status: {type:DataTypes.ENUM('CREATED','SUCCESS','FAILED','REVERSED'),defaultValue:'CREATED'},
  providerOrderId: DataTypes.STRING(120),
  providerPaymentId: {type:DataTypes.STRING(120),unique:true},
  refundedPaise: {type:DataTypes.BIGINT.UNSIGNED,allowNull:false,defaultValue:0},
  cashRequestKey: DataTypes.STRING(64),
  reconciledAt: DataTypes.DATE,
  notes: DataTypes.TEXT
 }, { sequelize, modelName: 'Payment', tableName: 'payments', indexes:[{name:'payment_cash_request',unique:true,fields:['ride_id','cash_request_key']}] });
 return Payment;
};
