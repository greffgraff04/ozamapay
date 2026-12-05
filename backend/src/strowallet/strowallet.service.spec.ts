import axios from 'axios';
import { StrowalletService } from './strowallet.service';

jest.mock('axios');

function buildService(): StrowalletService {
  const fakeConfig = { get: () => undefined } as any;
  return new StrowalletService({} as any, fakeConfig, {} as any, {} as any, {} as any);
}

describe('StrowalletService.sanitizeCityForProvider — koupe city a 20 karaktè', () => {
  const service = buildService();

  it('koupe yon city 22 karaktè a 20 karaktè (reprodiksyon rejè live jundecilien77)', () => {
    const city = 'A'.repeat(22);
    const { city: result } = service.sanitizeCityForProvider(city, 'Ruelle A');
    expect(result.length).toBe(20);
    expect(result).toBe('A'.repeat(20));
  });

  it('pa touche yon city ki deja ≤ 20 karaktè', () => {
    const { city } = service.sanitizeCityForProvider('Port-au-Prince', 'Ruelle A');
    expect(city).toBe('Port-au-Prince');
  });

  it('trim espas anvan/apre city a anvan koupe', () => {
    const { city } = service.sanitizeCityForProvider('  Les Gonaïves  ', 'Ruelle B');
    expect(city).toBe('Les Gonaïves');
  });

  it('kenbe lojik egzistan: retire chif nan city, ajoute l nan line1', () => {
    const { city, line1 } = service.sanitizeCityForProvider('Delmas 71', 'Ruelle C');
    expect(city).toBe('Delmas');
    expect(line1).toBe('Ruelle C, Delmas 71');
  });

  it('koupe city a 20 karaktè menm apre retire chif yo', () => {
    const longCity = `${'A'.repeat(25)} 71`; // gen chif + pi long pase 20 apre netwayaj
    const { city } = service.sanitizeCityForProvider(longCity, 'Ruelle D');
    expect(city).toBe('A'.repeat(20));
  });

  it('vigil: premye segman kòm city, rès ajoute nan line1 (egzanp task la)', () => {
    const { city, line1 } = service.sanitizeCityForProvider('Delmas, Port-au-Prince', 'Ruelle E');
    expect(city).toBe('Delmas');
    expect(line1).toBe('Ruelle E, Port-au-Prince');
  });

  it('vigil: pa duplike si rès la deja nan line1', () => {
    const { city, line1 } = service.sanitizeCityForProvider('Delmas, Port-au-Prince', 'Ruelle E, Port-au-Prince');
    expect(city).toBe('Delmas');
    expect(line1).toBe('Ruelle E, Port-au-Prince');
  });

  it('retire senbòl pa otorize (sèlman lèt/aksan/tirè/apostwòf/pwen/espas rete)', () => {
    const { city } = service.sanitizeCityForProvider('Jacmel@@!!', 'Ruelle F');
    expect(city).toBe('Jacmel');
  });

  it('kenbe aksan, tirè, ak apostwòf nan city', () => {
    const { city } = service.sanitizeCityForProvider("L'Île-à-Vache", 'Ruelle G');
    expect(city).toBe("L'Île-à-Vache");
  });

  it('kolapse espas miltip ki rete apre retire senbòl yo', () => {
    const { city } = service.sanitizeCityForProvider('Jean  !!  Rabel', 'Ruelle H');
    expect(city).toBe('Jean Rabel');
  });
});

describe('StrowalletService.sanitizeNameForProvider — retire ponktiyasyon', () => {
  const service = buildService();

  it('retire pwen nan "E.Juste" (reprodiksyon rejè live justeemerson@gmail.com)', () => {
    expect(service.sanitizeNameForProvider('E.Juste')).toBe('EJuste');
  });

  it('retire vigil, apostwòf ak lòt senbòl', () => {
    expect(service.sanitizeNameForProvider("D'Angelo, Jr.")).toBe('DAngelo Jr');
  });

  it('kenbe espas ant 2 mo', () => {
    expect(service.sanitizeNameForProvider('JEAN PIERRE')).toBe('JEAN PIERRE');
  });

  it('kenbe tirè', () => {
    expect(service.sanitizeNameForProvider('ST-FLEUR')).toBe('ST-FLEUR');
  });

  it('kenbe aksan san chanje yo', () => {
    expect(service.sanitizeNameForProvider('Décilien Ëlodie')).toBe('Décilien Ëlodie');
  });

  it('kolapse espas miltip ki rete apre retire senbòl yo, epi trim', () => {
    // "Jean , , Pierre" → vigil yo retire, kite 3 espas ant "Jean" ak "Pierre"
    expect(service.sanitizeNameForProvider('Jean , , Pierre')).toBe('Jean Pierre');
  });

  it('trim espas bò kòmanse/fini apre netwayaj', () => {
    expect(service.sanitizeNameForProvider('  Jean   Pierre  ')).toBe('Jean Pierre');
  });
});

describe('StrowalletService.calculateAgeYears', () => {
  const service = buildService();

  it('kalkile laj kòrèkteman lè fèt deja pase ane sa a', () => {
    const now = new Date();
    const dob = new Date(now.getFullYear() - 20, 0, 1); // 1 janvye, 20 an pase
    expect(service.calculateAgeYears(dob)).toBe(20);
  });

  it('kalkile laj kòrèkteman lè fèt poko rive ane sa a (pa gen 18 an toujou)', () => {
    const tomorrow = new Date(Date.now() + 24 * 3600 * 1000);
    const dob = new Date(tomorrow.getFullYear() - 18, tomorrow.getMonth(), tomorrow.getDate());
    expect(service.calculateAgeYears(dob)).toBe(17);
  });

  it('kliyan 6 an (reprodiksyon live ronaldsaintlouis543@gmail.com) dwe gen laj < 18', () => {
    const now = new Date();
    const dob = new Date(now.getFullYear() - 6, now.getMonth(), now.getDate());
    expect(service.calculateAgeYears(dob)).toBe(6);
  });

  it('kliyan 16 an (reprodiksyon live romaincamberly183@gmail.com) dwe gen laj < 18', () => {
    const now = new Date();
    const dob = new Date(now.getFullYear() - 16, now.getMonth(), now.getDate());
    expect(service.calculateAgeYears(dob)).toBe(16);
  });

  it('retounen NaN pou yon dat nesans envalid', () => {
    expect(Number.isNaN(service.calculateAgeYears('pa-yon-dat'))).toBe(true);
  });
});

describe('StrowalletService.resolveDialCode — rekonèt Repiblik Dominikèn (809/829/849)', () => {
  const service = buildService();

  it('829 (10 chif) → "+1" (reprodiksyon live dieumimaderissaint7@gmail.com)', () => {
    expect(service.resolveDialCode('8294326658')).toBe('+1');
  });

  it('809 (10 chif) → "+1"', () => {
    expect(service.resolveDialCode('8095551234')).toBe('+1');
  });

  it('849 (10 chif) → "+1"', () => {
    expect(service.resolveDialCode('8495551234')).toBe('+1');
  });

  it('non-regresyon: 8 chif Ayiti → rete "+509"', () => {
    expect(service.resolveDialCode('34202054')).toBe('+509');
  });

  it('non-regresyon: Lafrans (kòmanse pa 33) → rete "+33"', () => {
    expect(service.resolveDialCode('33612345678')).toBe('+33');
  });
});

describe('StrowalletService.resolveNfcCountry — "DO" → "DOM"', () => {
  const service = buildService();

  it('"DO" → "DOM"', () => {
    expect(service.resolveNfcCountry('DO')).toBe('DOM');
  });

  it('non-regresyon: "HT" → "HTI"', () => {
    expect(service.resolveNfcCountry('HT')).toBe('HTI');
  });
});

describe('StrowalletService.translateCardkycRejectionMessage — mesaj kliyan an', () => {
  const service = buildService();
  const NEEDS_SUPPORT = 'Nou pa ka kreye kat la ak enfòmasyon sa yo. Tanpri kontakte sipò OZAMAPAY, nou pral ede w korije l.';

  it('tradui "at least 18 years old"', () => {
    const msg = service.translateCardkycRejectionMessage('Customer must be at least 18 years old');
    expect(msg).toBe('Ou dwe gen omwen 18 an pou kreye yon kat.');
  });

  it('tradui "English letters only" → mesaj sipò (kliyan pa ka korije non li nan pwofil)', () => {
    const msg = service.translateCardkycRejectionMessage('last_name must use English letters only');
    expect(msg).toBe(NEEDS_SUPPORT);
  });

  it('tradui "Postal code is required" → mesaj sipò, menm si kliyan an gen yon zip ki pa vid', () => {
    const detail = JSON.stringify({ code: 'BAD_REQUEST', message: 'Validation failed', details: { postal_code: 'Postal code is required' } });
    const msg = service.translateCardkycRejectionMessage(detail);
    expect(msg).toBe(NEEDS_SUPPORT);
    expect(msg).not.toMatch(/ajoute/i);
  });

  it('tradui "already matches this phone under a different email"', () => {
    const msg = service.translateCardkycRejectionMessage(
      'an existing customer already matches this phone under a different email; re-submit with customer_id=xyz',
    );
    expect(msg).toBe('Nimewo telefòn sa a deja asosye ak yon lòt kont. Kontakte sipò OZAMAPAY.');
  });

  it('retounen null pou nenpòt lòt mesaj (pa gen tradiksyon defo ankò)', () => {
    const msg = service.translateCardkycRejectionMessage('cardkyc status="rejected", pa "approved"');
    expect(msg).toBeNull();
  });

  it('retounen null pou yon detail ki pa gen fòma ni string ni objè rekonèt', () => {
    expect(service.translateCardkycRejectionMessage(undefined)).toBeNull();
  });

  it('pa janm mansyone non founisè a nan okenn mesaj tradui', () => {
    const allDetails = [
      'Customer must be at least 18 years old',
      'last_name must use English letters only',
      'Postal code is required',
      'an existing customer already matches this phone under a different email',
    ];
    for (const d of allDetails) {
      const msg = service.translateCardkycRejectionMessage(d);
      expect(msg?.toLowerCase()).not.toMatch(/strowallet|ziiropay/);
    }
  });
});

describe('StrowalletService.extractProviderReasonFromDetail — rezon founisè a pou providerReason', () => {
  const service = buildService();

  it('kenbe sèlman chan lis blanch yo (status/message/...), jete reference/kyc_id/completion_link', () => {
    const detail = JSON.stringify({
      status: 'rejected',
      message: 'DOCUMENT_DECLINED_BEFORE',
      reference: 'REF123',
      kyc_id: 'KYC123',
      completion_link: 'https://provider.example/complete/abc',
      customer_id: 'CUST123',
      email: 'client@example.com',
    });
    const reason = service.extractProviderReasonFromDetail(detail);
    expect(reason).not.toBeNull();
    expect(reason).toContain('DOCUMENT_DECLINED_BEFORE');
    expect(reason).not.toMatch(/REF123|KYC123|CUST123|completion_link|provider\.example|client@example\.com/i);
  });

  it('retounen null si sèlman reference/kyc_id/completion_link prezan (pa gen anyen nan lis blanch)', () => {
    const detail = { reference: 'REF123', kyc_id: 'KYC123', completion_link: 'https://provider.example/complete/abc' };
    expect(service.extractProviderReasonFromDetail(detail)).toBeNull();
  });

  it('aksepte yon objè brit (statusResponse soti nan cardkycstatus, pa sèlman string)', () => {
    const detail = { status: 'rejected', comment: 'PHOTOS_INSATISFAISANTES' };
    const reason = service.extractProviderReasonFromDetail(detail);
    expect(reason).toContain('PHOTOS_INSATISFAISANTES');
  });

  it('aksepte yon mesaj tèks plat (pa JSON) kòm fallback "message"', () => {
    const reason = service.extractProviderReasonFromDetail('cardkyc status="rejected", pa "approved"');
    expect(reason).toContain('cardkyc status');
  });

  it('koupe a 1000 karaktè', () => {
    const detail = { message: 'X'.repeat(2000) };
    const reason = service.extractProviderReasonFromDetail(detail)!;
    expect(reason.length).toBeLessThanOrEqual(1000);
  });

  it('retounen null pou undefined', () => {
    expect(service.extractProviderReasonFromDetail(undefined)).toBeNull();
  });
});

// ─── Tès entegrasyon: createAndFundCard() ───────────────────────────────────
// Wire manyèlman (menm apwòch ak staging-provider-wiring.spec.ts) — pa gen
// NestJS TestingModule, sèlman fo depandans ki bay sa fonksyon an bezwen pou
// rive nan pwen presi n ap teste a.
describe('StrowalletService.createAndFundCard — entegrasyon', () => {
  const ORIGINAL_ENV = { ...process.env };

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    jest.clearAllMocks();
  });

  function buildAdultKyc(overrides: any = {}) {
    const now = new Date();
    return {
      firstName: 'Jean',
      lastName: 'Pierre',
      dateOfBirth: new Date(now.getFullYear() - 25, 0, 1),
      phoneNumber: '50912345678',
      idType: 'PASSPORT',
      idNumber: 'AB123456',
      idImage: 'https://example.com/id.jpg',
      userPhoto: 'https://example.com/photo.jpg',
      line1: 'Ruelle Egzanp 12',
      city: 'Port-au-Prince',
      state: 'Ouest',
      zipCode: '6110',
      country: 'HT',
      status: 'APPROVED',
      ...overrides,
    };
  }

  function buildUser(kycOverrides: any = {}, userOverrides: any = {}) {
    return {
      id: 'user-1',
      email: 'client@example.com',
      name: 'Jean Pierre',
      phone: null,
      wallet: { id: 'wallet-1', balance: 1_000_000 },
      kyc: buildAdultKyc(kycOverrides),
      ...userOverrides,
    };
  }

  function buildFakePrisma(user: any, options: { simulateMissingProviderReasonColumn?: boolean } = {}) {
    const txMock = {
      wallet: { update: jest.fn(async () => ({})), updateMany: jest.fn(async () => ({ count: 1 })) },
      transaction: { create: jest.fn(async () => ({})) },
      virtualCard: { create: jest.fn(async ({ data }: any) => ({ id: 'card-row-1', ...data })) },
    };
    const createCardCreationFailure = jest.fn(async ({ data }: any) => {
      // 11 nov 2026 — simile migrasyon add_card_creation_failure_provider_reason
      // poko aplike: ekriti ak providerReason echwe, egzakteman jan Postgres
      // ta fè si chan an pa egziste nan tab la.
      if (options.simulateMissingProviderReasonColumn && data.providerReason) {
        throw new Error('column "providerReason" of relation "CardCreationFailure" does not exist');
      }
      return data;
    });
    return {
      virtualCard: { findFirst: jest.fn(async () => null) },
      cardCreationPending: { findFirst: jest.fn(async () => null) },
      user: { findUnique: jest.fn(async () => user) },
      rate: { findUnique: jest.fn(async () => ({ value: 130 })) },
      cardCreationFailure: {
        create: createCardCreationFailure,
        count: jest.fn(async () => 1), // < 2 → pa deklanche alèt email
      },
      $transaction: jest.fn(async (cb: any) => cb(txMock)),
      _txMock: txMock,
    };
  }

  function buildService(fakePrisma: any): StrowalletService {
    const fakeConfig = { get: () => undefined } as any;
    return new StrowalletService(fakePrisma as any, fakeConfig, {} as any, {} as any, {} as any);
  }

  beforeEach(() => {
    delete process.env.APP_ENV; // pa staging → chemen axios mocke a itilize
    (axios.get as jest.Mock).mockResolvedValue({ data: Buffer.from('fake-id-image-bytes') });
  });

  it('kenbe egzakteman erè orijinal la (menm objè, ak strowalletDetail li) si cardkyc rejte ak yon mesaj ki pa matche okenn tradiksyon', async () => {
    const user = buildUser();
    const fakePrisma = buildFakePrisma(user);
    const service = buildService(fakePrisma);

    (axios.post as jest.Mock).mockRejectedValueOnce({
      response: {
        data: { success: false, message: 'Yon glitch total diferan, pa nan lis tradiksyon yo', status: 'rejected' },
      },
    });

    let caught: any;
    try {
      await service.createAndFundCard('user-1', 3);
    } catch (err) {
      caught = err;
    }

    // Mesaj la rete jenerik (menm konpòtman ak anvan, strowalletFailure() te
    // deja mete l konsa) — men pwèv REYÈL ke se ERÈ ORIJINAL la (pa yon
    // nouvo BadRequestException konstwi nan catch la) se prezans
    // strowalletDetail a, ki gen rezon brit founisè a.
    expect(caught.message).toBe('Nou rankontre yon pwoblèm teknik. Tanpri eseye ankò pita oswa kontakte sipò OZAMAPAY.');
    expect(caught.strowalletDetail).toContain('Yon glitch total diferan');

    // CardCreationFailure toujou anrejistre mesaj konplè a, san chanjman.
    expect(fakePrisma.cardCreationFailure.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          errorMessage: expect.stringContaining('Yon glitch total diferan'),
        }),
      }),
    );
  });

  it('tradui mesaj lè cardkyc rejte ak yon rezon idantifye (ex: laj)', async () => {
    const user = buildUser();
    const fakePrisma = buildFakePrisma(user);
    const service = buildService(fakePrisma);

    (axios.post as jest.Mock).mockRejectedValueOnce({
      response: { data: { success: false, message: 'Customer must be at least 18 years old', status: 'rejected' } },
    });

    await expect(service.createAndFundCard('user-1', 3)).rejects.toMatchObject({
      message: 'Ou dwe gen omwen 18 an pou kreye yon kat.',
    });
  });

  // 30 nov 2026 — ancien comportement: state null → state vide envoyé (rejet
  // "state field required"). Nouveau: state vide → département déduit de la
  // ville (ici Port-au-Prince → "Ouest"). Kyc en BDD jamais modifié.
  it('Kyc.state null → envoie le département déduit de la ville (Port-au-Prince → "Ouest")', async () => {
    const user = buildUser({ state: null });
    const fakePrisma = buildFakePrisma(user);
    const service = buildService(fakePrisma);

    (axios.post as jest.Mock)
      .mockResolvedValueOnce({ data: { success: true, response: { customer_id: 'cust-1', status: 'approved' } } })
      .mockResolvedValueOnce({ data: { success: true, response: { card_id: 'card-xyz' } } });

    await expect(service.createAndFundCard('user-1', 3)).resolves.toMatchObject({
      message: expect.stringContaining('siksè'),
    });

    const cardkycCallArgs = (axios.post as jest.Mock).mock.calls[0];
    const sentPayload = cardkycCallArgs[2]?.params;
    expect(sentPayload.state).toBe('Ouest');
  });

  it('telefòn Repiblik Dominikèn (10 chif, 829) → dial_code "+1", phone_number san chanjman (reprodiksyon live dieumimaderissaint7@gmail.com)', async () => {
    const user = buildUser({ phoneNumber: '8294326658' });
    const fakePrisma = buildFakePrisma(user);
    const service = buildService(fakePrisma);

    (axios.post as jest.Mock)
      .mockResolvedValueOnce({ data: { success: true, response: { customer_id: 'cust-1', status: 'approved' } } })
      .mockResolvedValueOnce({ data: { success: true, response: { card_id: 'card-xyz' } } });

    await expect(service.createAndFundCard('user-1', 3)).resolves.toMatchObject({
      message: expect.stringContaining('siksè'),
    });

    const cardkycCallArgs = (axios.post as jest.Mock).mock.calls[0];
    const sentPayload = cardkycCallArgs[2]?.params;
    expect(sentPayload.dial_code).toBe('+1');
    expect(sentPayload.phone_number).toBe('8294326658');
  });

  it('blòk lokal: laj 16 an (pa 18) → mesaj "18 an", san apèl founisè', async () => {
    const now = new Date();
    const user = buildUser({ dateOfBirth: new Date(now.getFullYear() - 16, now.getMonth(), now.getDate()) });
    const fakePrisma = buildFakePrisma(user);
    const service = buildService(fakePrisma);

    await expect(service.createAndFundCard('user-1', 3)).rejects.toMatchObject({
      message: 'Ou dwe gen omwen 18 an pou kreye yon kat.',
    });
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('blòk lokal: dat nesans envalid (NaN) → mesaj "dat nesans", PA mesaj "18 an"', async () => {
    const user = buildUser({ dateOfBirth: 'pa-yon-dat' });
    const fakePrisma = buildFakePrisma(user);
    const service = buildService(fakePrisma);

    await expect(service.createAndFundCard('user-1', 3)).rejects.toMatchObject({
      message: 'Dat nesans ou a pa parèt kòrèk. Tanpri kontakte sipò OZAMAPAY.',
    });
    expect(axios.post).not.toHaveBeenCalled();
  });

  // 27 nov 2026 — NOUVO KONPÒTMAN : zip vid NE bloque PLUS la création. Il est
  // déduit de la ville au moment de l'appel (BDD non modifiée) et cardkyc PROCÈDE.
  it('zip vid → repli code postal déduit de la ville, l’appel cardkyc PROCÈDE', async () => {
    const user = buildUser({ zipCode: '', city: 'Jacmel' });
    const fakePrisma = buildFakePrisma(user);
    const service = buildService(fakePrisma);

    (axios.post as jest.Mock)
      .mockResolvedValueOnce({ data: { success: true, response: { customer_id: 'cust-1', status: 'approved' } } })
      .mockResolvedValueOnce({ data: { success: true, response: { card_id: 'card-xyz' } } });

    await expect(service.createAndFundCard('user-1', 3)).resolves.toMatchObject({
      message: expect.stringContaining('siksè'),
    });

    const sentPayload = (axios.post as jest.Mock).mock.calls[0][2]?.params;
    expect(sentPayload.postal_code).toBe('HT9110'); // Jacmel, déduit de la ville
  });

  it('zip vid + ville inconnue → défaut HT6110, l’appel cardkyc PROCÈDE', async () => {
    const user = buildUser({ zipCode: '', city: 'Ville-Inexistante' });
    const fakePrisma = buildFakePrisma(user);
    const service = buildService(fakePrisma);

    (axios.post as jest.Mock)
      .mockResolvedValueOnce({ data: { success: true, response: { customer_id: 'cust-1', status: 'approved' } } })
      .mockResolvedValueOnce({ data: { success: true, response: { card_id: 'card-xyz' } } });

    await service.createAndFundCard('user-1', 3);

    const sentPayload = (axios.post as jest.Mock).mock.calls[0][2]?.params;
    expect(sentPayload.postal_code).toBe('HT6110');
  });

  it('zip déjà rempli → envoyé tel quel (aucun repli)', async () => {
    const user = buildUser({ zipCode: 'HT1234', city: 'Jacmel' });
    const fakePrisma = buildFakePrisma(user);
    const service = buildService(fakePrisma);

    (axios.post as jest.Mock)
      .mockResolvedValueOnce({ data: { success: true, response: { customer_id: 'cust-1', status: 'approved' } } })
      .mockResolvedValueOnce({ data: { success: true, response: { card_id: 'card-xyz' } } });

    await service.createAndFundCard('user-1', 3);

    const sentPayload = (axios.post as jest.Mock).mock.calls[0][2]?.params;
    expect(sentPayload.postal_code).toBe('HT1234');
  });

  it('sove providerReason nan CardCreationFailure sou rejè, san janm sove completion_link/kyc_id/reference', async () => {
    const user = buildUser();
    const fakePrisma = buildFakePrisma(user);
    const service = buildService(fakePrisma);

    (axios.post as jest.Mock).mockRejectedValueOnce({
      response: {
        data: {
          success: false,
          status: 'rejected',
          message: 'DOCUMENT_DECLINED_BEFORE',
          reference: 'REF-SECRET-123',
          kyc_id: 'KYC-SECRET-456',
          completion_link: 'https://provider.example/complete/abc',
        },
      },
    });

    await expect(service.createAndFundCard('user-1', 3)).rejects.toBeTruthy();

    const createCall = (fakePrisma.cardCreationFailure.create as jest.Mock).mock.calls[0][0];
    expect(createCall.data.providerReason).toContain('DOCUMENT_DECLINED_BEFORE');
    expect(createCall.data.providerReason).not.toMatch(/REF-SECRET-123|KYC-SECRET-456|completion_link|provider\.example/i);
  });

  it('ekriti providerReason pwoteje: si chan an pa egziste (migrasyon poko aplike), re-eseye san li epi pa kraske', async () => {
    const user = buildUser();
    const fakePrisma = buildFakePrisma(user, { simulateMissingProviderReasonColumn: true });
    const service = buildService(fakePrisma);

    (axios.post as jest.Mock).mockRejectedValueOnce({
      response: { data: { success: false, status: 'rejected', message: 'DOCUMENT_DECLINED_BEFORE' } },
    });

    // Flow a dwe echwe NÒMALMAN (menm erè orijinal), PA kraske akoz chan
    // providerReason ki pa egziste nan BDD a.
    await expect(service.createAndFundCard('user-1', 3)).rejects.toBeTruthy();

    expect(fakePrisma.cardCreationFailure.create).toHaveBeenCalledTimes(2);
    const firstAttempt = (fakePrisma.cardCreationFailure.create as jest.Mock).mock.calls[0][0];
    const secondAttempt = (fakePrisma.cardCreationFailure.create as jest.Mock).mock.calls[1][0];
    expect(firstAttempt.data.providerReason).toBeDefined();
    expect(secondAttempt.data.providerReason).toBeUndefined();
    expect(secondAttempt.data.errorMessage).toBeDefined();
  });
});

describe('StrowalletService.resolveProviderPostalCode — repli code postal depuis la ville', () => {
  const service = buildService();

  it('ville connue → code mappé (repli utilisé, ville matchée)', () => {
    const r = service.resolveProviderPostalCode('', 'Pétion-Ville');
    expect(r).toEqual({ code: 'HT6140', usedFallback: true, matchedCity: true });
  });

  it('insensible à la casse et aux accents', () => {
    expect(service.resolveProviderPostalCode('', 'les cayes').code).toBe('HT8110');
    expect(service.resolveProviderPostalCode('', 'GONAÏVES').code).toBe('HT4110');
    expect(service.resolveProviderPostalCode('', 'Cap-Haïtien').code).toBe('HT1110');
  });

  it('ville avec section communale (chiffres) → match sur le nom (ex: "Delmas 71")', () => {
    expect(service.resolveProviderPostalCode('', 'Delmas 71').code).toBe('HT6120');
  });

  it('ville inconnue → défaut HT6110', () => {
    const r = service.resolveProviderPostalCode('', 'Villeneuve-Inexistante');
    expect(r).toEqual({ code: 'HT6110', usedFallback: true, matchedCity: false });
  });

  it('zipCode déjà présent → inchangé, aucun repli', () => {
    const r = service.resolveProviderPostalCode('HT9999', 'Delmas');
    expect(r).toEqual({ code: 'HT9999', usedFallback: false, matchedCity: false });
  });

  it('zipCode présent mais entouré d’espaces → trim, pas de repli', () => {
    expect(service.resolveProviderPostalCode('  6110  ', 'n’importe')).toEqual({
      code: '6110',
      usedFallback: false,
      matchedCity: false,
    });
  });

  it('ville vide + zipCode vide → défaut HT6110', () => {
    expect(service.resolveProviderPostalCode('', '').code).toBe('HT6110');
    expect(service.resolveProviderPostalCode(null, null).code).toBe('HT6110');
  });

  // 30 nov 2026 — durcissement : un zipCode non vide mais hors format ne doit
  // plus être envoyé tel quel (rejet "Postal code must be 3 to 12 characters").
  it('zipCode trop court ("13") → repli ville (Cap-Haïtien → HT1110)', () => {
    expect(service.resolveProviderPostalCode('13', 'Cap-Haïtien')).toEqual({
      code: 'HT1110',
      usedFallback: true,
      matchedCity: true,
    });
  });

  it('zipCode trop court + ville inconnue → défaut HT6110', () => {
    expect(service.resolveProviderPostalCode('13', 'Villeneuve-Inexistante')).toEqual({
      code: 'HT6110',
      usedFallback: true,
      matchedCity: false,
    });
  });

  it('zipCode trop long (>12) → repli ville', () => {
    expect(service.resolveProviderPostalCode('1234567890123', 'Delmas').code).toBe('HT6120');
  });

  it('zipCode avec symboles interdits → repli ville', () => {
    expect(service.resolveProviderPostalCode('HT#6110', 'Delmas').code).toBe('HT6120');
  });

  it('zipCode valide min (3) et max (12) → gardé tel quel', () => {
    expect(service.resolveProviderPostalCode('123', 'Delmas')).toEqual({
      code: '123',
      usedFallback: false,
      matchedCity: false,
    });
    expect(service.resolveProviderPostalCode('HT 6110-0012', 'Delmas')).toEqual({
      code: 'HT 6110-0012',
      usedFallback: false,
      matchedCity: false,
    });
  });
});

describe('StrowalletService.resolveProviderState — repli département depuis la ville', () => {
  const service = buildService();

  it('state rempli → gardé tel quel (trimmé), aucun repli', () => {
    expect(service.resolveProviderState('Nord', 'Cap-Haïtien')).toEqual({
      value: 'Nord',
      usedFallback: false,
      matchedCity: false,
    });
    expect(service.resolveProviderState('  Sud  ', 'Les Cayes')).toEqual({
      value: 'Sud',
      usedFallback: false,
      matchedCity: false,
    });
  });

  it('state vide + ville connue → département mappé (reproduction bobbs888: Delmas → Ouest)', () => {
    expect(service.resolveProviderState('', 'Delmas')).toEqual({
      value: 'Ouest',
      usedFallback: true,
      matchedCity: true,
    });
  });

  it('insensible à la casse et aux accents', () => {
    expect(service.resolveProviderState('', 'Cap-Haïtien').value).toBe('Nord');
    expect(service.resolveProviderState('', 'GONAÏVES').value).toBe('Artibonite');
    expect(service.resolveProviderState('', 'jacmel').value).toBe('Sud-Est');
    expect(service.resolveProviderState('', 'Jérémie').value).toBe("Grand'Anse");
  });

  it('ville avec section communale (chiffres) → match sur le nom (ex: "Delmas 71")', () => {
    expect(service.resolveProviderState('', 'Delmas 71').value).toBe('Ouest');
  });

  it('state vide + ville inconnue → défaut "Ouest"', () => {
    expect(service.resolveProviderState('', 'Villeneuve-Inexistante')).toEqual({
      value: 'Ouest',
      usedFallback: true,
      matchedCity: false,
    });
  });

  it('state vide + ville vide/null → défaut "Ouest"', () => {
    expect(service.resolveProviderState('', '').value).toBe('Ouest');
    expect(service.resolveProviderState(null, null).value).toBe('Ouest');
  });
});
