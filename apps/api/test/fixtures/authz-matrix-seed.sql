-- SYNTHETIC DATA ONLY. For the disposable local test database used by phase2-matrix.pg.spec.ts.
-- No real company, person, e-mail or identifier. Re-run by the spec before every test.
-- Isolated synthetic data for the scratch database only.
INSERT INTO companies (id,name,slug) VALUES
 ('11111111-1111-4111-8111-111111111111','Scratch Co A','scratch-a'),
 ('22222222-2222-4222-8222-222222222222','Scratch Co B','scratch-b');
-- users: id pattern aXX = company A, bXX = company B
INSERT INTO users (id,company_id,email,first_name,last_name,company_role) VALUES
 ('a0000000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','sa@a.test','S','A','super_admin'),
 ('a0000000-0000-4000-8000-000000000002','11111111-1111-4111-8111-111111111111','ch@a.test','C','H','chairman'),
 ('a0000000-0000-4000-8000-000000000003','11111111-1111-4111-8111-111111111111','gm@a.test','G','M','general_manager'),
 ('a0000000-0000-4000-8000-000000000004','11111111-1111-4111-8111-111111111111','em@a.test','E','M','engineering_manager'),
 ('a0000000-0000-4000-8000-000000000005','11111111-1111-4111-8111-111111111111','om@a.test','O','M','operations_manager'),
 ('a0000000-0000-4000-8000-000000000006','11111111-1111-4111-8111-111111111111','ca@a.test','C','A','company_admin'),
 ('a0000000-0000-4000-8000-000000000007','11111111-1111-4111-8111-111111111111','pm@a.test','P','M','project_manager'),
 ('a0000000-0000-4000-8000-000000000008','11111111-1111-4111-8111-111111111111','pj@a.test','P','J','civil_engineer'),
 ('a0000000-0000-4000-8000-000000000009','11111111-1111-4111-8111-111111111111','oe@a.test','O','E','civil_engineer'),
 ('a0000000-0000-4000-8000-00000000000a','11111111-1111-4111-8111-111111111111','td@a.test','T','D','technical_director'),
 ('a0000000-0000-4000-8000-00000000000b','11111111-1111-4111-8111-111111111111','pd@a.test','P','D','project_director'),
 ('a0000000-0000-4000-8000-00000000000c','11111111-1111-4111-8111-111111111111','bm@a.test','B','M','bim_manager'),
 ('b0000000-0000-4000-8000-000000000006','22222222-2222-4222-8222-222222222222','ca@b.test','C','B','company_admin'),
 ('b0000000-0000-4000-8000-000000000001','22222222-2222-4222-8222-222222222222','sa@b.test','S','B','super_admin');
-- projects: A1 (assigned), A2 (unassigned), A3 (grant-only), B1 (other company)
INSERT INTO projects (id,company_id,name,created_by) VALUES
 ('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1','11111111-1111-4111-8111-111111111111','A1','a0000000-0000-4000-8000-000000000001'),
 ('a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2','11111111-1111-4111-8111-111111111111','A2','a0000000-0000-4000-8000-000000000001'),
 ('a3a3a3a3-a3a3-4a3a-8a3a-a3a3a3a3a3a3','11111111-1111-4111-8111-111111111111','A3','a0000000-0000-4000-8000-000000000001'),
 ('b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1','22222222-2222-4222-8222-222222222222','B1','b0000000-0000-4000-8000-000000000006');
-- membership: PM and member on A1 only
INSERT INTO project_members (project_id,user_id,company_id,role) VALUES
 ('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1','a0000000-0000-4000-8000-000000000007','11111111-1111-4111-8111-111111111111','project_lead'),
 ('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1','a0000000-0000-4000-8000-000000000008','11111111-1111-4111-8111-111111111111','site_engineer');
-- explicit grant: ordinary employee on A3 only
INSERT INTO project_permission_grants (project_id,user_id,company_id,permission,granted_by) VALUES
 ('a3a3a3a3-a3a3-4a3a-8a3a-a3a3a3a3a3a3','a0000000-0000-4000-8000-000000000009','11111111-1111-4111-8111-111111111111','manage_issues','a0000000-0000-4000-8000-000000000001');
-- one issue per project
INSERT INTO issues (id,company_id,project_id,issue_type,title,created_by) VALUES
 (gen_random_uuid(),'11111111-1111-4111-8111-111111111111','a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1','defect','issue-A1','a0000000-0000-4000-8000-000000000001'),
 (gen_random_uuid(),'11111111-1111-4111-8111-111111111111','a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2','defect','issue-A2','a0000000-0000-4000-8000-000000000001'),
 (gen_random_uuid(),'11111111-1111-4111-8111-111111111111','a3a3a3a3-a3a3-4a3a-8a3a-a3a3a3a3a3a3','defect','issue-A3','a0000000-0000-4000-8000-000000000001'),
 (gen_random_uuid(),'22222222-2222-4222-8222-222222222222','b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1','defect','issue-B1','b0000000-0000-4000-8000-000000000006');
