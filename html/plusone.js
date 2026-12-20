/* Plus One Flyers fleet tail numbers — shared by the classic
   dump1090 UI (gmap.html) and the modern prototype (modern.html)
   so the list is maintained in exactly one place. Aircraft whose
   registration (or GA callsign, which is the tail) matches are
   colored red on both maps, overriding category color (emergency
   squawk is also red; the magenta transcription ring stays
   distinct).
   Source: ScheduleMaster Resource Info > Aircraft, extracted
   2026-12-20, 80 airplanes (MYF 54 / SEE 19 / CRQ 6 / RNM 1;
   SIM09/SIM10 simulators excluded). Refresh when the fleet
   changes. N724NF is NOT in the ScheduleMaster fleet (closest
   is N734NF, included) — do not add it. */
var PLUS_ONE_TAILS = [
  'N4555W', 'N28GK', 'N5027F', 'N5908S', 'N7DU', 'N3803E', 'N6706Y',
  'N76351', 'N105UC', 'N46275', 'N2989U', 'N8401L', 'N79212', 'N7646G',
  'N1495U', 'N70597', 'N12623', 'N1560V', 'N20115', 'N4633Q', 'N9285H',
  'N172KW', 'N172RW', 'N172SX', 'N2219E', 'N3334E', 'N3386E', 'N355G',
  'N4629D', 'N4922D', 'N5150D', 'N5208D', 'N5396E', 'N6190D', 'N6409D',
  'N733JW', 'N733TK', 'N734DN', 'N734NF', 'N734RE', 'N737HJ', 'N737HY',
  'N738AZ', 'N738QA', 'N738RF', 'N738TB', 'N797RJ', 'N9246N', 'N1201F',
  'N4956D', 'N4975F', 'N5291E', 'N734VX', 'N75733', 'N80906', 'N9488G',
  'N918FA', 'N950AC', 'N96621', 'N483SP', 'N509SP', 'N2462P', 'N627KW',
  'N7577N', 'N9959E', 'N1784R', 'N811TW', 'N210BX', 'N1711T', 'N7522P',
  'N2425M', 'N44886', 'N81916', 'N2140T', 'N2863U', 'N4411X', 'N5676V',
  'N910MR', 'N4389X', 'N213CD'
];
var PLUS_ONE_TAIL_SET = {};
PLUS_ONE_TAILS.forEach(function (t) { PLUS_ONE_TAIL_SET[t] = true; });

/* Match on registration first ('r' in aircraft.json, or a
   registration property), then on the flight/callsign field,
   which for GA aircraft is the tail number itself. */
function isPlusOneTail(ac) {
  if (!ac) return false;
  var candidates = [ac.r, ac.registration, ac.flight];
  for (var i = 0; i < candidates.length; i++) {
    var v = String(candidates[i] || '').trim().toUpperCase();
    if (v && PLUS_ONE_TAIL_SET[v]) return true;
  }
  return false;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { PLUS_ONE_TAILS: PLUS_ONE_TAILS,
                     isPlusOneTail: isPlusOneTail };
}
