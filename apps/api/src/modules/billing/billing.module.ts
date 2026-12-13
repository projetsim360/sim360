import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { EventStoreModule } from '@sim360/core';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { FedapayService } from './fedapay.service';
import { GeoService } from './geo.service';
import { BILLING_QUEUE, RenewalProcessor } from './renewal.processor';
import { RenewalService } from './renewal.service';

/**
 * Personal subscriptions: Stripe (inactive until STRIPE_SECRET_KEY is set) and prepaid
 * mobile money through FedaPay (inactive until FEDAPAY_SECRET_KEY is set).
 */
@Module({
  imports: [EventStoreModule, BullModule.registerQueue({ name: BILLING_QUEUE })],
  controllers: [BillingController],
  providers: [BillingService, FedapayService, GeoService, RenewalService, RenewalProcessor],
  exports: [BillingService, FedapayService],
})
export class BillingModule {}
