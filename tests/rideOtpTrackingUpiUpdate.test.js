import test from 'node:test';
import assert from 'node:assert/strict';
import {legacyCommission} from '../src/phase1/rideCommissionPolicy.js';
import {nearestTaxiPreview} from '../src/services/nearbyTaxiAreas.js';
import {uri,inspectEvidence} from '../src/phase1/paymentPolicy.js';
test('nearby single eligible taxi displays anonymous approximate marker and distance',()=>{
 const sample=nearestTaxiPreview([{driverId:34,vehicleId:19,previewCell:'567:3885'}],{lat:11.34,lng:77.71});
 assert.deepEqual(Object.keys(sample).sort(),['distanceKm','point']);assert.ok(sample.distanceKm>=0);
 assert.deepEqual(Object.keys(sample.point).sort(),['lat','lng']);assert.equal(nearestTaxiPreview([],{lat:11,lng:77}),null);
});
test('legacy attached and acting commission use distinct frozen percentages',()=>{
 const ride={finalFare:'147.65',businessModel:'ATTACHED',financialSnapshot:{config:{attachedCommissionPct:'10.00',actingCommissionPct:'15.00'}}};
 assert.equal(legacyCommission(ride),'14.77');
 assert.equal(legacyCommission({...ride,businessModel:'ACTING'}),'22.15');
 assert.equal(legacyCommission({...ride,businessModel:'COMPANY'}),'0.00');
 assert.throws(()=>legacyCommission({...ride,financialSnapshot:null}),{status:409});
});
test('dynamic QR encodes exact payable, recipient and unique transaction reference',()=>{
 const result=new URL(uri({recipient:'driver@bank',recipientName:'Driver',amount:'147.65',id:9,reference:'attempt-9'}));
 assert.equal(result.protocol,'upi:');assert.equal(result.searchParams.get('am'),'147.65');
 assert.equal(result.searchParams.get('pa'),'driver@bank');assert.equal(result.searchParams.get('tr'),'attempt-9');
});
test('OCR without independent bank proof is untrusted',()=>{
 const r=inspectEvidence({text:'INR 147.65 driver@bank 123456789012',submittedUtr:'123456789012',expectedAmount:'147.65',recipient:'driver@bank'});
 assert.equal(r.passed,true);assert.equal(r.trust,'UNTRUSTED_CLIENT_OCR');
});
