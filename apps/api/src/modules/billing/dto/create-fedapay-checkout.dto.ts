import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { BILLING_PERIODS, PAID_PLANS, type BillingPeriod, type PaidPlan } from '../billing-config';

export class CreateFedapayCheckoutDto {
  @ApiProperty({ enum: PAID_PLANS, description: 'Personal plan paid by mobile money (XOF).' })
  @IsIn(PAID_PLANS as unknown as string[])
  plan!: PaidPlan;

  @ApiProperty({ enum: BILLING_PERIODS })
  @IsIn(BILLING_PERIODS as unknown as string[])
  period!: BillingPeriod;
}
