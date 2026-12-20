import { DataTypes } from 'sequelize';
export default sequelize => sequelize.define('SupportTicket', {
 userId:{type:DataTypes.INTEGER.UNSIGNED,allowNull:false},
 subject:{type:DataTypes.STRING(140),allowNull:false},
 message:{type:DataTypes.TEXT,allowNull:false},
 status:{type:DataTypes.ENUM('OPEN','IN_REVIEW','CLOSED'),defaultValue:'OPEN',allowNull:false},
 reply:DataTypes.TEXT
},{tableName:'driver_support_tickets'});
