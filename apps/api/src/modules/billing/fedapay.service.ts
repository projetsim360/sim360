import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AggregateType, EventPublisherService, EventType, PrismaService } from '@sim360/core';
import type { BillingPeriod, PaidPlan } from './billing-config';
import { ACTIVE_STATUSES } from './billing.service';
import { createFedapayClient, FEDAPAY_CLIENT, verifyFedapaySignature, type FedapayClient } from './fedapay.client';
import { fedapayOffers, isEligible, previewGranted, readFedapayConfig, type FedapayConfig } from './fedapay-config';
import { GeoService } from './geo.service';
import { canBuy, nextPeriod } from './prepaid-rules';
import { regionFor, type RegionResponse } from './region';

const PLAN_LABEL: Record<PaidPlan, string> = { STARTER: 'Apprenant', PRO: 'Professionnel' };
const PERIOD_LABEL: Record<BillingPeriod, string> = { monthly: '1 mois', annual: '12 mois' };

type WebhookResult = { received: true; duplicate?: boolean; ignored?: string };

export interface PaymentHistoryItem {
  id: string;
  createdAt: Date;
  plan: string;
  period: string;
  amount: number;
  currency: string;
  status: string;
  periodEnd: Date | null;
}

interface FedapayEvent {
  name?: string;
  type?: string;
  entity?: { id?: number | string };
}

const paidPlan = (plan: string | null | undefined): PaidPlan | null => (plan === 'STARTER' || plan === 'PRO' ? plan : null);

/**
 * Prepaid subscriptions paid by mobile money through FedaPay (XOF), offered only to visitors
 * from eligible countries without VPN. Off until FEDAPAY_SECRET_KEY is set. The plan is granted
 * only when FedaPay confirms the payment (signed webhook, then the transaction is re-read).
 */
@Injectable()
export class FedapayService {
  private readonly logger = new Logger(FedapayService.name);
  readonly config: FedapayConfig | null;
  private readonly client: FedapayClient | null;

  constructor(
    configService: ConfigService,
    private readonly geo: GeoService,
    private readonly prisma: PrismaService,
    @Optional() @Inject(FEDAPAY_CLIENT) injectedClient?: FedapayClient,
    @Optional() private readonly publisher?: EventPublisherService,
  ) {
    this.config = readFedapayConfig(
      (key) => configService.get<string>(key),
      configService.get<string>('app.appUrl') ?? 'http://localhost:5173',
    );
    this.client = injectedClient ?? (this.config ? createFedapayClient(this.config) : null);
  }

  async region(ip: string | null, previewKey?: string | null): Promise<RegionResponse> {
    if (!this.config) return regionFor(null, null);
    return regionFor(this.config, await this.geo.lookup(ip), previewKey);
  }

  /**
   * Region for a signed-in user. An existing mobile money subscriber (active, in grace or
   * expired) keeps the offers wherever they connect from, so travel, a VPN or an ipinfo
   * outage never hides the renew button. Newcomers get the plain geo answer.
   */
  async regionForUser(userId: string, ip: string | null, previewKey?: string | null): Promise<RegionResponse> {
    const region = await this.region(ip, previewKey);
    if (region.eligible || !this.config) return region;
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { billingProvider: true, subscriptionStatus: true } });
    if (!user || !isSubscriber(user)) return region;
    return { ...region, eligible: true, currency: 'XOF', offers: fedapayOffers(this.config) };
  }

  /** Last 12 payments of the user, newest first. */
  async history(userId: string): Promise<PaymentHistoryItem[]> {
    return this.prisma.payment.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 12,
      select: { id: true, createdAt: true, plan: true, period: true, amount: true, currency: true, status: true, periodEnd: true },
    });
  }

  async checkout(userId: string, ip: string | null, plan: PaidPlan, period: BillingPeriod, previewKey?: string | null): Promise<{ url: string }> {
    const { config, client } = this.ready();
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        plan: true,
        subscriptionStatus: true,
        currentPeriodEnd: true,
        billingProvider: true,
      },
    });
    if (!user) throw new NotFoundException('Utilisateur introuvable.');
    // Region rule for first purchases only: an existing subscriber, or a tester holding the
    // preview link, may pay from anywhere.
    const geo = await this.geo.lookup(ip);
    if (!isSubscriber(user) && !isEligible(config, geo) && !previewGranted(config, previewKey)) {
      throw new ForbiddenException('Paiement mobile indisponible dans votre région.');
    }
    if (user.billingProvider === 'stripe' && user.subscriptionStatus && ACTIVE_STATUSES.has(user.subscriptionStatus)) {
      throw new ConflictException('Un abonnement par carte est déjà actif.');
    }
    const current = user.billingProvider === 'fedapay' ? paidPlan(user.plan) : null;
    if (canBuy({ plan: current, status: user.subscriptionStatus, end: user.currentPeriodEnd }, plan, new Date()) === 'downgrade-blocked') {
      throw new ConflictException('Le passage à un plan inférieur sera possible à l’échéance de votre abonnement.');
    }
    const amount = config.xof[plan][period];
    if (!amount) throw new BadRequestException('Offre indisponible.');

    const tx = await client.createTransaction({
      amount,
      description: `Simex pro · ${PLAN_LABEL[plan]} · ${PERIOD_LABEL[period]}`,
      callbackUrl: `${config.appUrl}/settings?checkout=fedapay#billing`,
      email: user.email,
      firstname: user.firstName || 'Client',
      lastname: user.lastName || 'Simex',
    });
    await this.prisma.payment.create({
      data: {
        userId: user.id,
        provider: 'fedapay',
        providerRef: tx.id,
        plan,
        period,
        amount,
        currency: 'XOF',
        status: 'pending',
        country: geo?.country ?? null,
      },
    });
    return client.createToken(tx.id);
  }

  async handleWebhook(rawBody: Buffer | undefined, signature: string | undefined): Promise<WebhookResult> {
    const { config, client } = this.ready();
    if (!config.webhookSecret) throw new ServiceUnavailableException('Webhook FedaPay non configuré.');
    if (!rawBody || !verifyFedapaySignature(rawBody, signature, config.webhookSecret, new Date())) {
      throw new BadRequestException('Signature FedaPay invalide.');
    }
    let event: FedapayEvent;
    try {
      const body = JSON.parse(rawBody.toString('utf8')) as Record<string, unknown>;
      event = (body['v1/event'] ?? body) as FedapayEvent;
    } catch {
      throw new BadRequestException('Corps du webhook illisible.');
    }
    const name = event.name ?? event.type ?? '';
    const ref = event.entity?.id === undefined ? null : String(event.entity.id);
    if (!ref) return { received: true, ignored: name || 'no entity' };

    switch (name) {
      case 'transaction.approved':
        return this.applyApproved(ref, client);
      case 'transaction.declined':
      case 'transaction.canceled': {
        await this.prisma.payment.updateMany({
          where: { providerRef: ref, status: 'pending' },
          data: { status: name === 'transaction.declined' ? 'declined' : 'canceled' },
        });
        return { received: true };
      }
      default:
        return { received: true, ignored: name };
    }
  }

  private async applyApproved(ref: string, client: FedapayClient): Promise<WebhookResult> {
    const payment = await this.prisma.payment.findUnique({ where: { providerRef: ref } });
    if (!payment) return { received: true, ignored: 'unknown transaction' };
    if (payment.status !== 'pending') return { received: true, duplicate: true };

    // Never trust the event body alone: read the transaction back from FedaPay.
    const tx = await client.getTransaction(ref);
    if (tx.status !== 'approved') return { received: true, ignored: `transaction ${tx.status}` };
    if (tx.amount !== payment.amount) {
      this.logger.error(`FedaPay amount mismatch on ${ref}: expected ${payment.amount}, got ${tx.amount}`);
      throw new BadRequestException('Montant FedaPay incohérent.');
    }

    const plan = payment.plan as PaidPlan;
    const period = payment.period as BillingPeriod;
    const applied = await this.prisma.$transaction(async (db) => {
      // Conditional update: only one delivery can move the payment out of pending.
      const claimed = await db.payment.updateMany({ where: { id: payment.id, status: 'pending' }, data: { status: 'approved' } });
      if (claimed.count === 0) return null;
      const user = await db.user.findUnique({
        where: { id: payment.userId },
        select: { plan: true, subscriptionStatus: true, currentPeriodEnd: true, billingProvider: true, tenantId: true },
      });
      const { start, end } = nextPeriod({
        now: new Date(),
        currentPlan: user?.billingProvider === 'fedapay' ? paidPlan(user.plan) : null,
        currentEnd: user?.currentPeriodEnd ?? null,
        status: user?.subscriptionStatus ?? null,
        plan,
        period,
      });
      await db.payment.update({ where: { id: payment.id }, data: { periodStart: start, periodEnd: end } });
      await db.user.update({
        where: { id: payment.userId },
        data: { plan, subscriptionStatus: 'active', currentPeriodEnd: end, billingProvider: 'fedapay' },
      });
      return { end, tenantId: user?.tenantId };
    });
    if (!applied) return { received: true, duplicate: true };
    await this.publisher
      ?.publish(
        EventType.BILLING_PAYMENT_APPROVED,
        AggregateType.USER,
        payment.userId,
        {
          plan,
          planLabel: PLAN_LABEL[plan],
          date: applied.end.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }),
        },
        { actorId: 'system', actorType: 'system', tenantId: applied.tenantId, receiverIds: [payment.userId], channels: ['socket'] },
      )
      .catch((error) => this.logger.warn(`payment notification failed: ${String(error)}`));
    return { received: true };
  }

  private ready(): { config: FedapayConfig; client: FedapayClient } {
    if (!this.config || !this.client) throw new ServiceUnavailableException('Le paiement mobile n’est pas configuré.');
    return { config: this.config, client: this.client };
  }
}

/** Has (or had) a mobile money subscription: renewals are not gated by the visitor region. */
function isSubscriber(user: { billingProvider: string | null; subscriptionStatus: string | null }): boolean {
  return user.billingProvider === 'fedapay' && ['active', 'past_due', 'expired'].includes(user.subscriptionStatus ?? '');
}
