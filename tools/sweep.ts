// Param sweep: node tools/sweep.ts <kit dir>
import { createStrategy, DEFAULT_PARAMS, type Params } from '../strategy.ts';
import { loadDataset, makeHello, phaseSeed, simulate } from './sim.ts';

const kit = process.argv[2]!;
const ds = loadDataset(kit);
const hello = makeHello(phaseSeed('pilot-pumpfun-replay', 'dev', ds.sha256));
const sol = (x: bigint) => Number(x) / 1e9;

const variants: [string, Partial<Params>][] = [
  ['v1-base', {}],
  ['bank90', { tp1Frac: 0.9, weakTp1Frac: 0.9 }],
  ['bank90-early', { tp1At: 0.7, tp1Frac: 0.9, weakTp1At: 0.4, weakTp1Frac: 0.9 }],
  ['tight-stop', { stopLoss: 0.15, weakStop: 0.08, trail: 0.3, rideTrail: 0.45 }],
  ['selective', { minBuyers: 25, minNetSol: 3, minWindowTrades: 20 }],
  ['selective+bank', { minBuyers: 25, minNetSol: 3, tp1Frac: 0.7, weakTp1Frac: 0.8 }],
  ['bigstake', { stakeFrac: 0.85, initFrac: 0.12, addFrac: 0.12 }],
  ['smallstake', { stakeFrac: 0.45, weakStakeFrac: 0.12, initFrac: 0.06 }],
  ['ride55', { rideRqSol: 55, rideTrail: 0.5, rideStop: 0.45 }],
  ['no-ign', { ignMaxAge: 0 }],
  ['no-door', { doorMinRq: 0 }],
  ['door40', { doorMinRq: 40, doorMinNet: 15, doorMinBuyers: 45 }],
  ['w160', { window: 160 }],
  ['w80', { window: 80 }],
  ['maxup1.2', { maxPriceUp: 1.2 }],
  ['vscreate2.5', { maxPriceVsCreate: 2.5 }],
  ['fade-tight', { fadeNetSol: 2.5, fadeWindow: 30 }],
  ['addgrowth1.6', { addGrowth: 1.6 }],
  ['addgrowth0.9', { addGrowth: 0.9 }],
  ['strong30', { strongBuyers: 30, strongSr: 0.35, strongMaxUp: 1.0 }],
];

for (const [name, ov] of variants) {
  const p = { ...DEFAULT_PARAMS, ...ov };
  const r = simulate(ds, hello, createStrategy(p));
  const twoX = simulate(ds, hello, createStrategy(p), { feeMultiplier: 2n });
  const wins = r.trips.filter((t) => t.pnl > 0n).length;
  const sorted = [...r.trips].sort((a, b) => (b.pnl > a.pnl ? 1 : -1));
  const top3 = sorted.slice(0, 3).reduce((s, t) => s + sol(t.pnl), 0);
  console.log(
    `${name.padEnd(16)} net ${sol(r.netPnl).toFixed(3).padStart(9)} 2x ${sol(twoX.netPnl).toFixed(3).padStart(9)} dd ${r.maxDrawdown.toFixed(3)} fills ${r.fills} coins ${r.mints} wins ${wins}/${r.trips.length} top3 ${top3.toFixed(2)} rest ${(sol(r.netPnl) - top3).toFixed(2)}`,
  );
}
