import { isProd } from '@/lib/env'
import { isStagingSafeNotificationMode } from '@/lib/notifications/staging-safe'
import { createAdminClient } from '@/lib/supabase/admin'
import { toE164 } from '@/lib/notifications/e164'
import {
  resolveArkeselSenderId,
  toArkeselRecipient,
  validateArkeselSenderId,
} from '@/lib/notifications/arkesel-sender'
import { resolveHubtelSenderId, validateHubtelSenderId } from '@/lib/notifications/hubtel-sender'
import { isSmsConfigured, resolveSmsProvider, type SmsProvider } from '@/lib/notifications/sms-provider'
import {
  isTermiiWhatsAppConfigured,
  isWhatsAppNotificationsConfigured,
  sendTermiiWhatsApp,
  sendTermiiWhatsAppOtp,
} from '@/lib/notifications/termii'
import { shouldSendHotelNotification } from '@/lib/notifications/recipients'

export type NotificationChannel = 'sms' | 'whatsapp'

export interface SendResult {
  channel: NotificationChannel
  success: boolean
  providerId?: string
  error?: string
}

export interface NotifyOptions {
  hotelId?: string
  templateKey: string
  /** Send WhatsApp in addition to SMS when configured */
  includeWhatsApp?: boolean
  /** Send only on these channels (subset of enabled channels). */
  onlyChannels?: NotificationChannel[]
  /**
   * When set with WhatsApp + Termii, prefer an approved authentication template
   * (TERMII_WHATSAPP_TEMPLATE_ID) instead of free-form session messaging.
   */
  whatsappOtpCode?: string
}

function channelsEnabled(): NotificationChannel[] {
  const raw = process.env.NOTIFICATION_CHANNELS?.trim()
  // SMS via Arkesel/Hubtel/Twilio — WhatsApp via Termii (or Twilio fallback).
  if (raw) {
    return raw
      .split(',')
      .map((c) => c.trim().toLowerCase())
      .filter((c): c is NotificationChannel => c === 'sms' || c === 'whatsapp')
  }

  return isWhatsAppNotificationsConfigured() ? ['sms', 'whatsapp'] : ['sms']
}

/** Exposed for tests — which outbound channels are active. */
export function resolveNotificationChannels(): NotificationChannel[] {
  return channelsEnabled()
}

function resolveTargetChannels(
  enabled: NotificationChannel[],
  opts: NotifyOptions,
): NotificationChannel[] {
  // Explicit channel picks (e.g. MFA WhatsApp) use provider availability — do not
  // silently drop them when NOTIFICATION_CHANNELS is sms-only for ops alerts.
  if (opts.onlyChannels?.length) {
    return opts.onlyChannels.filter((c) => {
      if (c === 'sms') return isSmsConfigured()
      if (c === 'whatsapp') return isWhatsAppNotificationsConfigured()
      return false
    })
  }

  const channels: NotificationChannel[] = []
  if (enabled.includes('sms')) channels.push('sms')
  if (enabled.includes('whatsapp') && opts.includeWhatsApp !== false) channels.push('whatsapp')
  return channels
}

function canDeliverToPhone(targetChannels: NotificationChannel[]): boolean {
  if (targetChannels.includes('sms') && isSmsConfigured()) return true
  if (targetChannels.includes('whatsapp') && isWhatsAppNotificationsConfigured()) return true
  return false
}

async function sendArkeselSms(to: string, body: string): Promise<SendResult> {
  const apiKey = process.env.ARKESEL_API_KEY
  const sender = resolveArkeselSenderId()
  if (!apiKey) {
    return { channel: 'sms', success: false, error: 'Arkesel SMS not configured' }
  }

  const senderCheck = validateArkeselSenderId(sender)
  if (!senderCheck.ok) {
    return { channel: 'sms', success: false, error: senderCheck.error }
  }

  const res = await fetch('https://sms.arkesel.com/api/v2/sms/send', {
    method: 'POST',
    headers: {
      'api-key': apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      sender,
      message: body,
      recipients: [toArkeselRecipient(to)],
    }),
  })

  const data = (await res.json()) as {
    status?: string
    message?: string
    data?: Array<
      | { id?: string; recipient?: string }
      | { 'invalid numbers'?: string[] }
    >
  }

  if (!res.ok || data.status !== 'success') {
    return {
      channel: 'sms',
      success: false,
      error: data.message ?? `Arkesel HTTP ${res.status}`,
    }
  }

  const recipient = toArkeselRecipient(to)
  const invalidNumbers = data.data
    ?.flatMap((item) => ('invalid numbers' in item ? item['invalid numbers'] ?? [] : []))
    .map((n) => n.replace(/\D/g, ''))

  if (invalidNumbers?.includes(recipient.replace(/\D/g, ''))) {
    return {
      channel: 'sms',
      success: false,
      error: 'Invalid phone number for SMS (check the number and try again).',
    }
  }

  const accepted = data.data?.find(
    (item): item is { id: string; recipient: string } =>
      'recipient' in item &&
      Boolean(item.id) &&
      item.recipient?.replace(/\D/g, '') === recipient.replace(/\D/g, ''),
  )

  if (!accepted?.id) {
    return {
      channel: 'sms',
      success: false,
      error: data.message ?? 'SMS was not accepted for this phone number.',
    }
  }

  return { channel: 'sms', success: true, providerId: accepted.id }
}

async function sendSmsViaProvider(provider: SmsProvider, to: string, body: string): Promise<SendResult> {
  switch (provider) {
    case 'arkesel':
      return sendArkeselSms(to, body)
    case 'hubtel':
      return sendHubtelSms(to, body)
    case 'twilio':
      return sendTwilioSms(to, body)
    default:
      return { channel: 'sms', success: false, error: 'No SMS provider configured' }
  }
}

async function sendTwilioSms(to: string, body: string): Promise<SendResult> {
  const sid = process.env.TWILIO_ACCOUNT_SID
  const token = process.env.TWILIO_AUTH_TOKEN
  const from = process.env.TWILIO_SMS_FROM
  if (!sid || !token || !from) {
    return { channel: 'sms', success: false, error: 'Twilio SMS not configured' }
  }

  const params = new URLSearchParams({
    To: to,
    From: from,
    Body: body,
  })

  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params.toString(),
  })

  const data = (await res.json()) as { sid?: string; message?: string }
  if (!res.ok) {
    return { channel: 'sms', success: false, error: data.message ?? `HTTP ${res.status}` }
  }
  return { channel: 'sms', success: true, providerId: data.sid }
}

async function sendWhatsAppMessage(
  to: string,
  body: string,
  otpCode?: string,
): Promise<SendResult> {
  if (isTermiiWhatsAppConfigured()) {
    const result = otpCode
      ? await sendTermiiWhatsAppOtp(to, otpCode, body)
      : await sendTermiiWhatsApp(to, body)
    return {
      channel: 'whatsapp',
      success: result.success,
      providerId: result.messageId,
      error: result.error,
    }
  }

  return sendTwilioWhatsApp(to, body)
}

function resolveLogProvider(channel: NotificationChannel): string {
  if (channel === 'whatsapp') {
    if (isTermiiWhatsAppConfigured()) return 'termii'
    if (process.env.TWILIO_ACCOUNT_SID) return 'twilio'
  }
  return resolveSmsProvider()
}

async function sendTwilioWhatsApp(to: string, body: string): Promise<SendResult> {
  const sid = process.env.TWILIO_ACCOUNT_SID
  const token = process.env.TWILIO_AUTH_TOKEN
  const fromRaw = process.env.TWILIO_WHATSAPP_FROM ?? 'whatsapp:+14155238886'
  if (!sid || !token) {
    return { channel: 'whatsapp', success: false, error: 'Twilio WhatsApp not configured' }
  }

  const from = fromRaw.startsWith('whatsapp:') ? fromRaw : `whatsapp:${fromRaw}`
  const toWa = to.startsWith('whatsapp:') ? to : `whatsapp:${to}`

  const params = new URLSearchParams({
    To: toWa,
    From: from,
    Body: body,
  })

  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params.toString(),
  })

  const data = (await res.json()) as { sid?: string; message?: string }
  if (!res.ok) {
    return { channel: 'whatsapp', success: false, error: data.message ?? `HTTP ${res.status}` }
  }
  return { channel: 'whatsapp', success: true, providerId: data.sid }
}

async function sendHubtelSms(to: string, body: string): Promise<SendResult> {
  const clientId = process.env.HUBTEL_CLIENT_ID
  const clientSecret = process.env.HUBTEL_CLIENT_SECRET
  const sender = resolveHubtelSenderId()
  if (!clientId || !clientSecret) {
    return { channel: 'sms', success: false, error: 'Hubtel SMS not configured' }
  }

  const senderCheck = validateHubtelSenderId(sender)
  if (!senderCheck.ok) {
    return { channel: 'sms', success: false, error: senderCheck.error }
  }

  const res = await fetch('https://smsc.hubtel.com/v1/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: sender,
      to,
      content: body,
    }),
  })

  const data = (await res.json()) as {
    messageId?: string
    status?: number
    statusDescription?: string | null
  }
  if (!res.ok || data.status !== 0) {
    return {
      channel: 'sms',
      success: false,
      error: data.statusDescription ?? `Hubtel HTTP ${res.status}`,
    }
  }
  return { channel: 'sms', success: true, providerId: data.messageId }
}

async function logNotification(
  opts: NotifyOptions,
  phone: string,
  channel: NotificationChannel,
  body: string,
  result: SendResult & { status?: 'sent' | 'failed' | 'skipped' },
): Promise<void> {
  if (!opts.hotelId) return
  try {
    const admin = createAdminClient()
    const status =
      result.status ??
      (result.providerId === 'skipped-pref'
        ? 'skipped'
        : result.success
          ? 'sent'
          : 'failed')
    await admin.from('notification_log').insert({
      hotel_id: opts.hotelId,
      recipient_phone: phone,
      channel,
      template_key: opts.templateKey,
      body,
      provider: status === 'skipped' ? 'pref' : resolveLogProvider(channel),
      provider_id: result.providerId ?? null,
      status,
      error_message:
        status === 'skipped' ? 'Disabled in notification settings' : (result.error ?? null),
    })
  } catch {
    // Non-blocking
  }
}

export async function sendToPhone(
  rawPhone: string,
  body: string,
  opts: NotifyOptions,
): Promise<SendResult[]> {
  const e164 = toE164(rawPhone)
  if (!e164) return []

  if (isStagingSafeNotificationMode()) {
    console.info(`[notify:${opts.templateKey}] suppressed by staging log-only mode`)
    return [{ channel: opts.onlyChannels?.[0] ?? 'sms', success: true, providerId: 'staging-log-only' }]
  }

  if (!(await shouldSendHotelNotification(opts.hotelId, opts.templateKey))) {
    if (process.env.NODE_ENV === 'development') {
      console.info(`[notify:${opts.templateKey}] skipped (disabled for hotel)`)
    }
    const skipped: SendResult = { channel: 'sms', success: true, providerId: 'skipped-pref' }
    if (opts.hotelId) {
      await logNotification(opts, e164, 'sms', body, { ...skipped, status: 'skipped' })
    }
    return [skipped]
  }

  const enabled = channelsEnabled()
  const targetChannels = resolveTargetChannels(enabled, opts)

  if (!canDeliverToPhone(targetChannels)) {
    if (isProd()) {
      const failed: SendResult = {
        channel: targetChannels[0] ?? 'sms',
        success: false,
        error:
          targetChannels[0] === 'whatsapp'
            ? 'WhatsApp is not configured'
            : 'SMS provider is not configured',
      }
      if (opts.hotelId && targetChannels[0]) {
        await logNotification(opts, e164, targetChannels[0], body, failed)
      }
      return [failed]
    }
    if (process.env.NODE_ENV === 'development') {
      console.info(`[notify:${opts.templateKey}] → ${e164}: ${body}`)
    }
    return [{ channel: targetChannels[0] ?? 'sms', success: true, providerId: 'dev-log' }]
  }

  const results: SendResult[] = []

  if (targetChannels.includes('sms')) {
    const provider = resolveSmsProvider()
    const smsResult = await sendSmsViaProvider(provider, e164, body)
    results.push(smsResult)
    await logNotification(opts, e164, 'sms', body, smsResult)
  }

  if (targetChannels.includes('whatsapp')) {
    const waResult = await sendWhatsAppMessage(e164, body, opts.whatsappOtpCode)
    results.push(waResult)
    await logNotification(opts, e164, 'whatsapp', body, waResult)
  }

  return results
}

export async function notifyPhones(
  phones: string[],
  body: string,
  opts: NotifyOptions,
): Promise<void> {
  const unique = [...new Set(phones.map((p) => toE164(p)).filter(Boolean))]
  const { enqueueSmsOutbox } = await import('@/lib/notifications/outbox')
  const { reportNotificationFailure } = await import('@/lib/notifications/notify-failure')

  await Promise.all(
    unique.map(async (phone) => {
      const results = await sendToPhone(phone, body, opts)
      const failed = results.filter(
        (r) => !r.success && r.providerId !== 'skipped-pref' && r.providerId !== 'dev-log',
      )
      if (failed.length === 0) return

      const error = failed.map((r) => r.error).filter(Boolean).join('; ') || 'SMS send failed'
      try {
        await enqueueSmsOutbox({
          hotelId: opts.hotelId,
          phone,
          body,
          templateKey: opts.templateKey,
          idempotencyKey: `${opts.templateKey}:sms:${phone}:${body.slice(0, 48)}`,
        })
      } catch (enqueueErr) {
        const enqueueMessage =
          enqueueErr instanceof Error ? enqueueErr.message : 'Outbox enqueue failed'
        reportNotificationFailure({
          templateKey: opts.templateKey,
          hotelId: opts.hotelId,
          channel: 'sms',
          recipient: phone,
          error: `${error}; enqueue: ${enqueueMessage}`,
          stage: 'send',
        })
        return
      }

      reportNotificationFailure({
        templateKey: opts.templateKey,
        hotelId: opts.hotelId,
        channel: 'sms',
        recipient: phone,
        error,
        stage: 'outbox_retry',
      })
    }),
  )
}
