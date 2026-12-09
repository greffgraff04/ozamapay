import { BadRequestException } from '@nestjs/common';
import sharp from 'sharp';

// Durcissement des pièces d'identité avant stockage.
// - On ne fait PAS confiance au type MIME déclaré par le client : on lit les
//   premiers octets (magic bytes) pour confirmer le vrai format.
// - On réencode systématiquement via sharp. sharp NE copie PAS les métadonnées
//   par défaut → l'EXIF (dont les coordonnées GPS) est supprimé. .rotate() sans
//   argument applique d'abord l'orientation EXIF puis la retire (image droite).
// - On plafonne les dimensions.

export const MAX_DIMENSION = 2000;
const JPEG_QUALITY = 85;

export type SniffedImageType = 'jpeg' | 'png' | 'webp';

export function sniffImageType(buf: Buffer): SniffedImageType | null {
  if (!buf || buf.length < 12) return null;
  // JPEG : FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  // PNG : 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) return 'png';
  // WEBP : "RIFF" .... "WEBP"
  if (
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) return 'webp';
  return null;
}

// Renvoie un JPEG réencodé, sans EXIF/GPS, aux dimensions plafonnées.
// Lève BadRequestException si le contenu n'est pas une vraie image autorisée.
export async function hardenIdentityImage(buf: Buffer): Promise<Buffer> {
  const kind = sniffImageType(buf);
  if (!kind) {
    throw new BadRequestException(
      'Fichye a pa yon imaj JPEG, PNG oswa WEBP valid.',
    );
  }
  try {
    return await sharp(buf)
      .rotate() // auto-orientation depuis l'EXIF, puis EXIF retiré au réencodage
      .resize({
        width: MAX_DIMENSION,
        height: MAX_DIMENSION,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality: JPEG_QUALITY })
      .toBuffer();
  } catch {
    throw new BadRequestException('Imaj la pa ka trete. Eseye yon lòt foto.');
  }
}
