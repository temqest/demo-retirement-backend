import { AppError } from "../middleware/error.middleware";

export interface AssessmentOption {
  label: string;
  helper: string;
  points: number;
}

export interface AssessmentQuestion {
  id: string;
  prompt: string;
  subtitle: string;
  options: AssessmentOption[];
}

export interface ReadinessTier {
  label: string;
  tone: "amber" | "teal";
  summary: string;
  recommendations: string[];
}

export interface ActionMilestone {
  id: string;
  title: string;
  description: string;
  href: string;
  ctaLabel: string;
}

export const ASSESSMENT_QUESTIONS: AssessmentQuestion[] = [
  {
    id: "savings_habit",
    prompt: "How consistently are you able to set money aside each month?",
    subtitle: "Think about your typical pay periods over the last 6 months.",
    options: [
      {
        label: "Not saving yet",
        helper: "Most income goes to current obligations",
        points: 4,
      },
      {
        label: "Occasionally when there’s extra",
        helper: "Some months yes, some months no",
        points: 10,
      },
      {
        label: "Regularly, around 5%–10% of pay",
        helper: "A steady monthly habit is forming",
        points: 15,
      },
      {
        label: "Automatically, 15% or more",
        helper: "Dedicated savings or investment contributions",
        points: 20,
      },
    ],
  },
  {
    id: "emergency_buffer",
    prompt:
      "How many months of essential expenses does your emergency fund cover?",
    subtitle: "Includes housing, food, utilities, and family support.",
    options: [
      {
        label: "Less than 1 month",
        helper: "An unexpected expense would feel tight",
        points: 4,
      },
      {
        label: "1 to 2 months",
        helper: "A starter cushion is in place",
        points: 10,
      },
      {
        label: "3 to 5 months",
        helper: "Covers most short-term surprises",
        points: 16,
      },
      {
        label: "6 months or more",
        helper: "Strong liquid buffer separate from retirement",
        points: 20,
      },
    ],
  },
  {
    id: "retirement_balance",
    prompt:
      "Roughly how much have you set aside specifically for long-term retirement?",
    subtitle:
      "Include voluntary funds (e.g. Pag-IBIG MP2, UITFs, index funds, personal savings).",
    options: [
      {
        label: "Just starting out (under ₱50,000)",
        helper: "Building the foundation",
        points: 5,
      },
      {
        label: "₱50,000 – ₱250,000",
        helper: "Early momentum",
        points: 11,
      },
      {
        label: "₱250,000 – ₱1,000,000",
        helper: "Meaningful compounding base",
        points: 16,
      },
      {
        label: "Over ₱1,000,000",
        helper: "Well-established long-term reserve",
        points: 20,
      },
    ],
  },
  {
    id: "benefits_clarity",
    prompt:
      "How clear are you on your SSS pension and workplace retirement benefits?",
    subtitle: "Knowing your baseline helps you plan the remaining gap calmly.",
    options: [
      {
        label: "Not sure what I’m entitled to",
        helper: "Haven’t checked contributions or benefit rules",
        points: 5,
      },
      {
        label: "Have a rough idea",
        helper: "Know contributions exist, not the estimated payout",
        points: 11,
      },
      {
        label: "Checked within the last year",
        helper: "Aware of active contributions and basic rules",
        points: 16,
      },
      {
        label: "Clear estimate factored into my plan",
        helper: "Verified online records and retirement timeline",
        points: 20,
      },
    ],
  },
  {
    id: "healthcare_prep",
    prompt:
      "How prepared do you feel for healthcare costs after you stop working?",
    subtitle:
      "Employer HMOs typically end at retirement, making early awareness valuable.",
    options: [
      {
        label: "Haven’t thought about it yet",
        helper: "Relying only on current employer HMO",
        points: 4,
      },
      {
        label: "Aware it’s important, no plan yet",
        helper: "Want to learn practical options",
        points: 10,
      },
      {
        label: "Building a dedicated health reserve",
        helper: "Setting aside funds or reviewing coverage",
        points: 16,
      },
      {
        label: "Covered by long-term health plan & reserve",
        helper: "Protected beyond active employment",
        points: 20,
      },
    ],
  },
];

export const ACTION_MILESTONES: ActionMilestone[] = [
  {
    id: "complete_assessment",
    title: "Complete your 5-minute readiness check",
    description:
      "Answer 5 plain-language questions to establish your personal baseline.",
    href: "/dashboard/assessment",
    ctaLabel: "Open check",
  },
  {
    id: "run_calculator",
    title: "Model your monthly savings target",
    description:
      "Adjust your retirement age and monthly contribution to see your projected nest egg.",
    href: "/dashboard/calculator",
    ctaLabel: "Open calculator",
  },
  {
    id: "read_first_guide",
    title: "Read one financial guide",
    description:
      "Pick a 4-minute plain-language article tailored to your current stage.",
    href: "/dashboard/learn",
    ctaLabel: "Browse guides",
  },
];

export function getReadinessTier(score: number): ReadinessTier {
  if (score >= 80) {
    return {
      label: "Strong Foundation",
      tone: "teal",
      summary:
        "Your habits, buffer, and long-term awareness put you in a steady position. Focus on protecting purchasing power and reviewing healthcare coverage.",
      recommendations: [
        "Stress-test your target retirement age under a 5% conservative return in the Calculator.",
        "Review your post-employment healthcare reserve to ensure inflation resilience.",
        "Revisit your readiness check once a year or after major career milestones.",
      ],
    };
  }
  if (score >= 60) {
    return {
      label: "On Track",
      tone: "teal",
      summary:
        "You have meaningful momentum in place. Small, consistent increases to your monthly contribution and clarity on benefits will widen your safety margin.",
      recommendations: [
        "Use the Retirement Calculator to see how adding ₱1,500–₱2,500/month shifts your nest egg.",
        "Verify your SSS contribution count and explore voluntary MP2 savings.",
        "Aim to keep 6 months of essentials in a liquid emergency reserve.",
      ],
    };
  }
  if (score >= 40) {
    return {
      label: "Building Momentum",
      tone: "amber",
      summary:
        "You’ve started thinking ahead—which is the hardest step. Automating even a modest monthly transfer and securing a 3-month buffer will create quick clarity.",
      recommendations: [
        "Start with an automatic payday transfer—even 5% builds lasting momentum.",
        "Read the 4-minute guide on building a 6-month emergency reserve.",
        "Run a baseline projection in the Calculator to pick a realistic monthly target.",
      ],
    };
  }
  return {
    label: "Getting Started",
    tone: "amber",
    summary:
      "Every strong retirement plan starts with a calm look at today. Focus on one manageable habit at a time rather than trying to solve everything at once.",
    recommendations: [
      "Build a starter 1-month emergency cushion before taking on investment risk.",
      "Read the Foundations guide to map your current expenses and SSS baseline.",
      "Use the Calculator to see how time and small monthly amounts work together.",
    ],
  };
}

export function scoreAssessmentAnswers(answers: Record<string, number>): {
  sanitizedAnswers: Record<string, number>;
  score: number;
  tier: ReadinessTier;
} {
  const sanitizedAnswers: Record<string, number> = {};
  let score = 0;

  for (const question of ASSESSMENT_QUESTIONS) {
    const val = answers[question.id];
    const allowedPoints = question.options.map((opt) => opt.points);
    if (typeof val !== "number" || !allowedPoints.includes(val)) {
      throw new AppError(
        400,
        "INVALID_ASSESSMENT_ANSWER",
        `Missing or invalid answer for question "${question.id}".`
      );
    }
    sanitizedAnswers[question.id] = val;
    score += val;
  }

  return {
    sanitizedAnswers,
    score,
    tier: getReadinessTier(score),
  };
}
