import {test} from 'node:test';
import assert from 'node:assert/strict';
import {plans,grossCents,annualCents,savingsPercent} from '../plans.mjs';
test('weekly and monthly integer-cent totals',()=>{for(const p of plans){assert.equal(grossCents(p,'weekly',10),p.weekly*10);assert.equal(grossCents(p,'monthly',10),p.monthly*10);assert.equal(annualCents(p,'weekly',1),p.weekly*52);assert.equal(annualCents(p,'monthly',1),p.monthly*12);assert.ok(savingsPercent(p)>0)}});
test('zero and invalid inputs',()=>{assert.equal(grossCents(plans[0],'weekly',0),0);for(const n of [-1,1.5,NaN,1000001])assert.throws(()=>grossCents(plans[0],'weekly',n));assert.throws(()=>grossCents(plans[0],'annual',1));});
