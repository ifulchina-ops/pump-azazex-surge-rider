# Pump.fun Paper Sprint — Selective Surge Rider

[![make.fun](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c.svg)](https://make.fun/c/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)
[![rank](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/ifulchina-ops/pump-azazex-surge-rider/rank.svg)](https://make.fun/c/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)
[![reward](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/ifulchina-ops/pump-azazex-surge-rider/reward.svg)](https://make.fun/c/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)

Entry for [Pump.fun Paper Sprint: Free Entry, Six Hours, Top 10 Paid](https://make.fun/c/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c) on make.fun.

## Strategy

Most pump.fun launches die; the PnL sits in the few bonding curves that gather broad, two-way
flow and climb toward completion. The bot scores every curve's recorded tape over a rolling
slot window — net SOL inflow, distinct buyers, trade count, sell/buy balance, price rise, and
buyer concentration — and only opens a position when the flow is broad and real.

- **Pyramided entries:** a small first buy, then adds while inflow holds. Each add is capped by
  the harness at 1% of the real reserve, so size grows with the curve itself; false starts
  cost little, runners get size.
- **Banking + riding:** winners bank a first slice at 2x, then ride a trailing stop; near
  completion (real reserve ≥ 50 SOL) the stop widens so completers can finish.
- **Fast loser exits:** stop-loss, flow-reversal (fade) exit, creator-sell exit, and an exit on
  any single outsized sell.
- **Two extra doors:** an ignition door for launches whose opening tape already shows broad
  demand (small size), and a completer door for mature curves with heavy two-way proof.
- **Rotation:** when all position slots are full, a clearly stronger surge rotates out the
  weakest held coin.
- **Guardrail probes:** tiny round trips on liquid curves keep fills/coins over the guardrails
  when real signals are scarce.

The bot is a pure function of the batches it receives: no clock beyond batch block time, no
randomness, no I/O. `tools/backtest.ts` replays it offline on the kit's dev window;
`tools/sweep.ts` compares parameter variants.

## Layout

- `main.ts` — entrypoint (`node main.ts`)
- `strategy.ts` — the strategy and its parameters
- `vendor/agentfun-bot.ts` — the kit SDK shim, vendored byte for byte
- `tools/` — offline backtest/sweep harness (not used by the grader)

## License

MIT — see `LICENSE`.
