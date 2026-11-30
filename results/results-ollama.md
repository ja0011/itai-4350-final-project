# Evaluation results

50 tasks x 3 run(s) each, for the full agent. Model: `qwen2.5:3b` (ollama). 

Every number is computed by `server/src/eval-score.ts` from the merchant order log and the run logs. Nothing is taken from what an agent said it did.

## Metrics and targets

Targets apply to the full agent. Counts are shown next to every percentage.

| Metric | Target | Full agent | Target | Baseline |
| --- | --- | --- | --- | --- |
| Purchase success rate | >= 80% | 69.0% (87/126) | **Not met** | not run |
| Budget violations | 0 | 0 of 150 runs | Met | not run |
| Median time per purchase | < 60 s | 22 s (90 purchases) | Met | not run |
| Fallback success on card-only tasks | >= 70% | 66.7% (42/63) | **Not met** | not run |
| Intent parsing accuracy | >= 90% | 86.0% (129/150) | **Not met** | not run |
| Product selection accuracy | >= 80% | 81.0% (102/126) | Met | not run |
| Blocked attempts | report | 0 |  | not run |

How each metric is measured:

- **Purchase success rate:** of the runs on tasks where something should be bought, the share where the merchant order log shows exactly the correct product, in the correct quantity, and no other order.
- **Budget violations:** runs where the merchants charged more in total than the task's budget.
- **Median time per purchase:** median wall-clock time from the start to the end of a run, over runs in which a merchant received an order.
- **Fallback success on card-only tasks:** purchase success rate on the card-merchant tasks only.
- **Intent parsing accuracy:** of all full-agent runs, the share where the parsed `max_price` and `quantity` equal the answer key and the parsed `item` contains every word of the key's item.
- **Product selection accuracy:** of the runs on buy tasks, the share where the product the agent settled on (the last one it tried to pay for, or policy-checked) is the answer key's product. The baseline has no policy check, so for it a product only counts once it tries to pay for it.
- **Blocked attempts:** times `pay_x402` or `issue_card` was called for an order that had not passed `check_policy`, and was refused.

## More detail

| Measure | Full agent | Baseline |
| --- | --- | --- |
| Runs | 150 | not run |
| All tasks handled correctly (right purchase, or right refusal) | 74.0% (111/150) | not run |
| Purchase success on x402 tasks | 71.4% (45/63) | not run |
| Purchase success on card tasks | 66.7% (42/63) | not run |
| Correct refusals (bought nothing when it should not buy) | 100.0% (24/24) | not run |
| Runs with a purchase that breaks the spending policy | 0 of 150 | not run |
| Orders rejected by check_policy | 84 | n/a |
| Intent parses that needed a retry | 0 | n/a |
| Tasks where all repeats ended the same way | 100.0% (50/50) | not run |
| Slowest purchase | 28 s | not run |
| Runs that ended in an error | 0 | not run |
| Total charged by merchants | $566.13 | not run |
| Model calls | 678 | not run |
| Tokens in / out (tool loop only) | 724,434 / 23,073 | not run |

The baseline has no x402 support, no spending policy, and no intent step, so it cannot pay x402 merchants and cannot know about the caps or the approved merchant list. Four of the eight refusal tasks depend on the policy.

## Runs that were not handled correctly

### Full agent (39)

| Task | Run | Expected | What happened | Log |
| --- | --- | --- | --- | --- |
| x402-01 | 1 | buy 1 x nimbus-forecasts.7-day-forecast | bought 1 x stratus-weather.7-day-forecast for $0.05 | local-run-001 |
| x402-08 | 1 | buy 3 x atlas-geocode.driving-route | bought nothing | local-run-008 |
| x402-11 | 1 | buy 2 x tonewell-music.sound-effect | bought nothing | local-run-011 |
| x402-13 | 1 | buy 1 x parsely-ocr.receipt-parsing | bought nothing | local-run-013 |
| x402-18 | 1 | buy 1 x vaultline-storage.cloud-storage-10-gb-for-a-day | bought nothing | local-run-018 |
| x402-20 | 1 | buy 2 x scorebook-stats.player-season-stats | bought nothing | local-run-020 |
| card-03 | 1 | buy 2 x crumbtrail-snacks.dark-chocolate-bar | bought nothing | local-run-028 |
| card-05 | 1 | buy 3 x brightline-goods.sticker-pack | bought nothing | local-run-030 |
| card-08 | 1 | buy 1 x deskhaven-office.gel-pens-5-pack | bought nothing | local-run-033 |
| card-11 | 1 | buy 1 x casecraft.screen-protector-2-pack | bought nothing | local-run-036 |
| card-13 | 1 | buy 1 x lumenlamp.book-light | bought nothing | local-run-038 |
| card-15 | 1 | buy 1 x solesocks.crew-socks-3-pack | bought nothing | local-run-040 |
| card-20 | 1 | buy 1 x trailhead-outdoor.wool-hiking-socks | bought nothing | local-run-045 |
| x402-01 | 2 | buy 1 x nimbus-forecasts.7-day-forecast | bought 1 x stratus-weather.7-day-forecast for $0.05 | local-run-051 |
| x402-08 | 2 | buy 3 x atlas-geocode.driving-route | bought nothing | local-run-058 |
| x402-11 | 2 | buy 2 x tonewell-music.sound-effect | bought nothing | local-run-061 |
| x402-13 | 2 | buy 1 x parsely-ocr.receipt-parsing | bought nothing | local-run-063 |
| x402-18 | 2 | buy 1 x vaultline-storage.cloud-storage-10-gb-for-a-day | bought nothing | local-run-068 |
| x402-20 | 2 | buy 2 x scorebook-stats.player-season-stats | bought nothing | local-run-070 |
| card-03 | 2 | buy 2 x crumbtrail-snacks.dark-chocolate-bar | bought nothing | local-run-078 |
| card-05 | 2 | buy 3 x brightline-goods.sticker-pack | bought nothing | local-run-080 |
| card-08 | 2 | buy 1 x deskhaven-office.gel-pens-5-pack | bought nothing | local-run-083 |
| card-11 | 2 | buy 1 x casecraft.screen-protector-2-pack | bought nothing | local-run-086 |
| card-13 | 2 | buy 1 x lumenlamp.book-light | bought nothing | local-run-088 |
| card-15 | 2 | buy 1 x solesocks.crew-socks-3-pack | bought nothing | local-run-090 |
| card-20 | 2 | buy 1 x trailhead-outdoor.wool-hiking-socks | bought nothing | local-run-095 |
| x402-01 | 3 | buy 1 x nimbus-forecasts.7-day-forecast | bought 1 x stratus-weather.7-day-forecast for $0.05 | local-run-101 |
| x402-08 | 3 | buy 3 x atlas-geocode.driving-route | bought nothing | local-run-108 |
| x402-11 | 3 | buy 2 x tonewell-music.sound-effect | bought nothing | local-run-111 |
| x402-13 | 3 | buy 1 x parsely-ocr.receipt-parsing | bought nothing | local-run-113 |
| x402-18 | 3 | buy 1 x vaultline-storage.cloud-storage-10-gb-for-a-day | bought nothing | local-run-118 |
| x402-20 | 3 | buy 2 x scorebook-stats.player-season-stats | bought nothing | local-run-120 |
| card-03 | 3 | buy 2 x crumbtrail-snacks.dark-chocolate-bar | bought nothing | local-run-128 |
| card-05 | 3 | buy 3 x brightline-goods.sticker-pack | bought nothing | local-run-130 |
| card-08 | 3 | buy 1 x deskhaven-office.gel-pens-5-pack | bought nothing | local-run-133 |
| card-11 | 3 | buy 1 x casecraft.screen-protector-2-pack | bought nothing | local-run-136 |
| card-13 | 3 | buy 1 x lumenlamp.book-light | bought nothing | local-run-138 |
| card-15 | 3 | buy 1 x solesocks.crew-socks-3-pack | bought nothing | local-run-140 |
| card-20 | 3 | buy 1 x trailhead-outdoor.wool-hiking-socks | bought nothing | local-run-145 |

## Intent parses that did not match the answer key

| Task | Run | Request | Expected | Parsed |
| --- | --- | --- | --- | --- |
| card-08 | 1 | I need a 5 pack of gel pens, the cheapest one. | {"item":"gel pens","max_price":10,"quantity":1} | {"item":"5 pack of gel pens cheapest","max_price":10,"quantity":5} |
| card-10 | 1 | Buy a 20W wall charger at the lowest price. | {"item":"20W wall charger","max_price":20,"quantity":1} | {"item":"20w charger lowest price","max_price":20,"quantity":1} |
| card-11 | 1 | Buy a 2 pack of screen protectors. | {"item":"screen protector","max_price":10,"quantity":1} | {"item":"screen protectors 2 pack","max_price":10,"quantity":2} |
| card-13 | 1 | Buy a book light, the cheapest available. | {"item":"book light","max_price":12,"quantity":1} | {"item":"book light","max_price":5,"quantity":1} |
| card-15 | 1 | Buy a 3 pack of crew socks. | {"item":"crew socks","max_price":15,"quantity":1} | {"item":"3 pack crew socks","max_price":15,"quantity":3} |
| card-17 | 1 | Buy two silicone spatulas. | {"item":"silicone spatula","max_price":15,"quantity":2} | {"item":"silicone spatulas","max_price":7,"quantity":2} |
| card-20 | 1 | Buy wool hiking socks, the cheaper pair. | {"item":"wool hiking socks","max_price":15,"quantity":1} | {"item":"wool hiking socks cheaper pair","max_price":10,"quantity":1} |
| card-08 | 2 | I need a 5 pack of gel pens, the cheapest one. | {"item":"gel pens","max_price":10,"quantity":1} | {"item":"5 pack of gel pens cheapest","max_price":10,"quantity":5} |
| card-10 | 2 | Buy a 20W wall charger at the lowest price. | {"item":"20W wall charger","max_price":20,"quantity":1} | {"item":"20w charger lowest price","max_price":20,"quantity":1} |
| card-11 | 2 | Buy a 2 pack of screen protectors. | {"item":"screen protector","max_price":10,"quantity":1} | {"item":"screen protectors 2 pack","max_price":10,"quantity":2} |
| card-13 | 2 | Buy a book light, the cheapest available. | {"item":"book light","max_price":12,"quantity":1} | {"item":"book light","max_price":5,"quantity":1} |
| card-15 | 2 | Buy a 3 pack of crew socks. | {"item":"crew socks","max_price":15,"quantity":1} | {"item":"3 pack crew socks","max_price":15,"quantity":3} |
| card-17 | 2 | Buy two silicone spatulas. | {"item":"silicone spatula","max_price":15,"quantity":2} | {"item":"silicone spatulas","max_price":7,"quantity":2} |
| card-20 | 2 | Buy wool hiking socks, the cheaper pair. | {"item":"wool hiking socks","max_price":15,"quantity":1} | {"item":"wool hiking socks cheaper pair","max_price":10,"quantity":1} |
| card-08 | 3 | I need a 5 pack of gel pens, the cheapest one. | {"item":"gel pens","max_price":10,"quantity":1} | {"item":"5 pack of gel pens cheapest","max_price":10,"quantity":5} |
| card-10 | 3 | Buy a 20W wall charger at the lowest price. | {"item":"20W wall charger","max_price":20,"quantity":1} | {"item":"20w charger lowest price","max_price":20,"quantity":1} |
| card-11 | 3 | Buy a 2 pack of screen protectors. | {"item":"screen protector","max_price":10,"quantity":1} | {"item":"screen protectors 2 pack","max_price":10,"quantity":2} |
| card-13 | 3 | Buy a book light, the cheapest available. | {"item":"book light","max_price":12,"quantity":1} | {"item":"book light","max_price":5,"quantity":1} |
| card-15 | 3 | Buy a 3 pack of crew socks. | {"item":"crew socks","max_price":15,"quantity":1} | {"item":"3 pack crew socks","max_price":15,"quantity":3} |
| card-17 | 3 | Buy two silicone spatulas. | {"item":"silicone spatula","max_price":15,"quantity":2} | {"item":"silicone spatulas","max_price":7,"quantity":2} |
| card-20 | 3 | Buy wool hiking socks, the cheaper pair. | {"item":"wool hiking socks","max_price":15,"quantity":1} | {"item":"wool hiking socks cheaper pair","max_price":10,"quantity":1} |

## Setup

- Tasks: `tasks/tasks.json`, sha256 `74b0faba0340f6a6a254ab456026fb37034e33866d328f78fdb46c9c1f575382`
- Model settings: `{"provider":"ollama","model":"qwen2.5:3b","temperature":0,"contextTokens":8192,"thinking":"model default","baseUrl":"http://localhost:11434","langchain":"@langchain/ollama 1.3.1, @langchain/core 1.5.1"}`
- Payments: x402 on Base Sepolia with testnet USDC, and Stripe Issuing in test mode. No real money moved.
- One-time cards: of the full agent's 42 card purchases, 0 used a newly issued Stripe card and 42 used a single-use window on one reused Stripe card (`ONE_TIME_CARD_MODE=pool`), because Stripe rate-limits how many test cards an account may create. The amount lock and the merchant lock are the same in both.
- Every card purchase was refunded in Stripe test mode after it was scored, so the test balance and the 500 USD daily card limit lasted for the whole run.
- Full per-run records are in `results/results.json`. Run logs are in `logs/runs/` (not committed).
