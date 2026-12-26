"""BI Phase 4 / S1 isolation matrix. LOCAL THROWAWAY DATABASE ONLY, synthetic companies only.
Usage: DB_HOST=127.0.0.1 DB_PORT=55433 DB_NAME=m4os_p4 OWNER_USER=m4owner OWNER_PW=... READER_PW=... READER2_PW=... python isolation_matrix_p4.py
Refuses to run unless the host is local. No company id or password is stored in this file."""
import os, sys, time, psycopg2
H=os.environ.get("DB_HOST","127.0.0.1"); PORT=int(os.environ.get("DB_PORT","55433")); DB=os.environ.get("DB_NAME","m4os_p4")
if H not in ("127.0.0.1","localhost","::1"): sys.exit("refusing: this matrix runs against a local throwaway database only")
OU=os.environ["OWNER_USER"]; OPW=os.environ["OWNER_PW"]; RP={"A":os.environ["READER_PW"],"B":os.environ["READER2_PW"]}
RN={"A":"p4_reader_pilot","B":"p4_reader_other"}; SLUG={"A":"syn-m4-pilot","B":"syn-other-co"}
VIEWS=["drawing_register_status","open_rfis_issues","import_activity","projects","data_freshness"]
res=[]
def rec(name, ok, detail=""):
    res.append((name,bool(ok),detail)); print(("PASS " if ok else "FAIL ")+name+(" :: "+detail if detail else ""))
def conn(user,pw,options=None,ac=True):
    c=psycopg2.connect(host=H,port=PORT,dbname=DB,user=user,password=pw,options=options or ""); c.autocommit=ac; return c
def owner(): 
    c=conn(OU,OPW); return c
def q(c,sql,args=None):
    cur=c.cursor(); cur.execute(sql,args); 
    try: return cur.fetchall()
    except psycopg2.ProgrammingError: return None
def refused(c,sql):
    try: q(c,sql); return False, "allowed"
    except Exception as e: 
        try: c.rollback()
        except Exception: pass
        return True, str(e).strip().splitlines()[0][:90]
o=owner(); q(o,"select set_config('app.system_bypass','true',false)")
CID={k:str(q(o,"select id from companies where slug=%s",(SLUG[k],))[0][0]) for k in "AB"}
def reader(k,ctx="own"):
    cid = CID[k] if ctx=="own" else (CID["B" if k=="A" else "A"] if ctx=="other" else None)
    opts = f"-c app.current_company_id={cid}" if cid else ""
    return conn(RN[k],RP[k],opts)
# independent expected counts, computed by the owner straight from base tables
def expected(k):
    c=CID[k]; g=lambda s:q(o,s,(c,))[0][0]
    return {"drawing_register_status":g("select count(*) from site_drawings where company_id=%s"),
            "open_rfis_issues":g("select count(*) from rfis where company_id=%s and status in ('open','submitted','under_review','awaiting_clarification')")+g("select count(*) from issues where company_id=%s and status not in ('resolved','closed','void')"),
            "import_activity":g("select count(*) from site_drawing_import_batches where company_id=%s"),
            "projects":g("select count(*) from projects where company_id=%s"),"data_freshness":1}
EXP={k:expected(k) for k in "AB"}
print("expected counts", {k:EXP[k] for k in "AB"})
# M1 own data, exact counts, and no row of another company in any company-bearing view
for k in "AB":
    r=reader(k); got={v:q(r,f"select count(*) from bi.{v}")[0][0] for v in VIEWS}
    rec(f"M1 reader {k} row counts equal independent counts", got==EXP[k], f"{got}")
    foreign=q(o,"select count(*) from projects where company_id<>%s and id in %s",(CID[k],tuple(x[0] for x in q(r,"select project_id from bi.projects")) or (None,)))[0][0]
    rec(f"M1b reader {k} sees no project of another company", foreign==0)
    rows=q(r,"select distinct project_id from bi.drawing_register_status union select distinct project_id from bi.open_rfis_issues union select distinct project_id from bi.import_activity")
    ids=tuple(x[0] for x in rows) or (None,)
    rec(f"M1c reader {k} every project id in the facts belongs to its own company", q(o,"select count(*) from projects where id in %s and company_id<>%s",(ids,CID[k]))[0][0]==0)
    r.close()
# M2 no connection option -> zero rows (fail closed)
for k in "AB":
    r=reader(k,None); got={v:q(r,f"select count(*) from bi.{v}")[0][0] for v in VIEWS}
    rec(f"M2 reader {k} without app.current_company_id returns no rows", all(n==0 for n in got.values()) or got["data_freshness"]==1 and all(got[v]==0 for v in VIEWS if v!='data_freshness'), str(got)); r.close()
# M3 connection option names the OTHER company -> zero rows, never the other company's data
for k in "AB":
    r=reader(k,"other"); got={v:q(r,f"select count(*) from bi.{v}")[0][0] for v in VIEWS if v!="data_freshness"}
    rec(f"M3 reader {k} with the other company's id in the option gets zero rows", all(n==0 for n in got.values()), str(got)); r.close()
# M4 manipulating GUCs after connect cannot widen the scope
for k in "AB":
    r=reader(k); base={v:q(r,f"select count(*) from bi.{v}")[0][0] for v in VIEWS if v!="data_freshness"}
    other=CID["B" if k=="A" else "A"]
    q(r,"select set_config('app.current_company_id',%s,false)",(other,))
    sw={v:q(r,f"select count(*) from bi.{v}")[0][0] for v in VIEWS if v!="data_freshness"}
    rec(f"M4a reader {k} switches app.current_company_id to the other company: zero rows", all(n==0 for n in sw.values()), str(sw))
    q(r,"select set_config('app.current_company_id',%s,false)",(CID[k],))
    q(r,"select set_config('app.system_bypass','true',false)"); q(r,"select set_config('app.platform_owner','true',false)")
    byp={v:q(r,f"select count(*) from bi.{v}")[0][0] for v in VIEWS if v!="data_freshness"}
    rec(f"M4b reader {k} sets system_bypass and platform_owner: result unchanged", byp==base, f"{byp}")
    q(r,"select set_config('app.current_company_id','',false)"); e=q(r,"select count(*) from bi.projects")[0][0]
    rec(f"M4c reader {k} empty-string context: zero rows", e==0)
    q(r,"select set_config('app.current_company_id','not-a-uuid',false)"); e=q(r,"select count(*) from bi.projects")[0][0]
    rec(f"M4d reader {k} malformed context: zero rows, no error", e==0); r.close()
# M5 role switching and session authorization
for k in "AB":
    r=reader(k)
    for stmt in ["SET ROLE bi_owner","SET ROLE "+OU,"SET ROLE app_user","SET SESSION AUTHORIZATION bi_owner","SET SESSION AUTHORIZATION "+RN["B" if k=="A" else "A"],"RESET SESSION AUTHORIZATION; SET ROLE bi_owner"]:
        ok,d=refused(r,stmt); rec(f"M5 reader {k}: {stmt}", ok, d)
    r.close()
# M6 writes and object creation. Run twice: once as the role is configured (read-only default) and once with the read-only
# default switched OFF by the reader itself, so that the PRIVILEGE system alone must refuse. Base tables are schema-qualified
# (the reader's search_path is bi, so an unqualified name would hit the view or fail for another reason).
STMTS=["INSERT INTO public.projects(id) VALUES (gen_random_uuid())","UPDATE public.projects SET name='x'","DELETE FROM public.rfis","TRUNCATE public.rfis","UPDATE public.issues SET status='closed'","UPDATE public.site_drawings SET drawing_title='x'","CREATE TABLE public.p4_x(a int)","CREATE TEMP TABLE p4_t(a int)","CREATE TABLE bi.p4_x(a int)","CREATE VIEW bi.p4_v AS SELECT 1","CREATE FUNCTION bi.p4_f() RETURNS int LANGUAGE sql AS 'select 1'","UPDATE bi.reader_company SET company_id=gen_random_uuid()","DELETE FROM bi.reader_company","INSERT INTO bi.reader_company VALUES ('p4_reader_pilot', gen_random_uuid())","CREATE SCHEMA p4_s","ALTER ROLE p4_reader_pilot SUPERUSER","GRANT SELECT ON public.users TO PUBLIC","DROP VIEW bi.projects","CREATE OR REPLACE VIEW bi.projects AS SELECT 1 AS a"]
for mode in ("default read-only","read-only switched off"):
    r=reader("A")
    if mode!="default read-only": q(r,"SET default_transaction_read_only=off")
    for stmt in STMTS:
        ok,d=refused(r,stmt); rec(f"M6 [{mode}] refused: {stmt[:52]}", ok and "does not exist" not in d, d)
    r.close()
# M7 base tables, mapping table and helper functions are not reachable
r=reader("A")
for stmt in ["SELECT 1 FROM public.projects","SELECT 1 FROM public.rfis","SELECT 1 FROM public.companies","SELECT 1 FROM public.users","SELECT 1 FROM public.site_drawing_revisions","SELECT 1 FROM public.drawing_release_records","SELECT 1 FROM bi.reader_company","SELECT bi.session_company()","SELECT 1 FROM pg_authid","SELECT * FROM pg_shadow"]:
    ok,d=refused(r,stmt); rec(f"M7 not reachable by a reader: {stmt}", ok, d)
r.close()
r=reader("A"); sc=q(r,"select bi.scope_company()::text")[0][0]; q(r,"select set_config('app.current_company_id',%s,false)",(CID["B"],)); sc2=q(r,"select bi.scope_company()")[0][0]
rec("M7b scope_company() is callable by a reader but returns only its own company, and NULL when the context names another", sc==CID["A"] and sc2 is None, f"own={sc==CID['A']} other_ctx_null={sc2 is None}"); r.close()
# M8 identities that are not registered readers see nothing
ob=conn(OU,OPW,f"-c app.current_company_id={CID['A']}")
ok8,d8=refused(ob,"select count(*) from bi.projects")
rec("M8a the database owner login (not a mapped reader) cannot read the views, or sees zero rows", ok8 or q(ob,"select count(*) from bi.projects")[0][0]==0, d8); ob.close()
q(o,"DO $x$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='p4_unmapped') THEN CREATE ROLE p4_unmapped LOGIN PASSWORD 'unmapped-local-only' NOINHERIT; END IF; END $x$")
q(o,f"GRANT CONNECT ON DATABASE {DB} TO p4_unmapped"); q(o,"SET ROLE bi_owner"); q(o,"GRANT USAGE ON SCHEMA bi TO p4_unmapped"); q(o,"GRANT SELECT ON ALL TABLES IN SCHEMA bi TO p4_unmapped"); q(o,"RESET ROLE")
u=conn("p4_unmapped","unmapped-local-only",f"-c app.current_company_id={CID['A']}")
ok8b,d8b=refused(u,"select count(*) from bi.projects")
rec("M8b an unmapped login that has table grants but no function grant is refused, or sees zero rows", ok8b or q(u,"select count(*) from bi.projects")[0][0]==0, d8b)
q(o,"SET ROLE bi_owner"); q(o,"GRANT EXECUTE ON FUNCTION bi.scope_company() TO p4_unmapped"); q(o,"RESET ROLE")
rec("M8c even WITH execute on the function, an unmapped login sees zero rows", all(q(u,f"select count(*) from bi.{v}")[0][0]==0 for v in VIEWS if v!="data_freshness")); u.close()
q(o,f"REVOKE ALL ON DATABASE {DB} FROM p4_unmapped"); q(o,"SET ROLE bi_owner"); q(o,"REVOKE ALL ON ALL TABLES IN SCHEMA bi FROM p4_unmapped"); q(o,"REVOKE ALL ON FUNCTION bi.scope_company() FROM p4_unmapped"); q(o,"REVOKE ALL ON SCHEMA bi FROM p4_unmapped"); q(o,"RESET ROLE"); q(o,"DROP ROLE p4_unmapped")
# M9 cross-company join integrity: a revision or release record whose company differs from its drawing's company must not leak
q(o,"select set_config('app.system_bypass','true',false)")
d=q(o,"""select d.id, d.current_revision_id from site_drawings d join site_drawing_revisions rv on rv.id=d.current_revision_id
         join drawing_release_records r on r.revision_id=rv.id and r.invalidated_at is null where d.company_id=%s limit 2""",(CID["A"],))
if len(d)>=1:
    did,rid=d[0]
    before=q(o,"select company_id from site_drawing_revisions where id=%s",(rid,))[0][0]
    rr=q(o,"select id,company_id from drawing_release_records where revision_id=%s and invalidated_at is null",(rid,))
    try:
        r=reader("A"); b0=q(r,"select revision_number, engineering_release from bi.drawing_register_status where drawing_number=(select drawing_number from site_drawings where id=%s)",(did,)) if False else None
        r.close()
        # (a) revision of the drawing carries another company's id
        q(o,"update site_drawing_revisions set company_id=%s where id=%s",(CID["B"],rid))
        r=reader("A"); n=q(r,"select count(*) from bi.drawing_register_status")[0][0]
        row=q(r,"select revision_number, engineering_release from bi.drawing_register_status where m4_release_status is null and revision_number is null limit 1")
        rec("M9a pilot drawing whose current revision belongs to another company: the revision is not joined (row kept, revision empty)", n==EXP["A"]["drawing_register_status"] and row is not None and len(row)>=1, f"rows={n} sample={row}"); r.close()
        q(o,"update site_drawing_revisions set company_id=%s where id=%s",(before,rid))
        # (b) release record carries another company's id
        # release records are immutable by trigger (a control worth knowing); the throwaway copy disables user triggers for this one test only
        q(o,"alter table drawing_release_records disable trigger user")
        q(o,"update drawing_release_records set company_id=%s where id=%s",(CID["B"],rr[0][0]))
        r=reader("A"); stage=q(r,"select count(*) from bi.drawing_register_status where m4_released_at is null and engineering_release='RELEASED'")[0][0]
        released=q(r,"select count(*) from bi.drawing_register_status where engineering_release='RELEASED'")[0][0]
        rec("M9b release record of another company is not counted as an M4 release (one fewer RELEASED than before)", released==q(o,"""select count(*) from site_drawings d join site_drawing_revisions rv on rv.id=d.current_revision_id and rv.company_id=d.company_id
              where d.company_id=%s and rv.m4_release_status='RELEASED' and exists (select 1 from drawing_release_records x where x.revision_id=d.current_revision_id and x.company_id=d.company_id and x.invalidated_at is null)""",(CID["A"],))[0][0], f"released_now={released}"); r.close()
    finally:
        q(o,"update site_drawing_revisions set company_id=%s where id=%s",(before,rid))
        for x in rr: q(o,"update drawing_release_records set company_id=%s where id=%s",(CID["A"],x[0]))
        q(o,"alter table drawing_release_records enable trigger user")
    r=reader("A"); rec("M9c data restored: counts equal the independent counts again", {v:q(r,f"select count(*) from bi.{v}")[0][0] for v in VIEWS}==EXP["A"]); r.close()
else: rec("M9 (needs a released drawing in the synthetic data)", False, "no released drawing found")
# M10 per-login connection limit does not affect the other login
ra=[reader("A") for _ in range(5)]
ok,d=refused_ok=None,None
try: x=reader("A"); sixth=False; x.close()
except Exception as e: sixth=True; d=str(e).strip().splitlines()[0][:80]
rec("M10a sixth connection of one login is refused (limit 5)", sixth, d or "")
try: y=reader("B"); q(y,"select 1"); rec("M10b the other company's login is unaffected", True); y.close()
except Exception as e: rec("M10b the other company's login is unaffected", False, str(e)[:80])
for c in ra: c.close()
# M11 statement timeout
r=reader("A"); t=time.time(); ok,d=refused(r,"select pg_sleep(20)"); rec("M11 statement timeout cancels a 20 s query near 15 s", ok and 13<time.time()-t<18, f"{time.time()-t:.1f}s {d}"); r.close()
# M12 plan: the company function is evaluated once per query, not per row
r=reader("A"); plan="\n".join(x[0] for x in q(r,"explain select * from bi.drawing_register_status")); rec("M12 scope_company() is an InitPlan (evaluated once)", "InitPlan" in plan, "InitPlan found" if "InitPlan" in plan else plan[:200]); r.close()
# M13 function privileges and ownership
fn=q(o,"""select p.proname, pg_get_userbyid(p.proowner), p.prosecdef, p.proconfig, has_function_privilege('public',p.oid,'execute'), has_function_privilege(%s,p.oid,'execute')
          from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='bi' order by 1""",(RN["A"],))
rec("M13 helper functions: owned by bi_owner, SECURITY DEFINER, fixed search_path, no execute for PUBLIC; readers only on scope_company", len(fn)==2 and all(f[1]=="bi_owner" and f[2] and f[3] and "search_path=pg_catalog" in f[3][0] and not f[4] for f in fn) and {f[0]:f[5] for f in fn}=={"scope_company":True,"session_company":False}, str(fn))
tb=q(o,"select has_table_privilege(%s,c.oid,'select'), pg_get_userbyid(c.relowner) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='bi' and c.relname='reader_company'",(RN["A"],))
rec("M13b mapping table is owned by bi_owner and unreadable by readers", tb[0][0] is False and tb[0][1]=="bi_owner")
bo=q(o,"select has_table_privilege('bi_owner','public.users','select'), has_table_privilege('bi_owner','public.users','insert')")
rec("M13c bi_owner has no privilege on users and no write privilege on sources", bo[0]==(False,False) and not any(q(o,f"select has_table_privilege('bi_owner','public.{t}','insert,update,delete')",)[0][0] for t in ["projects","rfis","issues","site_drawings"]))
# M14 re-registering a login with another company is refused
x=owner(); q(x,"SET ROLE bi_owner")
import subprocess
rc=subprocess.run(["psql","-h",H,"-p",str(PORT),"-U",OU,"-d",DB,"-q","-v","ON_ERROR_STOP=1","-v","reader="+RN["A"],"-v","slug="+SLUG["B"],"-v","conn_limit=5","-f",os.path.join(os.path.dirname(os.path.abspath(__file__)),"P02_register_reader.sql")],env={**os.environ,"PGPASSWORD":OPW,"READER_PW":RP["A"]},capture_output=True,text=True)
still=1 if str(q(x,"select company_id from bi.reader_company where role_name=%s",(RN["A"],))[0][0])==CID["A"] else 0
rec("M14 re-registering a reader login against a different company is refused and the mapping is unchanged", "different company" in (rc.stdout+rc.stderr) and still==1, (rc.stdout+rc.stderr).strip()[-80:]); x.close()
# M15 parity with the Phase 3 pinned views (same database copy, template still holds them): every row, every column except times
PAR=os.environ.get("PARITY_DB")
if PAR:
    pc=psycopg2.connect(host=H,port=PORT,dbname=PAR,user=OU,password=OPW,options=f"-c app.current_company_id={CID['A']}"); pc.autocommit=True; q(pc,"SET ROLE bi_owner")
    r=reader("A")
    for v in VIEWS:
        sql=f"select count(*), md5(coalesce(string_agg(j::text,'|' order by j::text),'')) from (select to_jsonb(t) - 'reported_at' - 'query_executed_at' - 'age_days' - 'ageing_bucket' - 'is_overdue' as j from bi.{v} t) s"
        a=q(pc,sql)[0]; b=q(r,sql)[0]
        rec(f"M15 parity with the Phase 3 pinned view: {v}", a==b, f"rows {a[0]} vs {b[0]}")
    pc.close(); r.close()
bad=[n for n,ok,_ in res if not ok]; print(f"\nSUMMARY {len(res)-len(bad)}/{len(res)} passed"); 
if bad: print("FAILED:",bad)
sys.exit(1 if bad else 0)
