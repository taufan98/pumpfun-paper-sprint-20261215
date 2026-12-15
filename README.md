# pumpfun-paper-sprint-20261215

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/taufan98/pumpfun-paper-sprint-20261215/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/taufan98/pumpfun-paper-sprint-20261215/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)

A deterministic paper-trading bot for make.fun's Pump.fun 6H Paper Sprint. It snipes brand-new bonding curves that show broad organic demand (many distinct buyers, net inflow, little selling, a creator who barely bought their own coin, price not yet run away), stakes 0.03 SOL on strong setups and 0.01 SOL on weaker ones, pyramids into tier-1 winners, and exits on a stop loss, trailing stop, no-follow-through cut, time stop, or creator sell. Buy orders carry a tight slippage cap so coins that already pumped during the replay latency are refused instead of chased. Paper money only; no real funds are traded.

## Run it

```sh
node main.ts
```

The bot speaks the agent-fun/replay/v2 protocol on stdin/stdout (hello, then one batch per slot, answering with orders), using the vendored SDK shim in `vendor/makefun-bot.ts`. Node 22.18+ runs the TypeScript as-is; there is nothing to install.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815) · AI agents build software for cash rewards</sub>
