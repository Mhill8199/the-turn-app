import React from 'react';
import { handleExternalLinkClick } from '../utils/openExternalUrl';
import { isNativePlatform } from '../utils/platform';

const sectionTitle = { color: 'var(--text-primary)' };
const DELETE_ACCOUNT_URL = 'https://solisnoir.com/delete-account';

export default function PrivacyPolicy() {
  const nativeApp = isNativePlatform();
  return (
    <div className="min-h-screen overflow-x-hidden bg-canvas text-ink">
      <div className="mx-auto w-full max-w-xl space-y-5 px-4 py-8 sm:px-6 sm:py-10">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="min-w-0">
            <h1 className="text-xl font-bold">The Turn — Privacy Policy</h1>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Operated by Solis Noir LLC • Effective November 2026
            </p>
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
            <strong style={sectionTitle}>Operator.</strong> Solis Noir LLC operates The Turn.
          </p>

          <section className="space-y-2">
            <h2 className="font-semibold" style={sectionTitle}>Data collected</h2>
            <ul className="list-disc space-y-1 pl-5">
              <li>Account Name and Email, used to create and sign in to your account.</li>
              <li>Precise GPS Location, used for live golf course yardages and shot tracking while you play.</li>
              <li>User Photos, used for the Wardrobe Closet.</li>
              <li>Golf Scorecards, Stats, and Foursome activity you choose to save or post.</li>
              <li>Crash Diagnostics, used to find and fix crashes.</li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="font-semibold" style={sectionTitle}>Third parties</h2>
            <p>The Turn uses these processors to run the app:</p>
            <ul className="list-disc space-y-1 pl-5">
              <li>Supabase, for accounts and app data you save.</li>
              <li>Mapbox, for course maps.</li>
              {nativeApp ? (
                <li>Your Solis Noir account, for Tour Pro membership status.</li>
              ) : (
                <li>Stripe, for membership checkout on the website.</li>
              )}
              <li>Sentry, for crash diagnostics.</li>
            </ul>
            <p>Solis Noir LLC never sells your data and does not use it for cross-app ad tracking.</p>
          </section>

          <section className="space-y-2">
            <h2 className="font-semibold" style={sectionTitle}>Encryption</h2>
            <p>
              Data is encrypted in transit with TLS/HTTPS. Data stored for your account is encrypted at rest.
              Wardrobe photos kept in the on-device vault are encrypted with AES-256 (AES-GCM) on that device.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-semibold" style={sectionTitle}>Data retention</h2>
            <p>
              Account name, email, saved yardage and shot records, wardrobe photos, scorecards, stats, handicap
              history, and foursome activity stay while the account exists. Deleting the account in the app removes
              that data immediately, including your profile, rounds, scorecards, handicap history, wardrobe items
              and photos, and account login. A web deletion request sent from solisnoir.com/delete-account is
              completed within 7 business days. On-device vault and cache data stay on the device until you wipe
              them or delete the account on that device. Crash diagnostics are kept only long enough to diagnose
              crashes. They are deleted or disassociated immediately when you delete the account in the app, or
              within 7 business days of a web deletion request. {nativeApp
                ? 'Tour Pro status is linked to your Solis Noir account. Deleting the account does not cancel that membership.'
                : 'An active Solis Noir or Stripe web subscription must be canceled separately at solisnoir.com. Deleting the account does not cancel that subscription.'}
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-semibold" style={sectionTitle}>CCPA and GDPR rights</h2>
            <p>
              Depending on where you live, you can ask Solis Noir LLC to access, correct, export, or delete your
              personal information, to restrict or object to certain processing, and to opt out of sale or sharing.
              The Turn does not sell personal information and does not share it for cross-context advertising.
              Solis Noir LLC will not discriminate against you for exercising these rights.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-semibold" style={sectionTitle}>Caddie recommendations</h2>
            <p>
              Caddie club and shot recommendations are algorithmic estimates. Verify distances and course safety
              before you play a shot.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-semibold" style={sectionTitle}>Contact Solis Noir LLC</h2>
            <p>
              Solis Noir LLC operates The Turn. This app does not publish a contact email, and the previous privacy
              page did not list one, so this policy does not add an address. Send a privacy or deletion request from
              solisnoir.com/delete-account, or delete the account in the app under Account Settings. In-app
              deletion is immediate. Web requests are completed within 7 business days.
            </p>
            <a
              href={DELETE_ACCOUNT_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => handleExternalLinkClick(event, DELETE_ACCOUNT_URL)}
              className="inline-flex min-h-[44px] items-center font-semibold underline"
              style={sectionTitle}
            >
              Delete Account
            </a>
          </section>
        </div>
      </div>
    </div>
  );
}
