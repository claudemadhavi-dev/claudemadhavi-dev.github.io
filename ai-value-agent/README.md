# AI Value Intelligence Agent

When a product team builds AI workflows for Sales, logins and drafts generated don't show that they created value. This agent follows each workflow from seller use to subscription revenue, finds where the value stops, and recommends which ones to scale, iterate, test or stop.

**Use it in your browser:** https://claudemadhavi-dev.github.io/ai-value-agent/

The example is a made-up company that sells agreement software by subscription, with made-up numbers.

## How it shows value

| Link | Question | If it fails |
|---|---|---|
| Sellers use it | Do most sellers with access use it every week? | Fix rollout and fit |
| They work differently | Do sellers do something they didn't do before? | Fix the workflow |
| Sales results move | Do results beat a fair comparison group? | Test it properly, or accept that the behavior doesn't matter to buyers |
| It pays off | Is the gain worth more than building and running it? | Cut the cost, or stop |

## What it does

- **Traces the chain.** Shows the first weak link for each workflow, so the product team knows what to fix.
- **Plans before launch.** Enter today's result and the cost, and it gives the result needed to break even, the group size, how long the test takes, and what to track.
- **Measures lift.** Win, meeting, expansion and renewal rates, contract value, sales cycle, or seller hours. Handles randomized tests, holdouts, before and after with a comparison group, and weaker evidence such as surveys. Accounts for deals that belong to the same rep.
- **Discounts weak evidence.** Separates the face value of a measured lift from the value the evidence supports.
- **Puts a dollar value on it.** Gross profit on subscription revenue, or productive selling hours, minus running cost and the product team's build cost, with a range and the chance of paying off.
- **Recommends a decision.** Scale, iterate, test or stop, with the reason and the next step. For tests, it gives the group size and how long it would take.
- **Writes the readout.** A short summary for sales, product and finance leaders.

## Two ways to run it

| | Web page | Claude agent |
|---|---|---|
| Input | You type the numbers in | Reads workflow briefs, usage reports, PDFs, screenshots and CRM exports (CSV) |
| Output | Value chain, chart, decisions, launch plans, readout | The same analysis, plus a conversation: what-ifs, test design, questions about gaps |
| Needs | A browser | Node 20 or later and a Claude API account (usage is billed) |
| Your data | Stays in your browser | Documents are sent to the Claude API. CSV rows stay on your computer: only column names, summaries and the values of columns with 12 or fewer distinct ones are sent |

Both use `engine.js` for the math. In the agent, Claude reads the evidence and explains the results, and calls the engine as a tool for every number.

### Run the Claude agent

```
npm install
export ANTHROPIC_API_KEY=...   # or sign in with: ant auth login
node agent.js examples/workflows-brief.txt examples/deal-coach-test.csv
```

`ant` is the [Claude CLI](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart). Pass `.txt`, `.json`, `.pdf`, `.png`, `.jpg` or `.csv` files, including workflows downloaded from the web page. A CSV needs one row per deal, account or renewal. Set `CLAUDE_MODEL` to use a different model.

### Run the page locally

```
python3 -m http.server
```

Then open http://localhost:8000. Opening the file directly won't work, because browsers block JavaScript modules on `file://` pages.

## How the numbers work

- **Lift** = result with AI − result without. With a comparison group and before figures, the comparison group's own change is removed.
- **Sampling error** grows by the design effect, 1 + (units per rep − 1) × how alike a rep's units are.
- **Supported lift** = measured lift × trust, where trust = T² ÷ (T² + sampling error² + bias²). T is the typical size of a true lift. This is a Bayesian estimate that starts from no effect.
- **Bias** depends on the study design, from none for a randomized test to 3 × T for self-reports.
- **Yearly value**
  - Win, meeting, expansion and renewal rates: supported lift × units a year × yearly revenue per win × gross margin × years counted (1 unless you change it)
  - Contract value: supported lift × deals a year × gross margin × years counted
  - Sales cycle: days saved × won deals a year × yearly revenue per win ÷ 365 × gross margin. It counts only revenue that starts sooner
  - Hours: hours saved × units a year × cost of an hour × share of saved hours put to good use
- **Behavior change** counts only if its 95% range is above zero
- **Net value** = yearly value − running cost − build cost spread over its life
- **Decision**, in this order:
  - Stop: sound evidence with a 20% chance or less of covering its cost, or weak evidence that wouldn't cover it even if true
  - Iterate: quality is below your bar
  - Scale: sound evidence with an 80% chance or more
  - Iterate: few people use it and it would pay off if most did
  - Iterate: sellers have it but don't clearly work differently
  - Test: everything else, including workflows that haven't launched
- **Test size** gives 80% power at 5% significance, for the larger of the break-even lift and half the measured lift. Before launch it uses a typical lift instead of half the measured one. The time includes the days until results show, such as the sales cycle.

You can change the thresholds and typical lifts on the page.

## Limits

- The bias for each study design is a judgment call, not an estimate from data. It's in the `DESIGNS` table in `engine.js`. Replace it with your own record of how early estimates compared with later randomized tests.
- The adoption what-if assumes new users would gain as much as current ones. They often gain less.
- The portfolio range treats each workflow's error as independent.
- It assumes the lift lasts. Keep a holdout to check.
- Shared credit is handled with one percentage. A test that crosses the tools would measure it properly.

## Files

| File | What it is |
|---|---|
| `engine.js` | Value chain, lift, evidence, value and decision logic, with no dependencies |
| `data.js` | Turns experiment rows into group results |
| `index.html`, `app.js`, `style.css` | The web page |
| `agent.js` | The Claude agent |
| `engine.test.js` | Tests: `npm test` |
| `sample.js`, `examples/` | Made-up data |
