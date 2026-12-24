import { BadRequestException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { TransactionSql } from 'postgres';
import {
  SITE_DRAWING_UNGROUPED_PACKAGE_KEY, naturalCompare,
  type SiteDrawingPackageCategory, type SiteDrawingPackageList, type SiteDrawingWithCurrentRevision,
} from '@engineeringos/types';
import { DatabaseService } from '../../../database/database.service';
import { SiteDrawingsService } from '../site-drawings.service';
import { groupLogicalDrawings, loadRegisterMembers } from '../logical-register';
import {
  buildPackageGroups, hasActiveFilters, matchingDrawings, packageDisplayName, sortPackages, summarisePackage,
  type BatchInfo, type PackageGroup, type PackageMeta, type PackageViewFilters,
} from './package-grouping';

// Default categories, offered the first time a company opens the package view. They are ordinary rows that can
// be renamed, added to or switched off; nothing in the code depends on any of these names.
export const DEFAULT_PACKAGE_CATEGORIES: ReadonlyArray<{ groupName: string; names: readonly string[] }> = [
  { groupName: 'Structural / Civil', names: ['Columns', 'Beams', 'Slabs', 'Foundations', 'Retaining Walls', 'Excavation', 'Infrastructure'] },
  { groupName: 'Architectural', names: ['Floor Plans', 'Elevations', 'Sections', 'Details', 'Finishes'] },
  { groupName: 'MEP', names: ['HVAC', 'Plumbing', 'Drainage', 'Firefighting', 'Electrical', 'ELV'] },
  { groupName: 'Other Documents', names: ['Design Calculations', 'Structural Calculations', 'Method Statements', 'Specifications', 'Reports', 'Other Technical Documents'] },
];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface BatchRow { id: string; originalFilename: string; createdAt: Date; sourceSystem: string; status: string; uploaderName: string | null;
  fileCount: number; createdCount: number; revisionCount: number; skippedCount: number; errorCount: number }
interface CategoryRow { id: string; name: string; groupName: string; sortOrder: number; isActive: boolean }

// Read-side package view. NOTHING here writes to site_drawings, site_drawing_revisions or the import batch
// tables, and nothing here is called by the extraction pipeline: a package is derived from data the extractor
// already stores (the first revision's import_batch_id). The only writes are the optional package name and
// category (migration 128 tables), which no other code reads.
@Injectable()
export class SiteDrawingPackagesService {
  constructor(private readonly db: DatabaseService, private readonly drawings: SiteDrawingsService) {}

  private async assertProject(companyId: string, projectId: string): Promise<void> {
    const [p] = await this.db.withTenant(companyId, (sql) => sql`SELECT id FROM projects WHERE id = ${projectId} AND company_id = ${companyId}`);
    if (!p) throw new NotFoundException(`Project ${projectId} not found.`);
  }

  private async metadataAvailable(sql: TransactionSql): Promise<boolean> {
    const [r] = await sql<{ ok: boolean }[]>`
      SELECT (to_regclass('site_drawing_packages') IS NOT NULL AND to_regclass('site_drawing_package_categories') IS NOT NULL) AS ok`;
    return Boolean(r?.ok);
  }

  // Everything the package view needs, from existing data. One pass; used by both list and detail.
  private async loadModel(sql: TransactionSql, projectId: string, search: string | null): Promise<{ packages: PackageGroup[]; metadataAvailable: boolean }> {
    const groups = groupLogicalDrawings(await loadRegisterMembers(sql, projectId, search));
    const origins = await sql<{ drawingId: string; importBatchId: string | null }[]>`
      SELECT DISTINCT ON (r.drawing_id) r.drawing_id, r.import_batch_id
      FROM site_drawing_revisions r WHERE r.project_id = ${projectId}
      ORDER BY r.drawing_id, r.created_at, r.id`;
    const batches = await sql<BatchRow[]>`
      SELECT b.id, b.original_filename, b.created_at, b.source_system, b.status,
             b.file_count, b.created_count, b.revision_count, b.skipped_count, b.error_count,
             NULLIF(btrim(concat_ws(' ', u.first_name, u.last_name)), '') AS uploader_name
      FROM site_drawing_import_batches b LEFT JOIN users u ON u.id = b.uploaded_by
      WHERE b.project_id = ${projectId}`;
    const metadataAvailable = await this.metadataAvailable(sql);
    const metaByBatch = new Map<string, PackageMeta>();
    if (metadataAvailable) {
      const metas = await sql<{ importBatchId: string; name: string | null; categoryId: string | null; categoryName: string | null; categoryGroup: string | null }[]>`
        SELECT p.import_batch_id, p.name, p.category_id, c.name AS category_name, c.group_name AS category_group
        FROM site_drawing_packages p LEFT JOIN site_drawing_package_categories c ON c.id = p.category_id
        WHERE p.project_id = ${projectId}`;
      for (const m of metas) metaByBatch.set(m.importBatchId, { name: m.name, categoryId: m.categoryId, categoryName: m.categoryName, categoryGroup: m.categoryGroup });
    }
    const packages = buildPackageGroups(
      groups, new Map(origins.map((o) => [o.drawingId, o.importBatchId])),
      batches.map((b): BatchInfo => ({ ...b, createdAt: new Date(b.createdAt) })), metaByBatch,
    );
    return { packages, metadataAvailable };
  }

  async listPackages(companyId: string, projectId: string, filters: PackageViewFilters, page = 1, perPage = 20): Promise<SiteDrawingPackageList> {
    await this.assertProject(companyId, projectId);
    const per = Math.min(100, Math.max(1, perPage));
    const pg = Math.max(1, page);
    return this.db.withTenant(companyId, async (sql) => {
      const { packages, metadataAvailable } = await this.loadModel(sql, projectId, filters.search?.trim() || null);
      const filtered = hasActiveFilters(filters);
      const summaries = packages.flatMap((pkg) => {
        const matched = matchingDrawings(pkg, filters);
        // The "not from an upload" bucket is shown only when it holds something; an upload with nothing
        // registered yet (still processing, or every file failed) is shown when no filter is active.
        if (pkg.key === SITE_DRAWING_UNGROUPED_PACKAGE_KEY && pkg.drawings.length === 0) return [];
        if (filtered && matched.length === 0) return [];
        return [summarisePackage(pkg, matched)];
      });
      const sorted = sortPackages(summaries);
      return { packages: sorted.slice((pg - 1) * per, pg * per), total: sorted.length, metadataAvailable };
    });
  }

  // Every drawing of the named packages (their representative drawing ids, exactly the rows the package view
  // lists), for the bulk status change. Read-only.
  async drawingIdsForPackages(companyId: string, projectId: string, keys: string[]): Promise<string[]> {
    for (const k of keys) {
      if (k !== SITE_DRAWING_UNGROUPED_PACKAGE_KEY && !UUID_RE.test(k)) throw new BadRequestException(`Invalid package key "${k.slice(0, 40)}".`);
    }
    await this.assertProject(companyId, projectId);
    return this.db.withTenant(companyId, async (sql) => {
      const { packages } = await this.loadModel(sql, projectId, null);
      const wanted = new Set(keys);
      const found = packages.filter((p) => wanted.has(p.key));
      if (found.length !== wanted.size) throw new NotFoundException('One of the selected packages was not found in this project.');
      return found.flatMap((p) => p.drawings.map((g) => g.representative.id));
    });
  }

  // Every drawing of one package, sorted by drawing number, and the package's display name: the input of the
  // merged package PDF. Read-only.
  async packageForMergedDownload(companyId: string, projectId: string, key: string): Promise<{ ids: string[]; packageName: string }> {
    if (key !== SITE_DRAWING_UNGROUPED_PACKAGE_KEY && !UUID_RE.test(key)) throw new BadRequestException('Invalid package key.');
    await this.assertProject(companyId, projectId);
    return this.db.withTenant(companyId, async (sql) => {
      const { packages } = await this.loadModel(sql, projectId, null);
      const pkg = packages.find((p) => p.key === key);
      if (!pkg) throw new NotFoundException('Package not found.');
      const ids = [...pkg.drawings]
        .sort((a, b) => naturalCompare(a.representative.drawingNumber, b.representative.drawingNumber))
        .map((g) => g.representative.id);
      return { ids, packageName: packageDisplayName(pkg) };
    });
  }

  async listPackageDrawings(
    companyId: string, projectId: string, key: string, filters: PackageViewFilters, page = 1, perPage = 100,
  ): Promise<{ drawings: SiteDrawingWithCurrentRevision[]; total: number; packageName: string }> {
    if (key !== SITE_DRAWING_UNGROUPED_PACKAGE_KEY && !UUID_RE.test(key)) throw new BadRequestException('Invalid package key.');
    await this.assertProject(companyId, projectId);
    const per = Math.min(200, Math.max(1, perPage));
    const pg = Math.max(1, page);
    const { ids, total, packageName } = await this.db.withTenant(companyId, async (sql) => {
      const { packages } = await this.loadModel(sql, projectId, filters.search?.trim() || null);
      const pkg = packages.find((p) => p.key === key);
      if (!pkg) throw new NotFoundException('Package not found.');
      const matched = matchingDrawings(pkg, filters)
        .sort((a, b) => a.representative.drawingNumber.localeCompare(b.representative.drawingNumber, 'en'));
      return { ids: matched.slice((pg - 1) * per, pg * per).map((g) => g.representative.id), total: matched.length, packageName: packageDisplayName(pkg) };
    });
    return { drawings: await this.drawings.getDrawingsWithCurrentRevision(companyId, projectId, ids), total, packageName };
  }

  // ── Categories (configurable, per company) ──────────────────────────────

  private async requireMetadata(sql: TransactionSql): Promise<void> {
    if (!(await this.metadataAvailable(sql))) {
      throw new ServiceUnavailableException({
        code: 'PACKAGE_METADATA_NOT_RELEASED',
        message: 'Package names and categories are not available yet: migration 128 has not been released on this database. Packages still list with their upload names.',
      });
    }
  }

  private async seedCategoriesIfEmpty(sql: TransactionSql, companyId: string): Promise<void> {
    const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM site_drawing_package_categories WHERE company_id = ${companyId}`;
    if (n > 0) return;
    let order = 0;
    for (const g of DEFAULT_PACKAGE_CATEGORIES) {
      for (const name of g.names) {
        await sql`INSERT INTO site_drawing_package_categories (company_id, name, group_name, sort_order)
                  VALUES (${companyId}, ${name}, ${g.groupName}, ${order++}) ON CONFLICT DO NOTHING`;
      }
    }
  }

  async listCategories(companyId: string, includeInactive = false): Promise<SiteDrawingPackageCategory[]> {
    return this.db.withTenant(companyId, async (sql) => {
      if (!(await this.metadataAvailable(sql))) return [];
      await this.seedCategoriesIfEmpty(sql, companyId);
      const rows = await sql<CategoryRow[]>`
        SELECT id, name, group_name, sort_order, is_active FROM site_drawing_package_categories
        WHERE company_id = ${companyId} AND (${includeInactive} OR is_active)
        ORDER BY sort_order, name`;
      return rows.map((r) => ({ id: r.id, name: r.name, groupName: r.groupName, sortOrder: r.sortOrder }));
    });
  }

  async createCategory(companyId: string, name: string, groupName?: string): Promise<SiteDrawingPackageCategory> {
    const clean = name.trim();
    if (!clean) throw new BadRequestException('A category needs a name.');
    return this.db.withTenant(companyId, async (sql) => {
      await this.requireMetadata(sql);
      await this.seedCategoriesIfEmpty(sql, companyId);
      const [existing] = await sql<CategoryRow[]>`
        SELECT id, name, group_name, sort_order, is_active FROM site_drawing_package_categories
        WHERE company_id = ${companyId} AND lower(name) = lower(${clean})`;
      if (existing) {
        if (!existing.isActive) await sql`UPDATE site_drawing_package_categories SET is_active = true WHERE id = ${existing.id}`;
        return { id: existing.id, name: existing.name, groupName: existing.groupName, sortOrder: existing.sortOrder };
      }
      const [{ next }] = await sql<{ next: number }[]>`SELECT COALESCE(max(sort_order), 0) + 1 AS next FROM site_drawing_package_categories WHERE company_id = ${companyId}`;
      const [row] = await sql<CategoryRow[]>`
        INSERT INTO site_drawing_package_categories (company_id, name, group_name, sort_order)
        VALUES (${companyId}, ${clean}, ${groupName?.trim() || 'Other'}, ${next}) RETURNING id, name, group_name, sort_order, is_active`;
      return { id: row.id, name: row.name, groupName: row.groupName, sortOrder: row.sortOrder };
    });
  }

  async updateCategory(companyId: string, categoryId: string, patch: { name?: string; groupName?: string; isActive?: boolean }): Promise<SiteDrawingPackageCategory> {
    return this.db.withTenant(companyId, async (sql) => {
      await this.requireMetadata(sql);
      const name = patch.name?.trim();
      if (patch.name !== undefined && !name) throw new BadRequestException('A category needs a name.');
      const [row] = await sql<CategoryRow[]>`
        UPDATE site_drawing_package_categories SET
          name = COALESCE(${name ?? null}, name), group_name = COALESCE(${patch.groupName?.trim() || null}, group_name),
          is_active = COALESCE(${patch.isActive ?? null}, is_active)
        WHERE id = ${categoryId} AND company_id = ${companyId}
        RETURNING id, name, group_name, sort_order, is_active`;
      if (!row) throw new NotFoundException('Category not found.');
      return { id: row.id, name: row.name, groupName: row.groupName, sortOrder: row.sortOrder };
    });
  }

  // ── Optional name and category of the package made by one upload ─────────

  async setPackageDetails(
    companyId: string, projectId: string, userId: string, batchId: string, input: { name?: string | null; categoryId?: string | null },
  ): Promise<{ name: string | null; categoryId: string | null }> {
    await this.assertProject(companyId, projectId);
    return this.db.withTenant(companyId, async (sql) => {
      await this.requireMetadata(sql);
      const [batch] = await sql`SELECT id FROM site_drawing_import_batches WHERE id = ${batchId} AND project_id = ${projectId}`;
      if (!batch) throw new NotFoundException('Package not found.');
      const [current] = await sql<{ name: string | null; categoryId: string | null }[]>`
        SELECT name, category_id FROM site_drawing_packages WHERE import_batch_id = ${batchId}`;
      const name = input.name === undefined ? (current?.name ?? null) : (input.name?.trim() || null);
      let categoryId = input.categoryId === undefined ? (current?.categoryId ?? null) : input.categoryId;
      if (categoryId) {
        const [c] = await sql`SELECT id FROM site_drawing_package_categories WHERE id = ${categoryId} AND company_id = ${companyId} AND is_active`;
        if (!c) throw new BadRequestException('That category does not exist or is switched off.');
      } else {
        categoryId = null;
      }
      await sql`
        INSERT INTO site_drawing_packages (company_id, project_id, import_batch_id, name, category_id, created_by)
        VALUES (${companyId}, ${projectId}, ${batchId}, ${name}, ${categoryId}, ${userId})
        ON CONFLICT (import_batch_id) DO UPDATE SET name = EXCLUDED.name, category_id = EXCLUDED.category_id, updated_at = now()`;
      return { name, categoryId };
    });
  }
}
