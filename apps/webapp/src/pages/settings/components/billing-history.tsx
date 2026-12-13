import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatXof } from '@/features/landing/content/pricing';
import { useT, useTv } from '@/i18n/app/use-t';
import { useAppLocale } from '@/providers/locale-provider';
import type { PaymentItem } from './billing-types';

const STATUS_VARIANT = { approved: 'success', pending: 'warning', declined: 'destructive', canceled: 'secondary' } as const;

/** Mobile money payments of the user: a table from `sm`, stacked cards below. */
export function BillingHistory({ payments }: { payments: PaymentItem[] }) {
  const t = useT();
  const tv = useTv();
  const { locale, intlLocale } = useAppLocale();
  const date = (iso: string) => new Date(iso).toLocaleDateString(intlLocale, { day: 'numeric', month: 'short', year: 'numeric' });
  const status = (p: PaymentItem) => (
    <Badge variant={STATUS_VARIANT[p.status] ?? 'secondary'} appearance="light" size="sm">
      {tv('billing.history.status', p.status)}
    </Badge>
  );

  return (
    <div className="flex flex-col gap-3 border-t border-[var(--neutral-100)] pt-4 dark:border-white/[0.06]">
      <h3 className="m-0 text-[14px] font-semibold text-foreground">{t('billing.history.title')}</h3>
      {payments.length === 0 ? (
        <p className="m-0 text-[13px] text-muted-foreground">{t('billing.history.empty')}</p>
      ) : (
        <>
          <ul className="m-0 flex list-none flex-col gap-2 p-0 sm:hidden">
            {payments.map((p) => (
              <li key={p.id} className="flex flex-col gap-1 rounded-lg border border-border p-3 text-[13px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-foreground">{formatXof(p.amount, locale)}</span>
                  {status(p)}
                </div>
                <span className="text-muted-foreground">
                  {date(p.createdAt)} · {tv('billing.plan', p.plan)} · {tv('billing.history.period', p.period)}
                </span>
              </li>
            ))}
          </ul>
          <div className="hidden sm:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('billing.history.date')}</TableHead>
                  <TableHead>{t('billing.history.plan')}</TableHead>
                  <TableHead>{t('billing.history.period')}</TableHead>
                  <TableHead className="text-right">{t('billing.history.amount')}</TableHead>
                  <TableHead>{t('billing.history.status')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {payments.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell>{date(p.createdAt)}</TableCell>
                    <TableCell>{tv('billing.plan', p.plan)}</TableCell>
                    <TableCell>{tv('billing.history.period', p.period)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatXof(p.amount, locale)}</TableCell>
                    <TableCell>{status(p)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </div>
  );
}
