import { useState } from 'react';
import { Link } from 'wouter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { ArrowRight, Delete, Eye, EyeOff, KeyRound, Loader2, Lock, Mail, Store } from 'lucide-react';
import { queryClient } from '@/lib/queryClient';
import { notifySessionChanged } from '@/lib/sessionSync';
import { StaffBrand } from '@/components/staff-brand';
import { StaffThemeToggle } from '@/components/staff-theme';
import { StaffLanguageToggle, useStaffLanguage } from '@/lib/staffI18n';
import { defaultStaffHomePath } from '@/lib/roleHome';
import { usePlatformConfig } from '@/lib/usePlatformConfig';

const LAST_VENUE_STORAGE_KEY = 'dingzi-last-station-venue';

export default function Login() {
  const { t } = useStaffLanguage();
  const platformCfg = usePlatformConfig();
  const [mode, setMode] = useState<'email' | 'pin'>('email');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);
  const [visible, setVisible] = useState(false);

  const initialResetToken =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('resetToken') || '' : '';
  const [resetToken, setResetToken] = useState(initialResetToken);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotMessage, setForgotMessage] = useState('');
  const [newResetPassword, setNewResetPassword] = useState('');
  const [repeatResetPassword, setRepeatResetPassword] = useState('');

  const [venueCode, setVenueCode] = useState(() => {
    try {
      return localStorage.getItem(LAST_VENUE_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [pin, setPin] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const { toast } = useToast();

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    try {
      const response = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          password,
          ...(totpCode.trim() ? { totpCode: totpCode.trim() } : {}),
        }),
        credentials: 'include',
      });
      const data = await response.json();
      if (!response.ok) {
        if (data?.mfaRequired) {
          setMfaRequired(true);
        }
        throw new Error(data.message || 'Login failed');
      }
      const profileRes = await fetch('/api/auth/user', { credentials: 'include' });
      const profile = profileRes.ok ? await profileRes.json() : data.user;
      setPassword('');
      setTotpCode('');
      setMfaRequired(false);
      queryClient.clear();
      notifySessionChanged();
      window.location.href = defaultStaffHomePath(profile);
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Could not sign in',
        description: error instanceof Error ? error.message : 'Please try again.',
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handlePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pin.length !== 6 || !venueCode.trim()) return;
    setIsLoading(true);
    try {
      const response = await fetch('/api/login/pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ venueCode: venueCode.trim(), pin }),
        credentials: 'include',
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Invalid venue code or station PIN');
      try {
        localStorage.setItem(LAST_VENUE_STORAGE_KEY, venueCode.trim());
      } catch {
        /* Storage optional */
      }
      const profileRes = await fetch('/api/auth/user', { credentials: 'include' });
      const profile = profileRes.ok ? await profileRes.json() : data.user;
      setPin('');
      queryClient.clear();
      notifySessionChanged();
      window.location.href = defaultStaffHomePath(profile);
    } catch (error) {
      setPin('');
      toast({
        variant: 'destructive',
        title: 'Station PIN rejected',
        description: error instanceof Error ? error.message : 'Check your venue slug and 6-digit PIN.',
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!forgotEmail.trim()) return;
    setIsLoading(true);
    setForgotMessage('');
    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: forgotEmail.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Could not send reset link');
      setForgotMessage(data.message || 'Check your inbox for a password reset link.');
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Reset request failed',
        description: error instanceof Error ? error.message : 'Please try again.',
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleCompleteReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newResetPassword !== repeatResetPassword) {
      toast({ variant: 'destructive', title: 'Passwords do not match' });
      return;
    }
    setIsLoading(true);
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: resetToken, newPassword: newResetPassword }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Reset failed');
      toast({ title: 'Password updated', description: 'Sign in with your new password.' });
      setResetToken('');
      setNewResetPassword('');
      setRepeatResetPassword('');
      if (typeof window !== 'undefined') {
        window.history.replaceState({}, '', '/login');
      }
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Could not reset password',
        description: error instanceof Error ? error.message : 'Request a fresh reset link.',
      });
    } finally {
      setIsLoading(false);
    }
  };

  const appendPinDigit = (digit: string) => {
    setPin(prev => (prev.length < 6 ? prev + digit : prev));
  };

  return (
    <div className="staff-login">
      <header className="staff-login-top">
        <span className="inline-flex items-center gap-1.5">
          <strong className="font-display font-bold lowercase text-foreground text-sm tracking-tight">dingzi</strong>
          <span className="text-muted-foreground">· {t('Hospitality Operations')}</span>
        </span>
        <div className="flex items-center gap-2">
          <StaffLanguageToggle />
          <StaffThemeToggle />
        </div>
      </header>
      <main className="staff-login-stage">
        <section className="staff-login-card" aria-labelledby="staff-login-title">
          <StaffBrand />
          <h1 id="staff-login-title">{platformCfg.loginHeadline}</h1>
          <p className="staff-login-description">{platformCfg.loginSubtitle}</p>

          {/* Sign-In Method Switcher */}
          <div
            role="tablist"
            aria-label="Sign-in mode"
            className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-muted border border-border mb-5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'email'}
              data-testid="tab-login-email"
              onClick={() => setMode('email')}
              className={`min-h-10 px-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-all cursor-pointer ${
                mode === 'email'
                  ? 'bg-[#6236FF] text-white shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Mail className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{t('Work Email')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'pin'}
              data-testid="tab-login-pin"
              onClick={() => setMode('pin')}
              className={`min-h-10 px-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-all cursor-pointer ${
                mode === 'pin'
                  ? 'bg-[#6236FF] text-white shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{t('Station PIN')}</span>
            </button>
          </div>

          {resetToken ? (
            <form onSubmit={handleCompleteReset} className="space-y-4">
              <div className="rounded-xl border bg-muted/40 p-3 text-xs text-muted-foreground">
                Choose a new password (10–72 characters). All previous sessions will be signed out automatically.
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="reset-new-pw">New Password</Label>
                <Input
                  id="reset-new-pw"
                  type="password"
                  minLength={10}
                  maxLength={72}
                  required
                  value={newResetPassword}
                  onChange={e => setNewResetPassword(e.target.value)}
                  className="min-h-11"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="reset-repeat-pw">Confirm New Password</Label>
                <Input
                  id="reset-repeat-pw"
                  type="password"
                  minLength={10}
                  maxLength={72}
                  required
                  value={repeatResetPassword}
                  onChange={e => setRepeatResetPassword(e.target.value)}
                  className="min-h-11"
                />
              </div>
              <Button type="submit" className="staff-sign-in" disabled={isLoading}>
                {isLoading ? 'Updating Password…' : 'Set New Password'}
              </Button>
              <button
                type="button"
                onClick={() => setResetToken('')}
                className="w-full text-center text-xs text-muted-foreground hover:text-foreground cursor-pointer py-1"
              >
                Back to sign in
              </button>
            </form>
          ) : forgotOpen ? (
            <form onSubmit={handleForgotSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="forgot-email">Work Email Address</Label>
                <Input
                  id="forgot-email"
                  type="email"
                  required
                  value={forgotEmail}
                  onChange={e => setForgotEmail(e.target.value)}
                  placeholder="manager@yourcafe.qa"
                  className="min-h-11"
                />
              </div>
              {forgotMessage && (
                <p role="status" className="rounded-xl border bg-muted/50 p-3 text-xs leading-relaxed">
                  {forgotMessage}
                </p>
              )}
              <Button type="submit" className="staff-sign-in" disabled={isLoading}>
                {isLoading ? 'Sending Link…' : 'Send Password Reset Link'}
              </Button>
              <button
                type="button"
                onClick={() => {
                  setForgotOpen(false);
                  setForgotMessage('');
                }}
                className="w-full text-center text-xs text-muted-foreground hover:text-foreground cursor-pointer py-1"
              >
                Back to sign in
              </button>
            </form>
          ) : mode === 'email' ? (
            <form onSubmit={handleEmailSubmit} className="space-y-5">
              <div className="space-y-2">
                <Label htmlFor="email">{t('Email address')}</Label>
                <div className="relative">
                  <Mail className="absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" />
                  <Input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete="username"
                    placeholder="Your work email"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    required
                    disabled={isLoading}
                    className="pl-10"
                    data-testid="input-email"
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="password">{t('Password')}</Label>
                <div className="relative">
                  <Lock className="absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" />
                  <Input
                    id="password"
                    name="password"
                    type={visible ? 'text' : 'password'}
                    autoComplete="current-password"
                    placeholder="Enter your password"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    required
                    disabled={isLoading}
                    className="pl-10 pr-12"
                    data-testid="input-password"
                  />
                  <button
                    type="button"
                    className="staff-password-toggle"
                    disabled={isLoading}
                    onClick={() => setVisible(v => !v)}
                    aria-label={visible ? 'Hide password' : 'Show password'}
                    aria-pressed={visible}
                  >
                    {visible ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>
              {mfaRequired && (
                <div className="space-y-1.5 rounded-xl border border-[#6236FF]/40 bg-[#EFEAFF]/40 dark:bg-[#241E42] p-3">
                  <Label htmlFor="totp-code" className="text-xs font-semibold">
                    {t('6-Digit Authenticator Code (2FA)')}
                  </Label>
                  <Input
                    id="totp-code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={totpCode}
                    onChange={e => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="123456"
                    required
                    disabled={isLoading}
                    className="min-h-11 font-mono tracking-widest"
                    data-testid="input-totp-code"
                  />
                </div>
              )}
              <div className="flex justify-end -mt-2">
                <button
                  type="button"
                  onClick={() => {
                    setForgotEmail(email);
                    setForgotOpen(true);
                  }}
                  className="text-xs font-medium text-primary hover:underline cursor-pointer"
                  data-testid="button-forgot-password"
                >
                  {t('Forgot password?')}
                </button>
              </div>
              <Button type="submit" className="staff-sign-in" disabled={isLoading} data-testid="button-login-submit">
                {isLoading ? (
                  <>
                    <Loader2 className="animate-spin" />
                    {t('Signing in…')}
                  </>
                ) : (
                  <>
                    {t('Sign in to dingzi')}
                    <ArrowRight />
                  </>
                )}
              </Button>
            </form>
          ) : (
            <form onSubmit={handlePinSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="venue-code">{t('Venue Slug or Name')}</Label>
                <div className="relative">
                  <Store className="absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" />
                  <Input
                    id="venue-code"
                    value={venueCode}
                    onChange={e => setVenueCode(e.target.value)}
                    placeholder="e.g. urban-cafe"
                    required
                    disabled={isLoading}
                    data-testid="input-pin-venue"
                    className="pl-10 min-h-11 font-mono"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="station-pin">{t('6-Digit Reception / Station PIN')}</Label>
                <Input
                  id="station-pin"
                  type="password"
                  inputMode="numeric"
                  pattern="\d{6}"
                  maxLength={6}
                  value={pin}
                  onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="••••••"
                  required
                  disabled={isLoading}
                  data-testid="input-station-pin"
                  className="min-h-12 text-center font-mono text-xl tracking-[0.5em]"
                />
                <div className="grid grid-cols-3 gap-2 pt-1">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => (
                    <button
                      key={d}
                      type="button"
                      disabled={isLoading}
                      onClick={() => appendPinDigit(d)}
                      className="min-h-11 rounded-xl border border-border bg-background hover:bg-accent hover:text-accent-foreground font-mono font-bold text-base active:scale-[0.98] transition-all cursor-pointer"
                    >
                      {d}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={() => setPin('')}
                    className="min-h-11 rounded-xl border border-border bg-background text-xs font-semibold text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={() => appendPinDigit('0')}
                    className="min-h-11 rounded-xl border border-border bg-background hover:bg-accent hover:text-accent-foreground font-mono font-bold text-base active:scale-[0.98] transition-all cursor-pointer"
                  >
                    0
                  </button>
                  <button
                    type="button"
                    aria-label="Backspace PIN digit"
                    disabled={isLoading}
                    onClick={() => setPin(p => p.slice(0, -1))}
                    className="min-h-11 rounded-xl border border-border bg-background grid place-items-center text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <Delete className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <Button
                type="submit"
                className="staff-sign-in"
                disabled={isLoading || pin.length !== 6 || !venueCode.trim()}
                data-testid="button-pin-submit"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="animate-spin" />
                    Opening station…
                  </>
                ) : (
                  <>
                    Clock In with PIN
                    <ArrowRight />
                  </>
                )}
              </Button>
            </form>
          )}

          <p className="staff-login-help">{platformCfg.loginHelpText}</p>
          <p className="text-center text-xs text-muted-foreground pt-2">
            Launching a café or restaurant?{' '}
            <Link
              href="/apply"
              data-testid="link-partner-apply"
              className="text-[#4B1FE0] dark:text-[#C8FF42] font-semibold hover:underline cursor-pointer"
            >
              Request turnkey onboarding
            </Link>
          </p>
        </section>
      </main>
      <footer className="staff-login-footer">dingzi · Hospitality Operating Platform</footer>
    </div>
  );
}
