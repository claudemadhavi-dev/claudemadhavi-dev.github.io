// Made-up quotes for a made-up car. They show what the tool does and are not market data.
export const SAMPLE = {
  settings: {
    vehicle: "2026 compact SUV, AWD", state: "CA", taxRate: 9.25, leaseTax: "payment", horizon: 36,
    resalePct: 58, milesPerYear: 12000, benchmarkMF: 0.0021, benchmarkAPR: 5.4, openingGapPct: 2,
  },
  quotes: [
    { dealer: "Dealer A", type: "lease", msrp: 42000, price: 39900, docFee: 85, addOns: 1295, govFees: 650, rebates: 1000, down: 2000, term: 36, quotedMonthly: 649, residualPct: 58, moneyFactor: 0.0026, acquisitionFee: 695, dispositionFee: 395, milesAllowed: 10000, excessMileFee: 0.25 },
    { dealer: "Dealer B", type: "lease", msrp: 42000, price: 38850, docFee: 85, addOns: 0, govFees: 650, rebates: 1000, down: 0, term: 36, quotedMonthly: 599, residualPct: 57, moneyFactor: null, acquisitionFee: 695, dispositionFee: 395, milesAllowed: 12000, excessMileFee: 0.25 },
    { dealer: "Dealer C", type: "finance", msrp: 42000, price: 39200, docFee: 85, addOns: 899, govFees: 650, rebates: 500, down: 4000, term: 72, quotedMonthly: 685, apr: 6.9 },
  ],
};
