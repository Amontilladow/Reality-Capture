'use strict';
/**
 * Independent KPI reference values for dashboard reconciliation. STAGING ONLY.
 * Written directly against the BASE TABLES (not the bi views) as the database owner under the application's own bypass flag,
 * so a dashboard number that agrees with it is checked by a second, separate route. Prints INDEPENDENT_KPI|name|value lines.
 */
const pgmod = require('postgres');
const postgres = pgmod.default || pgmod;

async function run() {
  const sql = postgres({ host: process.env.DB_HOST, port: parseInt(process.env.DB_PORT || '5432', 10), database: process.env.DB_NAME,
    username: process.env.DB_MIGRATOR_USER, password: process.env.DB_MIGRATOR_PASSWORD, ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false, max: 1, onnotice: () => {} });
  await sql.begin(async (tx) => {
    await tx`select set_config('app.system_bypass','true',true)`;
    const [c] = await tx`select (select id from companies where slug='syn-m4-pilot') pilot, (select id from companies where slug='syn-other-co') other`;
    console.log(`PILOT_COMPANY_ID=${c.pilot}`); console.log(`OTHER_COMPANY_ID=${c.other}`);
    const [k] = await tx`
      with d as (
        select sd.id, sd.project_id, coalesce(rv.workflow_status, sd.current_workflow_status)::text st, (sd.current_is_superseded or coalesce(rv.is_superseded,false)) sup,
               rv.m4_release_status rs, exists (select 1 from drawing_release_records r where r.revision_id = sd.current_revision_id and r.invalidated_at is null) has_rel
        from site_drawings sd left join site_drawing_revisions rv on rv.id = sd.current_revision_id where sd.company_id = ${c.pilot}),
      cur as (select * from d where not sup and st not in ('SUPERSEDED','WITHDRAWN')),
      rf as (select * from rfis where company_id = ${c.pilot} and status in ('open','submitted','under_review','awaiting_clarification')),
      isu as (select *, case when deadline = date_trunc('day', deadline at time zone 'UTC') at time zone 'UTC' then deadline + interval '1 day' - interval '1 second' else deadline end dl
              from issues where company_id = ${c.pilot} and status::text not in ('resolved','closed','void')),
      ib as (select * from site_drawing_import_batches where company_id = ${c.pilot})
      select
        (select count(*) from projects where company_id=${c.pilot} and status='active')::int "Active projects",
        (select count(*) from d)::int "All register drawings",
        (select count(*) from cur)::int "Current drawings",
        (select count(*) from cur where st in ('APPROVED','APPROVED_WITH_COMMENTS','APPROVED_FOR_CONSTRUCTION'))::int "Consultant approved",
        (select count(*) from cur where st in ('APPROVED','APPROVED_WITH_COMMENTS','APPROVED_FOR_CONSTRUCTION') and not (rs = 'RELEASED' and has_rel))::int "Approved, awaiting M4 release",
        (select count(*) from cur where rs = 'RELEASED' and has_rel)::int "M4 released",
        (select count(*) from cur where st in ('REJECTED','REVISE_RESUBMIT'))::int "Rejected or revise/resubmit (supporting)",
        (select count(*) from cur where st = 'UNDER_REVIEW')::int "Under consultant review (supporting)",
        (select count(*) from cur where st not in ('APPROVED','APPROVED_WITH_COMMENTS','APPROVED_FOR_CONSTRUCTION','REJECTED','REVISE_RESUBMIT','UNDER_REVIEW'))::int "Unknown status (supporting)",
        (select count(*) from d where not (not sup and st not in ('SUPERSEDED','WITHDRAWN')))::int "Superseded or withdrawn",
        (select count(*) from rf)::int "Open RFIs",
        (select count(*) from rf where due_date < now())::int "Overdue RFIs",
        (select count(*) from isu)::int "Open issues",
        (select count(*) from isu where dl < now())::int "Overdue issues",
        (select count(*) from isu where priority::text = 'critical')::int "Critical issues",
        ((select count(*) from rf where due_date < now()) + (select count(*) from isu where dl < now()))::int "Overdue items",
        ((select count(*) from rf where priority::text in ('critical','high')) + (select count(*) from isu where priority::text in ('critical','high')))::int "Critical or high items",
        ((select count(*) from rf) + (select count(*) from isu))::int "Open items",
        ((select count(*) from rf where assigned_to is null) + (select count(*) from isu where assigned_to is null))::int "Unassigned items (supporting)",
        (select count(*) from ib)::int "Import batches",
        (select coalesce(sum(file_count),0) from ib)::int "Files processed",
        (select count(*) from ib where status::text='COMPLETED')::int "Successful",
        (select count(*) from ib where status::text='PARTIAL')::int "Partial",
        (select count(*) from ib where status::text='FAILED')::int "Failed",
        (select round(100.0 * count(*) filter (where status::text='COMPLETED') / nullif(count(*) filter (where status::text in ('COMPLETED','PARTIAL','FAILED')),0), 1) from ib)::float "Success rate % (finished batches)",
        (select round(100.0 * count(*) filter (where status::text='FAILED') / nullif(count(*) filter (where status::text in ('COMPLETED','PARTIAL','FAILED')),0), 1) from ib)::float "Failure rate % (finished batches)",
        (select round(avg(extract(epoch from (finished_at - started_at)))::numeric, 1) from ib where started_at is not null and finished_at is not null)::float "Average processing seconds"`;
    for (const [name, v] of Object.entries(k)) console.log(`INDEPENDENT_KPI|${name}|${v}`);
    const g = await tx`select p.name project_name,
        count(*) filter (where not sup and st not in ('SUPERSEDED','WITHDRAWN'))::int current_drawings,
        count(*) filter (where not sup and st not in ('SUPERSEDED','WITHDRAWN') and rs='RELEASED' and has_rel)::int m4_released
      from (select sd.project_id, coalesce(rv.workflow_status, sd.current_workflow_status)::text st, (sd.current_is_superseded or coalesce(rv.is_superseded,false)) sup, rv.m4_release_status rs,
              exists (select 1 from drawing_release_records r where r.revision_id = sd.current_revision_id and r.invalidated_at is null) has_rel
            from site_drawings sd left join site_drawing_revisions rv on rv.id = sd.current_revision_id where sd.company_id = ${c.pilot}) x
      join projects p on p.id = x.project_id group by p.name order by p.name`;
    console.log('INDEPENDENT_GROUP|drawings by project|' + JSON.stringify(g));
  });
  await sql.end();
}
module.exports = { run };
if (require.main === module) run().catch((e) => { console.error(e.message); process.exit(1); });
