import { isNativePlatform } from './platform';

function isBillingPurchaseUrl(url) {
  const value = String(url || '');
  let host = '';
  let path = '';
  try {
    const parsed = new URL(value, typeof window !== 'undefined' ? window.location.origin : 'https://solisnoir.com');
    host = parsed.hostname.toLowerCase();
    path = `${parsed.pathname}${parsed.search}`.toLowerCase();
  } catch {
    path = value.toLowerCase();
  }
  if (host === 'checkout.stripe.com' || host === 'billing.stripe.com' || host.endsWith('.stripe.com')) return true;
  return path.includes('/checkout')
    || path.includes('create-checkout')
    || path.includes('billing-portal')
    || path.includes('customer-portal')
    || path.includes('/billing')
    || path.includes('upgrade');
}

export function openExternalUrl(url) {
  if (typeof window === 'undefined' || !url) return false;
  if (isNativePlatform() && isBillingPurchaseUrl(url)) return false;
  window.open(url, '_blank', 'noopener,noreferrer');
  return true;
}

/** Opens with openExternalUrl. If that returns false, the anchor's target="_blank" is the fallback. */
export function handleExternalLinkClick(event, url) {
  if (openExternalUrl(url)) event.preventDefault();
}
