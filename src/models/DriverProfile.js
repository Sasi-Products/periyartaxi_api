import { jsonObject } from '../utils/jsonObject.js';
import { driverOnboardingFields } from './driverOnboardingFields.js';
import _pkg_sequelize from "sequelize";
const { Model, DataTypes } = _pkg_sequelize;
class DriverProfile extends Model {}
export default (sequelize) => {
 DriverProfile.init({
  preferredLanguage: {type: DataTypes.ENUM('en','ta','hi','te','kn','ml','mr','bn','gu','pa','or','as','ur','sa','ne','brx','doi','ks','kok','mai','mni','sat','sd'), allowNull:false, defaultValue:"en"},
  businessModel: {type:DataTypes.ENUM('REVIEW_REQUIRED','COMPANY','ATTACHED','ACTING'),allowNull:false,defaultValue:'REVIEW_REQUIRED'},
  attachedOwnerId: DataTypes.INTEGER,
  dailyWorkMinutes: DataTypes.INTEGER,
  companyOvertimeRate: DataTypes.DECIMAL(12,2),
  payrollEligible: {type:DataTypes.VIRTUAL,get(){return this.businessModel==='COMPANY'}},
  walletEligible: {type:DataTypes.VIRTUAL,get(){return ['ATTACHED','ACTING'].includes(this.businessModel)}},
  actingServiceEligible: {type:DataTypes.VIRTUAL,get(){return this.businessModel==='ACTING'}},
  paymentRecipient: {type:DataTypes.VIRTUAL,get(){return this.businessModel==='COMPANY'?'COMPANY':['ATTACHED','ACTING'].includes(this.businessModel)?'DRIVER':null}},
  userId: {type: DataTypes.INTEGER.UNSIGNED, allowNull: false, unique: true},
  kind: {type: DataTypes.ENUM('ACTING','PERMANENT'), defaultValue: 'PERMANENT'},
  licenseNumber: DataTypes.STRING(100),
  licenseExpiry: DataTypes.DATEONLY,
  aadhaarLast4: DataTypes.STRING(4),
  documents: {
    type: DataTypes.JSON, defaultValue: {},
    get() { return jsonObject(this.getDataValue('documents')); },
  },
  verification: {type: DataTypes.ENUM('NOT_SUBMITTED','PENDING','APPROVED','REJECTED'), defaultValue: 'NOT_SUBMITTED'},
  verificationNote: DataTypes.TEXT,
  verifiedBy: DataTypes.INTEGER.UNSIGNED,
  homeLat: DataTypes.DOUBLE,
  homeLng: DataTypes.DOUBLE,
  available: {type: DataTypes.BOOLEAN, defaultValue: false},
  salaryType: {type: DataTypes.ENUM('MONTHLY','WEEKLY','DAILY','PER_TRIP','HOURLY'),defaultValue:'MONTHLY'},
  salaryRate: {type: DataTypes.DECIMAL(12,2), defaultValue:0},
  ...driverOnboardingFields,
  emergencyContacts: { ...driverOnboardingFields.emergencyContacts, get() { const value=this.getDataValue('emergencyContacts');if(typeof value==='string'){try{return JSON.parse(value)}catch{return []}}return Array.isArray(value)?value:[] } },
  rentCapabilities: { ...driverOnboardingFields.rentCapabilities, get() { const value=this.getDataValue('rentCapabilities');if(typeof value==='string'){try{return JSON.parse(value)}catch{return []}}return Array.isArray(value)?value:[] } },
  documentFiles: {
    ...driverOnboardingFields.documentFiles,
    get() { return jsonObject(this.getDataValue('documentFiles')); },
  }
 }, { sequelize, modelName: 'DriverProfile', tableName: 'driver_profiles' });
 return DriverProfile;
};
