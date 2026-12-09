import assert from 'node:assert/strict';
import test from 'node:test';
import { paise, rupees } from '../src/services/paise.js';

test('wallet settlement converts decimal text to integer paise and back without fractional arithmetic',()=>{
  assert.equal(paise('0.10')+paise('0.20'),30);
  assert.equal(rupees(1),'0.01');
  assert.equal(rupees(paise('1000000.01')),'1000000.01');
  assert.throws(()=>paise('0.001'));
  assert.throws(()=>paise('-1.00'));
  assert.throws(()=>paise('1e2'));
});
