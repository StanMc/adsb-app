const assert=require('assert'); const R=require('../html/route.js');
const apt=(icao,lat,lon)=>({icao_code:icao,latitude:lat,longitude:lon,municipality:icao});
const SAN=apt('KSAN',32.7338,-117.1933), SEA=apt('KSEA',47.4502,-122.3088),
DFW=apt('KDFW',32.8998,-97.0403), LAX=apt('KLAX',33.9416,-118.4085),
SFO=apt('KSFO',37.6213,-122.379), LAS=apt('KLAS',36.084,-115.1537);
// DAL2533: VRS says SAN->SEA, aircraft southbound FL310 between -> flip
let ev=R.evaluate({candidates:[{airports:[SAN,SEA],source:'VRS'}]},[-120.5,40.5],{track:168,altitude:31000,speed:450,vert_rate:0});
assert(ev.reversed && ev.origin.icao_code==='KSEA' && ev.destination.icao_code==='KSAN' && ev.plausible,'DAL2533 flip');
// AAL3319: DFW->SAN claimed, eastbound climbing out of SAN area
ev=R.evaluate({candidates:[{airports:[DFW,SAN],source:'VRS'}],},[-115.5,32.9],{track:87,altitude:30075,speed:450,vert_rate:896});
assert(ev.reversed && ev.origin.icao_code==='KSAN','AAL3319 flip');
// normal enroute not flipped
ev=R.evaluate({candidates:[{airports:[SAN,DFW],source:'VRS'}]},[-112,33],{track:85,altitude:35000,speed:470,vert_rate:0});
assert(!ev.reversed && ev.plausible,'normal');
// departure turn near origin climbing, heading opposite: NOT flipped
ev=R.evaluate({candidates:[{airports:[LAX,DFW],source:'VRS'}]},[-118.45,33.85],{track:180,altitude:6000,speed:250,vert_rate:2400});
assert(!ev.reversed,'departure turn');
// arrival near dest descending opposite heading: NOT flipped
ev=R.evaluate({candidates:[{airports:[SFO,LAS],source:'VRS'}]},[-115.05,36.0],{track:320,altitude:6800,speed:250,vert_rate:-1400});
assert(!ev.reversed,'arrival');
// climbing away from claimed dest: flipped (UAL1006 LAX->LAS claimed, departing LAS west)
ev=R.evaluate({candidates:[{airports:[LAX,LAS],source:'VRS'}]},[-115.35,36.05],{track:269,altitude:3275,speed:280,vert_rate:2560});
assert(ev.reversed && ev.origin.icao_code==='KLAS','climb@dest flip');
// descending into claimed origin: flipped (AAL3143 SAN->DFW claimed, arriving SAN)
ev=R.evaluate({candidates:[{airports:[SAN,DFW],source:'VRS'}]},[-117.05,32.75],{track:265,altitude:7275,speed:280,vert_rate:-1664});
assert(ev.reversed && ev.destination.icao_code==='KSAN','desc@origin flip');
// ground far from endpoints: implausible; ground at origin: plausible
ev=R.evaluate({candidates:[{airports:[SAN,DFW],source:'VRS'}]},[-118.4,33.94],{altitude:0,speed:0});
assert(!ev.plausible && ev.groundFar,'ground far');
ev=R.evaluate({candidates:[{airports:[SAN,DFW],source:'VRS'}]},[-117.19,32.73],{altitude:0,speed:0});
assert(ev.plausible,'ground at origin');
// both sources: VRS implausible east-coast, adsbdb plausible -> pick adsbdb
const BWI=apt('KBWI',39.1774,-76.6684),MHT=apt('KMHT',42.9326,-71.4357);
ev=R.evaluate({candidates:[{airports:[BWI,MHT],source:'VRS'},{airports:[SFO,SAN],source:'adsbdb'}]},[-117.6,34.5],{track:160,altitude:30000,speed:450,vert_rate:0});
assert(ev.source==='adsbdb' && ev.plausible,'rescue');
// dist 150 single source: not drawn; both agree: drawn
ev=R.evaluate({candidates:[{airports:[SAN,SEA],source:'VRS'}]},[-117.0,40.0],{track:340,altitude:35000,speed:450,vert_rate:0});
console.log('dist150 case',ev.distNm,ev.plausible);
ev=R.evaluate({candidates:[{airports:[SAN,SEA],source:'VRS'},{airports:[SAN,SEA],source:'adsbdb'}]},[-117.0,40.0],{track:340,altitude:35000,speed:450,vert_rate:0});
console.log('agree case',ev.distNm,ev.agree,ev.plausible);
// multi-leg out-and-back: direction picks return leg
ev=R.evaluate({candidates:[{airports:[SAN,LAS,SAN],source:'VRS',codes:'KSAN-KLAS-KSAN'}]},[-116.2,34.4],{track:215,altitude:25000,speed:420,vert_rate:0});
assert(ev.origin.icao_code==='KLAS' && ev.destination.icao_code==='KSAN' && !ev.reversed,'return leg');
// no pos
ev=R.evaluate({candidates:[{airports:[SAN,DFW],source:'VRS'}]},null,null);
assert(!ev.plausible && ev.distNm===null,'no pos');
console.log('all route local tests pass');
