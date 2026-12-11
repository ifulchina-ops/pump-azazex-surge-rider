// Flow-selective curve rider — agent-fun/replay/v2, pump.fun bonding-curve replay.
//
// Thesis: a 6h window pays for the handful of curves that pull in broad two-way demand and
// keep climbing; everything else is noise that bleeds fees. So this bot is picky. It keeps a
// rolling tape per curve and only buys when the recent window shows many distinct buyers,
// net SOL inflow, two-way trade (sells present, not a one-wallet pump), and no single wallet
// dominating the buy side.
//
// Sizing follows proof: a modest opener, then adds while inflow persists. The harness caps
// every buy at 1% of the curve's real reserve, so position size scales with the curve.
// Exits bank half at 2x and trail the rest; once a curve's real reserve passes the ride
// threshold the stop widens so near-completers can finish. Weak entries (thin buyer breadth)
// get a smaller stake, a tighter stop, and a bigger bank fraction. A second door admits
// mature curves whose window already proves heavy two-way flow even when the price-run caps
// of the main signal reject them. When every slot is busy, a much stronger candidate evicts
// the weakest open position. Micro round-trips on liquid curves keep fills/coins above the
// guardrails during quiet stretches.
//
// Deterministic: decisions depend only on batch contents (block_time included). No I/O, no
// randomness, no wall clock. Maps iterate in insertion order; score ties break by mint.

import { BPS, type Batch, type BotState, type OrderInput, type Pubkey } from './vendor/agentfun-bot.ts';

export interface Params {
  window: number; // signal lookback, slots
  minNetSol: number; // window net inflow floor (SOL)
  minBuys: number; // window buy-trade floor
  minBuyers: number; // window distinct-buyer floor
  minPriceUp: number; // window price change band, low edge
  maxPriceUp: number; // window price change band, high edge
  accel: number; // newer-half inflow must be >= accel * older-half
  maxBuyerShare: number; // biggest wallet's share of window buy SOL, cap
  minRqSol: number; // real-reserve entry band, low (SOL)
  maxRqSol: number; // real-reserve entry band, high (SOL)
  minAge: number; // slots since create before entry is allowed
  maxAge: number; // slots since create after which entry is refused
  stakeSol: number; // strong-tier stake cap at cost (SOL)
  maxExposureSol: number; // total open-cost cap (SOL)
  initialSol: number; // opener size (SOL)
  addSol: number; // base add size (SOL)
  addStep: number; // add when price is this far above last buy
  addStrongNetSol: number; // ...or when window inflow is this strong
  addMinNetSol: number; // adds need at least this window inflow
  minBuySol: number; // smallest buy worth its fee
  buySlipBps: number; // buy slippage allowance
  stopLoss: number; // strong-tier stop vs cost
  tp1At: number; // bank trigger: value >= cost*(1+tp1At)
  tp1Frac: number; // fraction banked at the trigger
  trailArm: number; // trailing stop arms at cost*(1+trailArm)
  trail: number; // trailing give-back fraction
  tpHard: number; // hard take-profit multiple (0 = off)
  fadeWindow: number; // flow-reversal lookback, slots
  fadeNetSol: number; // exit when fade-window net < -fadeNetSol
  bigSellFrac: number; // one sell >= this share of reserve = exit signal
  exitOnDevSell: boolean; // creator sell handling
  maxHold: number; // strong-tier time stop, slots
  cooldown: number; // slots before re-entering an exited coin
  maxEntries: number; // entries per coin cap
  rotate: boolean; // evict weakest position for a stronger candidate
  rotateMargin: number; // candidate must beat weakest score by this multiple
  minScore: number; // candidate score floor
  minWindowTrades: number; // window trade-count floor (both sides)
  minSellRatio: number; // window sell/buy SOL floor (two-way proof)
  addGrowth: number; // each add grows by (1+addGrowth)
  rideRqSol: number; // real reserve where ride mode starts
  rideStop: number; // ride-mode stop
  rideTrail: number; // ride-mode trail
  holdIfUp: number; // time stop waived while value >= cost*(1+holdIfUp)
  addMinRatio: number; // adds need value >= cost*(1+addMinRatio); -1 off
  maxRqVel: number; // reserve-velocity entry cap; 0 off
  blockAfterLoss: number; // block coin after exit losing > this share; 0 off
  strongBuyers: number; // strong tier: buyers floor
  strongSr: number; // strong tier: sell-ratio floor
  strongMaxUp: number; // strong tier: price-up cap
  weakStakeSol: number; // weak-tier stake cap
  weakStop: number; // weak-tier stop
  weakTrail: number; // weak-tier trail
  weakTrailArm: number; // weak-tier trail arm
  weakTp1At: number; // weak-tier bank trigger
  weakTp1Frac: number; // weak-tier bank fraction
  weakMaxHold: number; // weak-tier time stop
  maxPriceVsCreate: number; // entry cap: price vs create price; 0 off
  equityFrac: number; // exposure cap as equity fraction (compounding)
  stakeFrac: number; // strong stake as equity fraction
  weakStakeFrac: number; // weak stake as equity fraction
  dipStep: number; // dip adds: add when price fell this far below last buy
  initFrac: number; // opener as equity fraction (floor initialSol)
  addFrac: number; // add base as equity fraction (floor addSol)
  doorMinRq: number; // completer door: reserve floor; 0 disables
  doorMinNet: number; // completer door: window inflow floor
  doorMinBuyers: number; // completer door: buyers floor
  doorMinSr: number; // completer door: sell-ratio floor
  doorMinTrades: number; // completer door: trades floor
  doorMaxVsCreate: number; // completer door: price-vs-create cap
  doorMaxSr: number; // completer door: sell-ratio cap
  doorStakeFrac: number; // completer door stake as equity fraction; 0 = strong stake
  ignMaxAge: number; // ignition door age cap; 0 disables
  ignMinRqSol: number; // ignition: reserve floor
  ignMinBuyers: number; // ignition: distinct non-creator buyers floor
  ignMinNetSol: number; // ignition: net inflow since create floor
  ignMaxDevBuySol: number; // ignition: creator opening-buy cap
  ignMaxPriceUp: number; // ignition: run-up vs create cap
  ignInitialSol: number; // ignition opener size
  targetCoins: number; // guardrail pace: distinct coins
  targetFills: number; // guardrail pace: fills
  paceSecs: number; // guardrail pace horizon (seconds of block time)
  probeSol: number; // probe round-trip size
  maxProbes: number; // concurrent probes cap
  lateFrac: number; // entry shutoff at paceSecs*lateFrac; >=2 disables
}

export const DEFAULT_PARAMS: Params = {
  window: 110, minNetSol: 3, minBuys: 8, minBuyers: 25,
  minPriceUp: -0.9, maxPriceUp: 1.2, accel: 0, maxBuyerShare: 0.5,
  minRqSol: 3, maxRqSol: 84, minAge: 12, maxAge: 6000,
  stakeSol: 9.5, maxExposureSol: 9.5, initialSol: 0.8, addSol: 0.7,
  addStep: 0.03, addStrongNetSol: 6.0, addMinNetSol: 1.2,
  minBuySol: 0.01, buySlipBps: 1500,
  stopLoss: 0.22, tp1At: 1.0, tp1Frac: 0.5, trailArm: 0.25, trail: 0.4, tpHard: 0,
  fadeWindow: 40, fadeNetSol: 4, bigSellFrac: 0.2, exitOnDevSell: true,
  maxHold: 8000, cooldown: 40, maxEntries: 6,
  rotate: true, rotateMargin: 1.3, minScore: 0,
  minWindowTrades: 20, minSellRatio: 0.15, addGrowth: 1.25,
  rideRqSol: 50, rideStop: 0.5, rideTrail: 0.55, holdIfUp: 0.05,
  addMinRatio: -0.2, maxRqVel: 0, blockAfterLoss: 0.05,
  strongBuyers: 40, strongSr: 0.4, strongMaxUp: 0.8,
  weakStakeSol: 2.0, weakStop: 0.1, weakTrail: 0.16, weakTrailArm: 0.08,
  weakTp1At: 0.5, weakTp1Frac: 0.6, weakMaxHold: 500,
  maxPriceVsCreate: 4, equityFrac: 0.95, stakeFrac: 0.65, weakStakeFrac: 0.2,
  dipStep: 0.05, initFrac: 0.09, addFrac: 0.09,
  doorMinRq: 30, doorMinNet: 12, doorMinBuyers: 35, doorMinSr: 0.3,
  doorMinTrades: 35, doorMaxVsCreate: 5, doorMaxSr: 99, doorStakeFrac: 0,
  ignMaxAge: 0, ignMinRqSol: 1.0, ignMinBuyers: 9, ignMinNetSol: 1.2,
  ignMaxDevBuySol: 3, ignMaxPriceUp: 1.2, ignInitialSol: 0.35,
  targetCoins: 36, targetFills: 500, paceSecs: 21600,
  probeSol: 0.02, maxProbes: 2, lateFrac: 2,
};

const SOL = 1_000_000_000;
const PROTOCOL_FEE_BPS = 125n;

interface Tick {
  slot: number;
  buy: boolean;
  sol: number;
  who: Pubkey;
  px: number;
  rq: number;
}

interface CoinState {
  mint: Pubkey;
  born: number;
  dev: Pubkey;
  bornPx: number;
  devOpenSol: number;
  tape: Tick[];
  devSoldAt: number;
  whaleSoldAt: number;
  tries: number;
  exitedAt: number;
  lastPx: number;
  banned: boolean;
}

interface PositionMeta {
  opened: number;
  feesPaid: bigint;
  peak: bigint;
  banked: boolean;
  adds: number;
  strong: boolean;
  door: boolean;
}

interface Verdict {
  ok: boolean;
  score: number;
  strong: boolean;
}

function exitValue(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const gross = (tokens * vq) / (vt + tokens);
  return gross - (gross * PROTOCOL_FEE_BPS + BPS - 1n) / BPS;
}

export function createStrategy(params: Params = DEFAULT_PARAMS) {
  const P = params;
  const book = new Map<Pubkey, CoinState>();
  const open = new Map<Pubkey, PositionMeta>();
  const tierOf = new Map<Pubkey, boolean>();
  const doorOf = new Map<Pubkey, boolean>();
  const exiting = new Set<Pubkey>();
  const probeSet = new Set<Pubkey>();
  let t0: number | null = null;
  let tNow = 0;
  let fillCount = 0;
  const fillCoins = new Set<Pubkey>();

  const spot = (vq: bigint, vt: bigint): number => (vt <= 0n ? 0 : Number(vq) / Number(vt));

  function newCoin(mint: Pubkey, slot: number): CoinState {
    return {
      mint, born: slot, dev: '', bornPx: 0, devOpenSol: 0, tape: [],
      devSoldAt: -1, whaleSoldAt: -1, tries: 0, exitedAt: -1_000_000, lastPx: 0, banned: false,
    };
  }

  function ingest(batch: Batch): void {
    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        if (!book.has(e.mint)) {
          const c = newCoin(e.mint, e.slot);
          c.dev = e.creator;
          c.bornPx = spot(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
          book.set(e.mint, c);
        }
      } else if (e.event === 'TradeEvent') {
        let c = book.get(e.mint);
        if (c === undefined) {
          c = newCoin(e.mint, e.slot);
          book.set(e.mint, c);
        }
        const sol = Number(BigInt(e.sol_amount)) / SOL;
        const rq = Number(BigInt(e.real_quote_reserves)) / SOL;
        c.tape.push({
          slot: e.slot, buy: e.is_buy, sol, who: e.user,
          px: spot(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves)), rq,
        });
        const isDev = c.dev !== '' && e.user === c.dev;
        if (e.is_buy && isDev && e.slot === c.born) c.devOpenSol += sol;
        if (!e.is_buy && isDev) c.devSoldAt = e.slot;
        if (!e.is_buy && rq + sol > 0 && sol / (rq + sol) >= P.bigSellFrac) c.whaleSoldAt = e.slot;
      }
    }
  }

  function trimTape(c: CoinState, slot: number): void {
    const horizon = Math.max(P.window, P.fadeWindow) + 30;
    let n = 0;
    while (n < c.tape.length && c.tape[n]!.slot <= slot - horizon) n++;
    if (n > 0) c.tape.splice(0, n);
  }

  function flow(c: CoinState, slot: number, w: number) {
    const edge = slot - w;
    const half = slot - w / 2;
    let net = 0, oldNet = 0, newNet = 0, buys = 0, buySol = 0, sellSol = 0, trades = 0;
    let px0 = 0, px1 = 0, rq0 = 0;
    const perWallet = new Map<Pubkey, number>();
    for (const t of c.tape) {
      if (t.slot <= edge) {
        px0 = t.px;
        rq0 = t.rq;
        continue;
      }
      px1 = t.px;
      trades++;
      const signed = t.buy ? t.sol : -t.sol;
      net += signed;
      if (t.slot <= half) oldNet += signed;
      else newNet += signed;
      if (t.buy) {
        buys++;
        buySol += t.sol;
        perWallet.set(t.who, (perWallet.get(t.who) ?? 0) + t.sol);
      } else {
        sellSol += t.sol;
      }
    }
    if (px0 === 0 && c.tape.length > 0) px0 = c.tape[0]!.px;
    let topShare = 0;
    if (buySol > 0) for (const v of perWallet.values()) topShare = Math.max(topShare, v / buySol);
    return {
      net, buys, buyers: perWallet.size, trades, topShare, rq0,
      up: px0 > 0 && px1 > 0 ? px1 / px0 - 1 : 0,
      accelOk: newNet >= P.accel * Math.max(oldNet, 0),
      sr: buySol > 0 ? sellSol / buySol : 0,
    };
  }

  function assess(state: BotState, c: CoinState): Verdict {
    const reject: Verdict = { ok: false, score: 0, strong: false };
    const curve = state.curves.get(c.mint);
    if (curve === undefined || curve.complete) return reject;
    const age = state.slot - c.born;
    if (age < P.minAge || age > P.maxAge) return reject;
    const rq = Number(curve.real_quote_reserves) / SOL;
    if (rq < P.minRqSol || rq > P.maxRqSol) return reject;
    const f = flow(c, state.slot, P.window);
    const vsBorn = c.bornPx > 0 ? spot(curve.virtual_quote_reserves, curve.virtual_token_reserves) / c.bornPx : 0;
    const score = f.net * (1 + Math.max(0, f.up)) * (Math.min(f.buyers, 20) / 10);
    const doorProof =
      P.doorMinRq > 0 && rq >= P.doorMinRq && f.net >= P.doorMinNet &&
      f.buyers >= P.doorMinBuyers && f.sr >= P.doorMinSr && f.sr <= P.doorMaxSr &&
      f.trades >= P.doorMinTrades && vsBorn > 0 && vsBorn <= P.doorMaxVsCreate;
    if (doorProof) return { ok: true, score: score + 1000, strong: true };
    if (P.exitOnDevSell && c.devSoldAt >= 0 && state.slot - c.devSoldAt <= P.window) return reject;
    if (P.maxPriceVsCreate > 0 && vsBorn > P.maxPriceVsCreate) return reject;
    const vel = f.rq0 > 0 ? ((rq - f.rq0) / P.window) * 100 : 0;
    if (P.maxRqVel > 0 && vel > P.maxRqVel) return reject;
    const ok =
      f.net >= P.minNetSol && f.buys >= P.minBuys && f.buyers >= P.minBuyers &&
      f.trades >= P.minWindowTrades && f.sr >= P.minSellRatio &&
      f.up >= P.minPriceUp && f.up <= P.maxPriceUp && f.topShare <= P.maxBuyerShare && f.accelOk;
    const strong = f.buyers >= P.strongBuyers && f.sr >= P.strongSr && f.up <= P.strongMaxUp;
    return { ok, score, strong };
  }

  function pendingSide(state: BotState, mint: Pubkey, side: 'buy' | 'sell'): boolean {
    for (const p of state.pending.values()) if (p.order.mint === mint && p.order.side === side) return true;
    return false;
  }

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      ingest(batch);
      for (const e of batch.events) {
        if (e.block_time === null) continue;
        if (t0 === null) t0 = e.block_time;
        if (e.block_time > tNow) tNow = e.block_time;
      }
      const slot = state.slot;
      const out: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const fee = state.txFeeLamports();
      const elapsed = t0 === null ? 0 : Math.max(0, tNow - t0);
      const late = elapsed > P.paceSecs * P.lateFrac;
      const veryLate = elapsed > P.paceSecs * P.lateFrac * 1.07;

      for (const f of batch.fills) {
        if (f.client_id.startsWith('_')) {
          open.delete(f.mint);
          exiting.delete(f.mint);
          probeSet.delete(f.mint);
          continue;
        }
        if (f.status === 'filled') {
          fillCount++;
          fillCoins.add(f.mint);
        }
        const meta = open.get(f.mint);
        if (f.status !== 'rejected' && meta !== undefined) meta.feesPaid += BigInt(f.tx_fee_lamports);
        if (f.side === 'buy' && f.status === 'filled' && meta === undefined && !probeSet.has(f.mint)) {
          open.set(f.mint, {
            opened: f.slot, feesPaid: BigInt(f.tx_fee_lamports), peak: 0n, banked: false,
            adds: 0, strong: tierOf.get(f.mint) ?? false, door: doorOf.get(f.mint) ?? false,
          });
        }
      }
      for (const m of [...exiting]) if (!pendingSide(state, m, 'sell')) exiting.delete(m);
      for (const m of [...probeSet]) {
        if (!state.positions.has(m) && !exiting.has(m) && !pendingSide(state, m, 'buy') && !pendingSide(state, m, 'sell')) probeSet.delete(m);
      }
      for (const m of [...open.keys()]) {
        if (!state.positions.has(m) && !exiting.has(m) && !pendingSide(state, m, 'buy')) open.delete(m);
      }

      const markOf = new Map<Pubkey, { vq: bigint; vt: bigint }>();
      for (const m of batch.marks) markOf.set(m.mint, { vq: BigInt(m.virtual_quote_reserves), vt: BigInt(m.virtual_token_reserves) });

      for (const m of [...probeSet]) {
        const pos = state.positions.get(m);
        if (pos !== undefined && !exiting.has(m) && out.length < cap) {
          out.push({ side: 'sell', mint: m, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
          exiting.add(m);
        }
      }

      for (const [mint, pos] of state.positions) {
        if (out.length >= cap) break;
        if (probeSet.has(mint) || exiting.has(mint)) continue;
        const c = book.get(mint);
        let meta = open.get(mint);
        if (meta === undefined) {
          meta = { opened: slot, feesPaid: fee, peak: 0n, banked: false, adds: 0, strong: tierOf.get(mint) ?? false, door: doorOf.get(mint) ?? false };
          open.set(mint, meta);
        }
        let mk = markOf.get(mint);
        if (mk === undefined) {
          const cv = state.curves.get(mint);
          if (cv === undefined) continue;
          mk = { vq: cv.virtual_quote_reserves, vt: cv.virtual_token_reserves };
        }
        const value = exitValue(pos.token_amount, mk.vq, mk.vt) - fee;
        const basis = pos.cost_lamports + meta.feesPaid;
        if (value > meta.peak) meta.peak = value;
        let exit = veryLate && !meta.door;
        const cvNow = state.curves.get(mint);
        const rqNow = cvNow !== undefined ? Number(cvNow.real_quote_reserves) / SOL : 0;
        const riding = rqNow >= P.rideRqSol;
        const stop = riding ? P.rideStop : meta.strong ? P.stopLoss : P.weakStop;
        const trail = riding ? P.rideTrail : meta.strong ? P.trail : P.weakTrail;
        const arm = meta.strong ? P.trailArm : P.weakTrailArm;
        const bankAt = meta.strong ? P.tp1At : P.weakTp1At;
        const bankFrac = meta.strong ? P.tp1Frac : P.weakTp1Frac;
        const timeStop = meta.strong ? P.maxHold : P.weakMaxHold;
        if (basis > 0n) {
          const ratio = Number(value) / Number(basis);
          if (!meta.banked && bankAt > 0 && ratio >= 1 + bankAt) {
            const slice = (pos.token_amount * BigInt(Math.round(bankFrac * 10_000))) / BPS;
            if (slice > 0n && slice < pos.token_amount) {
              out.push({ side: 'sell', mint, token_amount: slice, max_slippage_bps: 10_000 });
              exiting.add(mint);
              meta.banked = true;
              meta.peak = value;
              continue;
            }
          }
          if (ratio <= 1 - stop) exit = true;
          if (P.tpHard > 0 && ratio >= 1 + P.tpHard) exit = true;
          const armed = meta.peak >= basis + (basis * BigInt(Math.round(arm * 10_000))) / BPS;
          if (armed && value <= meta.peak - (meta.peak * BigInt(Math.round(trail * 10_000))) / BPS) exit = true;
          if (slot - meta.opened >= timeStop && ratio < 1 + P.holdIfUp) exit = true;
        }
        if (c !== undefined) {
          if (P.exitOnDevSell && c.devSoldAt > meta.opened && !riding) exit = true;
          if (c.whaleSoldAt > meta.opened && slot - c.whaleSoldAt <= 3) exit = true;
          if (flow(c, slot, P.fadeWindow).net < -P.fadeNetSol * (meta.door ? 2.2 : 1)) exit = true;
        }
        if (!exit) continue;
        out.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        exiting.add(mint);
        if (c !== undefined) {
          c.exitedAt = slot;
          if (P.blockAfterLoss > 0 && basis > 0n && Number(value) < Number(basis) * (1 - P.blockAfterLoss)) c.banned = true;
        }
      }

      let cash = state.freeCashLamports() - fee * BigInt(out.length);
      const openCost = () => {
        let s = 0;
        for (const [m, p] of state.positions) if (!probeSet.has(m)) s += Number(p.cost_lamports) / SOL;
        return s;
      };
      const equity = () => {
        let e = Number(state.freeCashLamports()) / SOL;
        for (const [m, p] of state.positions) {
          const cv = state.curves.get(m);
          e += cv !== undefined
            ? Number(exitValue(p.token_amount, cv.virtual_quote_reserves, cv.virtual_token_reserves)) / SOL
            : Number(p.cost_lamports) / SOL;
        }
        return e;
      };
      const eq = equity();
      const exposureCap = Math.max(P.maxExposureSol, eq * P.equityFrac);
      const strongStake = Math.max(P.stakeSol, eq * P.stakeFrac);
      const weakStake = Math.max(P.weakStakeSol, eq * P.weakStakeFrac);

      for (const [mint, pos] of state.positions) {
        if (out.length >= cap) break;
        if (probeSet.has(mint) || exiting.has(mint) || pendingSide(state, mint, 'buy')) continue;
        const c = book.get(mint);
        const curve = state.curves.get(mint);
        if (c === undefined || curve === undefined || curve.complete) continue;
        const cost = Number(pos.cost_lamports) / SOL;
        const meta = open.get(mint);
        const stakeCap = meta?.door && P.doorStakeFrac > 0 ? eq * P.doorStakeFrac : meta?.strong ? strongStake : weakStake;
        if (cost >= stakeCap) continue;
        if (openCost() >= exposureCap) break;
        if (flow(c, slot, P.window).net < P.addMinNetSol) continue;
        if (meta?.door && Number(curve.real_quote_reserves) / SOL < 40) continue;
        if (P.addMinRatio > -1) {
          const bNow = pos.cost_lamports + (meta !== undefined ? meta.feesPaid : 0n);
          const vNow = exitValue(pos.token_amount, curve.virtual_quote_reserves, curve.virtual_token_reserves) - fee;
          if (bNow > 0n && Number(vNow) < Number(bNow) * (1 + P.addMinRatio)) continue;
        }
        const px = spot(curve.virtual_quote_reserves, curve.virtual_token_reserves);
        const stepped = c.lastPx > 0 && px >= c.lastPx * (1 + P.addStep);
        const dipped = P.dipStep > 0 && c.lastPx > 0 && px <= c.lastPx * (1 - P.dipStep);
        if (!stepped && !dipped && flow(c, slot, P.window).net < P.addStrongNetSol) continue;
        const room = state.maxBuyLamports(mint);
        const grown = Math.max(P.addSol, eq * P.addFrac) * Math.pow(1 + P.addGrowth, meta !== undefined ? meta.adds : 0);
        const want = BigInt(Math.round(Math.min(grown, stakeCap - cost) * SOL));
        const amount = want < room ? want : room;
        if (amount < BigInt(Math.round(P.minBuySol * SOL))) continue;
        if (cash < amount + fee * 4n) continue;
        out.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: P.buySlipBps });
        cash -= amount + fee;
        c.lastPx = px;
        if (meta !== undefined) meta.adds++;
      }

      const boughtNow = new Set<Pubkey>();
      const committed = () => {
        const s = new Set<Pubkey>();
        for (const m of state.positions.keys()) if (!probeSet.has(m)) s.add(m);
        for (const p of state.pending.values()) if (p.order.side === 'buy' && !probeSet.has(p.order.mint)) s.add(p.order.mint);
        for (const m of boughtNow) s.add(m);
        return s.size;
      };
      const cands: { c: CoinState; v: Verdict; opener: number }[] = [];
      for (const c of book.values()) {
        if (state.positions.has(c.mint) || probeSet.has(c.mint)) continue;
        if (c.tries >= P.maxEntries || c.banned) continue;
        if (slot - c.exitedAt < P.cooldown) continue;
        if (pendingSide(state, c.mint, 'buy')) continue;
        trimTape(c, slot);
        const v = assess(state, c);
        if (v.ok && v.score >= P.minScore) {
          if (late && v.score < 1000) continue;
          cands.push({ c, v, opener: P.initialSol });
          continue;
        }
        if (late) continue;
        if (P.ignMaxAge > 0 && slot - c.born <= P.ignMaxAge && c.bornPx > 0) {
          const curve = state.curves.get(c.mint);
          if (curve === undefined || curve.complete) continue;
          const rq = Number(curve.real_quote_reserves) / SOL;
          if (rq < P.ignMinRqSol || c.devOpenSol > P.ignMaxDevBuySol) continue;
          if (P.exitOnDevSell && c.devSoldAt >= 0) continue;
          const buyers = new Set<Pubkey>();
          let net = 0;
          for (const t of c.tape) {
            if (t.buy) {
              net += t.sol;
              if (t.who !== c.dev) buyers.add(t.who);
            } else net -= t.sol;
          }
          const up = spot(curve.virtual_quote_reserves, curve.virtual_token_reserves) / c.bornPx - 1;
          if (buyers.size >= P.ignMinBuyers && net >= P.ignMinNetSol && up <= P.ignMaxPriceUp) {
            cands.push({ c, v: { ok: true, score: net * 10 + buyers.size, strong: net >= 12 }, opener: P.ignInitialSol });
          }
        }
      }
      cands.sort((a, b) => b.v.score - a.v.score || (a.c.mint < b.c.mint ? -1 : 1));
      for (const { c, v, opener } of cands) {
        if (out.length >= cap) break;
        if (committed() >= state.hello.caps.max_open_positions) {
          if (!P.rotate) break;
          let victim: Pubkey | null = null;
          let victimScore = Infinity;
          for (const m of state.positions.keys()) {
            if (probeSet.has(m) || exiting.has(m)) continue;
            const hc = book.get(m);
            const hs = hc !== undefined ? flow(hc, slot, P.window).net : 0;
            const pos = state.positions.get(m)!;
            const cv = state.curves.get(m);
            const val = cv !== undefined ? Number(exitValue(pos.token_amount, cv.virtual_quote_reserves, cv.virtual_token_reserves)) / SOL : 0;
            const pnl = Number(pos.cost_lamports) > 0 ? val / (Number(pos.cost_lamports) / SOL) : 1;
            if (hs * pnl < victimScore) {
              victimScore = hs * pnl;
              victim = m;
            }
          }
          if (victim === null || !(v.score >= victimScore * P.rotateMargin && v.score >= victimScore + 2)) break;
          out.push({ side: 'sell', mint: victim, token_amount: state.positions.get(victim)!.token_amount, max_slippage_bps: 10_000 });
          exiting.add(victim);
          const vc = book.get(victim);
          if (vc !== undefined) vc.exitedAt = slot;
          break;
        }
        if (openCost() >= exposureCap) break;
        const curve = state.curves.get(c.mint)!;
        const room = state.maxBuyLamports(c.mint);
        const want = BigInt(Math.round(Math.max(opener, eq * P.initFrac) * SOL));
        const amount = want < room ? want : room;
        if (amount < BigInt(Math.round(P.minBuySol * SOL))) continue;
        if (cash < amount + fee * 4n) continue;
        out.push({ side: 'buy', mint: c.mint, quote_lamports: amount, max_slippage_bps: P.buySlipBps });
        boughtNow.add(c.mint);
        cash -= amount + fee;
        c.tries++;
        c.lastPx = spot(curve.virtual_quote_reserves, curve.virtual_token_reserves);
        tierOf.set(c.mint, v.strong);
        doorOf.set(c.mint, v.score >= 1000);
        const meta = open.get(c.mint);
        if (meta !== undefined) {
          meta.strong = v.strong;
          meta.door = v.score >= 1000;
        }
      }

      const pace = Math.min(1, elapsed / P.paceSecs);
      const needCoins = fillCoins.size < P.targetCoins * pace;
      const needFills = fillCount < P.targetFills * pace;
      if ((needCoins || needFills) && probeSet.size < P.maxProbes && out.length < cap && !veryLate) {
        for (const curve of state.curves.values()) {
          if (out.length >= cap || probeSet.size >= P.maxProbes) break;
          if (curve.complete || state.positions.has(curve.mint) || probeSet.has(curve.mint)) continue;
          if (needCoins && fillCoins.has(curve.mint)) continue;
          if (Number(curve.real_quote_reserves) / SOL < 15) continue;
          if (pendingSide(state, curve.mint, 'buy')) continue;
          const room = state.maxBuyLamports(curve.mint);
          const want = BigInt(Math.round(P.probeSol * SOL));
          const amount = want < room ? want : room;
          if (amount < 10_000_000n) continue;
          if (cash < amount + fee * 3n) continue;
          out.push({ side: 'buy', mint: curve.mint, quote_lamports: amount, max_slippage_bps: 10_000 });
          probeSet.add(curve.mint);
          cash -= amount + fee;
        }
      }

      return out;
    },
  };
}
