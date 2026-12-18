export interface CalculatorInputs {
  currentAge: number;
  retirementAge: number;
  currentSavings: number;
  monthlyContribution: number;
  annualReturnRate: number;
  targetMonthlyIncome: number;
}

export interface ProjectionPoint {
  age: number;
  totalBalance: number;
  totalContributed: number;
  totalGrowth: number;
}

export interface RetirementProjection {
  yearsToRetirement: number;
  projectedNestEgg: number;
  totalContributed: number;
  totalGrowth: number;
  estimatedMonthlyIncome: number;
  monthlyGap: number;
  fundedRatio: number;
  points: ProjectionPoint[];
}

/**
 * Deterministic monthly-compounding retirement projection.
 * Draws down estimated monthly income over a 25-year retirement horizon (300 months)
 * assuming a conservative 4% annual post-retirement yield.
 */
export function calculateRetirementProjection(
  inputs: CalculatorInputs
): RetirementProjection {
  const safeCurrentAge = Math.max(18, Math.min(70, inputs.currentAge));
  const safeRetirementAge = Math.max(
    safeCurrentAge + 1,
    Math.min(75, inputs.retirementAge)
  );
  const years = safeRetirementAge - safeCurrentAge;
  const monthlyRate = inputs.annualReturnRate / 100 / 12;

  let balance = Math.max(0, inputs.currentSavings);
  let contributed = Math.max(0, inputs.currentSavings);

  const points: ProjectionPoint[] = [
    {
      age: safeCurrentAge,
      totalBalance: Math.round(balance),
      totalContributed: Math.round(contributed),
      totalGrowth: 0,
    },
  ];

  for (let year = 1; year <= years; year++) {
    for (let m = 0; m < 12; m++) {
      balance =
        balance * (1 + monthlyRate) + Math.max(0, inputs.monthlyContribution);
      contributed += Math.max(0, inputs.monthlyContribution);
    }
    points.push({
      age: safeCurrentAge + year,
      totalBalance: Math.round(balance),
      totalContributed: Math.round(contributed),
      totalGrowth: Math.max(0, Math.round(balance - contributed)),
    });
  }

  const drawdownMonths = 25 * 12;
  const rPost = 0.04 / 12;
  const annuityFactor =
    (rPost * Math.pow(1 + rPost, drawdownMonths)) /
    (Math.pow(1 + rPost, drawdownMonths) - 1);
  const estimatedMonthlyIncome = Math.round(balance * annuityFactor);
  const target = Math.max(1, inputs.targetMonthlyIncome);
  const monthlyGap = estimatedMonthlyIncome - target;
  const fundedRatio = Math.round((estimatedMonthlyIncome / target) * 100);

  return {
    yearsToRetirement: years,
    projectedNestEgg: Math.round(balance),
    totalContributed: Math.round(contributed),
    totalGrowth: Math.max(0, Math.round(balance - contributed)),
    estimatedMonthlyIncome,
    monthlyGap,
    fundedRatio,
    points,
  };
}
