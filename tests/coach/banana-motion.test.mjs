import test from 'node:test';
import assert from 'node:assert/strict';
import {bananaPose} from '../../src/coach/banana-motion.mjs';

test('banana turns both ways and lands facing forward after the idle spin',()=>{
  const idle=t=>bananaPose(t,false);
  assert.equal(idle(0).frame,0);
  assert.notEqual(idle(2).frame,idle(6.3).frame);
  assert.equal(idle(11.37).frame,30);
  assert.equal(idle(12).frame,0);
});

test('each third notification hop spins, with no missing views or sudden roll',()=>{
  const hop=i=>bananaPose(.37+i*.92,true);
  assert.ok(hop(0).tilt*hop(1).tilt<0);
  assert.equal(hop(2).frame,30);
  const views=new Set();
  for(const working of [false,true]){
    let prev=bananaPose(0,working);
    for(let step=1;step<=12000;step++){
      const next=bananaPose(step/1000,working);
      assert.ok(Math.abs(next.tilt-prev.tilt)<.1);
      assert.ok(next.frame>=0 && next.frame<76);
      views.add(next.frame);
      prev=next;
    }
  }
  assert.equal(views.size,76);
});
