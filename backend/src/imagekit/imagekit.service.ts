import { Injectable, InternalServerErrorException } from '@nestjs/common';
import ImageKit from 'imagekit';
import { randomUUID } from 'crypto';
import { hardenIdentityImage } from './image-hardening';

@Injectable()
export class ImageKitService {
  private imagekit = new ImageKit({
    publicKey: process.env.IMAGEKIT_PUBLIC_KEY!,
    privateKey: process.env.IMAGEKIT_PRIVATE_KEY!,
    urlEndpoint: process.env.IMAGEKIT_URL_ENDPOINT || 'https://ik.imagekit.io/ozamapay',
  });

  async uploadFile(file: Express.Multer.File, folder: string): Promise<string> {
    console.log('ImageKit upload attempt:', {
      fileName: file.originalname,
      bufferSize: file.buffer?.length,
      folder,
      hasPublicKey: !!process.env.IMAGEKIT_PUBLIC_KEY,
      hasPrivateKey: !!process.env.IMAGEKIT_PRIVATE_KEY,
      urlEndpoint: process.env.IMAGEKIT_URL_ENDPOINT,
    });
    try {
      const result = await this.imagekit.upload({
        file: file.buffer,
        fileName: `${Date.now()}-${file.originalname}`,
        folder: `/ozamapay/${folder}`,
      });
      console.log('ImageKit upload success:', result.url);
      return result.url;
    } catch (error) {
      console.error('ImageKit upload FAILED:', error.message);
      throw new InternalServerErrorException('Upload foto echwe. Eseye ankò.');
    }
  }

  // Upload DURCI réservé aux pièces d'identité. Contrairement à uploadFile() :
  // le vrai format est vérifié par les magic bytes, l'image est réencodée
  // (EXIF/GPS supprimés, dimensions plafonnées), le nom de fichier d'origine
  // n'est JAMAIS conservé, et l'URL n'est PAS journalisée.
  async uploadIdentityDocument(
    file: Express.Multer.File,
    folder: string,
  ): Promise<string> {
    const safe = await hardenIdentityImage(file.buffer);
    try {
      const result = await this.imagekit.upload({
        file: safe,
        fileName: `${randomUUID()}.jpg`,
        folder: `/ozamapay/${folder}`,
      });
      return result.url;
    } catch (error: any) {
      // On ne journalise ni l'URL ni le contenu — seulement un message neutre.
      console.error('ImageKit identity upload FAILED:', error?.message);
      throw new InternalServerErrorException('Upload foto echwe. Eseye ankò.');
    }
  }

  // Supprime un fichier ImageKit par son fileId. Idempotent : si le fichier est
  // déjà absent (404), on renvoie { deleted:false, reason:'absent' } sans lever
  // d'erreur. Toute autre erreur est relancée. N'est appelé nulle part
  // automatiquement pour l'instant — c'est l'outil, pas encore l'usage.
  async deleteFile(
    fileId: string,
  ): Promise<{ deleted: boolean; reason?: string }> {
    try {
      await this.imagekit.deleteFile(fileId);
      return { deleted: true };
    } catch (error: any) {
      const status = error?.$ResponseMetadata?.statusCode ?? error?.httpStatusCode;
      const message = String(error?.message ?? '');
      if (status === 404 || /not exist|not found|no file/i.test(message)) {
        return { deleted: false, reason: 'absent' };
      }
      throw error;
    }
  }
}
