import { BadRequestException } from '@nestjs/common';
import type { IfcEditOperation } from '@engineeringos/types';

const GUID = /^[0-9A-Za-z_$]{22}$/;
const ATTRIBUTES = new Set(['Name', 'Description', 'ObjectType', 'Tag']);
const VALUE_TYPES = new Set(['auto', 'text', 'real', 'integer', 'boolean']);
const MAX_TEXT = 2000;
const MAX_MOVE_METRES = 10_000;

function text(v: unknown, field: string, i: number, max = 255): string {
  if (typeof v !== 'string' || v.length === 0 || v.length > max) {
    throw new BadRequestException(`Edit ${i + 1}: ${field} must be text of 1 to ${max} characters.`);
  }
  return v;
}

/**
 * Checks an edit set from the viewer and returns a clean copy holding only
 * known fields, so nothing unexpected is stored in bim_models.edit_set or
 * passed to the IFC service.
 */
export function validateEditSet(raw: unknown): IfcEditOperation[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new BadRequestException('There are no changes to save.');
  if (raw.length > 2000) throw new BadRequestException('Save at most 2,000 changes at a time.');
  return raw.map((e, i): IfcEditOperation => {
    if (!e || typeof e !== 'object') throw new BadRequestException(`Edit ${i + 1} is not valid.`);
    const o = e as Record<string, unknown>;
    if (typeof o.guid !== 'string' || !GUID.test(o.guid)) throw new BadRequestException(`Edit ${i + 1}: the element id is not a valid IFC GlobalId.`);
    const guid = o.guid;
    switch (o.op) {
      case 'setAttribute': {
        if (typeof o.attribute !== 'string' || !ATTRIBUTES.has(o.attribute)) throw new BadRequestException(`Edit ${i + 1}: that attribute can't be edited.`);
        if (o.value !== null && (typeof o.value !== 'string' || o.value.length > MAX_TEXT)) throw new BadRequestException(`Edit ${i + 1}: value must be text up to ${MAX_TEXT} characters.`);
        return { op: 'setAttribute', guid, attribute: o.attribute as 'Name', value: o.value as string | null };
      }
      case 'setProperty':
      case 'deleteProperty': {
        const key = o.key === undefined ? undefined : text(o.key, 'property', i, 512);
        const pset = o.pset === undefined ? undefined : text(o.pset, 'property set name', i);
        const name = o.name === undefined ? undefined : text(o.name, 'property name', i);
        if (!key && !(pset && name)) throw new BadRequestException(`Edit ${i + 1}: name the property set and property.`);
        if (o.op === 'deleteProperty') return { op: 'deleteProperty', guid, key, pset, name };
        const v = o.value;
        if (!(v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= MAX_TEXT))) {
          throw new BadRequestException(`Edit ${i + 1}: value must be text, a number, yes/no or empty.`);
        }
        const valueType = o.valueType === undefined ? undefined : String(o.valueType);
        if (valueType !== undefined && !VALUE_TYPES.has(valueType)) throw new BadRequestException(`Edit ${i + 1}: unknown value type.`);
        return { op: 'setProperty', guid, key, pset, name, value: v as string, valueType: valueType as 'auto' | undefined };
      }
      case 'deleteElement':
        return { op: 'deleteElement', guid };
      case 'move': {
        const d = [o.dx, o.dy, o.dz].map((n) => (n === undefined ? 0 : n));
        if (!d.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= MAX_MOVE_METRES)) {
          throw new BadRequestException(`Edit ${i + 1}: move distances must be numbers in metres (at most ${MAX_MOVE_METRES.toLocaleString()} m).`);
        }
        if (d.every((n) => n === 0)) throw new BadRequestException(`Edit ${i + 1}: move distance is zero.`);
        return { op: 'move', guid, dx: d[0] as number, dy: d[1] as number, dz: d[2] as number };
      }
      case 'setType': {
        if (typeof o.typeGuid !== 'string' || !GUID.test(o.typeGuid)) throw new BadRequestException(`Edit ${i + 1}: the type id is not a valid IFC GlobalId.`);
        return { op: 'setType', guid, typeGuid: o.typeGuid };
      }
      default:
        throw new BadRequestException(`Edit ${i + 1}: unknown change "${String(o.op)}".`);
    }
  });
}
