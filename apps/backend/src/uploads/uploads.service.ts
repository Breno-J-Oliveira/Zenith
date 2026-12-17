import { BadRequestException, Injectable, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, promises as fs } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

const STORAGE_FILENAME = /^\d+-[a-f0-9]{16}\.[a-z0-9]{1,8}$/;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const jpegSignature = Buffer.from('ffd8ff', 'hex');
const pendingByDirectory = new Map<string, Promise<void>>();

function detectType(buffer: Buffer) {
  if (buffer.subarray(0, 8).equals(pngSignature)) return { extension: 'png', mimeType: 'image/png' };
  if (buffer.subarray(0, 3).equals(jpegSignature)) return { extension: 'jpg', mimeType: 'image/jpeg' };

  const gif = buffer.toString('latin1', 0, 6);
  if (gif === 'GIF87a' || gif === 'GIF89a') return { extension: 'gif', mimeType: 'image/gif' };
  if (buffer.toString('latin1', 0, 4) === 'RIFF' && buffer.toString('latin1', 8, 12) === 'WEBP') {
    return { extension: 'webp', mimeType: 'image/webp' };
  }
  if (buffer.toString('latin1', 0, 5) === '%PDF-') return { extension: 'pdf', mimeType: 'application/pdf' };
  return null;
}

function storageDirectories(): { primary: string; legacy?: string } {
  const configured = process.env.UPLOADS_DIR?.trim();
  if (configured) {
    if (!isAbsolute(configured)) throw new Error('UPLOADS_DIR deve ser um caminho absoluto.');
    return { primary: resolve(configured) };
  }
  if (process.env.NODE_ENV === 'production') throw new Error('UPLOADS_DIR é obrigatório em produção.');

  let directory = __dirname;
  while (!existsSync(join(directory, 'prisma', 'schema.prisma'))) {
    const parent = dirname(directory);
    if (parent === directory) throw new Error('Não foi possível localizar apps/backend para definir o diretório de uploads.');
    directory = parent;
  }
  return {
    primary: join(directory, 'uploads'),
    // A versão anterior também gravava neste caminho quando iniciada a partir de apps/backend.
    legacy: join(directory, 'apps', 'backend', 'uploads'),
  };
}

function quotaLimit(name: 'UPLOADS_MAX_BYTES' | 'UPLOADS_MAX_FILES', fallback: number): number {
  const configured = process.env[name];
  if (configured === undefined) return fallback;
  const value = Number(configured);
  if (!/^\d+$/.test(configured) || !Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${name} deve ser um número inteiro positivo.`);
  }
  return value;
}

@Injectable()
export class UploadsService {
  private readonly storage = storageDirectories();
  private readonly maxAccountBytes = quotaLimit('UPLOADS_MAX_BYTES', 100 * 1024 * 1024);
  private readonly maxAccountFiles = quotaLimit('UPLOADS_MAX_FILES', 200);

  async saveFile(
    userId: string,
    buffer: Buffer,
    _originalName: string,
    _mimeType: string,
  ): Promise<{ url: string; filename: string; size: number; mimeType: string }> {
    if (buffer.length > MAX_FILE_BYTES) {
      throw new PayloadTooLargeException('O arquivo excede o limite de 10 MiB.');
    }
    const type = detectType(buffer);
    if (!type) {
      throw new BadRequestException('Conteúdo de arquivo não suportado. Envie PNG, JPEG, GIF, WebP ou PDF.');
    }

    const directories = this.directoriesFor(userId);
    const [directory] = directories;
    return this.withAccountStorage(directory, async () => {
      await this.checkQuota(directories, buffer.length);
      await fs.mkdir(directory, { recursive: true });
      const hash = randomBytes(8).toString('hex');
      const filename = `${Date.now()}-${hash}.${type.extension}`;
      const staging = join(directory, `.${filename}.tmp`);

      try {
        await fs.writeFile(staging, buffer, { flag: 'wx' });
        await fs.rename(staging, join(directory, filename));
      } finally {
        await fs.rm(staging, { force: true });
      }
      return { url: `/uploads/${filename}`, filename, size: buffer.length, mimeType: type.mimeType };
    });
  }

  async readFile(userId: string, filename: string): Promise<{ buffer: Buffer; mimeType: string }> {
    if (!STORAGE_FILENAME.test(filename)) throw new NotFoundException('Arquivo não encontrado');

    for (const directory of this.directoriesFor(userId)) {
      try {
        const buffer = await fs.readFile(join(directory, filename));
        const type = detectType(buffer);
        if (!type) throw new NotFoundException('Arquivo não encontrado');
        return { buffer, mimeType: type.mimeType };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    throw new NotFoundException('Arquivo não encontrado');
  }

  async removeAccountFiles(userId: string): Promise<void> {
    return this.removeAccountFilesByHash(createHash('sha256').update(userId).digest('hex'));
  }

  async removeAccountFilesByHash(hash: string): Promise<void> {
    if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('Identificador de armazenamento inválido.');
    const directories = this.directoriesForHash(hash);
    await this.withAccountStorage(directories[0], async () => {
      for (const directory of directories) await fs.rm(directory, { recursive: true, force: true });
    });
  }

  private directoriesFor(userId: string): string[] {
    const owner = createHash('sha256').update(userId).digest('hex');
    return this.directoriesForHash(owner);
  }

  private directoriesForHash(owner: string): string[] {
    const { primary, legacy } = this.storage;
    return legacy ? [join(primary, owner), join(legacy, owner)] : [join(primary, owner)];
  }

  private async checkQuota(directories: string[], incomingBytes: number): Promise<void> {
    let count = 0;
    let bytes = incomingBytes;
    for (const directory of directories) {
      const entries = await fs.readdir(directory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });

      for (const entry of entries) {
        if (!entry.isFile() || !STORAGE_FILENAME.test(entry.name)) continue;
        count++;
        bytes += (await fs.stat(join(directory, entry.name))).size;
      }
    }
    if (count >= this.maxAccountFiles || bytes > this.maxAccountBytes) {
      throw new PayloadTooLargeException(
        `Cota de uploads da conta excedida. Limites: ${this.maxAccountFiles} arquivos e ${this.maxAccountBytes} bytes.`,
      );
    }
  }

  private async withAccountStorage<T>(directory: string, action: () => Promise<T>): Promise<T> {
    const previous = pendingByDirectory.get(directory);
    let release!: () => void;
    const current = new Promise<void>((resolve) => { release = resolve; });
    pendingByDirectory.set(directory, current);

    try {
      await previous;
      return await action();
    } finally {
      release();
      if (pendingByDirectory.get(directory) === current) pendingByDirectory.delete(directory);
    }
  }
}
