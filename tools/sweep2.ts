// Param sweep round 2: node tools/sweep2.ts <kit dir>
import { createStrategy, DEFAULT_PARAMS, type Params } from '../strategy.ts';
import { loadDataset, makeHello, phaseSeed, simulate } from './sim.ts';

const kit = process.argv[2]!;
const ds = loadDataset(kit);
const hello = makeHello(phaseSeed('pilot-pumpfun-replay', 'dev', ds.sha256));
const sol = (x: bigint) => Number(x) / 1e9;

const NI: Partial<Params> = { ignMaxAge: 0 };
const variants: [string, Partial<Params>][] = [
  ['noign', NI],
  ['noign+sel', { ...NI, minBuyers: 25, minNetSol: 3, minWindowTrades: 20 }],
  ['noign+small', { ...NI, stakeFrac: 0.45, weakStakeFrac: 0.12, initFrac: 0.06 }],
  ['noign+sel+small', { ...NI, minBuyers: 25, minNetSol: 3, minWindowTrades: 20, stakeFrac: 0.45, weakStakeFrac: 0.12, initFrac: 0.06 }],
  ['noign+door25', { ...NI, doorMinRq: 25 }],
  ['noign+door35', { ...NI, doorMinRq: 35 }],
  ['noign+doorproof', { ...NI, doorMinNet: 15, doorMinBuyers: 45, doorMinTrades: 45 }],
  ['noign+doorloose', { ...NI, doorMinNet: 8, doorMinBuyers: 25, doorMinTrades: 25, doorMinSr: 0.2 }],
  ['noign+bank70', { ...NI, tp1Frac: 0.7, weakTp1Frac: 0.8 }],
  ['noign+ride45', { ...NI, rideRqSol: 45 }],
  ['noign+maxup1.2', { ...NI, maxPriceUp: 1.2 }],
  ['noign+sel30', { ...NI, minBuyers: 30, minNetSol: 4 }],
  ['noign+stake55', { ...NI, stakeFrac: 0.55 }],
  ['noign+addg1.6', { ...NI, addGrowth: 1.6 }],
  ['noign+fade2.5', { ...NI, fadeNetSol: 2.5, fadeWindow: 30 }],
  ['noign+strong30', { ...NI, strongBuyers: 30, strongSr: 0.35, strongMaxUp: 1.0 }],
  ['noign+trail35', { ...NI, trail: 0.35, trailArm: 0.2 }],
  ['noign+maxhold4000', { ...NI, maxHold: 4000 }],
  ['noign+eq90', { ...NI, equityFrac: 0.9, stakeFrac: 0.55, weakStakeFrac: 0.15 }],
  ['noign+sel+door25', { ...NI, minBuyers: 25, minNetSol: 3, doorMinRq: 25 }],
];

for (const [name, ov] of variants) {
  const p = { ...DEFAULT_PARAMS, ...ov };
  const r = simulate(ds, hello, createStrategy(p));
  const twoX = simulate(ds, hello, createStrategy(p), { feeMultiplier: 2n });
  const wins = r.trips.filter((t) => t.pnl > 0n).length;
  const sorted = [...r.trips].sort((a, b) => (b.pnl > a.pnl ? 1 : -1));
  const top3 = sorted.slice(0, 3).reduce((s, t) => s + sol(t.pnl), 0);
  console.log(
    `${name.padEnd(20)} net ${sol(r.netPnl).toFixed(3).padStart(9)} 2x ${sol(twoX.netPnl).toFixed(3).padStart(9)} dd ${r.maxDrawdown.toFixed(3)} fills ${r.fills} coins ${r.mints} wins ${wins}/${r.trips.length} top3 ${top3.toFixed(2)} rest ${(sol(r.netPnl) - top3).toFixed(2)}`,
  );
}
