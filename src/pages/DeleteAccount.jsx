import React from 'react';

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
            This is the public deletion page for The Turn, operated by Solis Noir LLC. You can delete your data in
            the app, or request deletion from this page. Requests are processed within 30 days.
          </p>

          <section className="space-y-2">
            <h2 className="font-semibold" style={{ color: 'var(--text-primary)' }}>In the app</h2>
            <p>
              Open Account Settings, then choose Delete My Account / Wipe Data. Delete My Account & All Data removes
              the account and signs you out. Wipe Local Vault & Cache clears this device without deleting the cloud
              account by itself.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-semibold" style={{ color: 'var(--text-primary)' }}>On the web</h2>
            <p>
              This page is the external deletion URL. A request made here, or by contacting Solis Noir LLC about
              this page, is processed within 30 days. The app does not publish a separate contact email.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-semibold" style={{ color: 'var(--text-primary)' }}>Data that is wiped</h2>
            <p>Account deletion removes:</p>
            <ul className="list-disc space-y-1 pl-5">
              <li>Account name and email</li>
              <li>Precise GPS location records saved for live yardages and shot tracking</li>
              <li>Wardrobe Closet photos</li>
              <li>Golf scorecards, stats, and foursome activity</li>
              <li>On-device vault, cache, and local app data on the device that completes deletion</li>
              <li>Crash diagnostics tied to the account, deleted or disassociated within 30 days</li>
            </ul>
          </section>

          <a href="/privacy-policy" className="inline-flex min-h-[44px] items-center font-semibold underline" style={{ color: 'var(--text-primary)' }}>
            Privacy Policy
          </a>
        </div>
      </div>
    </div>
  );
}
