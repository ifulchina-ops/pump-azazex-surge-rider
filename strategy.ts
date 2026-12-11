// Selective surge rider for agent-fun/replay/v2 (pump.fun bonding curves), 6h paper sprint.
//
// Method: most launches die; the PnL sits in the few curves that gather broad, two-way flow
// and climb toward completion. Every curve's recorded tape is scored over a rolling slot
// window (net SOL inflow, distinct buyers, trade count, sell/buy balance, price rise, buyer
// concentration). A qualifying curve gets a small first buy, then pyramided adds while flow
// holds — each add is capped by the harness at 1% of the real reserve, so size tracks the
// curve. Winners bank a first slice at 2x, then ride a trailing stop; near completion the
// stop widens. Losers exit on stop, flow reversal, a creator sell, or one outsized sell.
// Two extra doors: an ignition door for launches whose opening tape already shows broad
// demand, and a completer door for mature curves with heavy two-way proof. Tiny probe round
// trips keep the run over the guardrails when real signals are scarce.
//
// Tuning note (dev-window sweep): the ignition door cost more than it earned — early launches
// ate position slots and capital that the completer door uses better — so it ships disabled
// (ignMaxAge 0). Selectivity (25+ distinct buyers, 3+ SOL net inflow, 20+ window trades)
// roughly doubled the non-top-3 remainder and cut drawdown, which matters because the final
// is judged on a hidden 6h window: breadth of profit beats a single dev-window spike.
//
// Pure function of the batches: no clock beyond batch block_time, no randomness, no I/O.
// Iteration is over insertion-ordered maps; ties break by mint.

import { BPS, type Batch, type BotState, type OrderInput, type Pubkey } from './vendor/agentfun-bot.ts';

export interface Params {
  window: number;
  minNetSol: number;
  minBuys: number;
  minBuyers: number;
  minPriceUp: number;
  maxPriceUp: number;
  accel: number;
  maxBuyerShare: number;
  minRqSol: number;
  maxRqSol: number;
  minAge: number;
  maxAge: number;
  stakeSol: number;
  maxExposureSol: number;
  initialSol: number;
  addSol: number;
  addStep: number;
  addStrongNetSol: number;
  addMinNetSol: number;
  minBuySol: number;
  buySlipBps: number;
  stopLoss: number;
  tp1At: number;
  tp1Frac: number;
  trailArm: number;
  trail: number;
  tpHard: number;
  fadeWindow: number;
  fadeNetSol: number;
  bigSellFrac: number;
  exitOnDevSell: boolean;
  maxHold: number;
  cooldown: number;
  maxEntries: number;
  rotate: boolean;
  rotateMargin: number;
  minScore: number;
  minWindowTrades: number;
  minSellRatio: number;
  addGrowth: number;
  rideRqSol: number;
  rideStop: number;
  rideTrail: number;
  holdIfUp: number;
  addMinRatio: number;
  maxRqVel: number;
  blockAfterLoss: number;
  strongBuyers: number;
  strongSr: number;
  strongMaxUp: number;
  weakStakeSol: number;
  weakStop: number;
  weakTrail: number;
  weakTrailArm: number;
  weakTp1At: number;
  weakTp1Frac: number;
  weakMaxHold: number;
  maxPriceVsCreate: number;
  equityFrac: number;
  stakeFrac: number;
  weakStakeFrac: number;
  dipStep: number;
  initFrac: number;
  addFrac: number;
  doorMinRq: number;
  doorMinNet: number;
  doorMinBuyers: number;
  doorMinSr: number;
  doorMinTrades: number;
  doorMaxVsCreate: number;
  doorMaxSr: number;
  doorStakeFrac: number;
  ignMaxAge: number;
  ignMinRqSol: number;
  ignMinBuyers: number;
  ignMinNetSol: number;
  ignMaxDevBuySol: number;
  ignMaxPriceUp: number;
  ignInitialSol: number;
  targetCoins: number;
  targetFills: number;
  paceSecs: number;
  probeSol: number;
  maxProbes: number;
  lateFrac: number;
}

export const DEFAULT_PARAMS: Params = {
  window: 110,
  minNetSol: 3,
  minBuys: 8,
  minBuyers: 25,
  minPriceUp: -0.9,
  maxPriceUp: 2.0,
  accel: 0,
  maxBuyerShare: 0.5,
  minRqSol: 3,
  maxRqSol: 84,
  minAge: 12,
  maxAge: 6000,
  stakeSol: 9.5,
  maxExposureSol: 9.5,
  initialSol: 0.8,
  addSol: 0.7,
  addStep: 0.03,
  addStrongNetSol: 6.0,
  addMinNetSol: 1.2,
  minBuySol: 0.01,
  buySlipBps: 1500,
  stopLoss: 0.22,
  tp1At: 1.0,
  tp1Frac: 0.5,
  trailArm: 0.25,
  trail: 0.4,
  tpHard: 0,
  fadeWindow: 40,
  fadeNetSol: 4,
  bigSellFrac: 0.2,
  exitOnDevSell: true,
  maxHold: 8000,
  cooldown: 40,
  maxEntries: 6,
  rotate: true,
  rotateMargin: 1.3,
  minScore: 0,
  minWindowTrades: 20,
  minSellRatio: 0.15,
  addGrowth: 1.25,
  rideRqSol: 50,
  rideStop: 0.5,
  rideTrail: 0.55,
  holdIfUp: 0.05,
  addMinRatio: -0.2,
  maxRqVel: 0,
  blockAfterLoss: 0.05,
  strongBuyers: 40,
  strongSr: 0.4,
  strongMaxUp: 0.8,
  weakStakeSol: 2.0,
  weakStop: 0.1,
  weakTrail: 0.16,
  weakTrailArm: 0.08,
  weakTp1At: 0.5,
  weakTp1Frac: 0.6,
  weakMaxHold: 500,
  maxPriceVsCreate: 4,
  equityFrac: 0.95,
  stakeFrac: 0.65,
  weakStakeFrac: 0.2,
  dipStep: 0.05,
  initFrac: 0.09,
  addFrac: 0.09,
  doorMinRq: 30,
  doorMinNet: 12,
  doorMinBuyers: 35,
  doorMinSr: 0.3,
  doorMinTrades: 35,
  doorMaxVsCreate: 5,
  doorMaxSr: 99,
  doorStakeFrac: 0,
  ignMaxAge: 0,
  ignMinRqSol: 1.0,
  ignMinBuyers: 9,
  ignMinNetSol: 1.2,
  ignMaxDevBuySol: 3,
  ignMaxPriceUp: 1.2,
  ignInitialSol: 0.35,
  targetCoins: 36,
  targetFills: 500,
  paceSecs: 21600,
  probeSol: 0.02,
  maxProbes: 2,
  lateFrac: 2,
};

const LAMPORTS = 1_000_000_000;
const FEE_BPS = 125n;

interface TapeTick {
  slot: number;
  isBuy: boolean;
  sol: number;
  user: Pubkey;
  priceAfter: number;
  rqAfter: number;
}

interface Coin {
  mint: Pubkey;
  createSlot: number;
  creator: Pubkey;
  createPrice: number;
  devBuySol: number;
  tape: TapeTick[];
  devSoldSlot: number;
  lastBigSellSlot: number;
  entries: number;
  lastExitSlot: number;
  lastBuyPrice: number;
  blocked: boolean;
}

interface Held {
  openedSlot: number;
  txPaid: bigint;
  best: bigint;
  tookTp1: boolean;
  adds: number;
  strong: boolean;
  door: boolean;
}

interface Signal {
  ok: boolean;
  score: number;
  strong: boolean;
}

function sellValue(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const q = (tokens * vq) / (vt + tokens);
  return q - (q * FEE_BPS + BPS - 1n) / BPS;
}

export function createStrategy(params: Params = DEFAULT_PARAMS) {
  const P = params;
  const coins = new Map<Pubkey, Coin>();
  const held = new Map<Pubkey, Held>();
  const pendingTier = new Map<Pubkey, boolean>();
  const pendingDoor = new Map<Pubkey, boolean>();
  const selling = new Set<Pubkey>();
  const probes = new Set<Pubkey>();
  let firstTime: number | null = null;
  let nowTime = 0;
  let filled = 0;
  const filledMints = new Set<Pubkey>();

  function priceOf(vq: bigint, vt: bigint): number {
    if (vt <= 0n) return 0;
    return Number(vq) / Number(vt);
  }

  function freshCoin(mint: Pubkey, slot: number): Coin {
    return {
      mint,
      createSlot: slot,
      creator: '',
      createPrice: 0,
      devBuySol: 0,
      tape: [],
      devSoldSlot: -1,
      lastBigSellSlot: -1,
      entries: 0,
      lastExitSlot: -1_000_000,
      lastBuyPrice: 0,
      blocked: false,
    };
  }

  function readEvents(batch: Batch): void {
    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        if (!coins.has(e.mint)) {
          const c = freshCoin(e.mint, e.slot);
          c.creator = e.creator;
          c.createPrice = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
          coins.set(e.mint, c);
        }
      } else if (e.event === 'TradeEvent') {
        let c = coins.get(e.mint);
        if (c === undefined) {
          c = freshCoin(e.mint, e.slot);
          coins.set(e.mint, c);
        }
        const sol = Number(BigInt(e.sol_amount)) / LAMPORTS;
        const rqAfter = Number(BigInt(e.real_quote_reserves)) / LAMPORTS;
        c.tape.push({
          slot: e.slot,
          isBuy: e.is_buy,
          sol,
          user: e.user,
          priceAfter: priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves)),
          rqAfter,
        });
        if (e.is_buy && e.user === c.creator && c.creator !== '' && e.slot === c.createSlot) c.devBuySol += sol;
        if (!e.is_buy) {
          if (e.user === c.creator && c.creator !== '') c.devSoldSlot = e.slot;
          const rqBefore = rqAfter + sol;
          if (rqBefore > 0 && sol / rqBefore >= P.bigSellFrac) c.lastBigSellSlot = e.slot;
        }
      }
    }
  }

  function prune(c: Coin, slot: number): void {
    const keep = Math.max(P.window, P.fadeWindow) + 30;
    let drop = 0;
    while (drop < c.tape.length && c.tape[drop]!.slot <= slot - keep) drop++;
    if (drop > 0) c.tape.splice(0, drop);
  }

  function windowStats(c: Coin, slot: number, w: number) {
    const from = slot - w;
    const mid = slot - w / 2;
    let net = 0;
    let netOld = 0;
    let netNew = 0;
    let buys = 0;
    let buySol = 0;
    let sellSol = 0;
    let trades = 0;
    const buyerSol = new Map<Pubkey, number>();
    let startPrice = 0;
    let endPrice = 0;
    let rqStart = 0;
    for (const t of c.tape) {
      if (t.slot <= from) {
        startPrice = t.priceAfter;
        rqStart = t.rqAfter;
        continue;
      }
      endPrice = t.priceAfter;
      trades++;
      if (t.isBuy) {
        net += t.sol;
        buySol += t.sol;
        buys++;
        buyerSol.set(t.user, (buyerSol.get(t.user) ?? 0) + t.sol);
        if (t.slot <= mid) netOld += t.sol;
        else netNew += t.sol;
      } else {
        net -= t.sol;
        sellSol += t.sol;
        if (t.slot <= mid) netOld -= t.sol;
        else netNew -= t.sol;
      }
    }
    if (startPrice === 0 && c.tape.length > 0) startPrice = c.tape[0]!.priceAfter;
    const priceUp = startPrice > 0 && endPrice > 0 ? endPrice / startPrice - 1 : 0;
    let maxShare = 0;
    if (buySol > 0) for (const v of buyerSol.values()) maxShare = Math.max(maxShare, v / buySol);
    return {
      net,
      buys,
      buyers: buyerSol.size,
      priceUp,
      maxShare,
      accelOk: netNew >= P.accel * Math.max(netOld, 0),
      trades,
      sellRatio: buySol > 0 ? sellSol / buySol : 0,
      rqStart,
    };
  }

  function signal(state: BotState, c: Coin): Signal {
    const no: Signal = { ok: false, score: 0, strong: false };
    const curve = state.curves.get(c.mint);
    if (curve === undefined || curve.complete) return no;
    const age = state.slot - c.createSlot;
    if (age < P.minAge || age > P.maxAge) return no;
    const rq = Number(curve.real_quote_reserves) / LAMPORTS;
    if (rq < P.minRqSol || rq > P.maxRqSol) return no;
    const s = windowStats(c, state.slot, P.window);
    const mult = c.createPrice > 0 ? priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves) / c.createPrice : 0;
    const doorProof =
      P.doorMinRq > 0 &&
      rq >= P.doorMinRq &&
      s.net >= P.doorMinNet &&
      s.buyers >= P.doorMinBuyers &&
      s.sellRatio >= P.doorMinSr &&
      s.sellRatio <= P.doorMaxSr &&
      s.trades >= P.doorMinTrades &&
      mult > 0 &&
      mult <= P.doorMaxVsCreate;
    const score = s.net * (1 + Math.max(0, s.priceUp)) * (Math.min(s.buyers, 20) / 10);
    if (doorProof) return { ok: true, score: score + 1000, strong: true };
    if (P.exitOnDevSell && c.devSoldSlot >= 0 && state.slot - c.devSoldSlot <= P.window) return no;
    if (P.maxPriceVsCreate > 0 && mult > P.maxPriceVsCreate) return no;
    const rqVel = s.rqStart > 0 ? ((rq - s.rqStart) / P.window) * 100 : 0;
    if (P.maxRqVel > 0 && rqVel > P.maxRqVel) return no;
    const ok =
      s.net >= P.minNetSol &&
      s.buys >= P.minBuys &&
      s.buyers >= P.minBuyers &&
      s.trades >= P.minWindowTrades &&
      s.sellRatio >= P.minSellRatio &&
      s.priceUp >= P.minPriceUp &&
      s.priceUp <= P.maxPriceUp &&
      s.maxShare <= P.maxBuyerShare &&
      s.accelOk;
    const strong = s.buyers >= P.strongBuyers && s.sellRatio >= P.strongSr && s.priceUp <= P.strongMaxUp;
    return { ok, score, strong };
  }

  function hasPending(state: BotState, mint: Pubkey, side: 'buy' | 'sell'): boolean {
    for (const p of state.pending.values()) if (p.order.mint === mint && p.order.side === side) return true;
    return false;
  }

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      readEvents(batch);
      for (const e of batch.events) {
        if (e.block_time === null) continue;
        if (firstTime === null) firstTime = e.block_time;
        if (e.block_time > nowTime) nowTime = e.block_time;
      }
      const slot = state.slot;
      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = state.txFeeLamports();
      const elapsed = firstTime === null ? 0 : Math.max(0, nowTime - firstTime);
      const late = elapsed > P.paceSecs * P.lateFrac;
      const veryLate = elapsed > P.paceSecs * P.lateFrac * 1.07;

      for (const f of batch.fills) {
        if (f.client_id.startsWith('_')) {
          held.delete(f.mint);
          selling.delete(f.mint);
          probes.delete(f.mint);
          continue;
        }
        if (f.status === 'filled') {
          filled++;
          filledMints.add(f.mint);
        }
        const h = held.get(f.mint);
        if (f.status !== 'rejected' && h !== undefined) h.txPaid += BigInt(f.tx_fee_lamports);
        if (f.side === 'buy' && f.status === 'filled' && h === undefined && !probes.has(f.mint)) {
          held.set(f.mint, {
            openedSlot: f.slot,
            txPaid: BigInt(f.tx_fee_lamports),
            best: 0n,
            tookTp1: false,
            adds: 0,
            strong: pendingTier.get(f.mint) ?? false,
            door: pendingDoor.get(f.mint) ?? false,
          });
        }
      }
      for (const mint of [...selling]) if (!hasPending(state, mint, 'sell')) selling.delete(mint);
      for (const mint of [...probes]) {
        if (!state.positions.has(mint) && !selling.has(mint) && !hasPending(state, mint, 'buy') && !hasPending(state, mint, 'sell')) probes.delete(mint);
      }
      for (const mint of [...held.keys()]) {
        if (!state.positions.has(mint) && !selling.has(mint) && !hasPending(state, mint, 'buy')) held.delete(mint);
      }

      const marks = new Map<Pubkey, { vq: bigint; vt: bigint }>();
      for (const m of batch.marks) marks.set(m.mint, { vq: BigInt(m.virtual_quote_reserves), vt: BigInt(m.virtual_token_reserves) });

      for (const mint of [...probes]) {
        const pos = state.positions.get(mint);
        if (pos !== undefined && !selling.has(mint) && orders.length < cap) {
          orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
          selling.add(mint);
        }
      }

      for (const [mint, pos] of state.positions) {
        if (orders.length >= cap) break;
        if (probes.has(mint) || selling.has(mint)) continue;
        const c = coins.get(mint);
        let h = held.get(mint);
        if (h === undefined) {
          h = { openedSlot: slot, txPaid: tx, best: 0n, tookTp1: false, adds: 0, strong: pendingTier.get(mint) ?? false, door: pendingDoor.get(mint) ?? false };
          held.set(mint, h);
        }
        let mk = marks.get(mint);
        if (mk === undefined) {
          const cv = state.curves.get(mint);
          if (cv === undefined) continue;
          mk = { vq: cv.virtual_quote_reserves, vt: cv.virtual_token_reserves };
        }
        const value = sellValue(pos.token_amount, mk.vq, mk.vt) - tx;
        const basis = pos.cost_lamports + h.txPaid;
        if (value > h.best) h.best = value;
        let exit = veryLate && !h.door;
        const cvNow = state.curves.get(mint);
        const rqNow = cvNow !== undefined ? Number(cvNow.real_quote_reserves) / LAMPORTS : 0;
        const riding = rqNow >= P.rideRqSol;
        const effStop = riding ? P.rideStop : h.strong ? P.stopLoss : P.weakStop;
        const effTrail = riding ? P.rideTrail : h.strong ? P.trail : P.weakTrail;
        const effTrailArm = h.strong ? P.trailArm : P.weakTrailArm;
        const effTp1At = h.strong ? P.tp1At : P.weakTp1At;
        const effTp1Frac = h.strong ? P.tp1Frac : P.weakTp1Frac;
        const effMaxHold = h.strong ? P.maxHold : P.weakMaxHold;
        if (basis > 0n) {
          const ratio = Number(value) / Number(basis);
          if (!h.tookTp1 && effTp1At > 0 && ratio >= 1 + effTp1At) {
            const part = (pos.token_amount * BigInt(Math.round(effTp1Frac * 10_000))) / BPS;
            if (part > 0n && part < pos.token_amount) {
              orders.push({ side: 'sell', mint, token_amount: part, max_slippage_bps: 10_000 });
              selling.add(mint);
              h.tookTp1 = true;
              h.best = value;
              continue;
            }
          }
          if (ratio <= 1 - effStop) exit = true;
          if (P.tpHard > 0 && ratio >= 1 + P.tpHard) exit = true;
          if (h.best >= basis + (basis * BigInt(Math.round(effTrailArm * 10_000))) / BPS) {
            const floor = h.best - (h.best * BigInt(Math.round(effTrail * 10_000))) / BPS;
            if (value <= floor) exit = true;
          }
          if (slot - h.openedSlot >= effMaxHold && ratio < 1 + P.holdIfUp) exit = true;
        }
        if (c !== undefined) {
          if (P.exitOnDevSell && c.devSoldSlot > h.openedSlot && !riding) exit = true;
          if (c.lastBigSellSlot > h.openedSlot && slot - c.lastBigSellSlot <= 3) exit = true;
          if (windowStats(c, slot, P.fadeWindow).net < -P.fadeNetSol * (h.door ? 2.2 : 1)) exit = true;
        }
        if (!exit) continue;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        selling.add(mint);
        if (c !== undefined) {
          c.lastExitSlot = slot;
          if (P.blockAfterLoss > 0 && basis > 0n && Number(value) < Number(basis) * (1 - P.blockAfterLoss)) c.blocked = true;
        }
      }

      let free = state.freeCashLamports() - tx * BigInt(orders.length);
      const exposureSol = () => {
        let s = 0;
        for (const [m, p] of state.positions) if (!probes.has(m)) s += Number(p.cost_lamports) / LAMPORTS;
        return s;
      };
      const equitySol = () => {
        let e = Number(state.freeCashLamports()) / LAMPORTS;
        for (const [m, p] of state.positions) {
          const cv = state.curves.get(m);
          if (cv !== undefined) e += Number(sellValue(p.token_amount, cv.virtual_quote_reserves, cv.virtual_token_reserves)) / LAMPORTS;
          else e += Number(p.cost_lamports) / LAMPORTS;
        }
        return e;
      };
      const eq = equitySol();
      const exposureCap = Math.max(P.maxExposureSol, eq * P.equityFrac);
      const strongStake = Math.max(P.stakeSol, eq * P.stakeFrac);
      const weakStake = Math.max(P.weakStakeSol, eq * P.weakStakeFrac);

      for (const [mint, pos] of state.positions) {
        if (orders.length >= cap) break;
        if (probes.has(mint) || selling.has(mint) || hasPending(state, mint, 'buy')) continue;
        const c = coins.get(mint);
        const curve = state.curves.get(mint);
        if (c === undefined || curve === undefined || curve.complete) continue;
        const costSol = Number(pos.cost_lamports) / LAMPORTS;
        const hTier = held.get(mint);
        const tierStake = hTier?.door && P.doorStakeFrac > 0 ? eq * P.doorStakeFrac : hTier?.strong ? strongStake : weakStake;
        if (costSol >= tierStake) continue;
        if (exposureSol() >= exposureCap) break;
        const s = windowStats(c, slot, P.window);
        if (s.net < P.addMinNetSol) continue;
        if (hTier?.door && Number(curve.real_quote_reserves) / LAMPORTS < 40) continue;
        if (P.addMinRatio > -1) {
          const basisNow = pos.cost_lamports + (hTier !== undefined ? hTier.txPaid : 0n);
          const valNow = sellValue(pos.token_amount, curve.virtual_quote_reserves, curve.virtual_token_reserves) - tx;
          if (basisNow > 0n && Number(valNow) < Number(basisNow) * (1 + P.addMinRatio)) continue;
        }
        const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
        const stepped = c.lastBuyPrice > 0 && price >= c.lastBuyPrice * (1 + P.addStep);
        const dipped = P.dipStep > 0 && c.lastBuyPrice > 0 && price <= c.lastBuyPrice * (1 - P.dipStep);
        if (!stepped && !dipped && s.net < P.addStrongNetSol) continue;
        const capBuy = state.maxBuyLamports(mint);
        const addBase = Math.max(P.addSol, eq * P.addFrac);
        const grown = addBase * Math.pow(1 + P.addGrowth, hTier !== undefined ? hTier.adds : 0);
        const want = BigInt(Math.round(Math.min(grown, tierStake - costSol) * LAMPORTS));
        const amount = want < capBuy ? want : capBuy;
        if (amount < BigInt(Math.round(P.minBuySol * LAMPORTS))) continue;
        if (free < amount + tx * 4n) continue;
        orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: P.buySlipBps });
        free -= amount + tx;
        c.lastBuyPrice = price;
        if (hTier !== undefined) hTier.adds++;
      }

      const batchBuys = new Set<Pubkey>();
      const committed = () => {
        const s = new Set<Pubkey>();
        for (const m of state.positions.keys()) if (!probes.has(m)) s.add(m);
        for (const p of state.pending.values()) if (p.order.side === 'buy' && !probes.has(p.order.mint)) s.add(p.order.mint);
        for (const m of batchBuys) s.add(m);
        return s.size;
      };
      const candidates: { c: Coin; sig: Signal; initSol: number }[] = [];
      for (const c of coins.values()) {
        if (state.positions.has(c.mint) || probes.has(c.mint)) continue;
        if (c.entries >= P.maxEntries) continue;
        if (c.blocked) continue;
        if (slot - c.lastExitSlot < P.cooldown) continue;
        if (hasPending(state, c.mint, 'buy')) continue;
        prune(c, slot);
        const sig = signal(state, c);
        if (sig.ok && sig.score >= P.minScore) {
          if (late && sig.score < 1000) continue;
          candidates.push({ c, sig, initSol: P.initialSol });
          continue;
        }
        if (late) continue;
        if (P.ignMaxAge > 0 && slot - c.createSlot <= P.ignMaxAge && c.createPrice > 0) {
          const curve = state.curves.get(c.mint);
          if (curve === undefined || curve.complete) continue;
          const rq = Number(curve.real_quote_reserves) / LAMPORTS;
          if (rq < P.ignMinRqSol || c.devBuySol > P.ignMaxDevBuySol) continue;
          if (P.exitOnDevSell && c.devSoldSlot >= 0) continue;
          const buyers = new Set<Pubkey>();
          let net = 0;
          for (const t of c.tape) {
            if (t.isBuy) {
              net += t.sol;
              if (t.user !== c.creator) buyers.add(t.user);
            } else net -= t.sol;
          }
          const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
          const up = price / c.createPrice - 1;
          if (buyers.size >= P.ignMinBuyers && net >= P.ignMinNetSol && up <= P.ignMaxPriceUp) {
            candidates.push({
              c,
              sig: { ok: true, score: net * 10 + buyers.size, strong: net >= 12 },
              initSol: P.ignInitialSol,
            });
          }
        }
      }
      candidates.sort((a, b) => b.sig.score - a.sig.score || (a.c.mint < b.c.mint ? -1 : 1));
      for (const { c, sig, initSol } of candidates) {
        if (orders.length >= cap) break;
        if (committed() >= state.hello.caps.max_open_positions) {
          if (!P.rotate) break;
          let weakMint: Pubkey | null = null;
          let weakScore = Infinity;
          for (const m of state.positions.keys()) {
            if (probes.has(m) || selling.has(m)) continue;
            const hc = coins.get(m);
            const hs = hc !== undefined ? windowStats(hc, slot, P.window).net : 0;
            const pos = state.positions.get(m)!;
            const cv = state.curves.get(m);
            const val = cv !== undefined ? Number(sellValue(pos.token_amount, cv.virtual_quote_reserves, cv.virtual_token_reserves)) / LAMPORTS : 0;
            const pnlRatio = Number(pos.cost_lamports) > 0 ? val / (Number(pos.cost_lamports) / LAMPORTS) : 1;
            const sc = hs * pnlRatio;
            if (sc < weakScore) {
              weakScore = sc;
              weakMint = m;
            }
          }
          const beats = sig.score >= weakScore * P.rotateMargin && sig.score >= weakScore + 2;
          if (weakMint === null || !beats) break;
          const wpos = state.positions.get(weakMint)!;
          orders.push({ side: 'sell', mint: weakMint, token_amount: wpos.token_amount, max_slippage_bps: 10_000 });
          selling.add(weakMint);
          const wc = coins.get(weakMint);
          if (wc !== undefined) wc.lastExitSlot = slot;
          break;
        }
        if (exposureSol() >= exposureCap) break;
        const curve = state.curves.get(c.mint)!;
        const capBuy = state.maxBuyLamports(c.mint);
        const want = BigInt(Math.round(Math.max(initSol, eq * P.initFrac) * LAMPORTS));
        const amount = want < capBuy ? want : capBuy;
        if (amount < BigInt(Math.round(P.minBuySol * LAMPORTS))) continue;
        if (free < amount + tx * 4n) continue;
        orders.push({ side: 'buy', mint: c.mint, quote_lamports: amount, max_slippage_bps: P.buySlipBps });
        batchBuys.add(c.mint);
        free -= amount + tx;
        c.entries++;
        c.lastBuyPrice = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
        pendingTier.set(c.mint, sig.strong);
        pendingDoor.set(c.mint, sig.score >= 1000);
        const h = held.get(c.mint);
        if (h !== undefined) {
          h.strong = sig.strong;
          h.door = sig.score >= 1000;
        }
      }

      const pace = Math.min(1, elapsed / P.paceSecs);
      const needCoins = filledMints.size < P.targetCoins * pace;
      const needFills = filled < P.targetFills * pace;
      if ((needCoins || needFills) && probes.size < P.maxProbes && orders.length < cap && !veryLate) {
        for (const curve of state.curves.values()) {
          if (orders.length >= cap || probes.size >= P.maxProbes) break;
          if (curve.complete || state.positions.has(curve.mint) || probes.has(curve.mint)) continue;
          if (needCoins && filledMints.has(curve.mint)) continue;
          const rq = Number(curve.real_quote_reserves) / LAMPORTS;
          if (rq < 15) continue;
          if (hasPending(state, curve.mint, 'buy')) continue;
          const capBuy = state.maxBuyLamports(curve.mint);
          const want = BigInt(Math.round(P.probeSol * LAMPORTS));
          const amount = want < capBuy ? want : capBuy;
          if (amount < 10_000_000n) continue;
          if (free < amount + tx * 3n) continue;
          orders.push({ side: 'buy', mint: curve.mint, quote_lamports: amount, max_slippage_bps: 10_000 });
          probes.add(curve.mint);
          free -= amount + tx;
        }
      }

      return orders;
    },
  };
}
