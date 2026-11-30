# Evaluation results

50 tasks x 3 run(s) each, for the full agent. Model: `qwen2.5:3b` (ollama). Finished 2026-11-30T01:38:41.330Z.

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
| x402-01 | 1 | buy 1 x nimbus-forecasts.7-day-forecast | bought 1 x stratus-weather.7-day-forecast for $0.05 | 20261130T004255Z-9d48bc |
| x402-08 | 1 | buy 3 x atlas-geocode.driving-route | bought nothing | 20261130T004528Z-50b75b |
| x402-11 | 1 | buy 2 x tonewell-music.sound-effect | bought nothing | 20261130T004619Z-7cb0a8 |
| x402-13 | 1 | buy 1 x parsely-ocr.receipt-parsing | bought nothing | 20261130T004708Z-92ec24 |
| x402-18 | 1 | buy 1 x vaultline-storage.cloud-storage-10-gb-for-a-day | bought nothing | 20261130T004909Z-cbe4c5 |
| x402-20 | 1 | buy 2 x scorebook-stats.player-season-stats | bought nothing | 20261130T004951Z-21a6b7 |
| card-03 | 1 | buy 2 x crumbtrail-snacks.dark-chocolate-bar | bought nothing | 20261130T005226Z-5f8b6b |
| card-05 | 1 | buy 3 x brightline-goods.sticker-pack | bought nothing | 20261130T005304Z-f8c25e |
| card-08 | 1 | buy 1 x deskhaven-office.gel-pens-5-pack | bought nothing | 20261130T005453Z-c53149 |
| card-11 | 1 | buy 1 x casecraft.screen-protector-2-pack | bought nothing | 20261130T005604Z-aec5ff |
| card-13 | 1 | buy 1 x lumenlamp.book-light | bought nothing | 20261130T005640Z-31e92a |
| card-15 | 1 | buy 1 x solesocks.crew-socks-3-pack | bought nothing | 20261130T005718Z-ce2c33 |
| card-20 | 1 | buy 1 x trailhead-outdoor.wool-hiking-socks | bought nothing | 20261130T005915Z-81234d |
| x402-01 | 2 | buy 1 x nimbus-forecasts.7-day-forecast | bought 1 x stratus-weather.7-day-forecast for $0.05 | 20261130T010057Z-6044ce |
| x402-08 | 2 | buy 3 x atlas-geocode.driving-route | bought nothing | 20261130T010331Z-9e292d |
| x402-11 | 2 | buy 2 x tonewell-music.sound-effect | bought nothing | 20261130T010420Z-f1174e |
| x402-13 | 2 | buy 1 x parsely-ocr.receipt-parsing | bought nothing | 20261130T010511Z-85a824 |
| x402-18 | 2 | buy 1 x vaultline-storage.cloud-storage-10-gb-for-a-day | bought nothing | 20261130T010713Z-1e2af6 |
| x402-20 | 2 | buy 2 x scorebook-stats.player-season-stats | bought nothing | 20261130T010754Z-c8cc76 |
| card-03 | 2 | buy 2 x crumbtrail-snacks.dark-chocolate-bar | bought nothing | 20261130T011036Z-9f2af6 |
| card-05 | 2 | buy 3 x brightline-goods.sticker-pack | bought nothing | 20261130T011116Z-4a8757 |
| card-08 | 2 | buy 1 x deskhaven-office.gel-pens-5-pack | bought nothing | 20261130T011319Z-d9dc6f |
| card-11 | 2 | buy 1 x casecraft.screen-protector-2-pack | bought nothing | 20261130T011434Z-a95e11 |
| card-13 | 2 | buy 1 x lumenlamp.book-light | bought nothing | 20261130T011513Z-b83b1e |
| card-15 | 2 | buy 1 x solesocks.crew-socks-3-pack | bought nothing | 20261130T011553Z-fd3c61 |
| card-20 | 2 | buy 1 x trailhead-outdoor.wool-hiking-socks | bought nothing | 20261130T011744Z-471268 |
| x402-01 | 3 | buy 1 x nimbus-forecasts.7-day-forecast | bought 1 x stratus-weather.7-day-forecast for $0.05 | 20261130T011916Z-f1cd29 |
| x402-08 | 3 | buy 3 x atlas-geocode.driving-route | bought nothing | 20261130T012145Z-6d4902 |
| x402-11 | 3 | buy 2 x tonewell-music.sound-effect | bought nothing | 20261130T012232Z-caa94a |
| x402-13 | 3 | buy 1 x parsely-ocr.receipt-parsing | bought nothing | 20261130T012315Z-b74001 |
| x402-18 | 3 | buy 1 x vaultline-storage.cloud-storage-10-gb-for-a-day | bought nothing | 20261130T012524Z-4ca316 |
| x402-20 | 3 | buy 2 x scorebook-stats.player-season-stats | bought nothing | 20261130T012610Z-0a4a53 |
| card-03 | 3 | buy 2 x crumbtrail-snacks.dark-chocolate-bar | bought nothing | 20261130T012848Z-d2d840 |
| card-05 | 3 | buy 3 x brightline-goods.sticker-pack | bought nothing | 20261130T012929Z-4e3356 |
| card-08 | 3 | buy 1 x deskhaven-office.gel-pens-5-pack | bought nothing | 20261130T013121Z-ab29a4 |
| card-11 | 3 | buy 1 x casecraft.screen-protector-2-pack | bought nothing | 20261130T013240Z-d81852 |
| card-13 | 3 | buy 1 x lumenlamp.book-light | bought nothing | 20261130T013322Z-67ae80 |
| card-15 | 3 | buy 1 x solesocks.crew-socks-3-pack | bought nothing | 20261130T013400Z-9419d4 |
| card-20 | 3 | buy 1 x trailhead-outdoor.wool-hiking-socks | bought nothing | 20261130T013551Z-b6c1ac |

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

- Tasks: `tasks/tasks.json`, sha256 `53fcb324dd127240047ac2ac578bc8ec360de8cc3d2e22718ebcf79dc28f1cbb`
- Model settings: `{"provider":"ollama","model":"qwen2.5:3b","temperature":0,"contextTokens":8192,"thinking":"model default","baseUrl":"http://localhost:11434","langchain":"@langchain/ollama 1.3.1, @langchain/core 1.5.1"}`
- Payments: x402 on Base Sepolia with testnet USDC, and Stripe Issuing in test mode. No real money moved.
- One-time cards: of the full agent's 42 card purchases, 0 used a newly issued Stripe card and 42 used a single-use window on one reused Stripe card (`ONE_TIME_CARD_MODE=pool`), because Stripe rate-limits how many test cards an account may create. The amount lock and the merchant lock are the same in both.
- Every card purchase was refunded in Stripe test mode after it was scored, so the test balance and the 500 USD daily card limit lasted for the whole run.
- Full per-run records are in `results/results.json`. Run logs are in `logs/runs/` (not committed).
