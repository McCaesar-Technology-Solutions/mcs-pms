import { describe, expect, it } from 'vitest'
import { hotelTodayISO } from '@/lib/hotel-time'
import {
  AKOSHIE_ANNUAL_ONLY_MESSAGE,
  AKOSHIE_JUNCTION_HOTEL_ID,
  availableStaffRateTypes,
  defaultStaffRateType,
  effectiveStaffCheckOut,
  isLegacyAnnualStay,
  restoreNonAnnualCheckOut,
  staffRateTypeOptions,
  validateStaffStayPricing,
} from '@/lib/pricing/staff-rate-policy'
import { annualBillingPeriodEnd, previewStayTotal } from '@/lib/pricing/stay-totals'
import { quoteWebsiteStayFromSnapshot } from '@/lib/website/quote-stay'

const MAIN_HOTEL_ID = '8f00975f-ea47-494c-bf12-2a73bc1ec2d8'

const FULL_RATES = {
  nightlyRate: 800,
  weeklyRate: 4800,
  monthlyRate: 9000,
  annualRate: 96000,
}

const AKOSHIE_RATES = {
  nightlyRate: 0,
  weeklyRate: 0,
  monthlyRate: 1600,
  annualRate: 19200,
}

describe('staff annual date handling', () => {
  it('locks annual checkout to one calendar year after check-in', () => {
    expect(effectiveStaffCheckOut('annual', '2027-12-01', '2027-12-02')).toBe('2028-12-01')
    expect(annualBillingPeriodEnd('2027-12-01')).toBe('2028-12-01')
  })

  it('uses hotel-local today for Check In Now annual checkout', () => {
    const today = hotelTodayISO('Africa/Accra', new Date('2026-12-18T23:30:00.000Z'))
    expect(today).toBe('2026-12-18')
    expect(effectiveStaffCheckOut('annual', today, '2026-12-19')).toBe('2027-12-18')
  })

  it('recalculates annual checkout when check-in changes', () => {
    expect(effectiveStaffCheckOut('annual', '2028-03-15', '2028-03-16')).toBe('2029-03-15')
  })

  it('keeps the February 29 anniversary on February 28', () => {
    expect(effectiveStaffCheckOut('annual', '2024-02-29', '2024-03-01')).toBe('2025-02-28')
  })

  it('ignores a manually edited annual checkout', () => {
    expect(effectiveStaffCheckOut('annual', '2027-12-01', '2028-06-01')).toBe('2028-12-01')
  })

  it('restores a valid non-annual range after leaving Annual', () => {
    expect(restoreNonAnnualCheckOut('2027-12-01', '2027-12-05')).toBe('2027-12-05')
    expect(restoreNonAnnualCheckOut('2027-12-01', '2027-12-01')).toBe('2027-12-02')
    const checkOut = effectiveStaffCheckOut('annual', '2027-12-01', '2027-12-02')
    expect(previewStayTotal('annual', '2027-12-01', checkOut, 800, 9000, 4800, 96000)).toBe(96000)
    const restored = restoreNonAnnualCheckOut('2027-12-01', '2027-12-02')
    expect(previewStayTotal('nightly', '2027-12-01', restored, 800, 9000, 4800, 96000)).toBe(800)
  })

  it('enables first Annual selection once checkout is derived', () => {
    const checkIn = '2027-12-01'
    const checkOut = effectiveStaffCheckOut('annual', checkIn, '2027-12-02')
    const priced = validateStaffStayPricing({
      hotelId: MAIN_HOTEL_ID,
      rateType: 'annual',
      rates: FULL_RATES,
      checkIn,
      checkOut,
    })
    expect(priced).toEqual({ ok: true, total: 96000 })
  })
})

describe('staff rate availability', () => {
  it('hides missing or zero nightly, weekly, monthly, and annual plans', () => {
    expect(
      availableStaffRateTypes(MAIN_HOTEL_ID, {
        nightlyRate: 0,
        weeklyRate: 0,
        monthlyRate: 0,
        annualRate: 0,
      }),
    ).toEqual([])
    expect(
      availableStaffRateTypes(MAIN_HOTEL_ID, {
        nightlyRate: 800,
        weeklyRate: 0,
        monthlyRate: Number.NaN,
        annualRate: -1,
      }),
    ).toEqual(['nightly'])
  })

  it('disables creation when no permitted positive rate exists', () => {
    const rates = { nightlyRate: 0, weeklyRate: 0, monthlyRate: 0, annualRate: 0 }
    expect(defaultStaffRateType(MAIN_HOTEL_ID, rates)).toBeNull()
    expect(
      validateStaffStayPricing({
        hotelId: MAIN_HOTEL_ID,
        rateType: 'nightly',
        rates,
        checkIn: '2027-12-01',
        checkOut: '2027-12-02',
      }).ok,
    ).toBe(false)
  })

  it('switches to a valid plan when the current room rate becomes unavailable', () => {
    expect(defaultStaffRateType(MAIN_HOTEL_ID, FULL_RATES, 'weekly')).toBe('weekly')
    expect(
      defaultStaffRateType(
        MAIN_HOTEL_ID,
        { nightlyRate: 550, weeklyRate: 0, monthlyRate: 7000, annualRate: 0 },
        'weekly',
      ),
    ).toBe('nightly')
  })
})

describe('Akoshie annual-only policy', () => {
  it('defaults Akoshie to Annual and hides other plans', () => {
    expect(availableStaffRateTypes(AKOSHIE_JUNCTION_HOTEL_ID, AKOSHIE_RATES)).toEqual(['annual'])
    expect(defaultStaffRateType(AKOSHIE_JUNCTION_HOTEL_ID, AKOSHIE_RATES)).toBe('annual')
    expect(staffRateTypeOptions(AKOSHIE_JUNCTION_HOTEL_ID, AKOSHIE_RATES).map((o) => o.value)).toEqual([
      'annual',
    ])
  })

  it('rejects direct Akoshie submissions that are not Annual', () => {
    const result = validateStaffStayPricing({
      hotelId: AKOSHIE_JUNCTION_HOTEL_ID,
      rateType: 'monthly',
      rates: AKOSHIE_RATES,
      checkIn: '2027-12-01',
      checkOut: '2028-01-01',
    })
    expect(result).toEqual({ ok: false, error: AKOSHIE_ANNUAL_ONLY_MESSAGE })
  })

  it('keeps valid plans on a non-Akoshie property', () => {
    expect(availableStaffRateTypes(MAIN_HOTEL_ID, FULL_RATES)).toEqual([
      'nightly',
      'weekly',
      'monthly',
      'annual',
    ])
    expect(
      validateStaffStayPricing({
        hotelId: MAIN_HOTEL_ID,
        rateType: 'nightly',
        rates: FULL_RATES,
        checkIn: '2027-12-01',
        checkOut: '2027-12-04',
      }),
    ).toEqual({ ok: true, total: 2400 })
  })
})

describe('legacy annual stays and website contract', () => {
  it('identifies incompatible annual dates without rewriting them', () => {
    expect(isLegacyAnnualStay('annual', '2026-01-01', '2026-06-01')).toBe(true)
    expect(isLegacyAnnualStay('annual', '2026-01-01', '2027-01-01')).toBe(false)
  })

  it('does not change the website annual quote contract', () => {
    const checkIn = '2028-06-01'
    const checkOut = annualBillingPeriodEnd(checkIn)
    const inferred = quoteWebsiteStayFromSnapshot({
      propertyId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      hotelId: MAIN_HOTEL_ID,
      categoryId: '33333333-3333-4333-8333-333333333333',
      checkIn,
      checkOut,
      categoryRates: { ...FULL_RATES },
      secret: 'staff-rate-policy-secret',
    })
    expect(inferred.ok).toBe(true)
    if (!inferred.ok) return
    expect(inferred.quote.rateType).toBe('monthly')

    const websiteNightly = quoteWebsiteStayFromSnapshot({
      propertyId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      hotelId: MAIN_HOTEL_ID,
      categoryId: '33333333-3333-4333-8333-333333333333',
      checkIn: '2028-06-01',
      checkOut: '2028-06-04',
      categoryRates: FULL_RATES,
      secret: 'staff-rate-policy-secret',
    })
    expect(websiteNightly.ok).toBe(true)
    if (!websiteNightly.ok) return
    expect(websiteNightly.quote.rateType).toBe('nightly')
  })
})
