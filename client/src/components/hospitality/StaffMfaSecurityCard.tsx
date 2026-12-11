import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CheckCircle2, ShieldCheck, ShieldOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { LocalQrBox } from '@/components/hospitality/LocalQrBox';
import { apiRequest, queryClient } from '@/lib/queryClient';
import { useToast } from '@/hooks/use-toast';

export function StaffMfaSecurityCard() {
  const { toast } = useToast();
  const [setupData, setSetupData] = useState<{ secret: string; otpAuthUri: string } | null>(null);
  const [verifyCode, setVerifyCode] = useState('');
  const [disablePassword, setDisablePassword] = useState('');
  const [showDisableForm, setShowDisableForm] = useState(false);

  const statusQuery = useQuery<{ enabled: boolean; enabledAt: string | null; emailConfigured: boolean }>({
    queryKey: ['/api/auth/mfa/status'],
  });

  const startSetupMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest('POST', '/api/auth/mfa/setup', {});
      return res.json() as Promise<{ secret: string; otpAuthUri: string }>;
    },
    onSuccess: data => {
      setSetupData(data);
      setVerifyCode('');
    },
    onError: (e: Error) => toast({ title: 'Could not start 2FA setup', description: e.message, variant: 'destructive' }),
  });

  const enableMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest('POST', '/api/auth/mfa/enable', { code: verifyCode.trim() });
      return res.json();
    },
    onSuccess: () => {
      setSetupData(null);
      setVerifyCode('');
      void queryClient.invalidateQueries({ queryKey: ['/api/auth/mfa/status'] });
      toast({ title: 'Two-Factor Authentication Enabled', description: 'Sign-in now requires a 6-digit authenticator code.' });
    },
    onError: (e: Error) => toast({ title: 'Verification failed', description: e.message, variant: 'destructive' }),
  });

  const disableMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest('POST', '/api/auth/mfa/disable', { currentPassword: disablePassword });
      return res.json();
    },
    onSuccess: () => {
      setDisablePassword('');
      setShowDisableForm(false);
      void queryClient.invalidateQueries({ queryKey: ['/api/auth/mfa/status'] });
      toast({ title: 'Two-Factor Authentication Disabled' });
    },
    onError: (e: Error) => toast({ title: 'Could not disable 2FA', description: e.message, variant: 'destructive' }),
  });

  const enabled = Boolean(statusQuery.data?.enabled);

  return (
    <Card className="rounded-2xl" data-testid="card-totp-mfa">
      <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
        <CardTitle className="flex items-center gap-2 text-lg">
          <ShieldCheck className="w-5 h-5 text-primary" aria-hidden="true" />
          <span>Two-Factor Authentication (TOTP 2FA)</span>
        </CardTitle>
        <Badge variant={enabled ? 'default' : 'outline'}>
          {enabled ? 'Active' : 'Not Enabled'}
        </Badge>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Protect owner and super-admin sign-ins with Google Authenticator, 1Password, Apple Passwords, or Authy (RFC 6238 TOTP).
        </p>

        {!enabled && !setupData && (
          <Button
            type="button"
            onClick={() => startSetupMutation.mutate()}
            disabled={startSetupMutation.isPending}
            className="min-h-11 rounded-xl cursor-pointer gap-2 bg-[#6236FF] hover:bg-[#4B1FE0] text-white"
            data-testid="button-setup-mfa"
          >
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            <span>{startSetupMutation.isPending ? 'Generating Secret…' : 'Set Up Authenticator 2FA'}</span>
          </Button>
        )}

        {setupData && (
          <div className="rounded-2xl border bg-muted/30 p-4 space-y-4">
            <div className="flex flex-col sm:flex-row items-center gap-4">
              <div className="p-2.5 rounded-2xl bg-white border shrink-0">
                <LocalQrBox url={setupData.otpAuthUri} size={148} />
              </div>
              <div className="space-y-2 text-xs min-w-0">
                <strong className="text-sm block">Scan QR with your Authenticator app</strong>
                <p className="text-muted-foreground">
                  Or enter this setup key manually:
                </p>
                <code className="block font-mono text-xs bg-background border rounded-lg px-2.5 py-2 break-all select-all">
                  {setupData.secret}
                </code>
              </div>
            </div>
            <form
              onSubmit={e => {
                e.preventDefault();
                enableMutation.mutate();
              }}
              className="flex flex-col sm:flex-row gap-2 items-end"
            >
              <div className="flex-1 w-full">
                <Label htmlFor="mfa-verify-code" className="text-xs">Enter 6-Digit Code to Activate</Label>
                <Input
                  id="mfa-verify-code"
                  inputMode="numeric"
                  maxLength={6}
                  value={verifyCode}
                  onChange={e => setVerifyCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="123456"
                  required
                  className="min-h-11 font-mono tracking-widest mt-1"
                />
              </div>
              <Button
                type="submit"
                disabled={verifyCode.length !== 6 || enableMutation.isPending}
                className="min-h-11 rounded-xl cursor-pointer shrink-0 bg-[#6236FF] hover:bg-[#4B1FE0] text-white"
              >
                <CheckCircle2 className="w-4 h-4 me-1.5" />
                <span>{enableMutation.isPending ? 'Verifying…' : 'Activate 2FA'}</span>
              </Button>
            </form>
          </div>
        )}

        {enabled && !showDisableForm && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs">
            <span className="font-medium text-emerald-800 dark:text-emerald-200">
              Authenticator 2FA is active on this account.
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowDisableForm(true)}
              className="min-h-10 rounded-xl cursor-pointer gap-1.5"
            >
              <ShieldOff className="w-3.5 h-3.5" />
              <span>Disable 2FA</span>
            </Button>
          </div>
        )}

        {enabled && showDisableForm && (
          <form
            onSubmit={e => {
              e.preventDefault();
              disableMutation.mutate();
            }}
            className="rounded-2xl border p-4 space-y-3"
          >
            <div>
              <Label htmlFor="mfa-disable-pw" className="text-xs">Confirm Account Password to Disable 2FA</Label>
              <Input
                id="mfa-disable-pw"
                type="password"
                required
                value={disablePassword}
                onChange={e => setDisablePassword(e.target.value)}
                className="min-h-11 mt-1"
              />
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => setShowDisableForm(false)} className="min-h-10 rounded-xl cursor-pointer">
                Cancel
              </Button>
              <Button type="submit" variant="destructive" disabled={disableMutation.isPending} className="min-h-10 rounded-xl cursor-pointer">
                {disableMutation.isPending ? 'Disabling…' : 'Confirm Disable 2FA'}
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
