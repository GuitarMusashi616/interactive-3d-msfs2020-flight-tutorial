import { createServer } from 'vite';
const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error' });
const load = (p) => server.ssrLoadModule(p);
const nd = await load('/src/sim/navdata.ts');
const navdb = await load('/src/sim/navdb.ts');
console.log('loaded', await nd.loadNavData());
navdb.applyNavData();
const route = await load('/src/sim/route.ts');
const pairs = process.argv.slice(2).length ? process.argv.slice(2).map((p) => p.split('-')) : [['KLAX','RJTT'],['KJFK','KBOS'],['KSFO','KLAX'],['KLAX','KSFO'],['EGLL','LFPG'],['KDEN','KORD'],['PANC','PAFA'],['RJTT','RJBB'],['RJOO','RJNO'],['PHNL','PHOG'],['VTBS','VVTS'],['RKSI','RJTT'],['KSEA','PANC']];
for (const [o, d, dr, ar] of pairs) {
  const t = performance.now();
  const r = route.setRoute({ origin: o, dest: d, depRwy: dr, arrRwy: ar, cruiseAlt: 35000 });
  const ms = (performance.now() - t).toFixed(0);
  const str = [`${o}/${r.depRwy.id}`, r.sid ? r.sid.name + (r.sidTrans ? ' ' + r.sidTrans : '') : 'DCT', ...r.route.map((e) => (e.via === 'DIRECT' ? 'DCT ' : e.via + ' ') + e.to), r.star ? (r.starTrans ? r.starTrans + ' ' : '') + r.star.name : '', `${r.approach.name}${r.appTrans !== 'VECTORS' ? ' via ' + r.appTrans : ''}`, `${d}/${r.arrRwy.id}`].filter(Boolean).join(' ');
  console.log(`${ms}ms ${Math.round(r.distanceNm)}/${Math.round(r.directNm)}NM  ${str}\n   iaf ${r.iaf} ${r.iafAlt} cf ${r.cf} ${r.cfAlt} ff ${r.ff} ${r.ffAlt} ils ${r.ils.ident} ${r.ils.freq} ${r.ils.course} cruiseFix ${r.cruiseFix} legs ${r.legs.length}${r.legs.some(l=>l.disco)?' DISCO':''}`);
}
await server.close();
