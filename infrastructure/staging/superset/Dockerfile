# Apache Superset 6.1.0 (latest stable release on PyPI; Apache-2.0). Staging only.
# The plain 6.1.0 image is the minimal build: no database drivers and no headless browser (so no screenshot reporting).
FROM apache/superset:6.1.0
USER root
# Authlib is NOT a Superset dependency: Flask-AppBuilder lists it only as the optional "oauth" extra, so the plain image may not
# contain it. Pinned to the version tested locally in Phase 4 S1 (FAB allows Authlib>=0.14,<2.0). Authlib 1.10.0 requires joserfc>=1.6.8
# and cryptography>=45.0.1 (Superset 6.1.0 allows cryptography>=42.0.4,<47), so those two are pinned to the tested versions too.
# PyJWT (ID token validation) and requests are already Superset dependencies and are not re-pinned here.
RUN . /app/.venv/bin/activate && uv pip install --no-cache psycopg2-binary==2.9.10 Authlib==1.10.0 joserfc==1.8.0
COPY superset_config.py entra_tokens.py entra_security.py /app/pythonpath/
COPY provision.py isolation_tests.py load_test.py roles.py entrypoint.sh /app/m4os/
RUN chmod +x /app/m4os/entrypoint.sh
USER superset
ENV SUPERSET_CONFIG_PATH=/app/pythonpath/superset_config.py FLASK_APP=superset
EXPOSE 8088
CMD ["/app/m4os/entrypoint.sh"]
