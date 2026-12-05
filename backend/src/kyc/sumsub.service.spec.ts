import {
  SumsubService,
  signSumsubRequest,
  verifySumsubWebhookSignature,
  isSumsubEnabled,
  extractKycFieldsFromApplicant,
  extractImageRefs,
  buildSumsubEventKey,
} from './sumsub.service';

// ImageKit factice par défaut (upload réussit). Les tests d'images le remplacent.
function imagekitOk() {
  return { uploadFile: jest.fn().mockResolvedValue('https://ik.imagekit.io/ozamapay/kyc/x.jpg') };
}

// MailService factice par défaut (envoi réussi).
function mailOk() {
  return { sendKycApproved: jest.fn().mockResolvedValue(undefined) };
}
import { createHmac } from 'crypto';

const ORIGINAL_ENV = { ...process.env };
const ORIGINAL_FETCH = global.fetch;

beforeEach(() => {
  process.env = {
    ...ORIGINAL_ENV,
    SUMSUB_ENABLED: 'true',
    SUMSUB_BASE_URL: 'https://api.sumsub.example',
    SUMSUB_APP_TOKEN: 'app-token-test',
    SUMSUB_SECRET_KEY: 'test-secret-key',
    SUMSUB_LEVEL_NAME: 'id-and-liveness',
    SUMSUB_WEBHOOK_SECRET: 'webhook-secret',
  };
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  global.fetch = ORIGINAL_FETCH;
  jest.clearAllMocks();
});

describe('signSumsubRequest (signature sortante)', () => {
  const ts = 1700000000;
  const method = 'POST';
  const path =
    '/resources/sdkIntegrations/levels/id-and-liveness/websdkLink?ttlInSecs=1800&externalUserId=user-123&lang=fr';
  const body = '{}';

  it('produit la bonne signature (vecteur golden)', () => {
    expect(signSumsubRequest('test-secret-key', ts, method, path, body)).toBe(
      'cbf8d7e0c012c6d406c0ef840db55569a787fca69eb2d70b980c4ceddabbf870',
    );
  });

  it('concatène ts+method+path+body dans cet ordre', () => {
    const expected = createHmac('sha256', 'test-secret-key')
      .update(`${ts}${method}${path}${body}`)
      .digest('hex');
    expect(signSumsubRequest('test-secret-key', ts, method, path, body)).toBe(expected);
  });

  it('change si un seul champ change', () => {
    const base = signSumsubRequest('test-secret-key', ts, method, path, body);
    expect(signSumsubRequest('test-secret-key', ts + 1, method, path, body)).not.toBe(base);
    expect(signSumsubRequest('test-secret-key', ts, 'GET', path, body)).not.toBe(base);
    expect(signSumsubRequest('test-secret-key', ts, method, path + 'x', body)).not.toBe(base);
    expect(signSumsubRequest('other-secret', ts, method, path, body)).not.toBe(base);
  });
});

describe('verifySumsubWebhookSignature (webhook entrant)', () => {
  const raw =
    '{"type":"applicantReviewed","applicantId":"abc","reviewResult":{"reviewAnswer":"GREEN"}}';
  const goodDigest =
    'ea09f2b120a64827751f6e48b8fffbbbd76c031eecb77e6005fae627350125ea';

  it('accepte une bonne signature', () => {
    expect(verifySumsubWebhookSignature('webhook-secret', raw, goodDigest)).toBe(true);
    expect(verifySumsubWebhookSignature('webhook-secret', Buffer.from(raw), goodDigest)).toBe(true);
  });

  it('rejette une mauvaise signature', () => {
    expect(verifySumsubWebhookSignature('webhook-secret', raw, 'deadbeef')).toBe(false);
    expect(
      verifySumsubWebhookSignature('mauvais-secret', raw, goodDigest),
    ).toBe(false);
  });

  it('rejette un corps altéré', () => {
    expect(
      verifySumsubWebhookSignature('webhook-secret', raw + ' ', goodDigest),
    ).toBe(false);
  });

  it('rejette secret ou digest manquant', () => {
    expect(verifySumsubWebhookSignature('', raw, goodDigest)).toBe(false);
    expect(verifySumsubWebhookSignature('webhook-secret', raw, '')).toBe(false);
  });
});

describe('isSumsubEnabled', () => {
  it('false par défaut (variable absente)', () => {
    delete process.env.SUMSUB_ENABLED;
    expect(isSumsubEnabled()).toBe(false);
  });

  it('true uniquement pour la chaîne "true"', () => {
    process.env.SUMSUB_ENABLED = 'true';
    expect(isSumsubEnabled()).toBe(true);
    process.env.SUMSUB_ENABLED = 'TRUE';
    expect(isSumsubEnabled()).toBe(false);
    process.env.SUMSUB_ENABLED = '1';
    expect(isSumsubEnabled()).toBe(false);
  });
});

describe('SumsubService.generateWebSdkLink', () => {
  it('POST signé vers le bon endpoint et retourne data.url', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ url: 'https://in.sumsub.com/websdk/abc123' }),
    });
    global.fetch = fetchMock as any;

    const service = new SumsubService({} as any, {} as any, {} as any);
    const url = await service.generateWebSdkLink('user-123', 'fr');

    expect(url).toBe('https://in.sumsub.com/websdk/abc123');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [calledUrl, opts] = fetchMock.mock.calls[0];
    expect(calledUrl).toBe(
      'https://api.sumsub.example/resources/sdkIntegrations/levels/id-and-liveness/websdkLink?ttlInSecs=1800&externalUserId=user-123&lang=fr',
    );
    expect(opts.method).toBe('POST');
    expect(opts.body).toBe('{}');
    expect(opts.headers['X-App-Token']).toBe('app-token-test');
    expect(typeof opts.headers['X-App-Access-Ts']).toBe('string');
    // La signature envoyée doit correspondre au calcul attendu.
    const ts = Number(opts.headers['X-App-Access-Ts']);
    const path =
      '/resources/sdkIntegrations/levels/id-and-liveness/websdkLink?ttlInSecs=1800&externalUserId=user-123&lang=fr';
    expect(opts.headers['X-App-Access-Sig']).toBe(
      signSumsubRequest('test-secret-key', ts, 'POST', path, '{}'),
    );
  });

  it('jette si app token / secret manquant (aucune requête)', async () => {
    delete process.env.SUMSUB_APP_TOKEN;
    const fetchMock = jest.fn();
    global.fetch = fetchMock as any;

    const service = new SumsubService({} as any, {} as any, {} as any);
    await expect(service.generateWebSdkLink('user-123', 'fr')).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('jette si Sumsub répond non-ok', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 401,
      text: async () => 'unauthorized',
    }) as any;

    const service = new SumsubService({} as any, {} as any, {} as any);
    await expect(service.generateWebSdkLink('user-123', 'fr')).rejects.toThrow();
  });
});

// ── Lien Web SDK → remise en PENDING d'un KYC REJECTED ──────────────────────
// Fake Prisma minimal : updateMany applique le filtre `where` comme Postgres.
function buildLinkPrisma(seedKyc: any | null) {
  const state = { kyc: seedKyc ? { ...seedKyc } : null };
  const prisma = {
    kyc: {
      updateMany: jest.fn(async ({ where, data }: any) => {
        const k = state.kyc;
        if (k && k.userId === where.userId && k.status === where.status) {
          Object.assign(k, data);
          return { count: 1 };
        }
        return { count: 0 };
      }),
      create: jest.fn(),
      update: jest.fn(),
    },
  };
  return { prisma, state };
}

function mockLinkOk() {
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ url: 'https://in.sumsub.com/websdk/abc123' }),
  }) as any;
}

describe('SumsubService.generateWebSdkLink — KYC REJECTED → PENDING', () => {
  const rejectedKyc = {
    id: 'kyc-1',
    userId: 'user-123',
    status: 'REJECTED',
    reviewedAt: new Date('2026-11-20T10:00:00Z'),
    sumsubReviewRejectType: 'RETRY',
    sumsubRejectLabels: ['BAD_PROOF_OF_IDENTITY'],
  };

  it('REJECTED → PENDING, infos de refus conservées', async () => {
    mockLinkOk();
    const { prisma, state } = buildLinkPrisma(rejectedKyc);
    const service = new SumsubService(prisma as any, {} as any, {} as any);

    const url = await service.generateWebSdkLink('user-123', 'fr');

    expect(url).toBe('https://in.sumsub.com/websdk/abc123');
    expect(prisma.kyc.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-123', status: 'REJECTED' },
      data: { status: 'PENDING' },
    });
    expect(state.kyc.status).toBe('PENDING');
    expect(state.kyc.sumsubReviewRejectType).toBe('RETRY');
    expect(state.kyc.sumsubRejectLabels).toEqual(['BAD_PROOF_OF_IDENTITY']);
    expect(state.kyc.reviewedAt).toEqual(rejectedKyc.reviewedAt);
  });

  it('APPROVED → inchangé', async () => {
    mockLinkOk();
    const { prisma, state } = buildLinkPrisma({ ...rejectedKyc, status: 'APPROVED' });
    const service = new SumsubService(prisma as any, {} as any, {} as any);

    await service.generateWebSdkLink('user-123', 'fr');

    expect(state.kyc.status).toBe('APPROVED');
    expect(prisma.kyc.update).not.toHaveBeenCalled();
  });

  it('PENDING → inchangé', async () => {
    mockLinkOk();
    const { prisma, state } = buildLinkPrisma({ ...rejectedKyc, status: 'PENDING' });
    const service = new SumsubService(prisma as any, {} as any, {} as any);

    await service.generateWebSdkLink('user-123', 'fr');

    expect(state.kyc.status).toBe('PENDING');
  });

  it('aucune ligne Kyc → rien créé', async () => {
    mockLinkOk();
    const { prisma, state } = buildLinkPrisma(null);
    const service = new SumsubService(prisma as any, {} as any, {} as any);

    const url = await service.generateWebSdkLink('user-123', 'fr');

    expect(url).toBe('https://in.sumsub.com/websdk/abc123');
    expect(state.kyc).toBeNull();
    expect(prisma.kyc.create).not.toHaveBeenCalled();
  });

  it('échec de la mise à jour → le lien est quand même renvoyé', async () => {
    mockLinkOk();
    const { prisma } = buildLinkPrisma(rejectedKyc);
    prisma.kyc.updateMany.mockRejectedValueOnce(new Error('db down'));
    const service = new SumsubService(prisma as any, {} as any, {} as any);

    await expect(service.generateWebSdkLink('user-123', 'fr')).resolves.toBe(
      'https://in.sumsub.com/websdk/abc123',
    );
  });

  it('échec Sumsub → KYC REJECTED non touché', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 500,
      text: async () => 'boom',
    }) as any;
    const { prisma, state } = buildLinkPrisma(rejectedKyc);
    const service = new SumsubService(prisma as any, {} as any, {} as any);

    await expect(service.generateWebSdkLink('user-123', 'fr')).rejects.toThrow();
    expect(prisma.kyc.updateMany).not.toHaveBeenCalled();
    expect(state.kyc.status).toBe('REJECTED');
  });
});

// ── Webhook applicantReviewed → mise à jour statut KYC ───────────────────────
// Fake Prisma en mémoire, miroir exact des appels de processApplicantReviewed.
function buildFakePrisma(seed: { user?: any; kyc?: any } = {}) {
  const state: any = {
    user: seed.user ? { ...seed.user } : null,
    kyc: seed.kyc ? { ...seed.kyc } : null,
    events: [] as any[], // lignes SumsubWebhookEvent créées
  };
  return {
    state,
    user: {
      findUnique: jest.fn(async ({ where }: any) => {
        if (!state.user || state.user.id !== where.id) return null;
        return { ...state.user, kyc: state.kyc ? { ...state.kyc } : null };
      }),
      update: jest.fn(async ({ data }: any) => {
        state.user = { ...state.user, ...data };
        return state.user;
      }),
    },
    kyc: {
      update: jest.fn(async ({ data }: any) => {
        state.kyc = { ...state.kyc, ...data };
        return state.kyc;
      }),
      create: jest.fn(async ({ data }: any) => {
        state.kyc = { id: 'kyc-new', ...data };
        return state.kyc;
      }),
    },
    // Journal + idempotence d'événement. findFirst applique le filtre
    // { eventKey, status } comme Postgres ; create empile une ligne.
    sumsubWebhookEvent: {
      findFirst: jest.fn(async ({ where }: any) => {
        return (
          state.events.find(
            (e: any) =>
              (where.eventKey === undefined || e.eventKey === where.eventKey) &&
              (where.status === undefined || e.status === where.status),
          ) ?? null
        );
      }),
      create: jest.fn(async ({ data }: any) => {
        const row = { id: `evt-${state.events.length + 1}`, createdAt: new Date(), ...data };
        state.events.push(row);
        return row;
      }),
    },
  };
}

// Applicant Sumsub minimal pour un GET …/one réussi.
function fakeApplicant(overrides: any = {}) {
  return {
    info: {
      firstName: 'Jean',
      lastName: 'Baptiste',
      dob: '1990-05-14',
      country: 'HTI',
      phone: '+50933334444',
      idDocs: [{ idDocType: 'PASSPORT', number: 'HT123456' }],
      addresses: [{ street: '12 Rue Capois', town: 'Port-au-Prince', state: 'Ouest', postCode: 'HT6110' }],
    },
    ...overrides,
  };
}

function reviewedPayload(answer: string, extra: any = {}, top: any = {}) {
  return {
    type: 'applicantReviewed',
    applicantId: 'appl-1',
    inspectionId: 'insp-1',
    levelName: 'id-and-liveness',
    reviewStatus: 'completed',
    externalUserId: 'user-1',
    reviewResult: { reviewAnswer: answer, ...extra },
    ...top,
  };
}

describe('buildSumsubEventKey', () => {
  it('RED et GREEN sur le même applicant → clés DIFFÉRENTES (le GREEN n’est pas un doublon)', () => {
    const red = buildSumsubEventKey(reviewedPayload('RED', { reviewRejectType: 'RETRY' }, { createdAtMs: 1 }));
    const green = buildSumsubEventKey(reviewedPayload('GREEN', {}, { createdAtMs: 2 }));
    expect(red).not.toBe(green);
  });

  it('événement identique → clé identique (doublon détectable)', () => {
    const p = reviewedPayload('GREEN', {}, { createdAtMs: 123 });
    expect(buildSumsubEventKey(p)).toBe(buildSumsubEventKey({ ...p }));
  });

  it('préfère correlationId, puis reviewDate, puis createdAtMs comme discriminant', () => {
    const withCorr = buildSumsubEventKey(reviewedPayload('GREEN', {}, { correlationId: 'corr-1', createdAtMs: 9 }));
    expect(withCorr.endsWith('|corr-1')).toBe(true);
    const withDate = buildSumsubEventKey(reviewedPayload('GREEN', { reviewDate: '2026-12-03 10:00:00' }, { createdAtMs: 9 }));
    expect(withDate.endsWith('|2026-12-03 10:00:00')).toBe(true);
  });
});

describe('SumsubService.processApplicantReviewed', () => {
  it('GREEN → marque Kyc APPROVED + reviewedAt, enregistre applicantId/level sur user', async () => {
    const prisma = buildFakePrisma({
      user: { id: 'user-1' },
      kyc: { id: 'kyc-1', status: 'PENDING' },
    });
    const service = new SumsubService(prisma as any, imagekitOk() as any, mailOk() as any);
    // Alignement document best-effort : si la récupération Sumsub échoue, on
    // approuve quand même (champs inchangés). Ici on simule cet échec.
    jest.spyOn(service, 'getApplicant').mockRejectedValue(new Error('no-net'));
    const out = await service.processApplicantReviewed(reviewedPayload('GREEN'));

    expect(out).toBe('approved');
    expect(prisma.kyc.update).toHaveBeenCalledTimes(1);
    expect(prisma.state.kyc.status).toBe('APPROVED');
    expect(prisma.state.kyc.reviewedAt).toBeInstanceOf(Date);
    expect(prisma.state.user.sumsubApplicantId).toBe('appl-1');
    expect(prisma.state.user.sumsubLevelName).toBe('id-and-liveness');
  });

  it('RED → marque REJECTED et enregistre reviewRejectType + rejectLabels', async () => {
    const prisma = buildFakePrisma({
      user: { id: 'user-1' },
      kyc: { id: 'kyc-1', status: 'PENDING' },
    });
    const service = new SumsubService(prisma as any, imagekitOk() as any, mailOk() as any);
    const out = await service.processApplicantReviewed(
      reviewedPayload('RED', { reviewRejectType: 'FINAL', rejectLabels: ['SELFIE_MISMATCH', 'ID_BLURRY'] }),
    );

    expect(out).toBe('rejected');
    expect(prisma.state.kyc.status).toBe('REJECTED');
    expect(prisma.state.kyc.sumsubReviewRejectType).toBe('FINAL');
    expect(prisma.state.kyc.sumsubRejectLabels).toEqual(['SELFIE_MISMATCH', 'ID_BLURRY']);
  });

  it('utilisateur introuvable → aucune écriture, résultat user_not_found', async () => {
    const prisma = buildFakePrisma({ user: null, kyc: null });
    const service = new SumsubService(prisma as any, imagekitOk() as any, mailOk() as any);
    const out = await service.processApplicantReviewed(reviewedPayload('GREEN'));

    expect(out).toBe('user_not_found');
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.kyc.update).not.toHaveBeenCalled();
  });

  it('MÊME événement envoyé 2 fois → traité une seule fois (2e = duplicate)', async () => {
    const prisma = buildFakePrisma({
      user: { id: 'user-1' },
      kyc: { id: 'kyc-1', status: 'PENDING' },
    });
    const service = new SumsubService(prisma as any, imagekitOk() as any, mailOk() as any);
    const payload = reviewedPayload('GREEN', {}, { createdAtMs: 1796300000000 });

    const first = await service.processApplicantReviewed(payload);
    const second = await service.processApplicantReviewed(payload);

    expect(first).toBe('approved');
    expect(second).toBe('duplicate');
    // Le KYC n'est mis à jour qu'UNE fois (1er traitement), pas au doublon.
    expect(prisma.kyc.update).toHaveBeenCalledTimes(1);
    expect(prisma.state.kyc.status).toBe('APPROVED');
    // Journalisé : 1 PROCESSED + 1 DUPLICATE.
    expect(prisma.state.events.map((e: any) => e.status)).toEqual(['PROCESSED', 'DUPLICATE']);
  });

  it('BUG CORRIGÉ : RED/RETRY puis GREEN (même applicant) → KYC APPROVED', async () => {
    const prisma = buildFakePrisma({
      user: { id: 'user-1' },
      kyc: { id: 'kyc-1', status: 'PENDING' },
    });
    const service = new SumsubService(prisma as any, imagekitOk() as any, mailOk() as any);

    // 1er tour : RED/RETRY → REJECTED
    const red = await service.processApplicantReviewed(
      reviewedPayload('RED', { reviewRejectType: 'RETRY', rejectLabels: ['SCREENSHOTS'] }, { createdAtMs: 1796200000000 }),
    );
    expect(red).toBe('rejected');
    expect(prisma.state.kyc.status).toBe('REJECTED');

    // 2e tour : GREEN (nouvelle revue, même applicantId) — NE DOIT PAS être
    // vu comme doublon → doit passer APPROVED (régression historique).
    const green = await service.processApplicantReviewed(
      reviewedPayload('GREEN', {}, { createdAtMs: 1796300000000 }),
    );
    expect(green).toBe('approved');
    expect(prisma.state.kyc.status).toBe('APPROVED');
    expect(prisma.state.kyc.reviewedAt).toBeInstanceOf(Date);
  });

  it('RED FINAL → REJECTED (avec reviewRejectType + labels)', async () => {
    const prisma = buildFakePrisma({
      user: { id: 'user-1' },
      kyc: { id: 'kyc-1', status: 'PENDING' },
    });
    const service = new SumsubService(prisma as any, imagekitOk() as any, mailOk() as any);
    const out = await service.processApplicantReviewed(
      reviewedPayload('RED', { reviewRejectType: 'FINAL', rejectLabels: ['FORGERY'] }, { createdAtMs: 1796400000000 }),
    );

    expect(out).toBe('rejected');
    expect(prisma.state.kyc.status).toBe('REJECTED');
    expect(prisma.state.kyc.sumsubReviewRejectType).toBe('FINAL');
    expect(prisma.state.kyc.sumsubRejectLabels).toEqual(['FORGERY']);
  });

  it('KYC déjà APPROVED (ancien flux) → GREEN ne réécrit pas', async () => {
    const prisma = buildFakePrisma({
      user: { id: 'user-1' },
      kyc: { id: 'kyc-1', status: 'APPROVED', reviewedAt: new Date('2026-01-01') },
    });
    const service = new SumsubService(prisma as any, imagekitOk() as any, mailOk() as any);
    const out = await service.processApplicantReviewed(reviewedPayload('GREEN'));

    expect(out).toBe('already_approved');
    expect(prisma.kyc.update).not.toHaveBeenCalled();
    expect(prisma.state.kyc.status).toBe('APPROVED');
  });

  it('KYC déjà APPROVED → un RED Sumsub NE l’écrase JAMAIS', async () => {
    const prisma = buildFakePrisma({
      user: { id: 'user-1' },
      kyc: { id: 'kyc-1', status: 'APPROVED' },
    });
    const service = new SumsubService(prisma as any, imagekitOk() as any, mailOk() as any);
    const out = await service.processApplicantReviewed(reviewedPayload('RED', { reviewRejectType: 'FINAL' }));

    expect(out).toBe('already_approved');
    expect(prisma.kyc.update).not.toHaveBeenCalled();
    expect(prisma.state.kyc.status).toBe('APPROVED');
  });

  it('GREEN sans ligne Kyc → récupère l’applicant Sumsub et CRÉE un Kyc APPROVED', async () => {
    const prisma = buildFakePrisma({ user: { id: 'user-1' }, kyc: null });
    const service = new SumsubService(prisma as any, imagekitOk() as any, mailOk() as any);
    jest.spyOn(service, 'getApplicant').mockResolvedValue(fakeApplicant());
    jest.spyOn(service, 'getApplicantIdDocs').mockResolvedValue([]);

    const out = await service.processApplicantReviewed(reviewedPayload('GREEN'));

    expect(out).toBe('created_approved');
    expect(service.getApplicant).toHaveBeenCalledWith('appl-1');
    expect(prisma.kyc.create).toHaveBeenCalledTimes(1);
    expect(prisma.state.kyc.status).toBe('APPROVED');
    expect(prisma.state.kyc.reviewedAt).toBeInstanceOf(Date);
    expect(prisma.state.kyc.userId).toBe('user-1');
    expect(prisma.state.kyc.firstName).toBe('Jean');
    expect(prisma.state.kyc.lastName).toBe('Baptiste');
    expect(prisma.state.kyc.idType).toBe('PASSPORT');
    expect(prisma.state.kyc.idNumber).toBe('HT123456');
    expect(prisma.state.kyc.country).toBe('HTI');
    expect(prisma.state.kyc.phoneNumber).toBe('+50933334444');
    expect(prisma.state.kyc.line1).toBe('12 Rue Capois');
    expect(prisma.state.kyc.city).toBe('Port-au-Prince');
    expect(prisma.state.kyc.zipCode).toBe('HT6110');
    expect(prisma.state.kyc.idImage).toBe('sumsub:appl-1');
    expect(prisma.state.kyc.userPhoto).toBe('sumsub:appl-1');
    // Marqueur d'idempotence écrit APRÈS la création.
    expect(prisma.state.user.sumsubReviewStatus).toBe('completed');
  });

  it('GREEN sans Kyc + échec getApplicant → aucune écriture, 200 pour retry', async () => {
    const prisma = buildFakePrisma({ user: { id: 'user-1' }, kyc: null });
    const service = new SumsubService(prisma as any, imagekitOk() as any, mailOk() as any);
    jest.spyOn(service, 'getApplicant').mockRejectedValue(new Error('503'));

    const out = await service.processApplicantReviewed(reviewedPayload('GREEN'));

    expect(out).toBe('sumsub_fetch_failed');
    expect(prisma.kyc.create).not.toHaveBeenCalled();
    // CRUCIAL : pas de marqueur d'idempotence → la relance Sumsub sera retraitée.
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.state.user.sumsubReviewStatus).toBeUndefined();
  });

  it('GREEN sans Kyc + applicant incomplet (identité manquante) → rien créé', async () => {
    const prisma = buildFakePrisma({ user: { id: 'user-1' }, kyc: null });
    const service = new SumsubService(prisma as any, imagekitOk() as any, mailOk() as any);
    jest.spyOn(service, 'getApplicant').mockResolvedValue({ info: { firstName: 'Jean' } });
    jest.spyOn(service, 'getApplicantIdDocs').mockResolvedValue([]);

    const out = await service.processApplicantReviewed(reviewedPayload('GREEN'));

    expect(out).toBe('incomplete_applicant_data');
    expect(prisma.kyc.create).not.toHaveBeenCalled();
  });
});

describe('extractKycFieldsFromApplicant', () => {
  it('mappe info + fixedInfo, images en référence sumsub', () => {
    const fields = extractKycFieldsFromApplicant(
      {
        info: {
          firstName: 'A',
          lastName: 'B',
          dob: '1988-01-02',
          country: 'USA',
          idDocs: [{ idDocType: 'ID_CARD', number: 'X9' }],
        },
        fixedInfo: {
          phone: '+1555',
          addresses: [{ street: 'Main St', town: 'NYC', state: 'NY', postCode: '10001' }],
        },
      },
      'appl-xyz',
    );
    expect(fields).not.toBeNull();
    expect(fields!.dateOfBirth).toBeInstanceOf(Date);
    expect(fields!.phoneNumber).toBe('+1555'); // repli fixedInfo
    expect(fields!.city).toBe('NYC');
    expect(fields!.idImage).toBe('sumsub:appl-xyz');
  });

  it('retourne null si identité/document essentiels manquants', () => {
    expect(extractKycFieldsFromApplicant({ info: { firstName: 'A' } }, 'x')).toBeNull();
    expect(
      extractKycFieldsFromApplicant(
        { info: { firstName: 'A', lastName: 'B', dob: '1990-01-01', country: 'HTI' } },
        'x',
      ),
    ).toBeNull(); // pas de document
  });

  it('retourne null si dob invalide', () => {
    expect(
      extractKycFieldsFromApplicant(
        {
          info: {
            firstName: 'A',
            lastName: 'B',
            dob: 'not-a-date',
            country: 'HTI',
            idDocs: [{ idDocType: 'ID', number: '1' }],
          },
        },
        'x',
      ),
    ).toBeNull();
  });
});

// Liste idDocs renvoyée par getApplicantIdDocs (endpoint dédié). Recto = ID_CARD
// (imageIds[0]=1001), selfie = SELFIE (imageIds[0]=2001).
function fakeIdDocs() {
  return [
    { idDocType: 'ID_CARD', country: 'HTI', imageIds: [1001, 1002] },
    { idDocType: 'SELFIE', imageIds: [2001] },
  ];
}

describe('extractImageRefs (liste idDocs)', () => {
  it('prend le RECTO (1er doc non-SELFIE), son type et le selfie', () => {
    expect(extractImageRefs(fakeIdDocs())).toEqual({
      idFrontImageId: '1001', idFrontDocType: 'ID_CARD', selfieImageId: '2001',
    });
  });
  it('null quand aucun imageIds', () => {
    expect(extractImageRefs([{ idDocType: 'ID_CARD' }])).toEqual({
      idFrontImageId: null, idFrontDocType: null, selfieImageId: null,
    });
  });
  it('tolère un tableau vide / non-tableau', () => {
    expect(extractImageRefs([])).toEqual({ idFrontImageId: null, idFrontDocType: null, selfieImageId: null });
    expect(extractImageRefs(undefined as any)).toEqual({ idFrontImageId: null, idFrontDocType: null, selfieImageId: null });
  });
});

describe('SumsubService.processApplicantReviewed — référence image (SANS ImageKit)', () => {
  it('GREEN sans Kyc → APPROVED, AUCUN ImageKit/téléchargement, référence sumsub: + inspectionId/imageId stockés', async () => {
    const prisma = buildFakePrisma({ user: { id: 'user-1' }, kyc: null });
    const imagekit = { uploadFile: jest.fn() };
    const service = new SumsubService(prisma as any, imagekit as any, mailOk() as any);
    jest.spyOn(service, 'getApplicant').mockResolvedValue(fakeApplicant());
    jest.spyOn(service, 'getApplicantIdDocs').mockResolvedValue(fakeIdDocs());
    const getImg = jest.spyOn(service, 'getIdDocImage');

    const out = await service.processApplicantReviewed(reviewedPayload('GREEN'));

    expect(out).toBe('created_approved');
    // L'approbation ne télécharge ni n'upload RIEN (plus d'ImageKit).
    expect(getImg).not.toHaveBeenCalled();
    expect(imagekit.uploadFile).not.toHaveBeenCalled();
    // idImage/userPhoto restent la référence sumsub ; on stocke seulement la réf.
    expect(prisma.state.kyc.idImage).toBe('sumsub:appl-1');
    expect(prisma.state.kyc.userPhoto).toBe('sumsub:appl-1');
    expect(prisma.state.kyc.sumsubInspectionId).toBe('insp-1'); // du payload webhook
    expect(prisma.state.kyc.sumsubImageId).toBe('1001'); // recto de la liste idDocs
  });

  it('listage idDocs vide → référence sumsub: conservée, aucun imageId stocké', async () => {
    const prisma = buildFakePrisma({ user: { id: 'user-1' }, kyc: null });
    const service = new SumsubService(prisma as any, { uploadFile: jest.fn() } as any, mailOk() as any);
    jest.spyOn(service, 'getApplicant').mockResolvedValue(fakeApplicant());
    jest.spyOn(service, 'getApplicantIdDocs').mockResolvedValue([]);
    const getImg = jest.spyOn(service, 'getIdDocImage');

    const out = await service.processApplicantReviewed(reviewedPayload('GREEN'));

    expect(out).toBe('created_approved');
    expect(getImg).not.toHaveBeenCalled();
    expect(prisma.state.kyc.idImage).toBe('sumsub:appl-1');
    expect(prisma.state.kyc.sumsubImageId).toBeUndefined();
  });

  it('échec listage idDocs → approbation OK, référence sumsub:, aucun imageId', async () => {
    const prisma = buildFakePrisma({ user: { id: 'user-1' }, kyc: null });
    const service = new SumsubService(prisma as any, { uploadFile: jest.fn() } as any, mailOk() as any);
    jest.spyOn(service, 'getApplicant').mockResolvedValue(fakeApplicant());
    jest.spyOn(service, 'getApplicantIdDocs').mockRejectedValue(new Error('403'));

    const out = await service.processApplicantReviewed(reviewedPayload('GREEN'));

    expect(out).toBe('created_approved');
    expect(prisma.state.kyc.idImage).toBe('sumsub:appl-1');
    expect(prisma.state.kyc.sumsubImageId).toBeUndefined();
  });

  it('inspectionId absent du webhook → approbation OK, imageId NON persisté', async () => {
    const prisma = buildFakePrisma({ user: { id: 'user-1' }, kyc: null });
    const service = new SumsubService(prisma as any, { uploadFile: jest.fn() } as any, mailOk() as any);
    jest.spyOn(service, 'getApplicant').mockResolvedValue(fakeApplicant());
    jest.spyOn(service, 'getApplicantIdDocs').mockResolvedValue(fakeIdDocs());

    const payload = reviewedPayload('GREEN');
    delete (payload as any).inspectionId;
    const out = await service.processApplicantReviewed(payload);

    expect(out).toBe('created_approved');
    expect(prisma.state.kyc.idImage).toBe('sumsub:appl-1');
    expect(prisma.state.kyc.sumsubInspectionId).toBeUndefined();
    expect(prisma.state.kyc.sumsubImageId).toBeUndefined();
  });

  // ── Cas WILLIAMSON : CIN refusée puis passeport approuvé ───────────────────
  it('GREEN avec Kyc existant (CIN) → aligne idType/idNumber/dob/pays sur le PASSEPORT approuvé + réf image', async () => {
    const prisma = buildFakePrisma({
      user: { id: 'user-1', email: 'w@ex.com' },
      kyc: {
        id: 'kyc-1',
        status: 'PENDING', // CIN refusée puis relancée → remise en PENDING
        idType: 'ID_CARD',
        idNumber: 'CIN-REJETEE',
        firstName: 'Williamson',
        lastName: 'Pierre',
        idImage: 'https://ik.imagekit.io/ozamapay/kyc/vieille-cin.jpg', // ancienne URL CIN
      },
    });
    const service = new SumsubService(prisma as any, { uploadFile: jest.fn() } as any, mailOk() as any);
    // L'applicant Sumsub contient DEUX documents : la CIN (refusée) et le
    // passeport (approuvé). La liste idDocs forApprovedImages ne renvoie que le
    // passeport → c'est LUI qui doit piloter idType/idNumber.
    jest.spyOn(service, 'getApplicant').mockResolvedValue({
      info: {
        firstName: 'Williamson',
        lastName: 'Pierre',
        dob: '1991-02-03',
        country: 'HTI',
        phone: '+50911112222',
        idDocs: [
          { idDocType: 'ID_CARD', number: 'CIN-REJETEE' },
          { idDocType: 'PASSPORT', number: 'PP-OK-999' },
        ],
      },
    });
    jest.spyOn(service, 'getApplicantIdDocs').mockResolvedValue([
      { idDocType: 'PASSPORT', imageIds: [5001] },
      { idDocType: 'SELFIE', imageIds: [6001] },
    ]);

    const out = await service.processApplicantReviewed(reviewedPayload('GREEN'));

    expect(out).toBe('approved');
    expect(prisma.state.kyc.status).toBe('APPROVED');
    // Aligné sur le passeport approuvé (pas la CIN refusée) :
    expect(prisma.state.kyc.idType).toBe('PASSPORT');
    expect(prisma.state.kyc.idNumber).toBe('PP-OK-999');
    expect(prisma.state.kyc.dateOfBirth).toBeInstanceOf(Date);
    expect(prisma.state.kyc.country).toBe('HTI');
    // idImage bascule sur la référence sumsub + réf image du passeport stockée :
    expect(prisma.state.kyc.idImage).toBe('sumsub:appl-1');
    expect(prisma.state.kyc.sumsubInspectionId).toBe('insp-1');
    expect(prisma.state.kyc.sumsubImageId).toBe('5001');
  });
});

describe('SumsubService — email d\'approbation (sendKycApproved)', () => {
  it('created_approved → envoie l\'email UNE fois (email + nom)', async () => {
    const prisma = buildFakePrisma({ user: { id: 'user-1', email: 'c@ex.com' }, kyc: null });
    const mail = { sendKycApproved: jest.fn().mockResolvedValue(undefined) };
    const service = new SumsubService(prisma as any, imagekitOk() as any, mail as any);
    jest.spyOn(service, 'getApplicant').mockResolvedValue(fakeApplicant());
    jest.spyOn(service, 'getApplicantIdDocs').mockResolvedValue([]);

    const out = await service.processApplicantReviewed(reviewedPayload('GREEN'));

    expect(out).toBe('created_approved');
    expect(mail.sendKycApproved).toHaveBeenCalledTimes(1);
    expect(mail.sendKycApproved).toHaveBeenCalledWith('c@ex.com', 'Jean Baptiste');
  });

  it('approved (Kyc PENDING → APPROVED) → envoie l\'email UNE fois', async () => {
    const prisma = buildFakePrisma({
      user: { id: 'user-1', email: 'c@ex.com' },
      kyc: { id: 'kyc-1', status: 'PENDING', firstName: 'Marie', lastName: 'Joseph' },
    });
    const mail = { sendKycApproved: jest.fn().mockResolvedValue(undefined) };
    const service = new SumsubService(prisma as any, imagekitOk() as any, mail as any);
    jest.spyOn(service, 'getApplicant').mockRejectedValue(new Error('no-net'));

    const out = await service.processApplicantReviewed(reviewedPayload('GREEN'));

    expect(out).toBe('approved');
    expect(mail.sendKycApproved).toHaveBeenCalledTimes(1);
    expect(mail.sendKycApproved).toHaveBeenCalledWith('c@ex.com', 'Marie Joseph');
  });

  it('KYC DÉJÀ APPROVED → aucun email (requirement 3)', async () => {
    const prisma = buildFakePrisma({
      user: { id: 'user-1', email: 'c@ex.com' },
      kyc: { id: 'kyc-1', status: 'APPROVED' },
    });
    const mail = { sendKycApproved: jest.fn().mockResolvedValue(undefined) };
    const service = new SumsubService(prisma as any, imagekitOk() as any, mail as any);

    const out = await service.processApplicantReviewed(reviewedPayload('GREEN'));

    expect(out).toBe('already_approved');
    expect(mail.sendKycApproved).not.toHaveBeenCalled();
  });

  it('DOUBLON (même événement rejoué) → pas de 2e email (requirement 2)', async () => {
    const prisma = buildFakePrisma({
      user: { id: 'user-1', email: 'c@ex.com' },
      kyc: { id: 'kyc-1', status: 'PENDING', firstName: 'A', lastName: 'B' },
    });
    const mail = { sendKycApproved: jest.fn().mockResolvedValue(undefined) };
    const service = new SumsubService(prisma as any, imagekitOk() as any, mail as any);
    const payload = reviewedPayload('GREEN', {}, { createdAtMs: 1796300000000 });

    const first = await service.processApplicantReviewed(payload);
    const second = await service.processApplicantReviewed(payload);

    expect(first).toBe('approved');
    expect(second).toBe('duplicate');
    // L'email d'approbation n'est envoyé qu'au 1er traitement, jamais au doublon.
    expect(mail.sendKycApproved).toHaveBeenCalledTimes(1);
  });

  it('échec d\'envoi email → NON bloquant: KYC reste créé/approuvé, pas d\'exception (requirement 1)', async () => {
    const prisma = buildFakePrisma({ user: { id: 'user-1', email: 'c@ex.com' }, kyc: null });
    const mail = { sendKycApproved: jest.fn().mockRejectedValue(new Error('brevo down')) };
    const service = new SumsubService(prisma as any, imagekitOk() as any, mail as any);
    jest.spyOn(service, 'getApplicant').mockResolvedValue(fakeApplicant());
    jest.spyOn(service, 'getApplicantIdDocs').mockResolvedValue([]);

    const out = await service.processApplicantReviewed(reviewedPayload('GREEN'));

    expect(out).toBe('created_approved'); // résolu malgré l'échec email
    expect(prisma.state.kyc.status).toBe('APPROVED');
    expect(mail.sendKycApproved).toHaveBeenCalledTimes(1);
  });
});

describe('GREEN sans Kyc — repli sur prénom/nom DÉCLARÉS du compte (05/12/2026)', () => {
  // Permis haïtien : Sumsub met le nom complet dans firstName, lastName vide.
  const permisSansLastName = () =>
    fakeApplicant({
      info: {
        firstName: 'CHERY ELYSEE',
        dob: '1988-03-14',
        country: 'HTI',
        idDocs: [{ idDocType: 'DRIVERS', number: 'KK1' }],
      },
    });

  it('lastName Sumsub vide + compte avec prénom ET nom → Kyc créé avec ceux du compte', async () => {
    const prisma = buildFakePrisma({ user: { id: 'user-1', firstName: 'ELYSEE', lastName: 'CHERY' }, kyc: null });
    const service = new SumsubService(prisma as any, imagekitOk() as any, mailOk() as any);
    jest.spyOn(service, 'getApplicant').mockResolvedValue(permisSansLastName());
    jest.spyOn(service, 'getApplicantIdDocs').mockResolvedValue([]);

    const out = await service.processApplicantReviewed(reviewedPayload('GREEN'));

    expect(out).toBe('created_approved');
    expect(prisma.state.kyc.firstName).toBe('ELYSEE');
    expect(prisma.state.kyc.lastName).toBe('CHERY');
    expect(prisma.state.kyc.idType).toBe('DRIVERS');
  });

  it('lastName Sumsub vide + compte SANS nom déclaré → comportement actuel (rien créé)', async () => {
    const prisma = buildFakePrisma({ user: { id: 'user-1', firstName: null, lastName: null }, kyc: null });
    const service = new SumsubService(prisma as any, imagekitOk() as any, mailOk() as any);
    jest.spyOn(service, 'getApplicant').mockResolvedValue(permisSansLastName());
    jest.spyOn(service, 'getApplicantIdDocs').mockResolvedValue([]);

    expect(await service.processApplicantReviewed(reviewedPayload('GREEN'))).toBe('incomplete_applicant_data');
    expect(prisma.kyc.create).not.toHaveBeenCalled();
  });

  it('compte avec un SEUL des deux → comportement actuel (rien créé, pas de mélange)', async () => {
    const prisma = buildFakePrisma({ user: { id: 'user-1', firstName: 'ELYSEE', lastName: null }, kyc: null });
    const service = new SumsubService(prisma as any, imagekitOk() as any, mailOk() as any);
    jest.spyOn(service, 'getApplicant').mockResolvedValue(permisSansLastName());
    jest.spyOn(service, 'getApplicantIdDocs').mockResolvedValue([]);

    expect(await service.processApplicantReviewed(reviewedPayload('GREEN'))).toBe('incomplete_applicant_data');
    expect(prisma.kyc.create).not.toHaveBeenCalled();
  });

  it('lastName Sumsub PRÉSENT → le document gagne, le compte est ignoré', async () => {
    const prisma = buildFakePrisma({ user: { id: 'user-1', firstName: 'Autre', lastName: 'Nom' }, kyc: null });
    const service = new SumsubService(prisma as any, imagekitOk() as any, mailOk() as any);
    jest.spyOn(service, 'getApplicant').mockResolvedValue(fakeApplicant());
    jest.spyOn(service, 'getApplicantIdDocs').mockResolvedValue([]);

    expect(await service.processApplicantReviewed(reviewedPayload('GREEN'))).toBe('created_approved');
    expect(prisma.state.kyc.firstName).toBe('Jean');
    expect(prisma.state.kyc.lastName).toBe('Baptiste');
  });
});
