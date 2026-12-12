import React from 'react';
import { handleExternalLinkClick } from '../utils/openExternalUrl';
import { isNativePlatform } from '../utils/platform';

const PRIVACY_URL = 'https://solisnoir.com/privacy-policy';
const DELETE_ACCOUNT_URL = 'https://solisnoir.com/delete-account';
const SOLIS_NOIR_URL = 'https://solisnoir.com';

function ExternalLink({ href, children, style }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(event) => handleExternalLinkClick(event, href)}
      className="inline-flex min-h-[44px] items-center font-semibold underline"
      style={style}
    >
      {children}
    </a>
  );
}

export default function DeleteAccount() {
  return (
    <div className="min-h-screen overflow-x-hidden bg-canvas text-ink">
      <div className="mx-auto w-full max-w-xl space-y-5 px-4 py-8 sm:px-6 sm:py-10">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="min-w-0">
            <h1 className="text-xl font-bold">Delete your Turn account</h1>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Solis Noir LLC</p>
          </div>
          <a
            href="/"
            className="inline-flex min-h-[44px] items-center rounded-xl border px-3 text-xs font-semibold"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Back to App
          </a>
        </div>

        <div className="space-y-4 text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
          <p>
            This page explains how to delete a Turn account operated by Solis Noir LLC. Deleting your account in
            the app is immediate. A web deletion request is completed within 7 business days.
          </p>

          <section className="space-y-2">
            <h2 className="font-semibold" style={{ color: 'var(--text-primary)' }}>In the app</h2>
            <p>
              Open Account Settings, then choose Delete My Account & All Data. That permanently deletes the
              account and signs you out immediately. Wipe Local Vault & Cache clears this device without deleting
              the cloud account by itself.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-semibold" style={{ color: 'var(--text-primary)' }}>On the web</h2>
            <p>
              Web deletion requests are made at solisnoir.com/delete-account and are completed within 7 business
              days. The app does not publish a separate contact email.
            </p>
            <ExternalLink href={DELETE_ACCOUNT_URL} style={{ color: 'var(--text-primary)' }}>
              Request deletion at solisnoir.com/delete-account
            </ExternalLink>
          </section>

          <section className="space-y-2">
            <h2 className="font-semibold" style={{ color: 'var(--text-primary)' }}>Data that is wiped</h2>
            <p>Account deletion removes:</p>
            <ul className="list-disc space-y-1 pl-5">
              <li>Profile, account name, and email</li>
              <li>Account login</li>
              <li>Rounds and scorecards</li>
              <li>Handicap history</li>
              <li>Precise GPS location records saved for live yardages and shot tracking</li>
              <li>Wardrobe items and photos</li>
              <li>Golf stats and foursome activity</li>
              <li>On-device vault, cache, and local app data on the device that completes in-app deletion</li>
              <li>Crash diagnostics tied to the account, removed immediately in the app or within 7 business days of a web request</li>
            </ul>
          </section>

          {isNativePlatform() ? (
            <p>
              Tour Pro status is linked to your Solis Noir account. Deleting the account does not cancel that membership.
            </p>
          ) : (
            <p>
              Any active Solis Noir or Stripe web subscription must be canceled separately at{' '}
              <ExternalLink href={SOLIS_NOIR_URL} style={{ color: 'var(--text-primary)' }}>
                solisnoir.com
              </ExternalLink>
              . Deleting the account does not cancel that subscription.
            </p>
          )}

          <ExternalLink href={PRIVACY_URL} style={{ color: 'var(--text-primary)' }}>
            Privacy Policy
          </ExternalLink>
        </div>
      </div>
    </div>
  );
}
