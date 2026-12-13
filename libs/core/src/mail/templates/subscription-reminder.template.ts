export type ReminderStage = 'J-7' | 'J-1' | 'J0' | 'J+3';

export interface SubscriptionReminderInput {
  firstName: string;
  locale: 'fr' | 'en';
  stage: ReminderStage;
  planLabel: string;
  /** Already formatted for the locale. */
  endDate: string;
  renewUrl: string;
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const COPY = {
  fr: {
    hello: (n: string) => `Bonjour ${n},`,
    button: 'Renouveler mon abonnement',
    footer: 'Paiement par Mobile Money, en francs CFA.',
    'J-7': { subject: (d: string) => `Votre abonnement Simex pro se termine le ${d}`, body: (p: string, d: string) => `Votre plan ${p} reste actif jusqu’au ${d}. Renouvelez-le dès maintenant : les jours restants sont conservés.` },
    'J-1': { subject: (d: string) => `Dernier jour : votre abonnement se termine le ${d}`, body: (p: string, d: string) => `Votre plan ${p} se termine demain, le ${d}. Renouvelez-le pour continuer sans interruption.` },
    J0: { subject: () => 'Votre abonnement Simex pro a expiré', body: (p: string) => `Votre plan ${p} a expiré. Vous gardez l’accès pendant 3 jours : renouvelez avant la fin de ce délai pour ne rien perdre.` },
    'J+3': { subject: () => 'Vous êtes repassé au plan gratuit', body: (p: string) => `Le délai de grâce de votre plan ${p} est terminé et votre compte est revenu au plan gratuit. Vous pouvez vous réabonner à tout moment.` },
  },
  en: {
    hello: (n: string) => `Hello ${n},`,
    button: 'Renew my subscription',
    footer: 'Paid by Mobile Money, in CFA francs.',
    'J-7': { subject: (d: string) => `Your Simex pro subscription ends on ${d}`, body: (p: string, d: string) => `Your ${p} plan stays active until ${d}. Renew now: the remaining days are kept.` },
    'J-1': { subject: (d: string) => `Last day: your subscription ends on ${d}`, body: (p: string, d: string) => `Your ${p} plan ends tomorrow, ${d}. Renew to keep going without interruption.` },
    J0: { subject: () => 'Your Simex pro subscription has expired', body: (p: string) => `Your ${p} plan has expired. You keep access for 3 more days: renew before then to lose nothing.` },
    'J+3': { subject: () => 'You are back on the free plan', body: (p: string) => `The grace period of your ${p} plan is over and your account is back on the free plan. You can subscribe again at any time.` },
  },
} as const;

/** Renewal reminder of a prepaid (mobile money) subscription, in French or English. */
export function subscriptionReminderTemplate(input: SubscriptionReminderInput): { subject: string; html: string } {
  const c = COPY[input.locale];
  const stage = c[input.stage];
  const plan = escape(input.planLabel);
  const date = escape(input.endDate);
  const subject = stage.subject(input.endDate);
  const html = `
<!DOCTYPE html>
<html lang="${input.locale}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escape(subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f4f6f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:40px auto;background:#fff;border-radius:8px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);">
    <tr><td style="background:#0f1a2e;padding:28px;text-align:center;"><h1 style="color:#fff;margin:0;font-size:22px;">Simex pro</h1></td></tr>
    <tr>
      <td style="padding:36px 32px;">
        <h2 style="margin:0 0 16px;color:#1e293b;font-size:19px;">${c.hello(escape(input.firstName))}</h2>
        <p style="color:#475569;line-height:1.6;margin:0 0 24px;">${stage.body(plan, date)}</p>
        <table width="100%" cellpadding="0" cellspacing="0"><tr><td style="text-align:center;padding:12px 0;">
          <a href="${escape(input.renewUrl)}" style="display:inline-block;background:#ee7a3a;color:#0f1a2e;text-decoration:none;padding:14px 28px;border-radius:6px;font-weight:700;font-size:16px;">${c.button}</a>
        </td></tr></table>
        <p style="color:#94a3b8;font-size:13px;line-height:1.5;margin:24px 0 0;">${c.footer}</p>
      </td>
    </tr>
    <tr><td style="background:#f8fafc;padding:18px 32px;text-align:center;"><p style="color:#94a3b8;font-size:12px;margin:0;">&copy; ${new Date().getFullYear()} Simex pro</p></td></tr>
  </table>
</body>
</html>`.trim();
  return { subject, html };
}
