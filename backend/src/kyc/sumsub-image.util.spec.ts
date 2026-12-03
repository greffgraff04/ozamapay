import {
  isSumsubImageRef,
  parseSumsubApplicantId,
  downloadSumsubIdDocImage,
} from './sumsub-image.util';
import { signSumsubRequest } from './sumsub.service';

const ORIGINAL_ENV = { ...process.env };
const ORIGINAL_FETCH = global.fetch;

beforeEach(() => {
  process.env = {
    ...ORIGINAL_ENV,
    SUMSUB_BASE_URL: 'https://api.sumsub.example',
    SUMSUB_APP_TOKEN: 'app-token-test',
    SUMSUB_SECRET_KEY: 'test-secret-key',
  };
});
afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  global.fetch = ORIGINAL_FETCH;
  jest.clearAllMocks();
});

describe('isSumsubImageRef / parseSumsubApplicantId', () => {
  it('reconnaît une référence sumsub et en extrait l\'applicantId', () => {
    expect(isSumsubImageRef('sumsub:appl-1')).toBe(true);
    expect(parseSumsubApplicantId('sumsub:appl-1')).toBe('appl-1');
  });
  it('rejette une URL ImageKit (ancien KYC)', () => {
    expect(isSumsubImageRef('https://ik.imagekit.io/x.jpg')).toBe(false);
    expect(parseSumsubApplicantId('https://ik.imagekit.io/x.jpg')).toBeNull();
    expect(isSumsubImageRef('')).toBe(false);
    expect(isSumsubImageRef(null)).toBe(false);
    expect(parseSumsubApplicantId(null)).toBeNull();
  });
});

describe('downloadSumsubIdDocImage (téléchargement EN MÉMOIRE)', () => {
  it('GET signé vers inspections/{insp}/resources/{img} → Buffer', async () => {
    const bytes = Buffer.from('image-binaire');
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    });
    global.fetch = fetchMock as any;

    const out = await downloadSumsubIdDocImage('insp-1', '1001');

    expect(Buffer.isBuffer(out)).toBe(true);
    expect(out.toString()).toBe('image-binaire');
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.sumsub.example/resources/inspections/insp-1/resources/1001');
    expect(opts.method).toBe('GET');
    expect(opts.headers['X-App-Token']).toBe('app-token-test');
    const ts = Number(opts.headers['X-App-Access-Ts']);
    expect(opts.headers['X-App-Access-Sig']).toBe(
      signSumsubRequest('test-secret-key', ts, 'GET', '/resources/inspections/insp-1/resources/1001', ''),
    );
  });

  it('config absente → jette, aucune requête', async () => {
    delete process.env.SUMSUB_SECRET_KEY;
    const fetchMock = jest.fn();
    global.fetch = fetchMock as any;
    await expect(downloadSumsubIdDocImage('insp-1', '1001')).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('HTTP non-ok → jette', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 404 }) as any;
    await expect(downloadSumsubIdDocImage('insp-1', '1001')).rejects.toThrow('HTTP 404');
  });

  it('erreur réseau → jette (propagée à l\'appelant pour échec propre avant débit)', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('ECONNREFUSED')) as any;
    await expect(downloadSumsubIdDocImage('insp-1', '1001')).rejects.toThrow();
  });
});
