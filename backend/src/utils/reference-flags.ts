export interface ReferenceIntervalInput {
  gender: string | null;
  minAgeYears: number;
  maxAgeYears: number;
  lowerLimit: number;
  upperLimit: number;
}

export interface ParameterLimitsInput {
  criticalLow: number | null;
  criticalHigh: number | null;
  referenceRanges: ReferenceIntervalInput[];
}

export type ComputedFlag = 'NORMAL' | 'LOW' | 'HIGH' | 'CRITICAL_LOW' | 'CRITICAL_HIGH' | 'UNVERIFIED';

export function computeAgeYears(dateOfBirth: Date, asOf: Date = new Date()): number {
  let age = asOf.getFullYear() - dateOfBirth.getFullYear();
  const monthDiff = asOf.getMonth() - dateOfBirth.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && asOf.getDate() < dateOfBirth.getDate())) {
    age--;
  }
  return Math.max(0, age);
}

/**
 * Select the most specific database-configured reference interval for a patient's age and gender.
 * Never invents clinical ranges when none are configured.
 */
export function selectReferenceInterval(
  ranges: ReferenceIntervalInput[],
  ageYears: number,
  gender: string
): ReferenceIntervalInput | null {
  const normalizedGender = gender.toUpperCase();
  const ageMatches = ranges.filter((r) => ageYears >= r.minAgeYears && ageYears <= r.maxAgeYears);
  if (ageMatches.length === 0) return null;

  const exactGender = ageMatches.find((r) => r.gender?.toUpperCase() === normalizedGender);
  if (exactGender) return exactGender;

  return ageMatches.find((r) => !r.gender) ?? null;
}

export function computeResultFlag(
  value: number,
  limits: ParameterLimitsInput,
  ageYears: number,
  gender: string
): { flag: ComputedFlag; matchedInterval: ReferenceIntervalInput | null } {
  if (limits.criticalLow !== null && value <= limits.criticalLow) {
    return {
      flag: 'CRITICAL_LOW',
      matchedInterval: selectReferenceInterval(limits.referenceRanges, ageYears, gender),
    };
  }
  if (limits.criticalHigh !== null && value >= limits.criticalHigh) {
    return {
      flag: 'CRITICAL_HIGH',
      matchedInterval: selectReferenceInterval(limits.referenceRanges, ageYears, gender),
    };
  }

  const interval = selectReferenceInterval(limits.referenceRanges, ageYears, gender);
  if (!interval) {
    return { flag: 'UNVERIFIED', matchedInterval: null };
  }

  if (value < interval.lowerLimit) return { flag: 'LOW', matchedInterval: interval };
  if (value > interval.upperLimit) return { flag: 'HIGH', matchedInterval: interval };
  return { flag: 'NORMAL', matchedInterval: interval };
}
