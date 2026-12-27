# Car Negotiation Agent

Buying or leasing a car means comparing quotes that are laid out differently, with rates that dealers don't always disclose. This agent puts the quotes on the same footing, shows what each one really costs, and writes a negotiation plan.

**Use it in your browser:** https://claudemadhavi-dev.github.io/car-negotiation-agent/

## What it does

- **Compares dealer quotes.** Ranks leases and loans by true monthly cost: cash at signing, payments, fees, tax, extra miles and resale value.
- **Calculates lease economics.** Breaks a payment into depreciation, rent charge and tax. If the dealer won't share the money factor, it works it out from the payment.
- **Generates a negotiation strategy.** Finds padded payments, rate markup and add-ons, puts a dollar value on each one, and gives an opening offer, a target and an email for each dealer.

## Two ways to run it

| | Web page | Claude agent |
|---|---|---|
| Input | You type the numbers in | Reads quote emails, PDFs and photos |
| Output | Tables, flags, plan, emails | The same analysis, plus a conversation: counteroffers, what-ifs, replies to the dealer |
| Needs | A browser | Node 20 or later and a Claude API account (usage is billed) |
| Your data | Stays in your browser | Sent to the Claude API |

Both use `engine.js` for the math. In the agent, Claude reads the quotes and explains the results, and calls the engine as a tool for the numbers.

### Run the Claude agent

```
npm install
export ANTHROPIC_API_KEY=...   # or sign in with: ant auth login
node agent.js examples/dealer-a.txt examples/dealer-b.txt
```

`ant` is the [Claude CLI](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart). Pass `.txt`, `.pdf`, `.png` or `.jpg` files, or start it with no files and paste a quote. Set `CLAUDE_MODEL` to use a different model.

### Run the page locally

```
python3 -m http.server
```

Then open http://localhost:8000. Opening the file directly won't work, because browsers block JavaScript modules on `file://` pages.

## How the numbers work

- Lease payment = depreciation + rent charge + tax
  - Depreciation = (adjusted cap cost − residual) ÷ months
  - Rent charge = (adjusted cap cost + residual) × money factor
  - Money factor × 2400 ≈ APR
- True cost of a lease = due at signing + remaining payments + disposition fee + extra miles
- True cost of a loan = cash paid while you own it + remaining balance − resale value
- Target = the best discount, rate and fees across your own quotes and benchmarks. No market prices are built in.
- Opening offer = target with an extra 2% of MSRP off, which you can change

## Limits

- Lease tax is modeled two ways: on each payment, or on the full price at signing. Some states work differently.
- The sales tax base is simplified. Rebates and trade-ins are taxed differently by state.
- It doesn't look up incentives, base money factors or market prices. Enter the ones you find.
- State rules: only California's $85 document fee cap is built in (checked December 2026).
- These are estimates, not financial or legal advice.

## Files

| File | What it is |
|---|---|
| `engine.js` | Lease, loan, comparison and strategy logic, with no dependencies |
| `index.html`, `app.js`, `style.css` | The web page |
| `agent.js` | The Claude agent |
| `engine.test.js` | Tests: `npm test` |
| `sample.js`, `examples/` | Made-up quotes |
