import { Global, Module } from '@nestjs/common';
import { TransactionPinService } from './transaction-pin.service';

// Global : TransactionPinService disponib nan tout modil ki gen operasyon
// sansib (wallet, kat, kat kado, ajan, business, itilizatè) san chanje
// lis import yo chak.
@Global()
@Module({
  providers: [TransactionPinService],
  exports: [TransactionPinService],
})
export class TransactionPinModule {}
