import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { fitPlanToModel, wrapDegrees } from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import type { SavePoseDto, SaveRegistrationDto } from './dto/reality.dto';

// BIM + Reality: how floor plans and panoramas line up with a model, and which issues have a place in it.
// A registration belongs to the model's first upload (root), so versions saved by the model editor keep it:
// editing elements does not move the model's origin.
@Injectable()
export class RealityService {
  constructor(private readonly db: DatabaseService) {}

  private async rootModelId(companyId: string, projectId: string, modelId: string): Promise<string> {
    const [row] = await this.db.withTenant(companyId, sql => sql`
      SELECT COALESCE(root_model_id, id) AS root_id FROM bim_models
      WHERE id = ${modelId} AND project_id = ${projectId} AND company_id = ${companyId}
    `);
    if (!row) throw new NotFoundException('BIM model not found.');
    return row.rootId as string;
  }

  async getAlignment(companyId: string, projectId: string, modelId: string) {
    const rootId = await this.rootModelId(companyId, projectId, modelId);
    const registrations = await this.db.withTenant(companyId, sql => sql`
      SELECT r.id, r.model_id, r.drawing_id, d.title AS drawing_title, r.page_number, r.page_aspect, r.points,
             r.a, r.b, r.tx, r.tz, r.floor_y, r.camera_height_m, r.rms_error_m, r.updated_at
      FROM plan_registrations r JOIN drawings d ON d.id = r.drawing_id
      WHERE r.model_id = ${rootId} AND r.project_id = ${projectId} AND r.company_id = ${companyId}
      ORDER BY d.title, r.page_number
    `);
    const poses = await this.db.withTenant(companyId, sql => sql`
      SELECT cp.capture_id, cp.yaw_deg::float8 AS yaw_offset_deg
      FROM capture_points cp JOIN captures c ON c.id = cp.capture_id
      WHERE cp.model_id = ${rootId} AND c.project_id = ${projectId} AND cp.company_id = ${companyId}
    `);
    return { rootModelId: rootId, registrations, poses };
  }

  async saveRegistration(companyId: string, projectId: string, userId: string, dto: SaveRegistrationDto) {
    const rootId = await this.rootModelId(companyId, projectId, dto.modelId);
    const [drawing] = await this.db.withTenant(companyId, sql => sql`
      SELECT 1 FROM drawings WHERE id = ${dto.drawingId} AND project_id = ${projectId} AND company_id = ${companyId}
    `);
    if (!drawing) throw new NotFoundException('Floor plan not found.');

    let fit: ReturnType<typeof fitPlanToModel>;
    try {
      // The transform is always computed here from the points, never taken from the client.
      fit = fitPlanToModel(dto.points, dto.pageAspect);
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }
    const points = JSON.parse(JSON.stringify(dto.points)) as Array<{ planX: number; planY: number; model: { x: number; y: number; z: number } }>;

    const [saved] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO plan_registrations (
        company_id, project_id, model_id, drawing_id, page_number, page_aspect, points,
        a, b, tx, tz, floor_y, camera_height_m, rms_error_m, created_by
      ) VALUES (
        ${companyId}, ${projectId}, ${rootId}, ${dto.drawingId}, ${dto.pageNumber}, ${dto.pageAspect}, ${sql.json(points)},
        ${fit.a}, ${fit.b}, ${fit.tx}, ${fit.tz}, ${dto.floorY ?? fit.floorY}, ${dto.cameraHeightM}, ${fit.rmsErrorM}, ${userId}
      )
      ON CONFLICT (model_id, drawing_id, page_number) DO UPDATE SET
        page_aspect = EXCLUDED.page_aspect, points = EXCLUDED.points, a = EXCLUDED.a, b = EXCLUDED.b,
        tx = EXCLUDED.tx, tz = EXCLUDED.tz, floor_y = EXCLUDED.floor_y, camera_height_m = EXCLUDED.camera_height_m,
        rms_error_m = EXCLUDED.rms_error_m, updated_at = NOW()
      RETURNING *
    `);
    return saved;
  }

  async deleteRegistration(companyId: string, projectId: string, id: string) {
    const result = await this.db.withTenant(companyId, sql => sql`
      DELETE FROM plan_registrations WHERE id = ${id} AND project_id = ${projectId} AND company_id = ${companyId}
    `);
    if (result.count === 0) throw new NotFoundException('Registration not found.');
    return { message: 'Registration removed.' };
  }

  async savePose(companyId: string, projectId: string, captureId: string, dto: SavePoseDto) {
    const rootId = await this.rootModelId(companyId, projectId, dto.modelId);
    const [capture] = await this.db.withTenant(companyId, sql => sql`
      SELECT capture_type FROM captures WHERE id = ${captureId} AND project_id = ${projectId} AND company_id = ${companyId}
    `);
    if (!capture) throw new NotFoundException('Capture not found.');
    if (capture.captureType !== 'photo_360') throw new BadRequestException('Only a 360° photo can be aligned by direction.');
    const yaw = wrapDegrees(dto.yawOffsetDeg);
    await this.db.withTenant(companyId, sql => sql`
      INSERT INTO capture_points (capture_id, company_id, model_id, yaw_deg)
      VALUES (${captureId}, ${companyId}, ${rootId}, ${yaw})
      ON CONFLICT (capture_id, model_id) WHERE model_id IS NOT NULL DO UPDATE SET yaw_deg = ${yaw}
    `);
    return { captureId, yawOffsetDeg: yaw };
  }

  // Issues that can be followed into the model or to a camera: by element, by location or by linked capture.
  async getIssueLinks(companyId: string, projectId: string) {
    return this.db.withTenant(companyId, sql => sql`
      SELECT i.id, i.issue_number, i.title, i.status, i.priority, i.location_id,
             e.ifc_guid AS element_guid, e.model_id AS element_model_id,
             COALESCE((
               SELECT json_agg(ic.capture_id) FROM issue_captures ic WHERE ic.issue_id = i.id
             ), '[]'::json) AS capture_ids
      FROM issues i
      LEFT JOIN bim_elements e ON e.id = i.element_id
      WHERE i.project_id = ${projectId} AND i.company_id = ${companyId}
        AND (i.element_id IS NOT NULL OR i.location_id IS NOT NULL
             OR EXISTS (SELECT 1 FROM issue_captures ic WHERE ic.issue_id = i.id))
      ORDER BY (i.status = 'closed'), i.created_at DESC
      LIMIT 300
    `);
  }
}
