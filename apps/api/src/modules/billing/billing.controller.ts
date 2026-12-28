import { Body, Controller, Get, Headers, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { Auditable, CurrentUser, JwtAuthGuard, Public } from '@sim360/core';
import { BillingService } from './billing.service';
import { clientIp } from './client-ip';
import { FedapayService } from './fedapay.service';
import { CreateCheckoutDto, CreateFedapayCheckoutDto } from './dto';

/** Sent by the webapp when the visitor opened the tester preview link (?apercu=<key>). */
const PREVIEW_HEADER = 'x-billing-preview';

@ApiTags('Billing')
@ApiBearerAuth()
@Controller('billing')
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly fedapay: FedapayService,
  ) {}

  /** Public: whether mobile money payment (and so the price grid) is offered to the caller. */
  @Get('region')
  @Public()
  @Throttle({ short: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Mobile money eligibility and offers for the caller region (ipinfo)' })
  region(@Req() req: Request, @Headers(PREVIEW_HEADER) preview?: string) {
    return this.fedapay.region(clientIp(req), preview);
  }

  @Get('status')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Billing state of the current user: subscription, payment history and mobile money offers' })
  async status(@CurrentUser() user: { id: string }, @Req() req: Request, @Headers(PREVIEW_HEADER) preview?: string) {
    const [base, payments, fedapay] = await Promise.all([
      this.billing.status(user.id),
      this.fedapay.history(user.id),
      this.fedapay.regionForUser(user.id, clientIp(req), preview),
    ]);
    return { ...base, payments, fedapay };
  }

  @Post('checkout')
  @UseGuards(JwtAuthGuard)
  @Auditable('BILLING_CHECKOUT_STARTED', 'User')
  @ApiOperation({ summary: 'Create a Stripe Checkout session for a personal plan (CAD)' })
  checkout(@CurrentUser() user: { id: string }, @Body() dto: CreateCheckoutDto) {
    return this.billing.createCheckout(user.id, dto.plan, dto.period);
  }

  @Post('portal')
  @UseGuards(JwtAuthGuard)
  @Auditable('BILLING_PORTAL_OPENED', 'User')
  @ApiOperation({ summary: 'Open the Stripe customer portal (payment method, invoices, plan change, cancel)' })
  portal(@CurrentUser() user: { id: string }) {
    return this.billing.createPortal(user.id);
  }

  /** Stripe calls this endpoint; the signature is checked against the raw body. */
  @Post('webhook')
  @Public()
  @SkipThrottle()
  @HttpCode(200)
  @ApiExcludeEndpoint()
  webhook(@Req() req: RawBodyRequest<Request>, @Headers('stripe-signature') signature?: string) {
    return this.billing.handleWebhook(req.rawBody, signature);
  }

  @Post('fedapay/checkout')
  @UseGuards(JwtAuthGuard)
  @Auditable('BILLING_FEDAPAY_CHECKOUT', 'User')
  @ApiOperation({ summary: 'Start a mobile money payment (FedaPay, XOF) for a prepaid personal plan' })
  fedapayCheckout(
    @CurrentUser() user: { id: string },
    @Body() dto: CreateFedapayCheckoutDto,
    @Req() req: Request,
    @Headers(PREVIEW_HEADER) preview?: string,
  ) {
    return this.fedapay.checkout(user.id, clientIp(req), dto.plan, dto.period, preview);
  }

  /** FedaPay calls this endpoint; the signature is checked against the raw body. */
  @Post('fedapay/webhook')
  @Public()
  @SkipThrottle()
  @HttpCode(200)
  @ApiExcludeEndpoint()
  fedapayWebhook(@Req() req: RawBodyRequest<Request>, @Headers('x-fedapay-signature') signature?: string) {
    return this.fedapay.handleWebhook(req.rawBody, signature);
  }
}
