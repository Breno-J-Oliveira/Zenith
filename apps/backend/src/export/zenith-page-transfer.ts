import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';

export const PAGE_EXPORT_VERSION = '1.1.0';

type PortableBlockType = 'heading' | 'text' | 'todo' | 'divider';

export interface PortableBlock {
  type: PortableBlockType;
  order: number;
  content: { text?: string; level?: number; checked?: boolean };
}

interface PortablePage {
  id: string;
  title?: string;
  icon?: string | null;
  parentId?: string | null;
  blocks: PortableBlock[];
}

export interface PageImportPlan {
  pages: PortablePage[];
  omittedLinks: boolean;
  omittedBlocks: boolean;
  errors: string[];
}

interface StoredBlock {
  type: string;
  order: number;
  content: string;
}

export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isPortableBlockType(type: unknown): type is PortableBlockType {
  return type === 'heading' || type === 'text' || type === 'todo' || type === 'divider';
}

function portableBlock(type: PortableBlockType, order: number, content: unknown): PortableBlock | null {
  if (!isJsonObject(content)) return null;
  if (type === 'divider') return { type, order, content: {} };
  if (typeof content.text !== 'string') return null;
  const text = content.text;
  if (type === 'heading') {
    const level = content.level ?? 1;
    if (typeof level !== 'number' || !Number.isInteger(level) || level < 1 || level > 6) return null;
    return { type, order, content: { text, level } };
  }
  if (type === 'todo') {
    const checked = content.checked ?? false;
    if (typeof checked !== 'boolean') return null;
    return { type, order, content: { text, checked } };
  }
  return { type, order, content: { text } };
}

export function exportPortableBlocks(source: StoredBlock[]) {
  const blocks: PortableBlock[] = [];
  for (const block of source) {
    if (!isPortableBlockType(block.type)) continue;
    try {
      const content: unknown = JSON.parse(block.content);
      const portable = portableBlock(block.type, block.order, content);
      if (portable) blocks.push(portable);
    } catch {
      // A prévia informa que o arquivo deixa de fora blocos incompatíveis.
    }
  }
  return { blocks, omittedBlocks: source.length - blocks.length };
}

type SourcePage = Record<string, unknown> & { id: string; title?: string; icon?: string | null };

export function planPageImport(source: SourcePage[]): PageImportPlan {
  const pages: PortablePage[] = [];
  const errors = new Set<string>();
  let omittedLinks = false;
  let omittedBlocks = false;

  for (const page of source) {
    const { id, title, icon } = page;
    if (page.parentId != null && (typeof page.parentId !== 'string' || !page.parentId.trim())) {
      errors.add('Uma página tem um identificador de página superior inválido.');
      continue;
    }
    if (page.blocks !== undefined && !Array.isArray(page.blocks)) {
      errors.add('Os blocos de uma página precisam estar em uma lista.');
      continue;
    }

    const parentId = typeof page.parentId === 'string' ? page.parentId : null;
    const blocks = Array.isArray(page.blocks) ? page.blocks : [];
    const supported: PortableBlock[] = [];
    for (const block of blocks) {
      if (!isJsonObject(block) || typeof block.type !== 'string') {
        errors.add('Uma página contém um bloco inválido.');
        continue;
      }
      if (!isPortableBlockType(block.type)) {
        omittedBlocks = true;
        continue;
      }
      const order = block.order;
      if (typeof order !== 'number' || !Number.isInteger(order) || order < -2147483648 || order > 2147483647) {
        errors.add('Uma página contém um bloco sem ordem válida.');
        continue;
      }
      const valid = portableBlock(block.type, order, block.content);
      if (valid) supported.push(valid);
      else errors.add('Uma página contém um bloco com conteúdo inválido.');
    }

    omittedLinks ||= page.omittedParent === true;
    omittedBlocks ||= typeof page.omittedBlocks === 'number' && page.omittedBlocks > 0;
    pages.push({ id, title, icon, parentId, blocks: supported.sort((a, b) => a.order - b.order) });
  }

  const pageIds = new Set(pages.map(page => page.id));
  const ordered: PortablePage[] = [];
  const children = new Map<string, PortablePage[]>();
  for (const page of pages) {
    if (page.parentId == null) {
      ordered.push(page);
    } else if (pageIds.has(page.parentId)) {
      const siblings = children.get(page.parentId) ?? [];
      siblings.push(page);
      children.set(page.parentId, siblings);
    } else {
      errors.add('Uma página referencia uma página superior que não está no arquivo.');
    }
  }

  for (let index = 0; index < ordered.length; index++) {
    for (const child of children.get(ordered[index].id) ?? []) ordered.push(child);
  }
  if (!errors.size && ordered.length !== pages.length) {
    errors.add('A hierarquia das páginas no arquivo contém um ciclo.');
  }

  return { pages: errors.size ? [] : ordered, omittedLinks, omittedBlocks, errors: [...errors] };
}

export async function restorePortablePages(tx: Prisma.TransactionClient, userId: string, pages: PortablePage[]) {
  const destinations = new Map(pages.map(page => {
    const digest = createHash('sha256').update(JSON.stringify([userId, page.id])).digest('hex');
    return [page.id, 'imported_' + digest];
  }));

  let restoredPages = 0;
  let restoredBlocks = 0;
  for (const entry of pages) {
    const id = destinations.get(entry.id)!;
    const existing = await tx.page.findUnique({ where: { id, userId }, select: { id: true } });
    if (existing) continue;

    await tx.page.create({
      data: {
        id,
        userId,
        title: entry.title,
        icon: entry.icon,
        parentId: entry.parentId == null ? null : destinations.get(entry.parentId)!,
        blocks: {
          create: entry.blocks.map((block, order) => ({ type: block.type, order, content: JSON.stringify(block.content) })),
        },
      },
    });
    restoredPages++;
    restoredBlocks += entry.blocks.length;
  }
  return { pages: restoredPages, blocks: restoredBlocks };
}
