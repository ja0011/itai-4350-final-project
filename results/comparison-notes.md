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
