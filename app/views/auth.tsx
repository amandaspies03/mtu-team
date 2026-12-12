'use client';
import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Crosshair } from 'lucide-react';
import { blankProfile, ProfileFields, type ProfileInfo } from './profile-fields';
import { NewPasswordField } from './password-field';
import { IDLE_FLAG } from './session-guards';
import { DEMO } from '../../lib/supabase';
import { isBreached, passwordError, passwordHelp, passwordOk } from '../../lib/password-policy';

type Mode = 'signin' | 'staff' | 'invite' | 'forgot';

/** Invite links look like /?invite=TOKEN (survives GroupMe and texting apps). Old #invite/TOKEN links still work. */
const tokenFrom = (text: string) => (text.match(/invite[/=]([\w-]{12,})/) ?? text.trim().match(/^([\w-]{16,})$/))?.[1] ?? null;
const inviteFromUrl = () => (typeof window === 'undefined' ? null : tokenFrom(window.location.search) ?? tokenFrom(window.location.hash));

const isMilEmail = (e: string) => /@([a-z0-9-]+\.)*mil$/i.test(e.trim());
const MIL_SIGNIN = 'Military email addresses can’t be used to sign in here. Sign in with the personal email you use for the MTU site (Gmail, Hotmail, etc.). Not sure which one? Ask MTU staff.';
const MIL_SIGNUP = 'Please use a personal email (Gmail, Hotmail, etc.) for your account, not your military email. You can still enter your military email in the “Military email” field below.';

function friendly(msg: string, mode: Mode) {
  if (/database error saving new user/i.test(msg)) {
    return mode === 'invite'
      ? 'This invite link is no longer valid. Go back and tap “Create an account” instead.'
      : 'We couldn’t create that account. Try again, or contact MTU staff.';
  }
  // Supabase caps how many sign-up and reset emails go out per hour, and how fast one phone can retry.
  if (/email rate limit|over_email_send_rate_limit/i.test(msg)) {
    return mode === 'forgot'
      ? 'Too many reset emails have gone out in the last hour. Wait an hour and try again, or ask MTU staff to set a temporary password for you.'
      : 'Your account wasn’t created: too many sign-up emails have gone out in the last hour. Wait an hour and try again, or ask MTU staff to create your account for you.';
  }
  if (/request rate limit|too many requests/i.test(msg)) return 'Too many tries in a row. Wait a minute, then tap the button once.';
  if (/email address not authorized/i.test(msg)) return 'The site can’t send email to that address yet. Ask MTU staff to create your account for you.';
  return msg;
}

export default function AuthScreen({ sb, recovery, onRecovered }: { sb: SupabaseClient; recovery: boolean; onRecovered: () => void }) {
  const [token] = useState(inviteFromUrl);
  const [mode, setMode] = useState<Mode>(token ? 'invite' : 'signin');
  const [invite, setInvite] = useState<{ valid: boolean; reason?: string; team?: boolean } | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [info, setInfo] = useState<ProfileInfo>(blankProfile);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(() => {
    try { if (sessionStorage.getItem(IDLE_FLAG)) { sessionStorage.removeItem(IDLE_FLAG); return 'You were signed out after 30 minutes of inactivity.'; } } catch { /* ignore */ }
    return '';
  });
  const signingUp = mode === 'staff' || mode === 'invite';

  useEffect(() => {
    if (!token) return;
    setInvite(null);
    sb.rpc('check_invite', { p_token: token }).then(({ data, error }) => setInvite(error ? { valid: false, reason: error.message } : data));
  }, [sb, token]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(''); setNotice('');
    try {
      const redirect = window.location.origin;
      const personal = [email, info.first_name, info.last_name, info.mil_email, info.personal_email];
      if (recovery || signingUp) {
        if (!passwordOk(password, personal)) throw new Error(passwordHelp);
        if (await isBreached(password)) throw new Error('That password has shown up in a known data breach. Please choose a different one.');
      }
      if (recovery) {
        const { error } = await sb.auth.updateUser({ password });
        if (error) throw new Error(passwordError(error));
        onRecovered();
        return;
      }
      if (mode === 'signin') {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) {
          // Military addresses can't be used to sign in: people sign in with their personal email.
          if (isMilEmail(email) && /invalid login credentials|email not confirmed/i.test(error.message)) throw new Error(MIL_SIGNIN);
          throw error;
        }
      } else if (signingUp) {
        if (isMilEmail(email)) throw new Error(MIL_SIGNUP);
        const meta = { ...info, ...(mode === 'invite' ? { invite: token } : {}) };
        const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: redirect, data: meta } });
        if (error) throw (error as { code?: string }).code === 'weak_password' ? new Error(passwordHelp) : error;
        if (mode === 'staff' || (mode === 'invite' && invite?.team)) {
          // Give staff a heads-up in the MTU Staff GroupMe (best effort).
          fetch('/api/groupme', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'signup', email }) }).catch(() => {});
        }
        if (mode === 'invite') history.replaceState(null, '', window.location.pathname);
        if (!data.session) {
          setNotice('Account created. Check your email for a confirmation link, then sign in.');
          setMode('signin');
        }
      } else {
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: redirect });
        if (error) throw error;
        setNotice('If that email has an account, a reset link is on its way.');
      }
    } catch (err) {
      setError(friendly(err instanceof Error ? err.message : 'Something went wrong', mode));
    } finally {
      setBusy(false);
    }
  }

  const title = recovery ? 'Set a new password' : mode === 'staff' ? 'Create your account' : mode === 'invite' ? 'Join the team' : mode === 'forgot' ? 'Reset password' : 'Team sign in';
  const inviteBad = mode === 'invite' && invite && !invite.valid;

  return (
    <div className="authShell">
      <form className={`authCard${signingUp ? ' wideCard' : ''}`} onSubmit={submit}>
        <div className="brandIcon"><Crosshair size={26} /></div>
        <div className="eyebrow">184TH MARKSMANSHIP TRAINING UNIT</div>
        <h1>{title}</h1>
        {DEMO && <p className="formNote"><b>Demo site.</b> Sign in with the guest login you were given. All data here is made up and the site is view-only.</p>}
        {mode === 'staff' && <p className="formNote">Fill in your info below. MTU staff will approve your account and link it to the team roster. (Staff on the MTU staff list get in right away.)</p>}
        {mode === 'invite' && !invite && <p className="formNote">Checking your invite…</p>}
        {inviteBad && <p className="alert">{invite!.reason}</p>}
        {mode === 'invite' && invite?.valid && <p className="formNote">{invite.team ? 'Fill in your info below. MTU staff will approve your account, then you’re on the team roster.' : 'Fill in your info below. It goes straight onto the team roster.'}</p>}

        {!inviteBad && (
          <>
            {signingUp && <ProfileFields value={info} onChange={setInfo} />}
            {!recovery && (
              <label>{signingUp ? 'Sign-in email' : 'Email'}
                {signingUp && <span className="signinNote">Use your <b>personal email</b>, not your military email. This is the email you’ll sign in with.</span>}
                <input type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} required />
              </label>
            )}
            {(recovery || signingUp) && (
              <NewPasswordField label={recovery ? 'New password' : 'Password'} value={password} onChange={setPassword} personal={[email, info.first_name, info.last_name, info.mil_email, info.personal_email]} />
            )}
            {mode === 'signin' && !recovery && (
              <label>Password<input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required /></label>
            )}
            {error && <p className="alert">{error}</p>}
            {notice && <p className="success">{notice}</p>}
            <button className="primary wide" disabled={busy || (mode === 'invite' && !invite?.valid)}>
              {busy ? 'Working…' : recovery ? 'Save password' : signingUp ? 'Create account' : mode === 'forgot' ? 'Send reset link' : 'Sign in'}
            </button>
          </>
        )}
        {!recovery && !DEMO && (
          <div className="authLinks">
            {mode !== 'signin' && <button type="button" onClick={() => { setMode('signin'); setError(''); }}>Back to sign in</button>}
            {mode === 'signin' && <button type="button" onClick={() => { setMode('forgot'); setError(''); }}>Forgot password</button>}
            {mode === 'signin' && <button type="button" onClick={() => { setMode('staff'); setError(''); }}>Create an account</button>}
          </div>
        )}
        {mode === 'signin' && !DEMO && <p className="formNote">New to the team? Tap <b>Create an account</b>. Staff will approve it.</p>}
      </form>
    </div>
  );
}
