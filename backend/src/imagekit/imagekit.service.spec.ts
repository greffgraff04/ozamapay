// Env factice AVANT toute instanciation (le constructeur crée un client ImageKit).
process.env.IMAGEKIT_PUBLIC_KEY = process.env.IMAGEKIT_PUBLIC_KEY || 'pub_test';
process.env.IMAGEKIT_PRIVATE_KEY = process.env.IMAGEKIT_PRIVATE_KEY || 'priv_test';
process.env.IMAGEKIT_URL_ENDPOINT = process.env.IMAGEKIT_URL_ENDPOINT || 'https://ik.imagekit.io/ozamapay';

import sharp from 'sharp';
import { ImageKitService } from './imagekit.service';

function serviceWith(mockImagekit: any): ImageKitService {
  const s = new ImageKitService();
  (s as any).imagekit = mockImagekit;
  return s;
}

describe('ImageKitService.uploadIdentityDocument (durci)', () => {
  let jpegBuf: Buffer;
  beforeAll(async () => {
    jpegBuf = await sharp({ create: { width: 30, height: 30, channels: 3, background: '#abcdef' } }).jpeg().toBuffer();
  });

  it('nom aléatoire .jpg, jamais le nom d’origine, buffer réencodé, URL non journalisée', async () => {
    const upload = jest.fn().mockResolvedValue({
      url: 'https://ik.imagekit.io/ozamapay/ozamapay/kyc/xyz.jpg',
      fileId: 'f1',
    });
    const service = serviceWith({ upload });
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});

    const url = await service.uploadIdentityDocument(
      { buffer: jpegBuf, originalname: 'mon-passeport-SECRET.png', mimetype: 'image/png' } as any,
      'kyc',
    );

    expect(url).toContain('ik.imagekit.io');
    const arg = upload.mock.calls[0][0];
    expect(arg.fileName).toMatch(/^[0-9a-f-]{36}\.jpg$/); // uuid.jpg
    expect(arg.fileName).not.toContain('passeport'); // jamais le nom d'origine
    expect(arg.folder).toBe('/ozamapay/kyc');
    expect(arg.file[0]).toBe(0xff); // JPEG réencodé
    // Aucune URL de document dans les logs serveur.
    for (const call of logSpy.mock.calls) {
      expect(JSON.stringify(call)).not.toContain('ik.imagekit.io');
    }
    logSpy.mockRestore();
  });

  it('refuse (sans upload) un fichier dont les octets ne sont pas une vraie image', async () => {
    const upload = jest.fn();
    const service = serviceWith({ upload });
    await expect(
      service.uploadIdentityDocument(
        { buffer: Buffer.from('pas du tout une image'), originalname: 'x.jpg', mimetype: 'image/jpeg' } as any,
        'kyc',
      ),
    ).rejects.toBeTruthy();
    expect(upload).not.toHaveBeenCalled();
  });
});

describe('ImageKitService.deleteFile', () => {
  it('supprime un fichier existant', async () => {
    const deleteFile = jest.fn().mockResolvedValue({});
    const service = serviceWith({ deleteFile });
    await expect(service.deleteFile('f1')).resolves.toEqual({ deleted: true });
    expect(deleteFile).toHaveBeenCalledWith('f1');
  });

  it('gère proprement le fichier déjà absent (404) sans lever', async () => {
    const err: any = new Error('The requested file does not exist.');
    err.$ResponseMetadata = { statusCode: 404 };
    const service = serviceWith({ deleteFile: jest.fn().mockRejectedValue(err) });
    await expect(service.deleteFile('gone')).resolves.toEqual({ deleted: false, reason: 'absent' });
  });

  it('relance toute autre erreur', async () => {
    const err: any = new Error('boom serveur');
    err.$ResponseMetadata = { statusCode: 500 };
    const service = serviceWith({ deleteFile: jest.fn().mockRejectedValue(err) });
    await expect(service.deleteFile('x')).rejects.toThrow('boom serveur');
  });
});
