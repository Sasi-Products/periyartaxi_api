import { Server } from 'socket.io';
import jwt from "jsonwebtoken";
import {verifyAccess,sessionEvents} from "./customerSessions.js";
let io;
const configure = (server) => {
    io = new Server(server, { cors: { origin: (process.env.CORS_ORIGINS || 'http://localhost:').split(','), credentials: false } });
    io.use(async (socket, next) => { try { const token = socket.handshake.auth?.token; const claims = jwt.verify(token, process.env.JWT_SECRET); const user = await verifyAccess(claims); socket.data.expiresAt=claims.exp*1000; socket.data.sessionId=claims.sid; socket.data.user = user; next() } catch { next(new Error('Unauthorized')) } });
    io.on('connection', socket => { const timer=setTimeout(()=>socket.disconnect(true),Math.max(0,socket.data.expiresAt-Date.now())); socket.on('disconnect',()=>clearTimeout(timer)); if(socket.data.sessionId) socket.join('session:'+socket.data.sessionId); const u = socket.data.user; socket.join('user:' + u.id); if (u.role === 'SUPER_ADMIN') socket.join('superadmin'); if (u.role === "ADMIN" && u.branchId) socket.join('branch:' + u.branchId); });
    sessionEvents.on('device',id=>io.in('session:'+id).disconnectSockets(true));
    sessionEvents.on('user',id=>io.in('user:'+id).disconnectSockets(true));
    return io;
};
function emitRide(ride, event = 'ride.updated') { if (!io) return; if (ride.customerId) io.to('user:' + ride.customerId).emit(event, ride); if (ride.assignedDriverId) io.to('user:' + ride.assignedDriverId).emit(event, ride); io.to('branch:' + ride.branchId).to('superadmin').emit(event, ride) }
function emitUser(userId,event,payload) { io?.to("user:"+userId).emit(event,payload); }
function emitDriverLocation(branchId, driverId, location) { if (io) io.to('branch:' + branchId).to('superadmin').emit('driver.location', { driverId, ...location }) }
export { configure, emitUser, emitRide, emitDriverLocation };
