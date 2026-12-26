"""Connection-isolation probe (SCRATCH/STAGING ONLY). Two reader logins, alternating and concurrent requests, NullPool vs QueuePool, attacks on the session. Passwords below are scratch-only values for a throwaway local database."""
import threading, random, time
from concurrent.futures import ThreadPoolExecutor
import sqlalchemy as sa
from sqlalchemy.pool import NullPool, QueuePool
print("SQLAlchemy", sa.__version__)
def url(r,pw): return f"postgresql+psycopg2://{r}:{pw}@127.0.0.1:55433/m4os_scratch"
def eng(r,pw,co,pool):
    kw = dict(poolclass=NullPool) if pool=="null" else dict(poolclass=QueuePool,pool_size=2,max_overflow=0)
    return sa.create_engine(url(r,pw), connect_args={"options": f"-c app.current_company_id={co} -c statement_timeout=15000 -c default_transaction_read_only=on"}, **kw)
E = {"null": {"A": eng("rdr_a","pw_a_scratch","company-A","null"), "B": eng("rdr_b","pw_b_scratch","company-B","null")},
     "pool": {"A": eng("rdr_a","pw_a_scratch","company-A","pool"), "B": eng("rdr_b","pw_b_scratch","company-B","pool")}}
EXP = {"A": ("company-A","rdr_a"), "B": ("company-B","rdr_b")}
q = sa.text("select company, su, cu, ctx, byp from bi_t.v")
def check(mode, k):
    with E[mode][k].connect() as c:
        r = c.execute(q).one()
        ok = (r.company, r.su, r.cu, r.ctx) == (EXP[k][0], EXP[k][1], EXP[k][1], EXP[k][0]) and r.byp in (None,"")
        return ok, c.connection.connection.get_backend_pid()
def run(label, mode, n, workers):
    refused=[0]; bad = 0; pids = {"A": set(), "B": set()}; lock = threading.Lock()
    def job(i):
        nonlocal bad
        k = random.choice("AB")
        try: ok, pid = check(mode, k)
        except Exception as e:
            with lock: refused[0] += 1
            return
        with lock:
            pids[k].add(pid); bad += (not ok)
    with ThreadPoolExecutor(workers) as ex: list(ex.map(job, range(n)))
    print(f"{label}: requests={n} workers={workers} wrong_context={bad} refused_at_conn_limit={refused[0]} distinct_backend_pids A={len(pids['A'])} B={len(pids['B'])} pid_overlap={len(pids['A']&pids['B'])}")
run("T1 NullPool alternating sequential", "null", 200, 1)
run("T2a NullPool concurrent 4 threads (Superset today)", "null", 400, 4)
run("T2b NullPool concurrent 12 threads (over the limit of 5 per role)", "null", 400, 12)
run("T3 QueuePool(2) alternating sequential", "pool", 200, 1)
run("T4 QueuePool(2) concurrent 2 threads", "pool", 400, 2)
# attacks on a reused (pooled) connection
def attack(mode, k, stmt):
    try:
        with E[mode][k].connect() as c:
            c.execute(sa.text(stmt)); return "ALLOWED"
    except Exception as e: return "refused: " + str(e.orig).splitlines()[0][:70]
print("--- statements issued by a reader session ---")
for s in ["set role rdr_b", "set session authorization rdr_b", "set role postgres", "select set_config('app.system_bypass','true',false)", "select set_config('app.platform_owner','true',false)", "select set_config('app.current_company_id','company-B',false)", "insert into bi_t.map values ('x','y')", "select * from bi_t.map"]:
    print(f"  {s:75s} -> {attack('null','A',s)}")
# T5: session-level SET survives pool checkin on QueuePool (hazard) vs NullPool
def leak(mode):
    e = E[mode]["A"] if mode=="null" else sa.create_engine(url("rdr_a","pw_a_scratch"), connect_args={"options": "-c app.current_company_id=company-A"}, poolclass=QueuePool, pool_size=1, max_overflow=0)
    with e.begin() as c:
        c.execute(sa.text("select set_config('app.current_company_id','company-B',false)"))
    with e.connect() as c:
        r = c.execute(q).one(); return (r.company, r.ctx, r.su)
[e.dispose() for e in E["pool"].values()]
print("T5 SET persistence after checkin: NullPool ->", leak("null"), "| QueuePool ->", leak("pool"))
# T6: reset on checkin
print("T6 skipped (DISCARD ALL cannot run in a transaction block; pooled reset needs autocommit handling)")
# T7 failed connection + reconnect
bad = sa.create_engine(url("rdr_a","WRONGPW"), poolclass=NullPool)
try:
    with bad.connect(): pass
except Exception as e: print("T7 wrong password ->", str(e.orig).splitlines()[0][:60])
print("T7 next A request after failed connect ->", check("null","A")[0])
# T8 connection limit exhaustion for one company does not affect the other
held=[E["null"]["A"].connect() for _ in range(5)]
try:
    try: E["null"]["A"].connect(); print("T8 6th A connection: allowed (unexpected)")
    except Exception as e: print("T8 6th A connection ->", str(e.orig).splitlines()[0][:70])
    print("T8 company B still works while A is at its limit ->", check("null","B")[0])
finally:
    for c in held: c.close()
