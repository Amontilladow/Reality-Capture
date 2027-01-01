/** FORMA engine data model. Metric throughout: m, mm, kN, kN/m2, kNm, MPa. */
export type Pt = [number, number];

/** A value set an engineer can confirm. Unconfirmed values can never produce PASS. */
export interface Confirmable {
  confirmed: boolean;
  source: string;
  /** Supporting document held in M4OS storage. */
  file?: { key: string; name: string };
}

export interface Member extends Confirmable {
  id: string;
  name: string;
  /** Width and depth in mm; depth sets the build-up height. */
  b: number;
  h: number;
  /** Allowable moment (kNm), allowable shear (kN), bending stiffness (kNm2). */
  M: number;
  Q: number;
  EI: number;
  stock: number[];
}

export interface Sheet extends Confirmable {
  name: string;
  thickness: number;
  /** Per metre width. */
  M: number;
  Q: number;
  EI: number;
  size: [number, number];
}

export interface PropSystem extends Confirmable {
  name: string;
  /** Allowable load (kN) against effective length (m). */
  curve: { L: number; P: number }[];
  jackSwl: number;
  jackMin: number;
  jackMax: number;
  standards: number[];
  ledgers: number[];
  couplerSwl: number;
  /** Distance from the top cup to the top of a standard (m), part of the free length at the head. */
  topCup: number;
  tube: { od: number; t: number; fy: number };
}

export interface Beam {
  /** "x" = the beam runs along Y at x = at; "y" = runs along X at y = at. */
  axis: 'x' | 'y';
  at: number;
  width: number;
  /** Total depth including the slab. */
  depth: number;
}

export interface Slab {
  outline: Pt[];
  openings: Pt[][];
  thickness: number;
  beams: Beam[];
}

export type ProfileId = 'M4OS_UAE_DRAFT' | 'BS5975' | 'ACI347';

/** Props left under the floors below, sharing the pour between slabs. */
export interface BackProp extends Confirmable {
  /** Allowable load of one back-prop at the height used (kN). */
  swl: number;
  /** Slabs below the pour, nearest first. */
  levels: {
    /** Design imposed load of that slab, from the permanent works engineer (kN/m2). */
    capacity: number;
    /** Share of it available at the age it is loaded (0 to 100). */
    available: number;
    /** Back-prop grid below that slab (m). */
    grid: number;
  }[];
}

/** Project and document details printed on every sheet. The company and user come from the signed-in account. */
export type Party = 'client' | 'consultant' | 'mainContractor';

export interface DocInfo {
  /** Logo images of the other parties, held in M4OS storage. */
  logos?: Partial<Record<Party, { key: string; name: string }>>;
  projectId?: string;
  projectName?: string;
  projectNumber?: string;
  documentNumber?: string;
  revision?: string;
  date?: string;
  client?: string;
  consultant?: string;
  pmc?: string;
  mainContractor?: string;
  subcontractor?: string;
  checkedBy?: string;
  approvedBy?: string;
}

/** Who last changed each standard value, keyed by its path. */
export type Edits = Record<string, { by: string; at: string }>;

export interface Project {
  name: string;
  doc?: DocInfo;
  edits?: Edits;
  /** Standard values of the design basis that an engineer changed. */
  profileEdits?: Partial<Record<'constructionLoad' | 'formworkSelf' | 'horizontalRatio' | 'deflRatioSecondary' | 'deflRatioMain' | 'deflMaxMm' | 'cantileverFactor', number>>;
  profile: ProfileId;
  /** The engineer has confirmed the design basis (loads, limits) for this project. */
  basis: Confirmable;
  gammaConcrete: number;
  hotClimate: boolean;
  /** Top of base slab to soffit of the new slab (m). */
  soffitHeight: number;
  lift: number;
  slab: Slab;
  plywood: Sheet;
  joists: Member[];
  bearers: Member[];
  props: PropSystem;
  joistSpacings: number[];
  /** Absent until the engineer asks for it. */
  backProp?: BackProp;
}

export type Status = 'PASS' | 'FAIL' | 'REVIEW' | 'NOT CHECKED';

export interface Check {
  group: string;
  name: string;
  status: Status;
  /** Demand / capacity, when the check has one. */
  ratio?: number;
  detail: string;
}
