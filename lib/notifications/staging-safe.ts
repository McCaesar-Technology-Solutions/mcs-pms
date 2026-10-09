/**
 * A non-delivering notification sink for isolated Vercel Preview deployments only.
 * The configured app origin must exactly match the deployment's generated Vercel URL.
 * Never enable this mode on production deployments or custom domains.
 */
export function isStagingSafeNotificationMode(): boolean {
  if (
    process.env.STAGING_NOTIFICATION_MODE?.trim() !== 'log-only' ||
    process.env.VERCEL_ENV !== 'preview'
  ) {
    return false;
  }

  const deploymentHost = process.env.VERCEL_URL?.trim().toLowerCase();
  if (!deploymentHost || !deploymentHost.endsWith('.vercel.app')) return false;

  try {
    const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
    if (!appUrl) return false;
    const normalized = appUrl.startsWith('https://') || appUrl.startsWith('http://') ? appUrl : `https://${appUrl}`;
    return new URL(normalized).hostname.toLowerCase() === deploymentHost;
  } catch {
    return false;
  }
}
