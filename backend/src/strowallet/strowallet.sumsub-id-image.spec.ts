// 3 déc 2026 — Décision CEO : la pièce d'identité d'un KYC Sumsub n'est plus
// stockée ; elle est téléchargée EN MÉMOIRE au moment de créer la carte. Ces
// tests vérifient : (a) KYC Sumsub → image récupérée via l'API Sumsub (pas une
// URL), (b) Sumsub indisponible → échec propre AVANT tout débit (aucun débit).

const ORIGINAL_ENV = process.env;
const ORIGINAL_FETCH = global.fetch;

// KYC Sumsub : idImage = référence, + inspectionId/imageId du document approuvé.
function sumsubKyc() {
  return {
    status: 'APPROVED',
    phoneNumber: '50912345678',
    firstName: 'Jan',
    lastName: 'Pyè',
    dateOfBirth: new Date('1990-01-01'),
    idNumber: 'PP-OK-999',
    idType: 'PASSPORT',
    idImage: 'sumsub:appl-1',
    sumsubInspectionId: 'insp-1',
    sumsubImageId: '1001',
    line1: '123 Rue Delmas 33',
    city: 'PAP',
    state: 'Ouest',
    zipCode: '1234',
    country: 'Haiti',
  };
}

function buildPrisma(kyc: any) {
  const wallet = { id: 'wallet-1', balance: 1_000_000 };
  const user = {
    id: 'user-1', email: 'c@e.com', name: 'Jan Pyè', phone: '50912345678',
    referredByAgentId: null, wallet, kyc,
  };
  const prisma: any = {
    virtualCard: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'vc-1', ...data })),
      update: jest.fn(),
    },
    user: { findUnique: jest.fn().mockResolvedValue(user) },
    transaction: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'tx-1', ...data })),
    },
    wallet: { findUnique: jest.fn().mockResolvedValue(wallet), update: jest.fn().mockResolvedValue({}), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    cardCreationPending: { findFirst: jest.fn().mockResolvedValue(null) },
    ledgerEntry: { create: jest.fn().mockResolvedValue({}) },
    rate: { findUnique: jest.fn().mockResolvedValue({ value: 135 }) },
    $transaction: jest.fn((cb: any) => cb(prisma)),
  };
  return { prisma, wallet };
}

function buildService(prisma: any) {
  const { StrowalletService } = require('./strowallet.service');
  // 6e dépendance (activationService) ajoutée sur feat/staging-safety :
  // createAndFundCard appelle activationService.assertActivated() très tôt.
  const service = new StrowalletService(prisma, { get: jest.fn() }, {}, {}, {}, {
    assertActivated: jest.fn().mockResolvedValue(undefined),
  });
  jest.spyOn(service as any, 'nfcPost').mockImplementation(async (endpoint: any) => {
    if (endpoint === 'cardkyc') return { response: { customer_id: 'cust-1', status: 'approved' } };
    return { response: { card_id: 'card-1' } };
  });
  return service;
}

beforeEach(() => {
  jest.resetModules();
  process.env = {
    ...ORIGINAL_ENV,
    RENAISSANCE_PRICING_ENABLED: 'false',
    SUMSUB_BASE_URL: 'https://api.sumsub.example',
    SUMSUB_APP_TOKEN: 'app-token-test',
    SUMSUB_SECRET_KEY: 'test-secret-key',
  };
});
afterEach(() => {
  process.env = ORIGINAL_ENV;
  global.fetch = ORIGINAL_FETCH;
  jest.clearAllMocks();
});

describe('createAndFundCard — pièce KYC Sumsub téléchargée en mémoire', () => {
  it('KYC Sumsub → image récupérée via l\'API Sumsub (pas une URL) et envoyée en base64', async () => {
    const { prisma } = buildPrisma(sumsubKyc());
    const service = buildService(prisma);

    const bytes = Buffer.from('vrais-octets-image');
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    });
    global.fetch = fetchMock as any;

    const result = await service.createAndFundCard('user-1', 10);
    expect(result.card).toBeDefined();

    // Le téléchargement est passé par l'API Sumsub (inspections/insp-1/resources/1001).
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://api.sumsub.example/resources/inspections/insp-1/resources/1001',
    );
    // id_front_image envoyé au fournisseur = base64 des octets Sumsub (en mémoire).
    const cardkycCall = (service as any).nfcPost.mock.calls.find((c: any) => c[0] === 'cardkyc');
    expect(cardkycCall[1].id_front_image).toBe(bytes.toString('base64'));
  });
});

describe('createAndFundCard — Sumsub indisponible → AUCUN débit', () => {
  it('échec téléchargement Sumsub → rejette AVANT tout débit (wallet/transaction non touchés)', async () => {
    const { prisma } = buildPrisma(sumsubKyc());
    const service = buildService(prisma);

    global.fetch = jest.fn().mockRejectedValue(new Error('ECONNREFUSED')) as any;

    await expect(service.createAndFundCard('user-1', 10)).rejects.toThrow();

    // AUCUN débit : ni mise à jour du wallet, ni transaction créée.
    expect(prisma.wallet.update).not.toHaveBeenCalled();
    expect(prisma.wallet.updateMany).not.toHaveBeenCalled();
    expect(prisma.transaction.create).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    // Le fournisseur n'a jamais été appelé non plus.
    expect((service as any).nfcPost).not.toHaveBeenCalled();
  });

  it('référence Sumsub incomplète (imageId manquant) → rejette AVANT tout débit', async () => {
    const kyc = { ...sumsubKyc(), sumsubImageId: null };
    const { prisma } = buildPrisma(kyc);
    const service = buildService(prisma);
    const fetchMock = jest.fn();
    global.fetch = fetchMock as any;

    await expect(service.createAndFundCard('user-1', 10)).rejects.toThrow();

    expect(fetchMock).not.toHaveBeenCalled(); // pas même un appel réseau
    expect(prisma.wallet.update).not.toHaveBeenCalled();
    expect(prisma.wallet.updateMany).not.toHaveBeenCalled();
    expect(prisma.transaction.create).not.toHaveBeenCalled();
  });
});
