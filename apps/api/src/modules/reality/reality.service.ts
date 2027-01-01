import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { fitSurveyToModel, fitPlanToModel, wrapDegrees } from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import type { CreateCameraPointDto, SavePlacementDto, SavePoseDto, SaveRegistrationDto, SaveSurveyControlDto } from './dto/reality.dto';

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
    const [survey] = await this.db.withTenant(companyId, sql => sql`
      SELECT points, a, b, tx, tz, dy, rms_error_m, updated_at FROM survey_registrations
      WHERE model_id = ${rootId} AND project_id = ${projectId} AND company_id = ${companyId}
    `);
    return { rootModelId: rootId, registrations, poses, survey: survey ?? null };
  }

  private async cameraLocation(companyId: string, projectId: string, locationId: string) {
    const [loc] = await this.db.withTenant(companyId, sql => sql`
      SELECT l.id FROM locations l
      LEFT JOIN drawings d ON d.id = l.drawing_id
      LEFT JOIN levels lv ON lv.id = l.level_id
      LEFT JOIN buildings b ON b.id = lv.building_id
      WHERE l.id = ${locationId} AND l.company_id = ${companyId} AND l.archived_at IS NULL
        AND (b.project_id = ${projectId} OR d.project_id = ${projectId})
    `);
    if (!loc) throw new NotFoundException('Camera location not found.');
  }

  async savePlacement(companyId: string, projectId: string, locationId: string, dto: SavePlacementDto) {
    await this.cameraLocation(companyId, projectId, locationId);
    const height = dto.cameraHeightM !== undefined;
    const point = dto.modelPoint !== undefined;
    const survey = dto.survey !== undefined;
    if (!height && !point && !survey) throw new BadRequestException('Nothing to change.');
    const rootId = dto.modelPoint ? await this.rootModelId(companyId, projectId, dto.modelPoint.modelId) : null;
    const p = dto.modelPoint;
    const s = dto.survey;
    await this.db.withTenant(companyId, sql => sql`
      UPDATE locations SET
        camera_height_m = CASE WHEN ${height} THEN ${dto.cameraHeightM ?? null}::float8 ELSE camera_height_m END,
        model_id = CASE WHEN ${point} THEN ${rootId}::uuid ELSE model_id END,
        model_x  = CASE WHEN ${point} THEN ${p?.x ?? null}::float8 ELSE model_x END,
        model_y  = CASE WHEN ${point} THEN ${p?.y ?? null}::float8 ELSE model_y END,
        model_z  = CASE WHEN ${point} THEN ${p?.z ?? null}::float8 ELSE model_z END,
        survey_e = CASE WHEN ${survey} THEN ${s?.easting ?? null}::float8 ELSE survey_e END,
        survey_n = CASE WHEN ${survey} THEN ${s?.northing ?? null}::float8 ELSE survey_n END,
        survey_z = CASE WHEN ${survey} THEN ${s?.elevation ?? null}::float8 ELSE survey_z END
      WHERE id = ${locationId} AND company_id = ${companyId}
    `);
    return { locationId };
  }

  // A camera point placed straight into the model, for a floor that has no plan page.
  async createCameraPoint(companyId: string, projectId: string, dto: CreateCameraPointDto) {
    const rootId = await this.rootModelId(companyId, projectId, dto.modelPoint.modelId);
    const [level] = await this.db.withTenant(companyId, sql => sql`
      SELECT 1 FROM levels lv JOIN buildings b ON b.id = lv.building_id
      WHERE lv.id = ${dto.levelId} AND b.project_id = ${projectId} AND b.company_id = ${companyId}
    `);
    if (!level) throw new NotFoundException('Floor not found.');
    const { x, y, z } = dto.modelPoint;
    const [loc] = await this.db.withTenant(companyId, sql => sql`
      INSERT INTO locations (company_id, level_id, name, pin_purpose, model_id, model_x, model_y, model_z)
      VALUES (${companyId}, ${dto.levelId}, ${dto.name.trim()}, 'camera_location', ${rootId}, ${x}, ${y}, ${z})
      RETURNING id
    `);
    return { locationId: loc.id as string };
  }

  async savePlanHeading(companyId: string, projectId: string, captureId: string, headingDeg: number | null) {
    const [capture] = await this.db.withTenant(companyId, sql => sql`
      SELECT capture_type FROM captures WHERE id = ${captureId} AND project_id = ${projectId} AND company_id = ${companyId}
    `);
    if (!capture) throw new NotFoundException('Capture not found.');
    if (capture.captureType !== 'photo_360') throw new BadRequestException('Only a 360° photo has a viewing direction.');
    const heading = headingDeg === null ? null : wrapDegrees(headingDeg);
    await this.db.withTenant(companyId, sql => sql`
      UPDATE captures SET plan_heading_deg = ${heading}, updated_at = NOW() WHERE id = ${captureId} AND company_id = ${companyId}
    `);
    return { captureId, planHeadingDeg: heading };
  }

  async saveSurveyControl(companyId: string, projectId: string, userId: string, dto: SaveSurveyControlDto) {
    const rootId = await this.rootModelId(companyId, projectId, dto.modelId);
    let fit: ReturnType<typeof fitSurveyToModel>;
    try {
      fit = fitSurveyToModel(dto.points);
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }
    const points = JSON.parse(JSON.stringify(dto.points)) as Array<{ easting: number; northing: number }>;
    await this.db.withTenant(companyId, sql => sql`
      INSERT INTO survey_registrations (model_id, company_id, project_id, points, a, b, tx, tz, dy, rms_error_m, created_by)
      VALUES (${rootId}, ${companyId}, ${projectId}, ${sql.json(points)}, ${fit.a}, ${fit.b}, ${fit.tx}, ${fit.tz}, ${fit.dy}, ${fit.rmsErrorM}, ${userId})
      ON CONFLICT (model_id) DO UPDATE SET
        points = EXCLUDED.points, a = EXCLUDED.a, b = EXCLUDED.b, tx = EXCLUDED.tx, tz = EXCLUDED.tz,
        dy = EXCLUDED.dy, rms_error_m = EXCLUDED.rms_error_m, updated_at = NOW()
    `);
    return fit;
  }

  async deleteSurveyControl(companyId: string, projectId: string, modelId: string) {
    const rootId = await this.rootModelId(companyId, projectId, modelId);
    const result = await this.db.withTenant(companyId, sql => sql`
      DELETE FROM survey_registrations WHERE model_id = ${rootId} AND project_id = ${projectId} AND company_id = ${companyId}
    `);
    if (result.count === 0) throw new NotFoundException('No survey control is set for this model.');
    return { message: 'Survey control removed.' };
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
