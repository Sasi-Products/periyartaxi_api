import * as workspace from '../controllers/workspaceDashboard.js';
import express from 'express';
import * as c from "../controllers/analyticsController.js";
import { auth, adminOnly } from "../middleware/auth.js";
const r=express.Router();
r.use(auth);r.get('/workspace',adminOnly('dashboard.view'),workspace.overview);r.get('/workspace/live',adminOnly('dashboard.view'),adminOnly('locations.view'),workspace.live);r.get('/',adminOnly('analytics.view'),c.dashboard);r.get('/details',adminOnly('analytics.view'),c.details);r.get('/corporate',adminOnly('analytics.view'),c.corporate);export default r;
