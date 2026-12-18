import { addDaysISO } from '@/lib/hotel-time'
import type { RoomRates } from '@/lib/pricing/room-rates'
import {
  AnnualBillingPeriodError,
  annualBillingPeriodEnd,
  calculateStayTotal,
  isAnnualBillingPeriod,
  type RateType,
} from '@/lib/pricing/stay-totals'

/**
 * Verified production hotel id for Akoshie Junction Apartments.
 * Confirmed by read-only hotels lookup; do not match on display name.
 */
export const AKOSHIE_JUNCTION_HOTEL_ID = '118ec3cc-35a7-4b2e-b1f9-c03004a105cf'

export const STAFF_RATE_TYPES: RateType[] = ['nightly', 'weekly', 'monthly', 'annual']

export const NO_BOOKABLE_STAFF_RATE_MESSAGE =
  'This category has no bookable rate. Set a nightly, weekly, monthly, or annual amount greater than zero before creating a reservation.'

export const AKOSHIE_ANNUAL_ONLY_MESSAGE =
  'This property only accepts annual reservations.'

export const ZERO_STAY_TOTAL_MESSAGE =
  'The accommodation total must be greater than zero.'

export const LEGACY_ANNUAL_DATES_MESSAGE =
  'This annual reservation does not use a one-year billing period. Dates were left unchanged. Adjust check-in to lock checkout to the anniversary, or keep the saved dates until a manager reviews the stay.'

export function isPositiveMoney(value: number): boolean {
  return Number.isFinite(value) && value > 0
}

export function hotelOffersAnnualOnly(hotelId: string | null | undefined): boolean {
  return hotelId === AKOSHIE_JUNCTION_HOTEL_ID
}

export function allowedStaffRateTypes(hotelId: string | null | undefined): RateType[] {
  return hotelOffersAnnualOnly(hotelId) ? ['annual'] : [...STAFF_RATE_TYPES]
}

export function rateAmountForType(rateType: RateType, rates: RoomRates): number {
  if (rateType === 'weekly') return rates.weeklyRate
  if (rateType === 'monthly') return rates.monthlyRate
  if (rateType === 'annual') return rates.annualRate
  return rates.nightlyRate
}

export function availableStaffRateTypes(
  hotelId: string | null | undefined,
  rates: RoomRates,
): RateType[] {
  return allowedStaffRateTypes(hotelId).filter((rateType) =>
    isPositiveMoney(rateAmountForType(rateType, rates)),
  )
}

export function defaultStaffRateType(
  hotelId: string | null | undefined,
  rates: RoomRates,
  current?: RateType | null,
): RateType | null {
  const available = availableStaffRateTypes(hotelId, rates)
  if (current && available.includes(current)) return current
  if (hotelOffersAnnualOnly(hotelId) && available.includes('annual')) return 'annual'
  if (available.includes('nightly')) return 'nightly'
  return available[0] ?? null
}

/** Annual checkout is always the anniversary. Other plans keep the staff-entered date. */
export function effectiveStaffCheckOut(
  rateType: RateType | null | undefined,
  checkIn: string,
  checkOut: string,
): string {
  if (rateType === 'annual' && checkIn) return annualBillingPeriodEnd(checkIn)
  return checkOut
}

export function restoreNonAnnualCheckOut(
  checkIn: string,
  previousCheckOut: string | null | undefined,
  fallbackCheckOut?: string | null,
): string {
  if (previousCheckOut && previousCheckOut > checkIn) return previousCheckOut
  if (fallbackCheckOut && fallbackCheckOut > checkIn) return fallbackCheckOut
  return addDaysISO(checkIn, 1)
}

export function isLegacyAnnualStay(
  rateType: string | null | undefined,
  checkIn: string,
  checkOut: string,
): boolean {
  return rateType === 'annual' && !isAnnualBillingPeriod(checkIn, checkOut)
}

export function validateStaffStayPricing(input: {
  hotelId: string | null | undefined
  rateType: RateType
  rates: RoomRates
  checkIn: string
  checkOut: string
}): { ok: true; total: number } | { ok: false; error: string } {
  if (hotelOffersAnnualOnly(input.hotelId) && input.rateType !== 'annual') {
    return { ok: false, error: AKOSHIE_ANNUAL_ONLY_MESSAGE }
  }

  const amount = rateAmountForType(input.rateType, input.rates)
  if (!isPositiveMoney(amount)) {
    if (input.rateType === 'weekly') {
      return { ok: false, error: 'This category has no weekly rate.' }
    }
    if (input.rateType === 'monthly') {
      return { ok: false, error: 'This category has no monthly rate.' }
    }
    if (input.rateType === 'annual') {
      return { ok: false, error: 'This category has no annual rate.' }
    }
    return { ok: false, error: 'This category has no nightly rate.' }
  }

  if (availableStaffRateTypes(input.hotelId, input.rates).length === 0) {
    return { ok: false, error: NO_BOOKABLE_STAFF_RATE_MESSAGE }
  }

  if (input.rateType === 'annual' && !isAnnualBillingPeriod(input.checkIn, input.checkOut)) {
    return { ok: false, error: new AnnualBillingPeriodError().message }
  }

  let total: number
  try {
    total = calculateStayTotal(
      input.rateType,
      input.checkIn,
      input.checkOut,
      input.rates.nightlyRate,
      input.rates.monthlyRate,
      input.rates.weeklyRate,
      input.rates.annualRate,
    )
  } catch (error) {
    if (error instanceof AnnualBillingPeriodError) {
      return { ok: false, error: error.message }
    }
    throw error
  }

  if (!isPositiveMoney(total)) {
    return { ok: false, error: ZERO_STAY_TOTAL_MESSAGE }
  }

  return { ok: true, total }
}

export function staffRateTypeOptions(
  hotelId: string | null | undefined,
  rates: RoomRates,
): { value: RateType; label: string }[] {
  const labels: Record<RateType, string> = {
    nightly: 'Nightly',
    weekly: 'Weekly (prorated)',
    monthly: 'Monthly (prorated)',
    annual: 'Annual',
  }
  return availableStaffRateTypes(hotelId, rates).map((value) => ({
    value,
    label: labels[value],
  }))
}
