import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { AggregateType, EventPublisherService, EventType, MailService, PrismaService } from '@sim360/core';
import { dueStage, type ReminderStage } from './prepaid-rules';

const PLAN_LABEL: Record<'fr' | 'en', Record<string, string>> = {
  fr: { STARTER: 'Apprenant', PRO: 'Professionnel' },
  en: { STARTER: 'Learner', PRO: 'Professional' },
};

export interface RenewalCycleResult {
  reminded: number;
  graced: number;
  expired: number;
}

/**
 * Daily cycle of prepaid (FedaPay) subscriptions: reminders at J-7 and J-1, grace period from
 * the end date (J0, plan kept), back to the tenant plan at J+3. Each stage is sent at most once
 * per period (unique row in subscription_reminders); stages missed during downtime are not
 * back-filled, only the latest due one is sent.
 */
@Injectable()
export class RenewalService {
  private readonly logger = new Logger(RenewalService.name);
  private readonly appUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly publisher: EventPublisherService,
    config: ConfigService,
  ) {
    this.appUrl = (config.get<string>('app.appUrl') ?? 'http://localhost:5173').replace(/\/+$/, '');
  }

  async runCycle(now: Date): Promise<RenewalCycleResult> {
    const result: RenewalCycleResult = { reminded: 0, graced: 0, expired: 0 };
    const users = await this.prisma.user.findMany({
      where: { billingProvider: 'fedapay', subscriptionStatus: { in: ['active', 'past_due'] }, currentPeriodEnd: { not: null } },
      select: { id: true, email: true, firstName: true, language: true, notifEmail: true, tenantId: true, plan: true, currentPeriodEnd: true },
    });
    for (const user of users) {
      const end = user.currentPeriodEnd!;
      const stage = dueStage(end, now);
      if (!stage) continue;
      try {
        if (!(await this.claim(user.id, end, stage))) continue;
        if (!(await this.apply(user, end, stage))) continue;
        if (stage === 'J0') result.graced++;
        else if (stage === 'J+3') result.expired++;
        else result.reminded++;
      } catch (error) {
        this.logger.error(`Renewal stage ${stage} failed for user ${user.id}`, error as Error);
      }
    }
    if (result.reminded + result.graced + result.expired > 0) this.logger.log(`Renewal cycle: ${JSON.stringify(result)}`);
    return result;
  }

  /** Records the stage; false when it was already sent (unique constraint). */
  private async claim(userId: string, periodEnd: Date, stage: ReminderStage): Promise<boolean> {
    try {
      await this.prisma.subscriptionReminder.create({ data: { userId, periodEnd, stage } });
      return true;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return false;
      throw error;
    }
  }

  private async apply(
    user: { id: string; email: string; firstName: string; language: string | null; notifEmail: boolean; tenantId: string; plan: string | null },
    end: Date,
    stage: ReminderStage,
  ): Promise<boolean> {
    const locale = user.language === 'en' ? 'en' : 'fr';
    const planLabel = PLAN_LABEL[locale][user.plan ?? ''] ?? user.plan ?? '';
    const date = end.toLocaleDateString(locale === 'en' ? 'en-CA' : 'fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

    if (stage === 'J0' || stage === 'J+3') {
      // Conditional on the period read above: a payment confirmed meanwhile moved currentPeriodEnd
      // (and set "active"), and must not be downgraded by this stale cycle.
      const { count } = await this.prisma.user.updateMany({
        where: { id: user.id, currentPeriodEnd: end, subscriptionStatus: { in: ['active', 'past_due'] } },
        data: stage === 'J0' ? { subscriptionStatus: 'past_due' } : { subscriptionStatus: 'expired', plan: null },
      });
      if (count === 0) return false;
    }

    if (user.notifEmail) {
      await this.mail.sendSubscriptionReminder({
        to: user.email,
        firstName: user.firstName,
        locale,
        stage,
        planLabel,
        endDate: date,
        renewUrl: `${this.appUrl}/settings#billing`,
      });
    }
    await this.publisher.publish(
      stage === 'J+3' ? EventType.BILLING_SUBSCRIPTION_EXPIRED : EventType.BILLING_RENEWAL_DUE,
      AggregateType.USER,
      user.id,
      { stage, planLabel: PLAN_LABEL.fr[user.plan ?? ''] ?? '', date: end.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) },
      { actorId: 'system', actorType: 'system', tenantId: user.tenantId, receiverIds: [user.id], channels: ['socket'] },
    );
    return true;
  }
}
