import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AdminService } from './admin.service';
import { AdminController } from './admin.controller';

function buildService(kyc: any) {
  const prisma: any = { kyc: { findUnique: jest.fn().mockResolvedValue(kyc) } };
  const service = new AdminService(prisma as any, {} as any, {} as any);
  return { service, prisma };
}

const BASE = {
  id: 'k1',
  userId: 'u1',
  idImage: 'https://ik.imagekit.io/ozamapay/ozamapay/kyc/front.jpg',
  userPhoto: 'https://ik.imagekit.io/ozamapay/ozamapay/kyc/selfie.jpg',
};

describe('AdminService.getKycDocumentSource', () => {
  it('renvoie l’URL du recto de la pièce', async () => {
    const { service } = buildService(BASE);
    expect((await service.getKycDocumentSource('k1', 'id')).url).toContain('/front.jpg');
  });

  it('renvoie l’URL du selfie', async () => {
    const { service } = buildService(BASE);
    expect((await service.getKycDocumentSource('k1', 'selfie')).url).toContain('/selfie.jpg');
  });

  it('rejette un type de document invalide', async () => {
    const { service } = buildService(BASE);
    await expect(service.getKycDocumentSource('k1', 'autre' as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('404 si le dossier KYC est absent', async () => {
    const { service } = buildService(null);
    await expect(service.getKycDocumentSource('k1', 'id')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('bloque une source non-ImageKit (anti-SSRF)', async () => {
    const { service } = buildService({ ...BASE, idImage: 'http://169.254.169.254/latest/meta-data' });
    await expect(service.getKycDocumentSource('k1', 'id')).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('AdminController.getKycDocument', () => {
  it('journalise la consultation et renvoie les octets sans jamais exposer l’URL ImageKit', async () => {
    const getKycDocumentSource = jest.fn().mockResolvedValue({ url: BASE.idImage, userId: 'u1' });
    const logActivity = jest.fn().mockResolvedValue(undefined);
    const adminService: any = { getKycDocumentSource, logActivity };
    const controller = new AdminController(adminService, {} as any);

    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0x00]);
    const fetchSpy = jest.spyOn(global as any, 'fetch').mockResolvedValue({
      ok: true,
      arrayBuffer: async () => bytes,
      headers: { get: () => 'image/jpeg' },
    } as any);

    const res: any = { set: jest.fn(), send: jest.fn(), status: jest.fn(() => res), json: jest.fn() };
    await controller.getKycDocument(
      'k1',
      'id',
      { user: { id: 'admin1' }, headers: {}, ip: '1.2.3.4' },
      res,
    );

    expect(logActivity).toHaveBeenCalledWith('admin1', 'KYC_DOC_VIEW', expect.stringContaining('k1'), '1.2.3.4');
    expect(res.send).toHaveBeenCalledWith(bytes);
    // L'URL ImageKit ne doit jamais partir vers le client (ni en header, ni en corps).
    expect(JSON.stringify(res.set.mock.calls)).not.toContain('ik.imagekit.io');
    expect(res.send.mock.calls[0][0]).toEqual(bytes);
    fetchSpy.mockRestore();
  });

  it('renvoie 502 si le fichier amont est injoignable, sans journaliser une consultation réussie', async () => {
    const getKycDocumentSource = jest.fn().mockResolvedValue({ url: BASE.idImage, userId: 'u1' });
    const logActivity = jest.fn().mockResolvedValue(undefined);
    const adminService: any = { getKycDocumentSource, logActivity };
    const controller = new AdminController(adminService, {} as any);

    const fetchSpy = jest.spyOn(global as any, 'fetch').mockResolvedValue({ ok: false } as any);
    const res: any = { set: jest.fn(), send: jest.fn(), status: jest.fn(() => res), json: jest.fn() };

    await controller.getKycDocument('k1', 'id', { user: { id: 'admin1' }, headers: {}, ip: '1.2.3.4' }, res);

    expect(res.status).toHaveBeenCalledWith(502);
    expect(logActivity).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
