import {
  Controller,
  Post,
  Patch,
  Get,
  Body,
  UseGuards,
  Request,
  UploadedFiles,
  UseInterceptors,
  BadRequestException,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { KycService, assertLegacyKycSubmitOpen } from './kyc.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { KycApprovedGuard } from './kyc-approved.guard';
import { ReviewAccountBlockGuard } from '../common/review-account/review-account-block.guard';
import { ActivationGuard } from '../activation/activation.guard';
import { ImageKitService } from '../imagekit/imagekit.service';
import { CreateKycDto, UpdateAddressDto } from './dto/kyc.dto';
import { validateInMode } from '../common/validation/validate-in-mode';

@Controller('kyc')
@UseGuards(JwtAuthGuard)
export class KycController {
  constructor(
    private kycService: KycService,
    private imagekitService: ImageKitService,
  ) {}

  @Post('submit')
  @UseGuards(ReviewAccountBlockGuard, ActivationGuard)
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'idCardFile', maxCount: 1 },
        { name: 'userPhotoFile', maxCount: 1 },
      ],
      {
        storage: memoryStorage(),
        limits: { fileSize: 10 * 1024 * 1024 },
        fileFilter: (_req, file, cb) => {
          if (file.mimetype.match(/^image\/(jpeg|jpg|png|webp)$/)) {
            cb(null, true);
          } else {
            cb(
              new BadRequestException(
                'Sèlman imaj JPEG, PNG, WEBP ki aksepte. iPhone: ale nan Réglages → Appareil photo → Formats → "Le plus compatible"',
              ),
              false,
            );
          }
        },
      },
    ),
  )
  async submit(
    @Request() req: any,
    @UploadedFiles() files: {
      idCardFile?: Express.Multer.File[];
      userPhotoFile?: Express.Multer.File[];
    },
    @Body() body: any,
  ) {
    // 03/12/2026 — refize ANVAN upload ImageKit yo (410 si ansyen fòmilè fèmen).
    assertLegacyKycSubmitOpen();

    const parsedData = JSON.parse(body.additionalData);

    const idImageUrl = files.idCardFile?.[0]
      ? await this.imagekitService.uploadFile(files.idCardFile[0], 'kyc')
      : '';

    const userPhotoUrl = files.userPhotoFile?.[0]
      ? await this.imagekitService.uploadFile(files.userPhotoFile[0], 'kyc')
      : '';

    const merged = {
      ...parsedData,
      idType: body.idType,
      idNumber: body.idNumber,
      idImage: idImageUrl,
      userPhoto: userPhotoUrl,
    };

    // CreateKycDto egziste deja, byen dekore, men pa t janm referanse isit
    // la (gap idantifye nan odit la — body a te type `any`). Multipart +
    // blob JSON pa pèmèt @Body() dto:X dirèkteman, se pou sa nou validè
    // manyèlman isit la, menm semantik VALIDATION_MODE ak lòt wout yo.
    const validated = await validateInMode(CreateKycDto, merged, 'POST /kyc/submit');

    return this.kycService.submitKyc(req.user.id, validated as CreateKycDto);
  }

  @Get('status')
  getStatus(@Request() req: any) {
    return this.kycService.getKycStatus(req.user.id);
  }

  // 4 oct 2026 — fondasyon pou self-service pita (pa gen UI mobil/web ki
  // itilize l kounye a, admin/script rele l dirèkteman). KycApprovedGuard
  // garanti sèlman kont APPROVED ka korije adrès yo san re-soumèt tout KYC a.
  @Patch('address')
  @UseGuards(KycApprovedGuard)
  updateAddress(@Request() req: any, @Body() dto: UpdateAddressDto) {
    return this.kycService.applyCorrectedAddress(req.user.id, dto);
  }
}
