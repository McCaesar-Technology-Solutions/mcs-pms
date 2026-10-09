import { afterEach, describe, expect, it } from 'vitest'
import { isStagingSafeNotificationMode } from '@/lib/notifications/staging-safe'

const names = [
  'STAGING_NOTIFICATION_MODE',
  'VERCEL_ENV',
  'VERCEL_URL',
  'NEXT_PUBLIC_APP_URL',
] as const

const original = Object.fromEntries(names.map((name) => [name, process.env[name]]))

afterEach(() => {
  for (const name of names) {
    const value = original[name]
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
})

function configure(overrides: Partial<Record<(typeof names)[number], string>>) {
  for (const name of names) delete process.env[name]
  process.env.STAGING_NOTIFICATION_MODE = 'log-only'
  process.env.VERCEL_ENV = 'preview'
  process.env.VERCEL_URL = 'mojo-pms-git-staging-mc-caesar.vercel.app'
  process.env.NEXT_PUBLIC_APP_URL = 'https://mojo-pms-git-staging-mc-caesar.vercel.app'
  for (const [name, value] of Object.entries(overrides)) {
    if (value !== undefined) process.env[name] = value
  }
}

describe('isStagingSafeNotificationMode', () => {
  it('enables log-only only for the exact generated preview host', () => {
    configure({})
    expect(isStagingSafeNotificationMode()).toBe(true)
  })

  it('rejects production deployments', () => {
    configure({ VERCEL_ENV: 'production' })
    expect(isStagingSafeNotificationMode()).toBe(false)
  })

  it('rejects custom domains', () => {
    configure({ NEXT_PUBLIC_APP_URL: 'https://staging.mojoapartmentsgh.com' })
    expect(isStagingSafeNotificationMode()).toBe(false)
  })

  it('rejects a URL that does not match the deployment host', () => {
    configure({ NEXT_PUBLIC_APP_URL: 'https://other-project.vercel.app' })
    expect(isStagingSafeNotificationMode()).toBe(false)
  })

  it('rejects the mode unless explicitly set to log-only', () => {
    configure({ STAGING_NOTIFICATION_MODE: 'enabled' })
    expect(isStagingSafeNotificationMode()).toBe(false)
  })
})
