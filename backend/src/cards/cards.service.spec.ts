import { BadRequestException } from '@nestjs/common';
import { CardsService } from './cards.service';

// Facade multi-provider. On injecte des doublures : la logique testée ne
// touche ni la base ni le réseau.
function build(overrides: { strowallet?: any; bsicardsEuro?: any; prisma?: any } = {}) {
  const strowallet =
    overrides.strowallet ?? { createAndFundCard: jest.fn(), fundVirtualCard: jest.fn(), getMyCardLocalData: jest.fn() };
  const bsicardsEuro = overrides.bsicardsEuro ?? { createCard: jest.fn(), fundCard: jest.fn(), getSecretDetails: jest.fn() };
  const prisma = overrides.prisma ?? {};
  const service = new CardsService(prisma as any, strowallet as any, bsicardsEuro as any);
  return { service, strowallet, bsicardsEuro, prisma };
}

describe('CardsService.createCard — garde Mastercard EUR (fournisseur en panne, 30/11/2026)', () => {
  it('bloque la création EUR avec un message clair et NE CONTACTE PAS le fournisseur EUR', async () => {
    const { service, bsicardsEuro } = build();
    await expect(service.createCard('user-1', 'BSICARDS_MASTERCARD_EUR')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.createCard('user-1', 'BSICARDS_MASTERCARD_EUR')).rejects.toThrow(
      'Kat Mastercard an euro a pa disponib pou kounye a. Ou ka kreye yon kat Visa an dola ($) pito.',
    );
    expect(bsicardsEuro.createCard).not.toHaveBeenCalled();
  });

  it('laisse passer la création Visa USD (STROWALLET_NFC) vers le service StroWallet', async () => {
    const strowallet = { createAndFundCard: jest.fn().mockResolvedValue({ ok: true }) };
    const { service } = build({ strowallet });
    await service.createCard('user-1', 'STROWALLET_NFC', 5);
    expect(strowallet.createAndFundCard).toHaveBeenCalledWith('user-1', 5);
  });

  it('provider inconnu → "Provider kat envalid"', async () => {
    const { service } = build();
    await expect(service.createCard('user-1', 'FOO')).rejects.toThrow('Provider kat envalid');
  });
});

describe('CardsService — les chemins d’usage des cartes EUR existantes restent intacts', () => {
  it('fundCard sur une carte EUR existante délègue toujours au service EUR (non bloqué par le garde)', async () => {
    const bsicardsEuro = { fundCard: jest.fn().mockResolvedValue({ ok: true }) };
    const prisma = {
      virtualCard: {
        findFirst: jest.fn().mockResolvedValue({ cardId: 'c1', provider: 'BSICARDS_MASTERCARD_EUR', status: 'ACTIVE' }),
      },
    };
    const { service } = build({ bsicardsEuro, prisma });
    await service.fundCard('user-1', 1000, 'c1');
    expect(bsicardsEuro.fundCard).toHaveBeenCalledWith('user-1', 1000);
  });

  it('getSecretDetails sur une carte EUR existante délègue toujours au service EUR', async () => {
    const bsicardsEuro = { getSecretDetails: jest.fn().mockResolvedValue({ pan: '****' }) };
    const prisma = {
      virtualCard: {
        findFirst: jest.fn().mockResolvedValue({ cardId: 'c1', provider: 'BSICARDS_MASTERCARD_EUR', status: 'ACTIVE' }),
      },
    };
    const { service } = build({ bsicardsEuro, prisma });
    await service.getSecretDetails('user-1', 'c1');
    expect(bsicardsEuro.getSecretDetails).toHaveBeenCalledWith('user-1');
  });
});
