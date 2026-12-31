# AI Value Intelligence Agent

Most AI tools come with a big number attached: hours saved, deals influenced. This agent works out how much of that number holds up, what each tool is worth after its cost, and which ones to scale, iterate, test or stop.

**Use it in your browser:** https://claudemadhavi-dev.github.io/ai-value-agent/

The example portfolio is a made-up company with made-up numbers.

## What it does

- **Measures lift.** Handles randomized tests, holdouts, before and after with a comparison group, and weaker evidence such as surveys. Accounts for deals that belong to the same rep.
- **Discounts weak evidence.** Separates the value teams report from the value the evidence supports.
- **Puts a dollar value on it.** Gross profit or productive hours at full rollout, minus running and build costs, with a range and the chance of paying off.
- **Recommends a decision.** Scale, iterate, test or stop, with the reason and the next step. For tests, it gives the group size and how long it would take.
- **Writes the readout.** A short summary for a CRO or CFO.

## Two ways to run it

| | Web page | Claude agent |
|---|---|---|
| Input | You type the numbers in | Reads business cases, PDFs, screenshots and experiment CSVs |
| Output | Portfolio value, chart, decisions, readout | The same analysis, plus a conversation: what-ifs, test design, questions about gaps |
| Needs | A browser | Node 20 or later and a Claude API account (usage is billed) |
| Your data | Stays in your browser | Documents are sent to the Claude API. CSV rows stay on your computer: only column names, summaries and the values of columns with 12 or fewer distinct ones are sent |

Both use `engine.js` for the math. In the agent, Claude reads the evidence and explains the results, and calls the engine as a tool for every number.

### Run the Claude agent

```
npm install
export ANTHROPIC_API_KEY=...   # or sign in with: ant auth login
node agent.js examples/portfolio-brief.txt examples/deal-coach-test.csv
```

`ant` is the [Claude CLI](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart). Pass `.txt`, `.json`, `.pdf`, `.png`, `.jpg` or `.csv` files, including a portfolio downloaded from the web page. A CSV needs one row per deal, account or ticket. Set `CLAUDE_MODEL` to use a different model.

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
  - Rates: supported lift × units a year × revenue per conversion × gross margin
  - Hours: hours saved × units a year × cost of an hour × share of saved hours put to good use
- **Net value** = yearly value − running cost − build cost spread over its life
- **Decision**, in this order:
  - Stop: sound evidence with a 20% chance or less of covering its cost, or weak evidence that wouldn't cover it even if true
  - Iterate: quality is below your bar
  - Scale: sound evidence with an 80% chance or more
  - Iterate: few people use it and it would pay off if most did
  - Test: everything else
- **Test size** gives 80% power at 5% significance, for the larger of the break-even lift and half the measured lift.

You can change the thresholds and typical lifts on the page.

## Limits

- The bias for each study design is a judgment call, not an estimate from data. It's in the `DESIGNS` table in `engine.js`. Replace it with your own record of how early estimates compared with later randomized tests.
- The adoption what-if assumes new users would gain as much as current ones. They often gain less.
- The portfolio range treats each initiative's error as independent.
- It assumes the lift lasts. Keep a holdout to check.
- Shared credit is handled with one percentage. A test that crosses the tools would measure it properly.

## Files

| File | What it is |
|---|---|
| `engine.js` | Lift, evidence, value and decision logic, with no dependencies |
| `data.js` | Turns experiment rows into group results |
| `index.html`, `app.js`, `style.css` | The web page |
| `agent.js` | The Claude agent |
| `engine.test.js` | Tests: `npm test` |
| `sample.js`, `examples/` | Made-up data |
