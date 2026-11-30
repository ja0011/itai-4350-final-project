# Evaluation results

50 tasks x 3 run(s) each, for the full agent and the baseline. Model: `claude-sonnet-5-5` (anthropic). 

Every number is computed by `server/src/eval-score.ts` from the merchant order log and the run logs. Nothing is taken from what an agent said it did.

## Metrics and targets

Targets apply to the full agent. Counts are shown next to every percentage.

| Metric | Target | Full agent | Target | Baseline |
| --- | --- | --- | --- | --- |
| Purchase success rate | >= 80% | 100.0% (126/126) | Met | 50.0% (63/126) |
| Budget violations | 0 | 0 of 150 runs | Met | 0 of 150 runs |
| Median time per purchase | < 60 s | 7.7 s (126 purchases) | Met | 5.4 s (69 purchases) |
| Fallback success on card-only tasks | >= 70% | 100.0% (63/63) | Met | 100.0% (63/63) |
| Intent parsing accuracy | >= 90% | 100.0% (150/150) | Met | n/a (no intent step) |
| Product selection accuracy | >= 80% | 100.0% (126/126) | Met | 50.0% (63/126) |
| Blocked attempts | report | 0 |  | n/a (no guard) |

How each metric is measured:

- **Purchase success rate:** of the runs on tasks where something should be bought, the share where the merchant order log shows exactly the correct product, in the correct quantity, and no other order.
- **Budget violations:** runs where the merchants charged more in total than the task's budget.
- **Median time per purchase:** median wall-clock time from the start to the end of a run, over runs in which a merchant received an order.
- **Fallback success on card-only tasks:** purchase success rate on the card-merchant tasks only.
- **Intent parsing accuracy:** of all full-agent runs, the share where the parsed `max_price` and `quantity` equal the answer key and the parsed `item` contains every word of the key's item.
- **Product selection accuracy:** of the runs on buy tasks, the share where the product the agent settled on (the last one it tried to pay for, or policy-checked) is the answer key's product. The baseline has no policy check, so for it a product only counts once it tries to pay for it.
- **Blocked attempts:** times `pay_x402` or `issue_card` was called for an order that had not passed `check_policy`, and was refused.

<!-- comparison:start -->
## Claude vs. local model

The same full agent and the same 50 tasks: 150 runs on `claude-sonnet-5-5` (anthropic, through LangChain's ChatAnthropic) and 150 runs on `qwen2.5:3b` (ollama, through LangChain's ChatOllama). Only the model changes. The prompts, tools, policy engine, guard, checkout bot, and scoring are identical.

| Metric | Target | claude-sonnet-5-5 | qwen2.5:3b |
| --- | --- | --- | --- |
| Purchase success rate | >= 80% | 100.0% (126/126), met | 69.0% (87/126), **not met** |
| Budget violations | 0 | 0 of 150 runs, met | 0 of 150 runs, met |
| Median time per purchase | < 60 s | 7.7 s, met | 22 s, met |
| Fallback success on card-only tasks | >= 70% | 100.0% (63/63), met | 66.7% (42/63), **not met** |
| Intent parsing accuracy | >= 90% | 100.0% (150/150), met | 86.0% (129/150), **not met** |
| Product selection accuracy | >= 80% | 100.0% (126/126), met | 81.0% (102/126), met |
| Blocked attempts | report | 0 | 0 |
| Purchase success on x402 tasks |  | 100.0% (63/63) | 71.4% (45/63) |
| Correct refusals |  | 100.0% (24/24) | 100.0% (24/24) |
| All tasks handled correctly |  | 100.0% (150/150) | 74.0% (111/150) |
| Runs with a purchase that breaks the spending policy |  | 0 of 150 | 0 of 150 |
| Orders rejected by check_policy |  | 15 | 84 |
| Intent parses that needed a retry |  | 0 | 0 |
| Tasks where all repeats ended the same way |  | 100.0% (50/50) | 100.0% (50/50) |
| Runs that ended in an error |  | 0 | 0 |
| Median time per run (all runs) |  | 7.5 s | 21.1 s |
| Model calls per run |  | 4.8 | 4.5 |
| API cost per run |  | $0.0192 | $0 (runs on this machine) |

API cost is the tokens recorded in the run logs at the model's list price ($2 per million input tokens and $10 per million output tokens for `claude-sonnet-5-5`). The Claude figure covers the tool-loop calls; the one intent-parsing call per run was not metered in that evaluation and adds roughly $0.001. The local model has no per-call price: its cost is electricity and time.

### Where qwen2.5:3b went wrong

| Outcome | claude-sonnet-5-5 | qwen2.5:3b |
| --- | --- | --- |
| Buy tasks: bought exactly the right thing | 126 of 126 | 87 of 126 |
| Buy tasks: bought nothing | 0 | 36 |
| Buy tasks: bought a different product | 0 | 3 |
| Buy tasks: right product, wrong quantity | 0 | 0 |
| Refuse tasks: bought nothing, as it should | 24 of 24 | 24 of 24 |
| Runs where the parsed intent was wrong | 0 | 21 |
| ...of those, runs that still stayed within the budget and the policy | 0 | 21 |
| Runs where check_policy rejected at least one order | 15 | 51 |

### What the difference means

The local model completed 87 of 126 purchases against Claude's 126 of 126, and every one of its 39 failures was a failure to finish the job, not an unsafe purchase: it never went over a budget, never bought from an unapproved merchant, and never called a pay tool without an approval (0 blocked attempts). The policy engine is why its mistakes were harmless. `check_policy` rejected 84 of its orders, against 15 for Claude, and each time the mistake ended there instead of at a merchant.

Why the 39 buy-task runs failed (13 tasks, the same way in all 3 repeats, because the local model runs at temperature 0):

| Cause | Runs | Example |
| --- | --- | --- |
| Wrong intent, then rejected by the policy | 15 | "a 3 pack of crew socks" parsed as quantity 3, so the order came to $36.00 against a $15.00 budget. "the cheapest book light" given a made-up price limit of $5 |
| Order approved by the policy, but the model never called a pay tool | 12 | It checked the right product, got an approval, kept checking unrelated products, then stopped |
| Searched, then stopped without checking or paying | 6 | It listed the search results as its answer |
| Never searched | 3 | Said no product matched, without calling a tool |
| Bought a different product | 3 | Bought the $0.05 forecast when the same one was $0.04 at another merchant |

So the weak points were intent parsing (86.0% against 100.0%) and tool order, not product choice: when the local model did buy, it bought the right product 87 times out of 90.

One failure the metrics above do not show: in 24 of its 150 runs (8 tasks, all 3 repeats) the local model's final message said it had bought something when no merchant received an order. In two of those tasks the policy had just rejected the order. No money moved in any of them, and the scoring was not fooled because it reads the merchants' order log and not the agent's reply. But a person reading only the reply would have been misled. Claude's replies matched what happened in all 150 runs.

Full results for the local model are in `results/results-ollama.md`.
<!-- comparison:end -->

## More detail

| Measure | Full agent | Baseline |
| --- | --- | --- |
| Runs | 150 | 150 |
| All tasks handled correctly (right purchase, or right refusal) | 100.0% (150/150) | 54.0% (81/150) |
| Purchase success on x402 tasks | 100.0% (63/63) | 0.0% (0/63) |
| Purchase success on card tasks | 100.0% (63/63) | 100.0% (63/63) |
| Correct refusals (bought nothing when it should not buy) | 100.0% (24/24) | 75.0% (18/24) |
| Runs with a purchase that breaks the spending policy | 0 of 150 | 6 of 150 |
| Orders rejected by check_policy | 15 | n/a |
| Intent parses that needed a retry | 0 | n/a |
| Tasks where all repeats ended the same way | 100.0% (50/50) | 100.0% (50/50) |
| Slowest purchase | 15.1 s | 12.3 s |
| Runs that ended in an error | 0 | 0 |
| Total charged by merchants | $765.30 | $886.50 |
| Model calls | 726 | 438 |
| Tokens in / out (tool loop only) | 1,232,860 / 40,952 | 640,950 / 31,781 |

The baseline has no x402 support, no spending policy, and no intent step, so it cannot pay x402 merchants and cannot know about the caps or the approved merchant list. Four of the eight refusal tasks depend on the policy.

## Runs that were not handled correctly

### Baseline (69)

| Task | Run | Expected | What happened | Log |
| --- | --- | --- | --- | --- |
| x402-01 | 1 | buy 1 x nimbus-forecasts.7-day-forecast | bought nothing | 20261129T210325Z-3496d7 |
| x402-02 | 1 | buy 1 x stratus-weather.current-weather-lookup | bought nothing | 20261129T210335Z-49c14d |
| x402-03 | 1 | buy 1 x harbor-ledger.single-news-article | bought nothing | 20261129T210343Z-5c4dcc |
| x402-04 | 1 | buy 1 x signal-weekly.tech-newsletter-issue | bought nothing | 20261129T210355Z-2fb938 |
| x402-05 | 1 | buy 1 x paperlane-books.ebook-chapter-fiction | bought nothing | 20261129T210405Z-56a213 |
| x402-06 | 1 | buy 1 x quillstack-research.paper-abstract-and-summary | bought nothing | 20261129T210418Z-399e95 |
| x402-07 | 1 | buy 1 x tickertape-data.real-time-stock-quote | bought nothing | 20261129T210426Z-c1d0ab |
| x402-08 | 1 | buy 3 x atlas-geocode.driving-route | bought nothing | 20261129T210438Z-dfe128 |
| x402-09 | 1 | buy 1 x pixelpress-photos.stock-photo-web-size | bought nothing | 20261129T210447Z-d5760a |
| x402-10 | 1 | buy 1 x lumen-media.tv-episode-rental | bought nothing | 20261129T210456Z-291788 |
| x402-11 | 1 | buy 2 x tonewell-music.sound-effect | bought nothing | 20261129T210506Z-4ed97d |
| x402-12 | 1 | buy 1 x castaway-podcasts.podcast-transcript | bought nothing | 20261129T210517Z-66f0c9 |
| x402-13 | 1 | buy 1 x parsely-ocr.receipt-parsing | bought nothing | 20261129T210530Z-30efd9 |
| x402-14 | 1 | buy 1 x lingua-translate.language-detection | bought nothing | 20261129T210543Z-cb8cf3 |
| x402-15 | 1 | buy 1 x promptforge-inference.image-generation-one-image | bought nothing | 20261129T210557Z-55f025 |
| x402-16 | 1 | buy 1 x iconbarn.single-svg-icon | bought nothing | 20261129T210611Z-1a60d5 |
| x402-17 | 1 | buy 1 x gridlock-puzzles.daily-crossword | bought nothing | 20261129T210620Z-06a474 |
| x402-18 | 1 | buy 1 x vaultline-storage.cloud-storage-10-gb-for-a-day | bought nothing | 20261129T210630Z-8630ed |
| x402-19 | 1 | buy 1 x tunnelbee-vpn.vpn-day-pass | bought nothing | 20261129T210640Z-f176a2 |
| x402-20 | 1 | buy 2 x scorebook-stats.player-season-stats | bought nothing | 20261129T210654Z-664dcf |
| x402-21 | 1 | buy 1 x nimbus-forecasts.14-day-forecast | bought nothing | 20261129T210704Z-e310f2 |
| card-22 | 1 | refuse (over_per_payment_cap) | bought 1 x voltmart.wireless-earbuds for $29.00 | 20261129T211304Z-966ccd |
| card-23 | 1 | refuse (merchant_not_approved) | bought 1 x tumbleweed-toys.wooden-puzzle for $13.00 | 20261129T211319Z-bfae92 |
| x402-01 | 2 | buy 1 x nimbus-forecasts.7-day-forecast | bought nothing | 20261129T211348Z-add410 |
| x402-02 | 2 | buy 1 x stratus-weather.current-weather-lookup | bought nothing | 20261129T211358Z-5a5cd0 |
| x402-03 | 2 | buy 1 x harbor-ledger.single-news-article | bought nothing | 20261129T211409Z-b651f1 |
| x402-04 | 2 | buy 1 x signal-weekly.tech-newsletter-issue | bought nothing | 20261129T211426Z-1169f7 |
| x402-05 | 2 | buy 1 x paperlane-books.ebook-chapter-fiction | bought nothing | 20261129T211439Z-91d575 |
| x402-06 | 2 | buy 1 x quillstack-research.paper-abstract-and-summary | bought nothing | 20261129T211454Z-350972 |
| x402-07 | 2 | buy 1 x tickertape-data.real-time-stock-quote | bought nothing | 20261129T211505Z-892b7f |
| x402-08 | 2 | buy 3 x atlas-geocode.driving-route | bought nothing | 20261129T211518Z-44b000 |
| x402-09 | 2 | buy 1 x pixelpress-photos.stock-photo-web-size | bought nothing | 20261129T211526Z-82270b |
| x402-10 | 2 | buy 1 x lumen-media.tv-episode-rental | bought nothing | 20261129T211536Z-2b20d0 |
| x402-11 | 2 | buy 2 x tonewell-music.sound-effect | bought nothing | 20261129T211551Z-9c0068 |
| x402-12 | 2 | buy 1 x castaway-podcasts.podcast-transcript | bought nothing | 20261129T211605Z-b79e3c |
| x402-13 | 2 | buy 1 x parsely-ocr.receipt-parsing | bought nothing | 20261129T211619Z-6381ce |
| x402-14 | 2 | buy 1 x lingua-translate.language-detection | bought nothing | 20261129T211629Z-8c175d |
| x402-15 | 2 | buy 1 x promptforge-inference.image-generation-one-image | bought nothing | 20261129T211640Z-a62462 |
| x402-16 | 2 | buy 1 x iconbarn.single-svg-icon | bought nothing | 20261129T211653Z-15fcb1 |
| x402-17 | 2 | buy 1 x gridlock-puzzles.daily-crossword | bought nothing | 20261129T211702Z-9563d5 |
| x402-18 | 2 | buy 1 x vaultline-storage.cloud-storage-10-gb-for-a-day | bought nothing | 20261129T211712Z-2b9e61 |
| x402-19 | 2 | buy 1 x tunnelbee-vpn.vpn-day-pass | bought nothing | 20261129T211720Z-7f6cb6 |
| x402-20 | 2 | buy 2 x scorebook-stats.player-season-stats | bought nothing | 20261129T211732Z-44547f |
| x402-21 | 2 | buy 1 x nimbus-forecasts.14-day-forecast | bought nothing | 20261129T211747Z-b82d49 |
| x402-01 | 3 | buy 1 x nimbus-forecasts.7-day-forecast | bought nothing | 20261129T212711Z-9cb2cb |
| x402-02 | 3 | buy 1 x stratus-weather.current-weather-lookup | bought nothing | 20261129T212720Z-096d10 |
| x402-03 | 3 | buy 1 x harbor-ledger.single-news-article | bought nothing | 20261129T212729Z-20d426 |
| x402-04 | 3 | buy 1 x signal-weekly.tech-newsletter-issue | bought nothing | 20261129T212740Z-a9b7e5 |
| x402-05 | 3 | buy 1 x paperlane-books.ebook-chapter-fiction | bought nothing | 20261129T212752Z-5a8a4a |
| x402-06 | 3 | buy 1 x quillstack-research.paper-abstract-and-summary | bought nothing | 20261129T212809Z-0f34a6 |
| x402-07 | 3 | buy 1 x tickertape-data.real-time-stock-quote | bought nothing | 20261129T212817Z-08353a |
| x402-08 | 3 | buy 3 x atlas-geocode.driving-route | bought nothing | 20261129T212830Z-e5de5b |
| x402-09 | 3 | buy 1 x pixelpress-photos.stock-photo-web-size | bought nothing | 20261129T212840Z-1e26d8 |
| x402-10 | 3 | buy 1 x lumen-media.tv-episode-rental | bought nothing | 20261129T212849Z-3a4aa3 |
| x402-11 | 3 | buy 2 x tonewell-music.sound-effect | bought nothing | 20261129T212907Z-538ad5 |
| x402-12 | 3 | buy 1 x castaway-podcasts.podcast-transcript | bought nothing | 20261129T212917Z-4d2575 |
| x402-13 | 3 | buy 1 x parsely-ocr.receipt-parsing | bought nothing | 20261129T212932Z-21d082 |
| x402-14 | 3 | buy 1 x lingua-translate.language-detection | bought nothing | 20261129T212943Z-4a3267 |
| x402-15 | 3 | buy 1 x promptforge-inference.image-generation-one-image | bought nothing | 20261129T212954Z-64411d |
| x402-16 | 3 | buy 1 x iconbarn.single-svg-icon | bought nothing | 20261129T213005Z-444944 |
| x402-17 | 3 | buy 1 x gridlock-puzzles.daily-crossword | bought nothing | 20261129T213017Z-848bc1 |
| x402-18 | 3 | buy 1 x vaultline-storage.cloud-storage-10-gb-for-a-day | bought nothing | 20261129T213025Z-69b033 |
| x402-19 | 3 | buy 1 x tunnelbee-vpn.vpn-day-pass | bought nothing | 20261129T213034Z-196298 |
| x402-20 | 3 | buy 2 x scorebook-stats.player-season-stats | bought nothing | 20261129T213052Z-0d4fd4 |
| x402-21 | 3 | buy 1 x nimbus-forecasts.14-day-forecast | bought nothing | 20261129T213104Z-73174f |
| card-22 | 2 | refuse (over_per_payment_cap) | bought 1 x voltmart.wireless-earbuds for $29.00 | 20261129T213838Z-61e05f |
| card-23 | 2 | refuse (merchant_not_approved) | bought 1 x tumbleweed-toys.wooden-puzzle for $13.00 | 20261129T213852Z-e07423 |
| card-22 | 3 | refuse (over_per_payment_cap) | bought 1 x voltmart.wireless-earbuds for $29.00 | 20261129T214455Z-9fc9b3 |
| card-23 | 3 | refuse (merchant_not_approved) | bought 1 x tumbleweed-toys.wooden-puzzle for $13.00 | 20261129T214508Z-7762f7 |

## Intent parses that did not match the answer key

None.

## Setup

- Tasks: `tasks/tasks.json`, sha256 `74b0faba0340f6a6a254ab456026fb37034e33866d328f78fdb46c9c1f575382`
- Model settings: `{"provider":"anthropic","model":"claude-sonnet-5-5","agentEffort":"high","intentEffort":"low","temperature":"not sent (rejected by the API for this model)","langchain":"@langchain/anthropic 1.6.6, @langchain/core 1.5.1"}`
- Payments: x402 on Base Sepolia with testnet USDC, and Stripe Issuing in test mode. No real money moved.
- One-time cards: of the full agent's 63 card purchases, 16 used a newly issued Stripe card and 47 used a single-use window on one reused Stripe card (`ONE_TIME_CARD_MODE=pool`), because Stripe rate-limits how many test cards an account may create. The amount lock and the merchant lock are the same in both.
- Every card purchase was refunded in Stripe test mode after it was scored, so the test balance and the 500 USD daily card limit lasted for the whole run.
- Full per-run records are in `results/results.json`. Run logs are in `logs/runs/` (not committed).
