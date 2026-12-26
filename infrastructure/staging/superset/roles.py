"""Creates the empty BI_NoAccess role and the BI_Viewer role (Gamma-based; no SQL Lab, no uploads) with access to the five bi datasets only, and a viewer user."""
import os, re
from superset.app import create_app
app = create_app()
with app.app_context():
    from superset import db
    from superset.connectors.sqla.models import SqlaTable
    sm = app.appbuilder.sm
    # BI_NoAccess carries NO permission. It is the registration role for Entra sign-in (fail-closed design): a person whose
    # token holds no authorised app role is refused, and anyone who loses their app role is reduced to this role.
    no_access = sm.find_role("BI_NoAccess") or sm.add_role("BI_NoAccess")
    if no_access.permissions:
        no_access.permissions = []
        db.session.merge(no_access); db.session.commit()
    gamma = sm.find_role("Gamma")
    role = sm.find_role("BI_Viewer") or sm.add_role("BI_Viewer")
    banned = re.compile(r"sql|upload|csv|excel|columnar|database|dataset|import|export|query|savedquery", re.I)
    write = re.compile(r"write|delete|add|edit|post|put|set_embedded|save|share|export", re.I)  # read-only viewer: no creating, changing, deleting, sharing
    keep = [p for p in gamma.permissions if not banned.search(f"{p.permission.name} {p.view_menu.name}") and not write.search(p.permission.name)]
    # Gamma-level read access to dashboards and charts, and nothing that creates or edits datasets or databases.
    role.permissions = keep
    for ds in db.session.query(SqlaTable).filter(SqlaTable.schema == "bi").all():
        pv = sm.find_permission_view_menu("datasource_access", ds.perm) or sm.add_permission_view_menu("datasource_access", ds.perm)
        if pv not in role.permissions:
            role.permissions.append(pv)
    db.session.merge(role); db.session.commit()
    user = os.environ.get("SUPERSET_VIEWER_USER", "m4os_bi_viewer")
    if not sm.find_user(username=user):
        sm.add_user(user, "M4OS", "Viewer", os.environ.get("SUPERSET_VIEWER_EMAIL", "bi-viewer@m4os.invalid"), role, os.environ["SUPERSET_VIEWER_PASSWORD"])
        print("viewer user created")
    else:
        print("viewer user exists")
    perms = sorted({f"{p.permission.name}" for p in role.permissions})
    print(f"BI_Viewer permissions={len(role.permissions)} sql_lab_perm={any('sql' in p.lower() for p in perms)} datasets={sum(1 for p in role.permissions if p.permission.name=='datasource_access')}")
