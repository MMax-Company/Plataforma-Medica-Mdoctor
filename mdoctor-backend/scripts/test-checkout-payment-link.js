const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(process.argv[2] || path.join(__dirname, '../src/store/payments.store.js'), 'utf8');
let rows, writes, race;
const field = (row, key) => key.startsWith('metadata->>') ? row.metadata[key.slice(11)] : row[key];
const supabase = { from() {
  let filters = [], patch, limit = Infinity;
  const q = {
    select() { return q; }, eq(k,v) { filters.push(r=>field(r,k)===v); return q; },
    filter(k,op,v) { assert.equal(op,'eq'); return q.eq(k,v); },
    is(k,v) { return q.eq(k,v); }, limit(n) { limit=n; return q; },
    update(p) { patch=p; return q; },
    then(resolve,reject) { return Promise.resolve(rows.filter(r=>filters.every(f=>f(r))).slice(0,limit)).then(resolve,reject); },
    async maybeSingle() {
      if (race) { rows[0].appointment_id='other'; race=false; }
      const row=rows.find(r=>filters.every(f=>f(r)));
      if (row && patch) { Object.assign(row,patch); writes++; }
      return row || null;
    }
  }; return q;
}};
const mod={exports:{}};
vm.runInNewContext(source,{module:mod,require:(id)=>id==='../db/tables'?{PAYMENTS:'payments'}:id==='../db/persistence'?{dbQuery:(_,f)=>f(supabase)}:require(id)});
const link=mod.exports.linkCheckoutPaymentToAppointment;
const args={checkoutSessionId:'cs_test', appointmentId:'appointment',patientId:'patient',amountCents:4990,currency:'brl'};
const row=()=>({id:'payment',provider:'stripe',status:'paid',amount_cents:4990,currency:'BRL',appointment_id:null,patient_id:null,metadata:{checkout_session_id:'cs_test',channel:'whatsapp'}});
(async()=>{
  rows=[row()];writes=0; await link(args); assert.equal(rows[0].appointment_id,'appointment'); assert.equal(rows[0].patient_id,'patient'); await link(args); assert.equal(writes,1);
  for (const [list,pattern] of [[[],/not_unique/],[[row(),row()],/not_unique/],[[{...row(),amount_cents:100}],/mismatch/],[[{...row(),appointment_id:'other'}],/conflict/],[[{...row(),patient_id:'other'}],/conflict/],[[{...row(),status:'refunded'}],/not_unique/],[[{...row(),metadata:{checkout_session_id:'different',channel:'whatsapp'}}],/not_unique/]]) {rows=list;writes=0;await assert.rejects(link(args),pattern);assert.equal(writes,0);}
  rows=[row()];writes=0;race=true;await assert.rejects(link(args),/conflict/);assert.equal(writes,0);
  await assert.rejects(link({...args,patientId:null}),/missing_fields/);
  console.log('Checkout payment linkage: 10 scenarios passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
