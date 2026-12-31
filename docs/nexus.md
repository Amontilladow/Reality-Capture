# M4OS NEXUS

Project tab for planning, BIM quantities, quantity surveying, cost and 4D. API: `apps/api/src/modules/nexus`; web: `apps/web/src/pages/nexus`; tables: `nexus_*` (migration 142).

## Decisions
- **IFC data** comes from the tables `apps/ifc-service` already fills. There is no second IFC pipeline or viewer.
- **Identity across revisions:** mappings are keyed on model series + GlobalId + quantity name, activity links on the P6 Activity ID, BOQ items on the item number. A re-uploaded IFC joins a series when a user records it as a new revision.
- **IFC quantities are never edited.** A QS adjustment is a separate record and stops applying when the IFC quantity changes.
- **Separate figures:** contract BOQ, model estimate and verified executed quantities are never converted into one another.
- **Approvals** (adjustments, executed quantities) need a second person, except super admins.
- **Access:** BOQ rates, costs and every change need `manage_project_records`; subcontractors have no access.

## Licensing register
| Component | Use | Licence | Obligations |
|---|---|---|---|
| fast-xml-parser 4.x (NaturalIntelligence/fast-xml-parser) | P6 XML and MS Project XML | MIT | Keep the notice |
| exceljs (already used) | BOQ import, measurement export | MIT | Keep the notice |
| web-ifc (already used) | IFC extraction | MPL-2.0 | Changes to web-ifc's own files must be published; none made |

Evaluated and not used: DHTMLX Gantt Community (GPL-2.0), OpenTakeoff (AGPL-3.0), Open Planner Studio and aec-platform/qto (not reviewed for reuse). No code from them is included. IfcOpenShell, Ifc5D and IfcCSV were not needed.

## Limitations
- The viewer loads one model at a time, so there is no federated view.
- Calendars use one continuous shift from 08:00; lunch breaks and shift patterns are not modelled.
- No resource levelling. No XER or XML export. `.mpp` files are not read (save as XML in Project).
- P6 activity codes, user-defined fields and baselines stored inside XML files are not imported.
- Models processed before unit capture have no units until reprocessed; the BOQ screen says so.
- Tested with synthetic XER, XML, IFC and BOQ data only. Compare CPM results with P6 on a real programme before relying on them.
