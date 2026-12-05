import { Controller, Get, Post, Body, Query, UseGuards, Request } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { StrowalletService } from './strowallet.service';
import { CardOtpService } from './card-otp.service';
import { CardsService } from '../cards/cards.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ReviewAccountBlockGuard } from '../common/review-account/review-account-block.guard';
import { CreateCardDto, FundCardDto, CardIdDto } from './dto/card.dto';
import { TransactionPinService } from '../auth/pin/transaction-pin.service';

// 31 out 2026 — my-card/secret-details/recharge/freeze/unfreeze delege bay
// CardsService (miltip-provider: StroWallet + BSICards). create/otp/history
// rete StroWallet-sèlman pou kounye a (pa gen ekivalan BSICards).
@Controller('v1/cards')
@UseGuards(JwtAuthGuard)
export class StrowalletController {
  constructor(
    private readonly strowalletService: StrowalletService,
    private readonly cardOtpService: CardOtpService,
    private readonly cardsService: CardsService,
    private readonly transactionPinService: TransactionPinService,
  ) {}

  @Get('my-card')
  getMyCardLocalData(@Request() req) {
    return this.cardsService.getMyCard(req.user.id);
  }

  // Lis TOUT kat ACTIVE/FROZEN kliyan an (kèlkeswa provider) — pou UI switcher.
  // Poll dashboard la (chak 25s) + retry manyèl rele wout sa a souvan — lekti
  // sèlman, san risk finansye, donk limit pi laj pase default (100/60s) la.
  @Get('my-cards')
  @Throttle({ short: { limit: 300, ttl: 60000 } })
  getMyCards(@Request() req) {
    return this.cardsService.getMyCards(req.user.id);
  }

  // Kòd la restriksyon a sèl pwopriyetè kat la (JwtAuthGuard + rechèch pa
  // req.user.id) — retounen null si pa gen okenn kòd ki poko ekspire.
  @Get('otp')
  getCardOtp(@Request() req) {
    return this.cardOtpService.get(req.user.id);
  }

  // `provider` opsyonèl — defo STROWALLET_NFC pou konpatibilite ak aparèy
  // ki poko voye l (app mobil la).
  @Post('create')
  @UseGuards(ReviewAccountBlockGuard)
  async createCard(@Request() req, @Body() body: CreateCardDto) {
    await this.transactionPinService.checkSensitiveOperation(req.user.id, body.pin, 'CARD_CREATE');
    return this.cardsService.createCard(req.user.id, body.provider ?? 'STROWALLET_NFC', Number(body.amount_usd));
  }

  @Post('recharge')
  @UseGuards(ReviewAccountBlockGuard)
  async fundVirtualCard(@Request() req, @Body() body: FundCardDto) {
    await this.transactionPinService.checkSensitiveOperation(req.user.id, body.pin, 'CARD_RECHARGE');
    return this.cardsService.fundCard(req.user.id, Number(body.amount_usd), body.cardId);
  }

  @Post('secret-details')
  async getCardSecretDetails(@Request() req, @Body() body: CardIdDto) {
    await this.transactionPinService.checkSensitiveOperation(req.user.id, body?.pin, 'CARD_SECRET_DETAILS');
    return this.cardsService.getSecretDetails(req.user.id, body?.cardId);
  }

  @Get('history')
  getCardHistory(@Request() req, @Query('cardId') cardId?: string) {
    return this.strowalletService.getCardHistory(req.user.id, cardId);
  }

  @Post('freeze')
  freezeCard(@Request() req, @Body() body: CardIdDto) {
    return this.cardsService.freezeCard(req.user.id, body?.cardId);
  }

  @Post('unfreeze')
  unfreezeCard(@Request() req, @Body() body: CardIdDto) {
    return this.cardsService.unfreezeCard(req.user.id, body?.cardId);
  }
}
