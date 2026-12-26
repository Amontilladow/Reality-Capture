# Apache Superset 6.1.0 (latest stable release on PyPI; Apache-2.0). Staging only.
# The plain 6.1.0 image is the minimal build: no database drivers and no headless browser (so no screenshot reporting).
FROM apache/superset:6.1.0
USER root
# Authlib is NOT a Superset dependency: Flask-AppBuilder lists it only as the optional "oauth" extra, so the plain image may not
# contain it. The 6.1.0 image runs Python 3.10 (a first build with Authlib 1.10.0, which needs Python 3.11, failed at this step), so
# Authlib is pinned to 1.6.9 (Python >=3.9, depends only on cryptography, which Superset already pins to >=42.0.4,<47, so nothing
# is upgraded). FAB allows Authlib>=0.14,<2.0. PyJWT (ID token validation) and requests are Superset dependencies, not re-pinned.
RUN . /app/.venv/bin/activate && uv pip install --no-cache psycopg2-binary==2.9.10 Authlib==1.6.9
COPY superset_config.py entra_tokens.py entra_security.py /app/pythonpath/
COPY provision.py isolation_tests.py load_test.py roles.py entrypoint.sh /app/m4os/
RUN chmod +x /app/m4os/entrypoint.sh
USER superset
ENV SUPERSET_CONFIG_PATH=/app/pythonpath/superset_config.py FLASK_APP=superset
EXPOSE 8088
CMD ["/app/m4os/entrypoint.sh"]
