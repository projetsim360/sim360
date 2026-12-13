import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { formatUsd, formatXof, type BillingPeriod } from '@/features/landing/content/pricing';
import { useT, useTv } from '@/i18n/app/use-t';
import { useAppLocale } from '@/providers/locale-provider';
import { fedapayAction } from './billing-state';
import type { BillingStatus, PaidPlan } from './billing-types';

const PILL = 'px-3 py-1.5 text-[12px] font-semibold rounded-md transition-colors';

/**
 * Prepaid plans paid by mobile money (FedaPay, XOF). Shown only when the API reports the
 * caller as eligible. Each payment buys one period; the server grants the plan once FedaPay
 * confirms the payment.
 */
export function BillingFedapay({ data }: { data: BillingStatus }) {
  const t = useT();
  const tv = useTv();
  const { locale } = useAppLocale();
  const [period, setPeriod] = useState<BillingPeriod>('monthly');
  const periods = Array.from(new Set(data.fedapay.offers.map((o) => o.period)));
  const offers = data.fedapay.offers.filter((o) => o.period === period);
  const current = { plan: data.plan, status: data.subscriptionStatus, provider: data.provider };

  const checkout = useMutation({
    mutationFn: (plan: PaidPlan) => api.post<{ url: string }>('/billing/fedapay/checkout', { plan, period }),
    onSuccess: (r) => {
      window.location.href = r.url;
    },
    onError: (e: { status?: number }) =>
      toast.error(t(e.status === 403 ? 'billing.fedapay.errorRegion' : e.status === 409 ? 'billing.fedapay.errorConflict' : 'billing.error')),
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h3 className="m-0 text-[14px] font-semibold text-foreground">{t('billing.fedapay.title')}</h3>
        <p className="m-0 text-[13px] text-muted-foreground">{t('billing.fedapay.desc')}</p>
      </div>

      {periods.length > 1 && (
        <div className="inline-flex w-fit gap-1 rounded-lg bg-muted p-1" role="group" aria-label={t('billing.period')}>
          {periods.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={period === p}
              onClick={() => setPeriod(p)}
              className={cn(PILL, period === p ? 'bg-card text-foreground shadow-[0_1px_3px_rgba(0,0,0,0.06)]' : 'text-muted-foreground hover:text-foreground')}
            >
              {t(p === 'monthly' ? 'billing.monthly' : 'billing.annual')}
            </button>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {offers.map((offer) => {
          const action = fedapayAction(current, offer.plan);
          const busy = checkout.isPending && checkout.variables === offer.plan;
          return (
            <div key={offer.plan} className="flex flex-col gap-3 rounded-xl border border-border p-4">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-semibold text-foreground">{tv('billing.plan', offer.plan)}</span>
                <span className="whitespace-nowrap text-sm text-foreground">
                  <strong className="text-lg">{formatUsd(offer.usdCents, locale)}</strong> {t(period === 'annual' ? 'billing.perYear' : 'billing.perMonth')}
                </span>
              </div>
              <span className="text-[12px] text-muted-foreground">{t('billing.fedapay.payXof', { amount: formatXof(offer.xof, locale) })}</span>
              {action === 'renew' && <span className="text-[12px] text-muted-foreground">{t('billing.fedapay.renewNote')}</span>}
              {action === 'upgrade' && (
                <Alert variant="warning" appearance="light" size="sm">
                  <AlertDescription>{t('billing.fedapay.upgradeWarning')}</AlertDescription>
                </Alert>
              )}
              <Button
                size="sm"
                variant={offer.plan === 'PRO' ? 'primary' : 'outline'}
                disabled={action === 'blocked' || checkout.isPending}
                onClick={() => checkout.mutate(offer.plan)}
                className="mt-auto"
              >
                {busy
                  ? t('billing.redirecting')
                  : action === 'upgrade'
                    ? t('billing.fedapay.action.upgrade', { plan: tv('billing.plan', offer.plan) })
                    : t(`billing.fedapay.action.${action}`)}
              </Button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
