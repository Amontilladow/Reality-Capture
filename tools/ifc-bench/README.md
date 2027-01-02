# IFC import benchmark

Runs the real import processor against a **local, throwaway** Postgres (127.0.0.1:5433, database `eng`,
user `postgres`, password `localbench`) with all migrations applied. Storage is replaced by a local file.

    pnpm --filter ifc-service build
    python3 tools/ifc-bench/gen.py 100 /tmp/m100.ifc   # synthetic model of about 100 MB
    node tools/ifc-bench/run.js /tmp/m100.ifc          # prints time, peak memory, stage timings

Measured on 2 vCPU (Xeon 2.1 GHz), 2 Jan 2027, synthetic models:

| Model  | Elements | Time | Peak memory |
|--------|----------|------|-------------|
| 20 MB  | 8,857    | 7 s  | 0.47 GB |
| 50 MB  | 21,928   | 17 s | 0.9 GB  |
| 100 MB | 43,531   | 34 s | 1.5 GB  |
| 200 MB | 86,113   | 69 s | 2.4-2.5 GB |

Limited to 512 MB and half a CPU, 10 MB and 20 MB complete and 50 MB is killed for memory.
Real models have heavier geometry than these and take longer.
