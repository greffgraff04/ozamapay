import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { APP_GUARD, APP_PIPE, APP_INTERCEPTOR } from '@nestjs/core';
import { ValidationModePipe } from './common/validation/validation-mode.pipe';
import { ReviewAccountAuditInterceptor } from './common/review-account/review-account-audit.interceptor';
import { SentryModule } from '@sentry/nestjs/setup';
import { AppController } from './app.controller';
import { UsersModule } from './users/users.module';
import { AuthModule } from './auth/auth.module';
import { AccountModule } from './account/account.module';
import { AppStatusModule } from './app-status/app-status.module';
import { PrismaModule } from './prisma/prisma.module';
import { TransactionPinModule } from './auth/pin/transaction-pin.module';
import { AlertCooldownModule } from './common/alert-cooldown/alert-cooldown.module';
import { WalletModule } from './wallet/wallet.module';
import { KycModule } from './kyc/kyc.module';
import { AdminModule } from './admin/admin.module';
import { RatesModule } from './rates/rates.module';
import { PaymentsModule } from './payments/payments.module';
import { StrowalletModule } from './strowallet/strowallet.module';
import { BSICardsModule } from './bsicards/bsicards.module';
import { CardsModule } from './cards/cards.module';
import { AgentsModule } from './agents/agents.module';
import { CommissionsModule } from './commissions/commissions.module';
import { MailModule } from './mail/mail.module';
import { HealthModule } from './health/health.module';
import { SubscriptionModule } from './subscription/subscription.module';
import { MerchantModule } from './merchant/merchant.module';
import { GiftCardsModule } from './giftcards/giftcards.module';
import { ReloadlyAuthModule } from './reloadly/reloadly-auth.module';
import { AirtimeModule } from './airtime/airtime.module';
import { TrackingModule } from './tracking/tracking.module';
import { BusinessModule } from './business/business.module';
import { ApiModule } from './api/api.module';
import { TeamModule } from './team/team.module';
import { TronModule } from './tron/tron.module';
import { PricingModule } from './pricing/pricing.module';

@Module({
  imports: [
    SentryModule.forRoot(),
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot([
      { name: 'short', ttl: 60000, limit: 100 },
      { name: 'long', ttl: 3600000, limit: 1000 },
      { name: 'apiDaily', ttl: 86400000, limit: 1000 },
    ]),
    PrismaModule,
    TransactionPinModule,
    AlertCooldownModule,
    UsersModule,
    AuthModule,
    AccountModule,
    AppStatusModule,
    WalletModule,
    MailModule,
    KycModule,
    AdminModule,
    RatesModule,
    PaymentsModule,
    StrowalletModule,
    BSICardsModule,
    CardsModule,
    AgentsModule,
    CommissionsModule,
    HealthModule,
    SubscriptionModule,
    MerchantModule,
    BusinessModule,
    ApiModule,
    GiftCardsModule,
    ReloadlyAuthModule,
    AirtimeModule,
    TrackingModule,
    TeamModule,
    TronModule,
    PricingModule,
  ],
  controllers: [AppController], // ← AJOUTE SA
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      provide: APP_PIPE,
      useClass: ValidationModePipe,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: ReviewAccountAuditInterceptor,
    },
  ],
})
export class AppModule {}
