import { Module } from '@nestjs/common';
import { UserController } from './users.controller';
import { UsersLookupController } from './users-lookup.controller';
import { UserService } from './users.service';
import { UserLookupThrottlerGuard } from './user-lookup-throttler.guard';
import { PrismaModule } from '../prisma/prisma.module';
import { ImageKitModule } from '../imagekit/imagekit.module';
import { AuthModule } from '../auth/auth.module';
import { MailModule } from '../mail/mail.module';
import { PinResetService } from '../auth/pin/pin-reset.service';

@Module({
  imports: [PrismaModule, ImageKitModule, AuthModule, MailModule],
  controllers: [UserController, UsersLookupController],
  providers: [UserService, UserLookupThrottlerGuard, PinResetService],
  exports: [UserService],
})
export class UsersModule {} // ← ASIRE W SE "UsersModule" KI EKRI LA AK YON "s"
