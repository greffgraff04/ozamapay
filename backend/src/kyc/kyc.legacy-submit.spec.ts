import { GoneException, HttpStatus } from '@nestjs/common';
import { KycService, LEGACY_KYC_CLOSED_MESSAGE } from './kyc.service';
import { KycController } from './kyc.controller';
import { SumsubController } from './sumsub.controller';
import { SumsubService } from './sumsub.service';

// 03/12/2026 — Fermeture de l'ancien formulaire KYC maison (POST /kyc/submit).
describe('Ancien formulaire KYC — LEGACY_KYC_SUBMIT_ENABLED', () => {
  const ORIGINAL = process.env.LEGACY_KYC_SUBMIT_ENABLED;
  afterEach(() => {
    if (ORIGINAL === undefined) delete process.env.LEGACY_KYC_SUBMIT_ENABLED;
    else process.env.LEGACY_KYC_SUBMIT_ENABLED = ORIGINAL;
  });

  function buildService() {
    const prisma = {
      kyc: { findUnique: jest.fn().mockResolvedValue(null), delete: jest.fn() },
      $transaction: jest.fn(),
    };
    const service = new KycService(prisma as any, {} as any);
    return { service, prisma };
  }

  const dto: any = { firstName: 'A', lastName: 'B' };

  it.each([undefined, '', 'false', 'TRUE', '1', 'yes', ' true'])(
    'variable = %p → submitKyc refuse en 410 avec le message créole, sans toucher la base',
    async (value) => {
      if (value === undefined) delete process.env.LEGACY_KYC_SUBMIT_ENABLED;
      else process.env.LEGACY_KYC_SUBMIT_ENABLED = value;
      const { service, prisma } = buildService();

      const err = await service.submitKyc('u1', dto).catch((e) => e);
      expect(err).toBeInstanceOf(GoneException);
      expect(err.getStatus()).toBe(HttpStatus.GONE);
      expect(err.message).toBe(LEGACY_KYC_CLOSED_MESSAGE);
      expect(prisma.kyc.findUnique).not.toHaveBeenCalled();
      expect(prisma.kyc.delete).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('variable = "true" → la garde laisse passer (comportement historique)', async () => {
    process.env.LEGACY_KYC_SUBMIT_ENABLED = 'true';
    const { service, prisma } = buildService();
    prisma.$transaction.mockResolvedValue('ok');
    await expect(service.submitKyc('u1', dto)).resolves.toBe('ok');
    expect(prisma.kyc.findUnique).toHaveBeenCalledWith({ where: { userId: 'u1' } });
  });

  it('route POST /kyc/submit → 410 AVANT tout upload ImageKit', async () => {
    delete process.env.LEGACY_KYC_SUBMIT_ENABLED;
    const kycService = { submitKyc: jest.fn() } as any;
    const imagekit = { uploadFile: jest.fn() } as any;
    const controller = new KycController(kycService, imagekit);

    const err = await controller
      .submit(
        { user: { id: 'u1' } },
        { idCardFile: [{} as any], userPhotoFile: [{} as any] },
        { additionalData: '{}' },
      )
      .catch((e) => e);
    expect(err).toBeInstanceOf(GoneException);
    expect(err.message).toBe(LEGACY_KYC_CLOSED_MESSAGE);
    expect(imagekit.uploadFile).not.toHaveBeenCalled();
    expect(kycService.submitKyc).not.toHaveBeenCalled();
  });

  it('nouvelle vérification (POST /kyc/sumsub/link) non affectée quand l’ancien formulaire est fermé', async () => {
    delete process.env.LEGACY_KYC_SUBMIT_ENABLED;
    const sumsub = {
      enabled: true,
      generateWebSdkLink: jest.fn().mockResolvedValue('https://example.test/websdk'),
    } as unknown as SumsubService;
    const controller = new SumsubController(sumsub);
    await expect(controller.createLink({ user: { id: 'u1' } })).resolves.toEqual({
      url: 'https://example.test/websdk',
    });
    expect(sumsub.generateWebSdkLink).toHaveBeenCalledWith('u1', 'fr');
  });
});
