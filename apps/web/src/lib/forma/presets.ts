/**
 * Starting values from the FORMA kit template. They are indicative, not supplier data: every set is unconfirmed, so
 * every check that uses one stays REVIEW until an engineer enters the source and confirms it.
 */
import type { Member, Project, PropSystem, Sheet } from './types';

const unconfirmed = (source: string) => ({ confirmed: false, source });

/** Rectangular timber from permissible stresses (MPa): C16 is 5.3 bending, 0.67 shear, E 8800. */
export function timber(id: string, b: number, h: number): Member {
  const fb = 5.3, tau = 0.67, E = 8800;
  return {
    id, name: `Timber ${b} x ${h} (C16)`, b, h,
    M: (fb * 1000 * (b / 1000) * (h / 1000) ** 2) / 6,
    Q: (2 / 3) * tau * 1000 * (b / 1000) * (h / 1000),
    EI: (E * 1000 * (b / 1000) * (h / 1000) ** 3) / 12,
    stock: [3, 4],
    ...unconfirmed('Indicative C16 values; confirm grade certificate'),
  };
}

export const ALU_150: Member = {
  id: 'ALU150', name: 'Aluminium beam 150', b: 80, h: 150, M: 5.5, Q: 39.2, EI: 272.8, stock: [4, 5, 6],
  ...unconfirmed('Indicative lowest catalogue values; confirm maker and section'),
};

export const PLYWOOD_18: Sheet = {
  name: 'Film-faced plywood 18 mm', thickness: 18, M: 0.764, Q: 5.24, EI: 2.14, size: [1.22, 2.44],
  ...unconfirmed('Indicative weak-direction values; confirm sheet data and grain direction'),
};

export const CUPLOCK: PropSystem = {
  name: 'Cuplock 48.3 x 3.2',
  curve: [{ L: 0.5, P: 55.9 }, { L: 1, P: 48.1 }, { L: 1.5, P: 35.3 }, { L: 2, P: 20.6 }, { L: 2.5, P: 12.8 }],
  jackSwl: 40, jackMin: 0.1, jackMax: 0.4,
  standards: [3, 2.5, 2, 1.5, 1],
  ledgers: [0.6, 0.9, 1.2, 1.5, 1.8, 2.1, 2.4],
  couplerSwl: 5.3,
  topCup: 0.42,
  tube: { od: 48.3, t: 3.2, fy: 235 },
  ...unconfirmed('Indicative chart and sizes; replace with the supplier load table'),
};

export function newProject(): Project {
  return {
    name: 'New slab', profile: 'M4OS_UAE_DRAFT', basis: unconfirmed(''),
    gammaConcrete: 25, hotClimate: true, soffitHeight: 3.5, lift: 1.5,
    slab: { outline: [[0, 0], [12, 0], [12, 8], [0, 8]], openings: [], thickness: 0.25, beams: [] },
    plywood: { ...PLYWOOD_18 },
    joists: [timber('T72', 72, 72), timber('T48x96', 48, 96), timber('T96', 96, 96)],
    bearers: [{ ...ALU_150 }, timber('T96B', 96, 96)],
    props: { ...CUPLOCK },
    joistSpacings: [0.2, 0.25, 0.3, 0.4],
  };
}
