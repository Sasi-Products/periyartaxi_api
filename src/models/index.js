import sequelize from '../config/dbConfig.js';
import makeUser from './User.js';
import makeBranch from './Branch.js';
import makePricingRule from './PricingRule.js';
import makeLocalPackage from './LocalPackage.js';
import makeOutstationPlan from './OutstationPlan.js';
import makeDriverProfile from './DriverProfile.js';
import makeCustomerProfile from './CustomerProfile.js';
import makeVehicle from './Vehicle.js';
import makeVehicleServiceLog from './VehicleServiceLog.js';
import makeVehicleOdometerLog from './VehicleOdometerLog.js';
import makeAssignment from './Assignment.js';
import makeDriverLocation from './DriverLocation.js';
import makeDriverShift from './DriverShift.js';
import makeRide from './Ride.js';
import makeRideDriver from './RideDriver.js';
import makeRideEvent from './RideEvent.js';
import makeRideOffer from './RideOffer.js';
import makeRideCharge from './RideCharge.js';
import makePayment from './Payment.js';
import makeAttendance from './Attendance.js';
import makePayroll from './Payroll.js';
import makeExpense from './Expense.js';
import makeAuditLog from './AuditLog.js';
import makeNotification from './Notification.js';
import makeFcmDevice from './FcmDevice.js';
import makeOtp from './Otp.js';
import makeSavedPlace from './SavedPlace.js';
import makeReview from './Review.js';

export { sequelize };
export const User = makeUser(sequelize);
export const Branch = makeBranch(sequelize);
export const PricingRule = makePricingRule(sequelize);
export const LocalPackage = makeLocalPackage(sequelize);
export const OutstationPlan = makeOutstationPlan(sequelize);
export const DriverProfile = makeDriverProfile(sequelize);
export const CustomerProfile = makeCustomerProfile(sequelize);
export const Vehicle = makeVehicle(sequelize);
export const VehicleServiceLog = makeVehicleServiceLog(sequelize);
export const VehicleOdometerLog = makeVehicleOdometerLog(sequelize);
export const Assignment = makeAssignment(sequelize);
export const DriverLocation = makeDriverLocation(sequelize);
export const DriverShift = makeDriverShift(sequelize);
export const Ride = makeRide(sequelize);
export const RideDriver = makeRideDriver(sequelize);
export const RideEvent = makeRideEvent(sequelize);
export const RideOffer = makeRideOffer(sequelize);
export const RideCharge = makeRideCharge(sequelize);
export const Payment = makePayment(sequelize);
export const Attendance = makeAttendance(sequelize);
export const Payroll = makePayroll(sequelize);
export const Expense = makeExpense(sequelize);
export const AuditLog = makeAuditLog(sequelize);
export const Notification = makeNotification(sequelize);
export const FcmDevice = makeFcmDevice(sequelize);
export const Otp = makeOtp(sequelize);
export const SavedPlace = makeSavedPlace(sequelize);
export const Review = makeReview(sequelize);

// Two-stage trip verification and auditable running/waiting telemetry.
import makeRideOtp from './RideOtp.js';
import makeRideGpsSample from './RideGpsSample.js';
import makeRideWaitInterval from './RideWaitInterval.js';
export const RideOtp = makeRideOtp(sequelize);
export const RideGpsSample = makeRideGpsSample(sequelize);
export const RideWaitInterval = makeRideWaitInterval(sequelize);

import makeDriverMonthlyMark from './DriverMonthlyMark.js';
export const DriverMonthlyMark = makeDriverMonthlyMark(sequelize);
import makeStaffDocument from './StaffDocument.js';
export const StaffDocument = makeStaffDocument(sequelize);

import Sequelize from 'sequelize';
const { DataTypes } = Sequelize;
export const CustomerSession = sequelize.define('CustomerSession', {
  id:{type:DataTypes.CHAR(36),primaryKey:true}, userId:{type:DataTypes.INTEGER,allowNull:false},
  version:{type:DataTypes.INTEGER,allowNull:false}, generation:{type:DataTypes.INTEGER.UNSIGNED,allowNull:false},
  tokenHash:{type:DataTypes.CHAR(64),allowNull:false}, expiresAt:{type:DataTypes.DATE,allowNull:false}, revokedAt:DataTypes.DATE,
}, {tableName:'customer_sessions',indexes:[{fields:['user_id','revoked_at']}]});

import makeSupportTicket from './SupportTicket.js';
export const SupportTicket = makeSupportTicket(sequelize);

import makeDriverWallet from './DriverWallet.js';
import makeDriverWalletTransaction from './DriverWalletTransaction.js';
import makeDriverPayoutRequest from './DriverPayoutRequest.js';
export const DriverWallet=makeDriverWallet(sequelize);
export const DriverWalletTransaction=makeDriverWalletTransaction(sequelize);
export const DriverPayoutRequest=makeDriverPayoutRequest(sequelize);

import {businessModels} from '../business/models.js';
import {registerBusinessHooks} from '../business/service.js';
export const {Owner:AttachedVehicleOwner,Version:BusinessFinancialSettingsVersion,History:DriverBusinessModelHistory}=businessModels(sequelize);
registerBusinessHooks(sequelize);

import {financeModels} from '../finance/models.js';
export const {Snapshot:TripFinancialSnapshot,Obligation:TripWalletObligation,Adjustment:TripFinancialAdjustment}=financeModels(sequelize);

import {phase1Models} from '../phase1/models.js';
export const {Upi:VerifiedUpiDestination,Attempt:UpiPaymentAttempt,Evidence:UpiPaymentEvidence,Event:UpiPaymentStatusEvent,Exception:PaymentException,Work:CompanyDriverWorkVersion,Claim:UpiReferenceClaim}=phase1Models(sequelize);

import {partnerModels} from '../partner/models.js';
partnerModels(sequelize);
