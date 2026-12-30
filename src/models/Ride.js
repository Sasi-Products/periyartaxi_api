import {redactFinancialData} from '../finance/redaction.js';
import _pkg_sequelize from "sequelize";
const { Model, DataTypes } = _pkg_sequelize;
class Ride extends Model {
  toJSON() {
    const data = super.toJSON();
    if(data.quote?.estimate){delete data.quote.estimate.financialContext;}
    delete data.financialSnapshot;
    delete data.financialSettingsVersionId;
    delete data.bookingRequestKey;
    delete data.bookingRequestHash;
    return redactFinancialData(data);
  }
}
const pointField = (name, allowNull = true) => ({
  type: DataTypes.JSON, allowNull,
  get() { const value = this.getDataValue(name); return typeof value === 'string' ? JSON.parse(value) : value; }
});
const jsonValue = name => ({
  type: DataTypes.JSON,
  defaultValue: {},
  get() {
    const value=this.getDataValue(name);
    if(typeof value==='string'){try{return JSON.parse(value)}catch{return {}}}
    return value && typeof value==='object' ? value : {};
  },
});
export default (sequelize) => {
 Ride.init({
  businessModel: {type:DataTypes.STRING(32),allowNull:false,defaultValue:'REVIEW_REQUIRED'},
  bookingSource: DataTypes.STRING(40),
  paymentRecipient: DataTypes.STRING(16),
  walletDeductionRequired: DataTypes.BOOLEAN,
  attachedOwnerId: DataTypes.INTEGER,
  financialSettingsVersionId: DataTypes.INTEGER,
  financialSnapshot: pointField('financialSnapshot'),
  phase2SnapshotId: DataTypes.INTEGER,
  branchId: {type: DataTypes.INTEGER.UNSIGNED,allowNull:false},
  customerId: DataTypes.INTEGER.UNSIGNED,
  guestName: DataTypes.STRING(140),
  guestMobile: DataTypes.STRING(20),
  service: {type: DataTypes.STRING(32),allowNull:false},
  tripMode: {type: DataTypes.ENUM('ONE_WAY','ROUND_TRIP'),defaultValue:'ONE_WAY'},
  packageId: DataTypes.INTEGER.UNSIGNED,
  vehicleType: DataTypes.STRING(40),
  customerVehicle: jsonValue('customerVehicle'),
  requiredDrivers: {type: DataTypes.INTEGER, defaultValue:1},
  pickup: pointField('pickup',false),
  dropoff: pointField('dropoff'),
  actualDropoff: pointField('actualDropoff'),
  depotEmptyPickupKm: DataTypes.DECIMAL(10,2),
  depotPassengerKm: DataTypes.DECIMAL(10,2),
  depotEmptyReturnKm: DataTypes.DECIMAL(10,2),
  depotBillableKm: DataTypes.DECIMAL(10,2),
  depotDistanceStatus: DataTypes.STRING(64),
  pickupAddress: DataTypes.TEXT,
  dropoffAddress: DataTypes.TEXT,
  distanceKm: DataTypes.FLOAT,
  durationMinutes: DataTypes.FLOAT,
  scheduledAt: DataTypes.DATE,
  returnAt: DataTypes.DATE,
  status: {type: DataTypes.ENUM('REQUESTED','SEARCHING','OFFERED','ASSIGNED','ARRIVING','IN_PROGRESS','COMPLETED','CANCELLED','NO_DRIVER'),defaultValue:'REQUESTED'},
  assignedDriverId: DataTypes.INTEGER.UNSIGNED,
  vehicleId: DataTypes.INTEGER.UNSIGNED,
  quote: jsonValue('quote'),
  estimatedFare: {type: DataTypes.DECIMAL(12,2),defaultValue:0},
  finalFare: DataTypes.DECIMAL(12,2),
  paymentStatus: {type: DataTypes.ENUM('UNPAID','PARTIAL','PAID'),defaultValue:'UNPAID'},
  startOtpHash: DataTypes.STRING(255),
  startedAt: DataTypes.DATE,
  endedAt: DataTypes.DATE,
  cancelledAt: DataTypes.DATE,
  cancelReason: DataTypes.TEXT,
  createdBy: DataTypes.INTEGER.UNSIGNED,
  notes: DataTypes.TEXT,
  bookingRequestKey: DataTypes.STRING(64),
  bookingRequestHash: DataTypes.STRING(64),
  stops: pointField('stops'),
  paymentPreference: DataTypes.STRING(12),
  openDestination: {type:DataTypes.BOOLEAN,allowNull:false,defaultValue:false},
  routeRevision: {type:DataTypes.INTEGER.UNSIGNED,allowNull:false,defaultValue:0},
  metadata: jsonValue('metadata')
 }, { sequelize, modelName: 'Ride', tableName: 'rides', indexes:[{name:'rides_creator_request',unique:true,fields:['created_by','booking_request_key']}] });
 return Ride;
};
