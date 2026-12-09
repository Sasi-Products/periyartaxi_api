import express from 'express';
import rateLimit from 'express-rate-limit';
import * as c from '../controllers/notificationsController.js';
import { auth, role } from '../middleware/auth.js';
import { wrap } from '../utils/http.js';
import { autocomplete, details, discover } from '../services/googlePlaces.js';

const r=express.Router();
const quota=limit=>rateLimit({
  limit,windowMs:60000,keyGenerator:req=>String(req.user.id),
  standardHeaders:'draft-7',legacyHeaders:false,
  message:{error:'Too many place requests. Wait a moment and retry.',code:'PLACES_QUOTA'}
});
const search=method=>wrap(async(req,res)=>{
  const abort=new AbortController();
  const close=()=>abort.abort();
  res.once('close',close);
  res.set('Cache-Control','private, no-store');
  try {
    const result=await method(req.body || {},abort.signal);
    if (!abort.signal.aborted) res.json(result);
  } catch (error) {
    if (!abort.signal.aborted) throw error;
  } finally { res.off('close',close); }
});

r.use(auth,role('CUSTOMER'));
r.post('/autocomplete',quota(60),search(autocomplete));
r.post('/details',quota(40),search(details));
r.post('/discover',quota(12),search(discover));
r.get('/',c.places);
r.post('/',c.addPlace);
r.put('/:id',c.editPlace);
r.delete('/:id',c.deletePlace);
export default r;
