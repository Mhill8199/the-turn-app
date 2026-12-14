import { useState } from 'react';
import { X, Mail, Lock, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { handleExternalLinkClick } from '../utils/openExternalUrl';

const TERMS_URL = 'https://solisnoir.com/terms';
const PRIVACY_URL = 'https://solisnoir.com/privacy-policy';
const SUPPORT_URL = 'https://solisnoir.com/support';
const DELETE_ACCOUNT_URL = 'https://solisnoir.com/delete-account';

function LegalLink({ href, children }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(event) => handleExternalLinkClick(event, href)}
      className="inline-flex min-h-[44px] items-center font-semibold underline"
      style={{ color: 'var(--accent-emerald)' }}
    >
      {children}
    </a>
  );
}

export default function AuthModal({ onClose, required = false }) {
  const { signInWithEmail, signUpWithEmail, requestPasswordReset } = useAuth();
  const [mode, setMode] = useState('sign-in');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const isSignUp = mode === 'sign-up';
  const isReset = mode === 'reset';
  const resetSent = mode === 'reset-sent';

  const backToSignIn = () => {
    setMode('sign-in');
    setStatusMsg('');
    setPassword('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setStatusMsg('');

    if (isReset) {
      const { error } = await requestPasswordReset(email);
      setSubmitting(false);
      if (error) setStatusMsg(error.message);
      else setMode('reset-sent');
      return;
    }

    const { error } = isSignUp
      ? await signUpWithEmail(email, password, displayName)
      : await signInWithEmail(email, password);

    setSubmitting(false);
    if (error) {
      setStatusMsg(error.message);
    } else if (isSignUp) {
      setStatusMsg('Account created! Check your inbox if email confirmation is enabled, or sign in now.');
    } else {
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-[80] bg-black/65 flex items-end sm:items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-3xl p-5 border space-y-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-base">
            {resetSent || isReset ? 'Reset Password' : isSignUp ? 'Join The Turn' : 'Sign In to The Turn'}
          </h3>
          {!required && (
            <button type="button" onClick={onClose} className="p-1 opacity-75 hover:opacity-100" aria-label="Close"><X size={18} /></button>
          )}
        </div>

        {resetSent ? (
          <div className="space-y-3">
            <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              Check your email for a link to reset your password. Open that link on this device, then choose a new password.
            </p>
            <button
              type="button"
              onClick={backToSignIn}
              className="w-full text-xs text-center underline opacity-80"
            >
              Back to Sign In
            </button>
          </div>
        ) : null}

        {isSignUp && !resetSent && (
          <div className="relative">
            <User size={15} className="absolute left-3 top-3 opacity-60" />
            <input
              type="text"
              required
              placeholder="Display Name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full rounded-xl pl-9 pr-3 py-2.5 text-sm border"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            />
          </div>
        )}

        {!resetSent && (
          <div className="relative">
            <Mail size={15} className="absolute left-3 top-3 opacity-60" />
            <input
              type="email"
              required
              placeholder="Email address"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-xl pl-9 pr-3 py-2.5 text-sm border"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            />
          </div>
        )}

        {!isReset && !resetSent && (
          <div className="space-y-2">
            <div className="relative">
              <Lock size={15} className="absolute left-3 top-3 opacity-60" />
              <input
                type="password"
                required
                placeholder="Password (min 6 chars)"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl pl-9 pr-3 py-2.5 text-sm border"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
              />
            </div>
            {!isSignUp && (
              <button
                type="button"
                onClick={() => { setMode('reset'); setStatusMsg(''); }}
                className="text-xs underline opacity-80"
              >
                Forgot Password?
              </button>
            )}
          </div>
        )}

        {!resetSent && statusMsg && <p className="text-xs text-amber-500">{statusMsg}</p>}

        {!resetSent && (
          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 rounded-xl font-semibold text-sm text-white"
            style={{ backgroundColor: 'var(--accent-emerald)' }}
          >
            {submitting ? 'Please wait...' : isReset ? 'Send Reset Link' : isSignUp ? 'Create Free Clubhouse Account' : 'Sign In'}
          </button>
        )}

        {!resetSent && (
          <button
            type="button"
            onClick={() => {
              if (isReset) backToSignIn();
              else {
                setMode(isSignUp ? 'sign-in' : 'sign-up');
                setStatusMsg('');
              }
            }}
            className="w-full text-xs text-center underline opacity-80"
          >
            {isReset ? 'Back to Sign In' : isSignUp ? 'Already have an account? Sign In' : 'Need an account? Create Free Profile'}
          </button>
        )}
        <p className="text-center text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
          <LegalLink href={PRIVACY_URL}>Privacy Policy</LegalLink>
          <span className="px-2">·</span>
          <LegalLink href={TERMS_URL}>Terms of Service</LegalLink>
          <span className="px-2">·</span>
          <LegalLink href={SUPPORT_URL}>Support</LegalLink>
          <span className="px-2">·</span>
          <LegalLink href={DELETE_ACCOUNT_URL}>Delete Account</LegalLink>
          <span className="mt-1 block">Solis Noir LLC</span>
        </p>
      </form>
    </div>
  );
}
