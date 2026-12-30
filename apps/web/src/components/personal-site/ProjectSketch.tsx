// Original line drawings of each project's building type, drawn in code (owner, 30 Dec 2026: no portrait on every card;
// project images instead). No developer's photo or logo is used. Each path draws itself in when its card scrolls into
// view (see .ps-draw in personal-site.css).

type Kind = 'towers' | 'tower' | 'stadium' | 'airport' | 'reservoir' | 'hotel' | 'villas' | 'waterfront' | 'golf' | 'campus' | 'control';

export function sketchKind(title: string): Kind {
  const t = title.toLowerCase();
  if (/stadium|arena/.test(t)) return 'stadium';
  if (/airport|terminal/.test(t)) return 'airport';
  if (/reservoir|tank/.test(t)) return 'reservoir';
  if (/golf/.test(t)) return 'golf';
  if (/waterfront|marina|seascape|bay\b/.test(t)) return /bay\b|seascape/.test(t) ? 'tower' : 'waterfront';
  if (/hotel|resort/.test(t)) return 'hotel';
  if (/villa|district|lagoon|city/.test(t)) return /financial|masdar/.test(t) ? 'towers' : 'villas';
  if (/financial|kafd/.test(t)) return 'towers';
  if (/traffic|control|command/.test(t)) return 'control';
  if (/university|engineering|science|court|building|showroom|commerce/.test(t)) return 'campus';
  return 'tower';
}

const P = (d: string, i: number) => <path key={i} d={d} pathLength={1} />;

const SKETCH: Record<Kind, string[]> = {
  towers: ['M20 130V60h22v70', 'M48 130V30h26v100', 'M80 130V50l14-12 14 12v80', 'M114 130V20h20v110', 'M140 130V70h30v60', 'M52 40h18M52 55h18M52 70h18M52 85h18M52 100h18', 'M118 35h12M118 50h12M118 65h12M118 80h12M118 95h12', 'M10 130h180'],
  tower: ['M70 130V28l30-14 30 14v102', 'M78 40h44M78 52h44M78 64h44M78 76h44M78 88h44M78 100h44M78 112h44', 'M100 14V4', 'M30 130V90h26v40M144 130V84h28v46', 'M10 130h180', 'M20 136c20-6 40 6 60 0s40-6 60 0 30 4 40 0'],
  stadium: ['M20 100c0-30 160-30 160 0', 'M20 100c0 24 160 24 160 0', 'M34 96c10-18 122-18 132 0', 'M60 86c20-8 60-8 80 0', 'M20 100l-6-28M180 100l6-28', 'M14 72c40-30 132-30 172 0', 'M100 52V40', 'M10 130h180'],
  airport: ['M14 112h172', 'M24 112V92c40-22 112-22 152 0v20', 'M40 98h120', 'M150 112V54h12v58', 'M144 54h24l-4-10h-16z', 'M30 124h60M110 124h70', 'M60 104v8M80 104v8M100 104v8M120 104v8'],
  reservoir: ['M24 80a34 12 0 1 0 68 0a34 12 0 1 0 -68 0', 'M24 80v34a34 12 0 0 0 68 0V80', 'M108 80a34 12 0 1 0 68 0a34 12 0 1 0 -68 0', 'M108 80v34a34 12 0 0 0 68 0V80', 'M40 96v26M58 98v26M124 96v26M142 98v26', 'M10 130h180'],
  hotel: ['M40 130V40h120v90', 'M40 40l60-20 60 20', 'M52 54h96M52 68h96M52 82h96M52 96h96M52 110h96', 'M88 130v-14h24v14', 'M20 130c4-30 10-40 20-46M180 130c-4-30-10-40-20-46', 'M10 136c25-6 50 6 75 0s50-6 75 0 20 4 30 0'],
  villas: ['M14 130V96l20-16 20 16v34', 'M62 130V92l22-18 22 18v38', 'M114 130V96l20-16 20 16v34', 'M162 130V100l14-12 14 12v30', 'M26 108h16M74 104h20M126 108h16', 'M10 130h180', 'M20 138h160'],
  waterfront: ['M100 70a28 28 0 1 0 0.1 0', 'M72 70h56M100 42v56M80 50c12 10 28 10 40 0M80 90c12-10 28-10 40 0', 'M30 112h140', 'M14 122c20-6 40 6 60 0s40-6 60 0 40 6 52 0', 'M14 132c20-6 40 6 60 0s40-6 60 0 40 6 52 0', 'M36 112V96h20v16M146 112V90h18v22'],
  golf: ['M20 120h160', 'M24 120V92h152v28', 'M24 92l20-12h112l20 12', 'M44 104h20M74 104h20M104 104h20M134 104h20', 'M18 60c50-50 114-50 164 0', 'M18 60V120M182 60V120', 'M150 40a2 2 0 1 0 0.1 0'],
  campus: ['M20 130V64h160v66', 'M20 64l20-16h120l20 16', 'M34 78h20v14H34zM62 78h20v14H62zM90 78h20v14H90zM118 78h20v14h-20zM146 78h20v14h-20z', 'M34 104h20v14H34zM62 104h20v14H62zM118 104h20v14h-20zM146 104h20v14h-20z', 'M90 130v-26h20v26', 'M10 130h180'],
  control: ['M20 130V72h160v58', 'M14 72L100 36l86 36', 'M30 66l14-6M58 54l14-6M86 42l14-6M114 42l14 6M142 54l14 6M170 66l-14-6', 'M44 60V72M72 48V72M100 36V72M128 48V72M156 60V72', 'M36 90h128v24H36z', 'M10 130h180'],
};

export function ProjectSketch({ title }: { title: string }) {
  const kind = sketchKind(title);
  return (
    <svg viewBox="0 0 200 140" className="ps-draw h-full w-full" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {SKETCH[kind].map(P)}
    </svg>
  );
}
