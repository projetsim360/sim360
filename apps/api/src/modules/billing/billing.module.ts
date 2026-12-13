import { Module } from '@nestjs/common';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { FedapayService } from './fedapay.service';
import { GeoService } from './geo.service';

/**
 * Personal subscriptions: Stripe (inactive until STRIPE_SECRET_KEY is set) and prepaid
 * mobile money through FedaPay (inactive until FEDAPAY_SECRET_KEY is set).
 */
@Module({
  controllers: [BillingController],
  providers: [BillingService, FedapayService, GeoService],
  exports: [BillingService, FedapayService],
})
export class BillingModule {}
