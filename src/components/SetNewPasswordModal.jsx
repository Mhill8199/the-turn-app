import { useState } from 'react';
import { Lock } from 'lucide-react';

export default function SetNewPasswordModal({ onSubmit }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (password.length < 6) {
      setStatusMsg('Password must be at least 6 characters.');
      return;
    }
    if (password !== confirm) {
      setStatusMsg('Those passwords do not match.');
      return;
    }
    setSubmitting(true);
    setStatusMsg('');
    const { error } = await onSubmit(password);
    setSubmitting(false);
    if (error) setStatusMsg(error.message || 'Could not update your password.');
  };

  return (
    <div className="fixed inset-0 z-[90] bg-black/65 flex items-end sm:items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-3xl p-5 border space-y-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <h3 className="font-bold text-base">Set New Password</h3>
        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
          Choose a new password for your Turn account. You will stay signed in after it is saved.
        </p>
        <div className="relative">
          <Lock size={15} className="absolute left-3 top-3 opacity-60" />
          <input
            type="password"
            required
            minLength={6}
            autoComplete="new-password"
            placeholder="New password (min 6 chars)"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="w-full rounded-xl pl-9 pr-3 py-2.5 text-sm border"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          />
        </div>
        <div className="relative">
          <Lock size={15} className="absolute left-3 top-3 opacity-60" />
          <input
            type="password"
            required
            minLength={6}
            autoComplete="new-password"
            placeholder="Confirm new password"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            className="w-full rounded-xl pl-9 pr-3 py-2.5 text-sm border"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          />
        </div>
        {statusMsg && <p className="text-xs text-amber-500">{statusMsg}</p>}
        <button
          type="submit"
          disabled={submitting}
          className="w-full py-3 rounded-xl font-semibold text-sm text-white"
          style={{ backgroundColor: 'var(--accent-emerald)' }}
        >
          {submitting ? 'Please wait...' : 'Set New Password'}
        </button>
      </form>
    </div>
  );
}
