import { BadRequestException } from '@nestjs/common';
import sharp from 'sharp';
import { sniffImageType, hardenIdentityImage, MAX_DIMENSION } from './image-hardening';

async function makeJpeg(w: number, h: number, withExif = false): Promise<Buffer> {
  let img = sharp({
    create: { width: w, height: h, channels: 3, background: { r: 200, g: 100, b: 50 } },
  });
  if (withExif) {
    // IFD0 = bloc EXIF standard (c'est là que vit aussi le GPS). S'il est
    // supprimé, le GPS l'est aussi.
    img = img.withExif({ IFD0: { Copyright: 'OZAMA', ImageDescription: 'test-id' } });
  }
  return img.jpeg().toBuffer();
}
async function makePng(w: number, h: number): Promise<Buffer> {
  return sharp({
    create: { width: w, height: h, channels: 4, background: { r: 1, g: 2, b: 3, alpha: 1 } },
  }).png().toBuffer();
}

describe('sniffImageType (vrais octets, pas le type déclaré)', () => {
  it('reconnaît JPEG, PNG et WEBP', async () => {
    expect(sniffImageType(await makeJpeg(10, 10))).toBe('jpeg');
    expect(sniffImageType(await makePng(10, 10))).toBe('png');
    const webp = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#fff' } }).webp().toBuffer();
    expect(sniffImageType(webp)).toBe('webp');
  });

  it('rejette un contenu non-image (texte, GIF non autorisé)', () => {
    expect(sniffImageType(Buffer.from('ceci n’est pas une image du tout'))).toBeNull();
    expect(sniffImageType(Buffer.from('GIF89a, encore faux .....'))).toBeNull();
  });
});

describe('hardenIdentityImage', () => {
  it('refuse un faux fichier même si le client le présente comme une image', async () => {
    await expect(hardenIdentityImage(Buffer.from('<html>pas une image</html>')))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('réencode toujours en JPEG (magic bytes FF D8 FF), même à partir d’un PNG', async () => {
    const out = await hardenIdentityImage(await makePng(20, 20));
    expect(out[0]).toBe(0xff);
    expect(out[1]).toBe(0xd8);
    expect(out[2]).toBe(0xff);
  });

  it('supprime l’EXIF (et donc le GPS)', async () => {
    const input = await makeJpeg(20, 20, true);
    expect((await sharp(input).metadata()).exif).toBeDefined(); // l'entrée a bien de l'EXIF
    const out = await hardenIdentityImage(input);
    expect((await sharp(out).metadata()).exif).toBeUndefined(); // sortie sans EXIF
  });

  it('plafonne les dimensions à MAX_DIMENSION', async () => {
    const out = await hardenIdentityImage(await makeJpeg(4000, 3000));
    const m = await sharp(out).metadata();
    expect(m.width!).toBeLessThanOrEqual(MAX_DIMENSION);
    expect(m.height!).toBeLessThanOrEqual(MAX_DIMENSION);
    expect(Math.max(m.width!, m.height!)).toBe(MAX_DIMENSION); // effectivement redimensionné
  });

  it('n’agrandit pas une petite image', async () => {
    const out = await hardenIdentityImage(await makeJpeg(100, 80));
    const m = await sharp(out).metadata();
    expect(m.width).toBe(100);
    expect(m.height).toBe(80);
  });
});
