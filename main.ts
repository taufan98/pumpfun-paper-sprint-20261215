// Pump.fun 6H Paper Sprint bot (make.fun pumpfun-replay/v2, paper money only).
//
// How it works, in one paragraph: after the hello handshake the harness sends one
// batch per slot; this bot answers each batch with orders decided on that slot.
// It only snipes brand-new curves (a few slots old) that already show broad,
// organic demand: several distinct buyers, net inflow, almost no selling, a
// creator who barely bought their own coin (big creator buys at launch are the
// classic bundle-and-dump tell), and a price that has not already run away from
// the create price. Strong setups get a 0.03 SOL stake and may be pyramided
// into while they keep winning; weaker setups get a 0.01 SOL stake, which also
// keeps the round-trip count comfortably above the guardrail. Exits are a stop
// loss, a trailing stop once a position has run, a quick no-follow-through cut,
// a hard time stop, and an immediate exit if the creator sells. Buy orders carry
// a tight slippage cap so a coin that already pumped during the two-slot latency
// is refused instead of chased. Everything is a pure function of the batches:
// no clock, no randomness, no network, so two runs produce identical orders.

import { runBot, type OrderInput } from './vendor/makefun-bot.ts';

// ---- tunables (calibrated on the kit dev window, checked per 6h chunk) ----
const TIER1 = {
  maxAgeSlots: 3, // decide within this many slots of the CreateEvent
  minBuyers: 6, // distinct buyers inside the lookback window
  minBuys: 3,
  minNetSol: 0.5, // net inflow (buys minus sells) inside the window
  maxCreatorBuySol: 0.25,
  maxPriceUp: 2.5, // price vs create price
  stakeSol: 0.03,
};
const TIER2 = { maxAgeSlots: 5, minBuyers: 4, maxCreatorBuySol: 1.0, maxPriceUp: 3, minNetSol: 0.5, stakeSol: 0.01 };
// Pace filler: only if round trips are behind the pace a 6h window needs.
const PACE = { afterSlots: 20_000, slotsPerCoin: 3_500, targetCoins: 24, maxAgeSlots: 10, minBuyers: 3, maxCreatorBuySol: 2.0, maxPriceUp: 3.5, stakeSol: 0.01 };

const WINDOW_SLOTS = 10; // flow lookback for entry stats
const MIN_REAL_SOL = 1; // below this the 1%-of-reserve cap cannot fund 0.01 SOL
const MAX_REAL_SOL = 15; // entries are launches, not established curves
const MAX_SELL_RATIO = 0.3; // sell SOL / buy SOL inside the window
const MAX_BIG_SELL_SOL = 3;
const NEAR_HIGH = 0.9; // price must be at least this share of its high
const BUY_SLIPPAGE_BPS = 500; // refuse buys that ran >5% during latency
const SELL_SLIPPAGE_BPS = 10_000; // exits always go through

const STOP_LOSS = 0.15;
const TRAIL_ARM = 0.2; // trailing stop arms after +20% peak value
const TRAIL = 0.35; // ... and exits 35% below that peak (winners run far)
const MAX_HOLD_SLOTS = 500;
const NO_FOLLOW_SLOTS = 120; // cut positions that never got going
const NO_FOLLOW_RET = 0.08;
const ADD_AT_RET = 0.35; // pyramid tier-1 winners up +35%
const ADD_STAKE_SOL = 0.08;
const MAX_ADDS = 4;
const CURVE_FEE = 0.0125; // 95 + 30 bps, for valuing positions

interface TradeTick {
  slot: number;
  isBuy: boolean;
  sol: number;
  user: string;
}

interface Coin {
  createdSlot: number | null;
  creator: string | null;
  createPrice: number;
  creatorBuySol: number;
  creatorSellSol: number;
  highPrice: number;
  ticks: TradeTick[];
  entered: boolean; // a buy fill landed (one entry per coin)
  tier: number;
  entrySlot: number;
  buySol: number; // total SOL spent on buys (guardrail round-trip size)
  peakValueSol: number;
  adds: number;
}

const coins = new Map<string, Coin>();
const roundTripCoins = new Set<string>();
let firstSlot = -1;

function coinOf(mint: string): Coin {
  let c = coins.get(mint);
  if (c === undefined) {
    c = {
      createdSlot: null,
      creator: null,
      createPrice: 0,
      creatorBuySol: 0,
      creatorSellSol: 0,
      highPrice: 0,
      ticks: [],
      entered: false,
      tier: 0,
      entrySlot: -1,
      buySol: 0,
      peakValueSol: 0,
      adds: 0,
    };
    coins.set(mint, c);
  }
  return c;
}

await runBot({
  onBatch(state, batch) {
    const slot = batch.slot;
    if (firstSlot < 0) firstSlot = slot;
    const orders: OrderInput[] = [];
    const pendingMints = new Set<string>();
    for (const p of state.pending.values()) pendingMints.add(p.order.mint);

    // Fold this batch's fills into per-coin bookkeeping.
    for (const f of batch.fills) {
      if (f.status !== 'filled') continue;
      const c = coinOf(f.mint);
      if (f.side === 'buy') {
        if (!c.entered) {
          c.entered = true;
          c.entrySlot = f.slot;
        } else {
          c.adds += 1; // count adds on fill, so a refused add can be retried
        }
        c.buySol += Number(f.quote_lamports) / 1e9;
      } else if (!f.client_id.startsWith('_') && c.buySol >= 0.01) {
        roundTripCoins.add(f.mint);
      }
    }

    // Ingest events: creator flow, ticks for the entry window, price high.
    const touched: string[] = [];
    for (const e of batch.events) {
      const c = coinOf(e.mint);
      if (e.event === 'CreateEvent') {
        c.createdSlot = e.slot;
        c.creator = e.creator;
        c.createPrice = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
      } else if (e.event === 'TradeEvent') {
        const sol = Number(e.quote_amount) / 1e9;
        c.ticks.push({ slot: e.slot, isBuy: e.is_buy, sol, user: e.user });
        if (c.ticks.length > 240) c.ticks.splice(0, 120);
        if (e.user === c.creator) {
          if (e.is_buy) c.creatorBuySol += sol;
          else c.creatorSellSol += sol;
        }
      }
      if (!touched.includes(e.mint)) touched.push(e.mint);
    }
    const priceOf = (mint: string): number => {
      const curve = state.curves.get(mint);
      if (curve === undefined || curve.virtual_token_reserves === 0n) return 0;
      return Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
    };
    for (const mint of touched) {
      const c = coinOf(mint);
      const price = priceOf(mint);
      if (price > c.highPrice) c.highPrice = price;
    }

    // ---- exits and pyramid adds for open positions ----
    for (const [mint, holding] of state.positions) {
      if (pendingMints.has(mint)) continue;
      const curve = state.curves.get(mint);
      if (curve === undefined || curve.complete) continue;
      const c = coinOf(mint);
      const tokens = Number(holding.token_amount);
      const vq = Number(curve.virtual_quote_reserves);
      const vt = Number(curve.virtual_token_reserves);
      const rq = Number(curve.real_quote_reserves);
      const gross = Math.min((tokens * vq) / (vt + tokens), rq);
      const valueSol = (gross * (1 - CURVE_FEE)) / 1e9;
      const costSol = Number(holding.cost_lamports) / 1e9;
      if (valueSol > c.peakValueSol) c.peakValueSol = valueSol;
      const ret = costSol > 0 ? valueSol / costSol - 1 : 0;
      const held = c.entrySlot >= 0 ? slot - c.entrySlot : 0;

      const exit =
        ret <= -STOP_LOSS ||
        (c.peakValueSol >= costSol * (1 + TRAIL_ARM) && valueSol <= c.peakValueSol * (1 - TRAIL)) ||
        held >= MAX_HOLD_SLOTS ||
        (held >= NO_FOLLOW_SLOTS && ret < NO_FOLLOW_RET) ||
        c.creatorSellSol > 0;
      if (exit) {
        orders.push({ side: 'sell', mint, token_amount: holding.token_amount, max_slippage_bps: SELL_SLIPPAGE_BPS });
        pendingMints.add(mint);
        continue;
      }
      // Pyramid into a tier-1 winner; the per-batch cap (1% of real reserve)
      // grows with the coin, so adds can be larger than the first stake.
      if (c.tier === 1 && c.adds < MAX_ADDS && ret >= ADD_AT_RET) {
        const capSol = Number(state.maxBuyLamports(mint)) / 1e9;
        const amountSol = Math.min(ADD_STAKE_SOL, capSol);
        if (amountSol >= 0.01 && Number(state.freeCashLamports()) / 1e9 > amountSol + 0.001) {
          orders.push({
            side: 'buy',
            mint,
            quote_lamports: BigInt(Math.floor(amountSol * 1e9)),
            max_slippage_bps: BUY_SLIPPAGE_BPS,
          });
          pendingMints.add(mint);
        }
      }
    }

    // ---- entries ----
    const elapsed = slot - firstSlot;
    const doneCoins = roundTripCoins.size + state.positions.size;
    const behindPace = elapsed > PACE.afterSlots && doneCoins < Math.min(PACE.targetCoins, elapsed / PACE.slotsPerCoin);

    interface Candidate {
      mint: string;
      tier: number;
      stakeSol: number;
      score: number;
    }
    const candidates: Candidate[] = [];
    for (const mint of touched) {
      if (state.positions.has(mint) || pendingMints.has(mint)) continue;
      const curve = state.curves.get(mint);
      if (curve === undefined || curve.complete) continue;
      const c = coinOf(mint);
      if (c.entered || c.createdSlot === null || c.createPrice <= 0) continue;
      const age = slot - c.createdSlot;
      if (age > PACE.maxAgeSlots) continue;
      const realSol = Number(curve.real_quote_reserves) / 1e9;
      if (realSol < MIN_REAL_SOL || realSol > MAX_REAL_SOL) continue;
      const capSol = Number(state.maxBuyLamports(mint)) / 1e9;
      if (capSol < 0.01) continue;
      const price = priceOf(mint);
      if (c.highPrice > 0 && price / c.highPrice < NEAR_HIGH) continue;
      if (c.creatorSellSol > 0) continue;

      // Flow inside the lookback window.
      let net = 0;
      let buys = 0;
      let buySol = 0;
      let sellSol = 0;
      let bigSell = 0;
      const buyers = new Set<string>();
      for (let i = c.ticks.length - 1; i >= 0; i--) {
        const t = c.ticks[i];
        if (t.slot <= slot - WINDOW_SLOTS) break;
        if (t.isBuy) {
          buys += 1;
          buySol += t.sol;
          net += t.sol;
          buyers.add(t.user);
        } else {
          sellSol += t.sol;
          net -= t.sol;
          if (t.sol > bigSell) bigSell = t.sol;
        }
      }
      if (bigSell > MAX_BIG_SELL_SOL) continue;
      if (buySol > 0 && sellSol / buySol > MAX_SELL_RATIO) continue;
      const priceUp = price / c.createPrice;

      let tier = 0;
      let stakeSol = 0;
      if (
        age <= TIER1.maxAgeSlots &&
        buyers.size >= TIER1.minBuyers &&
        buys >= TIER1.minBuys &&
        net >= TIER1.minNetSol &&
        c.creatorBuySol <= TIER1.maxCreatorBuySol &&
        priceUp <= TIER1.maxPriceUp
      ) {
        tier = 1;
        stakeSol = Math.min(TIER1.stakeSol, capSol);
      } else if (
        age <= TIER2.maxAgeSlots &&
        buyers.size >= TIER2.minBuyers &&
        net >= TIER2.minNetSol &&
        c.creatorBuySol <= TIER2.maxCreatorBuySol &&
        priceUp <= TIER2.maxPriceUp
      ) {
        tier = 2;
        stakeSol = Math.min(TIER2.stakeSol, capSol);
      } else if (
        behindPace &&
        age <= PACE.maxAgeSlots &&
        buyers.size >= PACE.minBuyers &&
        c.creatorBuySol <= PACE.maxCreatorBuySol &&
        priceUp <= PACE.maxPriceUp
      ) {
        tier = 3;
        stakeSol = Math.min(PACE.stakeSol, capSol);
      }
      if (tier === 0 || stakeSol < 0.01) continue;
      candidates.push({ mint, tier, stakeSol, score: (4 - tier) * 1000 + net });
    }

    // Strongest first; mint as a deterministic tiebreak.
    candidates.sort((a, b) => b.score - a.score || (a.mint < b.mint ? -1 : 1));
    let openSlots = state.hello.caps.max_open_positions - state.committedPositionCount();
    let freeSol = Number(state.freeCashLamports()) / 1e9;
    for (const cand of candidates) {
      if (openSlots <= 0 || orders.length >= state.hello.caps.max_orders_per_batch) break;
      if (freeSol < cand.stakeSol + 0.001) break;
      orders.push({
        side: 'buy',
        mint: cand.mint,
        quote_lamports: BigInt(Math.floor(cand.stakeSol * 1e9)),
        max_slippage_bps: BUY_SLIPPAGE_BPS,
      });
      coinOf(cand.mint).tier = cand.tier;
      openSlots -= 1;
      freeSol -= cand.stakeSol + 0.000105;
    }

    return orders.slice(0, state.hello.caps.max_orders_per_batch);
  },
});
