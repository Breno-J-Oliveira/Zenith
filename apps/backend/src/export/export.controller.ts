import {
  Controller, Get, Post, Body, Res, UseInterceptors, UploadedFile,
  HttpCode, HttpStatus, BadRequestException, PayloadTooLargeException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { CurrentUser, ZenithUser } from '../auth/current-user.decorator';
import { ExportService } from './export.service';
import { ImportService } from './import.service';

const MAX_IMPORT_BYTES = 20 * 1024 * 1024;
const importUploadOptions = { limits: { fileSize: MAX_IMPORT_BYTES + 1 } };

interface ImportUpload {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
}

function requireImportUpload(file: ImportUpload | undefined): ImportUpload {
  if (!file) throw new BadRequestException('Arquivo não enviado (campo "file" obrigatório)');
  if (file.size > MAX_IMPORT_BYTES) {
    throw new PayloadTooLargeException('O arquivo excede o limite de 20 MB');
  }
  return file;
}

@Controller('export')
export class ExportController {
  constructor(
    private readonly exportService: ExportService,
    private readonly importService: ImportService,
  ) {}

  /**
   * GET /export/json — retorna o JSON completo do usuário.
   * Pode ser baixado pelo browser.
   */
  @Get('json')
  async exportJson(
    @CurrentUser() user: ZenithUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const data = await this.exportService.exportAllAsJson(user.id);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="zenith-export-${new Date().toISOString().split('T')[0]}.json"`,
    );
    return data;
  }

  /**
   * GET /export/csv — retorna o CSV tabular dos databases.
   */
  @Get('csv')
  async exportCsv(
    @CurrentUser() user: ZenithUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const csv = await this.exportService.exportAllAsCsv(user.id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="zenith-export-${new Date().toISOString().split('T')[0]}.csv"`,
    );
    return csv;
  }

  /**
   * POST /export/import — recebe arquivo JSON ou CSV (multipart/form-data, campo "file")
   * e importa os dados no banco.
   */
  @Post('import/preview')
  @UseInterceptors(FileInterceptor('file', importUploadOptions))
  @HttpCode(HttpStatus.OK)
  previewImport(@CurrentUser() user: ZenithUser, @UploadedFile() file?: ImportUpload) {
    const upload = requireImportUpload(file);
    return this.importService.previewForAccount(user.id, upload.buffer, upload.originalname, upload.mimetype);
  }

  @Post('import')
  @UseInterceptors(FileInterceptor('file', importUploadOptions))
  @HttpCode(HttpStatus.OK)
  async importFile(
    @CurrentUser() user: ZenithUser,
    @UploadedFile() file?: ImportUpload,
  ) {
    const upload = requireImportUpload(file);
    return this.importService.importFile(user.id, upload.buffer, upload.originalname, upload.mimetype);
  }
}
