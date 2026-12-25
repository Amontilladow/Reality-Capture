# Apache Superset 6.1.0 (latest stable release on PyPI; Apache-2.0). Staging only.
# The plain 6.1.0 image is the minimal build: no database drivers and no headless browser (so no screenshot reporting).
FROM apache/superset:6.1.0
USER root
RUN . /app/.venv/bin/activate && uv pip install --no-cache psycopg2-binary==2.9.10
COPY superset_config.py /app/pythonpath/superset_config.py
COPY provision.py isolation_tests.py load_test.py roles.py entrypoint.sh /app/m4os/
RUN chmod +x /app/m4os/entrypoint.sh
USER superset
ENV SUPERSET_CONFIG_PATH=/app/pythonpath/superset_config.py FLASK_APP=superset
EXPOSE 8088
CMD ["/app/m4os/entrypoint.sh"]
