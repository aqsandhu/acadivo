/**
 * One small drawing per role, standing on the ground beside the school of SchoolSky, so every
 * home screen has its own picture under the same sky. Same flat style and the palette of the
 * hour; a few shapes each. Local coordinates: (0, 0) is a point on the ground, y grows downwards,
 * the drawing keeps within about x -130…130.
 */
export type SkyScene = "super" | "principal" | "office" | "teacher" | "student" | "parent" | "driver" | "alumni";

export type ScenePalette = {
  ground: string;
  groundLight: string;
  path: string;
  wall: string;
  wallShade: string;
  trim: string;
  roof: string;
  glass: string;
  lit: string | null;
  door: string;
  fence: string;
  tree: string;
  treeLight: string;
  trunk: string;
  pole: string;
};

const MARIGOLD = "#F6AE2D";
const CORAL = "#F4727B";

const ROLE_SCENE: Record<string, SkyScene> = {
  SUPER_ADMIN: "super",
  PRINCIPAL: "principal",
  ADMIN: "office",
  TEACHER: "teacher",
  STUDENT: "student",
  PARENT: "parent",
  DRIVER: "driver",
  ALUMNI: "alumni",
  CASHIER: "office",
  SUPER_CASHIER: "super",
};

export function sceneForRole(role?: string | null): SkyScene | undefined {
  return role ? ROLE_SCENE[role] : undefined;
}

type P = { p: ScenePalette };

/** A small standing person; `bag` adds a school bag, `gown` a graduation gown. */
function Person({ p, x, s = 1, shirt, bag, gown }: P & { x: number; s?: number; shirt?: string; bag?: boolean; gown?: boolean }) {
  return (
    <g transform={`translate(${x} 0) scale(${s})`}>
      {gown ? (
        <path d="M-6 -40h12l5 38h-22z" fill={p.roof} />
      ) : (
        <>
          <path d="M-5 0v-18h4v18zM1 0v-18h4v18z" fill={p.roof} />
          <rect x={-7} y={-40} width={14} height={25} rx={5} fill={shirt ?? p.trim} />
        </>
      )}
      {bag && <rect x={-12} y={-38} width={7} height={16} rx={3} fill={MARIGOLD} />}
      <circle cx={0} cy={-47} r={6.5} fill={p.wallShade} />
      <path d="M-6.5 -48a6.5 6.5 0 0 1 13 0z" fill={p.trunk} />
    </g>
  );
}

/** Schools on far hills, tied by a dotted road: the whole country's schools at a glance. */
function Super({ p }: P) {
  const mini = (x: number, y: number, s: number) => (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path d="M-22 0v-18h14v-8h16v8h14v18z" fill={p.wall} />
      <path d="M-25 -18h17v-3h-17zM8 -18h17v-3h-17zM-11 -26l11 -9l11 9z" fill={p.roof} />
      <path d="M-17 -5v-7h5v7zM12 -5v-7h5v7zM-3 0v-10a3 3 0 0 1 6 0v10z" fill={p.lit ?? p.glass} />
      <path d="M0 -35v-14" stroke={p.pole} strokeWidth={1.6} />
      <path d="M1 -49l11 4l-11 4z" fill={MARIGOLD} />
    </g>
  );
  const tower = (x: number, y: number) => (
    <path transform={`translate(${x} ${y})`} d="M-3 0v-44h-2v-3h2v-7q3 -9 6 0v7h2v3h-2v44z" fill={p.wallShade} />
  );
  return (
    <>
      <path d="M-200 0Q-140 -76 -70 -44Q-10 -92 60 -48Q120 -74 200 0z" fill={p.tree} />
      {tower(-34, -52)}
      {mini(-112, -46, 0.9)}
      {mini(64, -50, 0.9)}
      {tower(112, -40)}
      <path d="M-210 0Q-160 -40 -96 -22Q-30 -50 40 -20Q104 -40 210 0z" fill={p.groundLight} />
      <path d="M-150 -6Q-90 -30 -40 -22T60 -16T150 -8" stroke={p.path} strokeOpacity={0.75} strokeWidth={2.2} strokeDasharray="1 7" strokeLinecap="round" fill="none" />
      {mini(-36, -27, 1.15)}
      {mini(-150, -8, 0.8)}
      {mini(128, -12, 0.95)}
    </>
  );
}

/** The school's own gateway: an arch with a name plate, lamps and flower beds. */
function Principal({ p }: P) {
  return (
    <>
      <path d="M-44 0h88l14 24h-116z" fill={p.path} opacity={0.9} />
      <path d="M-58 0v-62h16v62zM42 0v-62h16v62z" fill={p.wall} />
      <path d="M48 0v-62h10v62z" fill={p.wallShade} />
      <path d="M-62 -62h24v-5h-24zM38 -62h24v-5h-24zM-50 -67Q0 -128 50 -67h-13Q0 -106 -37 -67z" fill={p.roof} />
      <rect x={-24} y={-104} width={48} height={14} rx={4} fill={MARIGOLD} />
      <path d="M-14 -97h28" stroke={p.roof} strokeWidth={2.4} strokeLinecap="round" />
      <circle cx={-50} cy={-74} r={5} fill={p.lit ?? p.trim} />
      <circle cx={50} cy={-74} r={5} fill={p.lit ?? p.trim} />
      <g fill={p.treeLight}>
        <ellipse cx={-96} cy={1} rx={28} ry={10} />
        <ellipse cx={96} cy={1} rx={28} ry={10} />
      </g>
      <g fill={CORAL}>
        <circle cx={-108} cy={-5} r={3} />
        <circle cx={-88} cy={-7} r={3} />
        <circle cx={104} cy={-6} r={3} />
      </g>
      <g fill={MARIGOLD}>
        <circle cx={-98} cy={-8} r={3} />
        <circle cx={86} cy={-7} r={3} />
        <circle cx={114} cy={-3} r={3} />
      </g>
    </>
  );
}

/** The office window by the gate: someone at the counter under a striped awning, and the notice board. */
function Office({ p }: P) {
  return (
    <>
      <rect x={-70} y={-66} width={96} height={66} fill={p.wall} />
      <rect x={14} y={-66} width={12} height={66} fill={p.wallShade} />
      <rect x={-56} y={-48} width={58} height={28} rx={2} fill={p.lit ?? p.glass} />
      <circle cx={-27} cy={-36} r={6} fill={p.wallShade} />
      <path d="M-39 -20a12 11 0 0 1 24 0z" fill={p.roof} />
      <rect x={-62} y={-21} width={70} height={5} rx={1.5} fill={p.trim} />
      <path d="M-7 -21a5 5 0 0 1 10 0z" fill={MARIGOLD} />
      <path d="M-78 -72h112v8h-112z" fill={p.roof} />
      <path d="M-74 -64h26v9a13 9 0 0 1 -26 0zM-22 -64h26v9a13 9 0 0 1 -26 0z" fill={MARIGOLD} />
      <path d="M-48 -64h26v9a13 9 0 0 1 -26 0zM4 -64h26v9a13 9 0 0 1 -26 0z" fill={p.trim} />
      {/* notice board */}
      <path d="M62 0v-20M106 0v-20" stroke={p.trunk} strokeWidth={3} strokeLinecap="round" />
      <rect x={52} y={-64} width={64} height={46} rx={4} fill={p.roof} />
      <path d="M60 -56h16v20h-16zM98 -42h12v16h-12z" fill={p.trim} />
      <path d="M80 -56h14v11h-14z" fill={MARIGOLD} />
      <path d="M80 -40h14v14h-14z" fill={CORAL} />
    </>
  );
}

/** A blackboard on its easel and the teacher's desk with books and an apple. */
function Teacher({ p }: P) {
  return (
    <>
      <path d="M-78 0L-62 -36M-10 0L-26 -36M-44 -4V-36" stroke={p.trunk} strokeWidth={3.4} strokeLinecap="round" />
      <rect x={-96} y={-104} width={104} height={70} rx={4} fill={p.roof} stroke={p.fence} strokeWidth={5} />
      <g stroke="#FFFFFF" strokeOpacity={0.85} strokeWidth={2.6} strokeLinecap="round" fill="none">
        <path d="M-82 -88h34M-82 -75h46M-82 -62h22" />
        <circle cx={-18} cy={-72} r={10} />
        <path d="M-18 -90v-4M-2 -72h3M-7 -84l3 -3M-29 -84l-3 -3" />
      </g>
      <rect x={-70} y={-36} width={52} height={4} rx={2} fill={p.fence} />
      {/* desk */}
      <path d="M40 0v-30M112 0v-30" stroke={p.trunk} strokeWidth={3.4} strokeLinecap="round" />
      <rect x={30} y={-36} width={92} height={7} rx={2} fill={p.fence} />
      <rect x={42} y={-43} width={40} height={7} rx={1.5} fill={MARIGOLD} />
      <rect x={46} y={-50} width={34} height={7} rx={1.5} fill={p.trim} />
      <rect x={44} y={-57} width={36} height={7} rx={1.5} fill={CORAL} />
      <circle cx={102} cy={-44} r={8} fill={CORAL} />
      <path d="M102 -52q1 -6 6 -7" stroke={p.trunk} strokeWidth={2} strokeLinecap="round" fill="none" />
    </>
  );
}

/** A child with a school bag flying a paper kite, a friend beside. */
function Student({ p }: P) {
  return (
    <>
      <path d="M22 -34Q-10 -84 -64 -112" stroke="#FFFFFF" strokeOpacity={0.55} strokeWidth={1.4} fill="none" />
      <g transform="translate(-74 -122) rotate(-34)">
        <path d="M0 -26L17 0L0 30L-17 0z" fill={CORAL} />
        <path d="M0 -26L17 0L0 30z" fill="#000000" opacity={0.12} />
        <path d="M0 30q-8 8 -1 17t-3 18" stroke={MARIGOLD} strokeWidth={2} strokeLinecap="round" fill="none" />
      </g>
      <path d="M14 -30L23 -36" stroke={p.trim} strokeWidth={4.5} strokeLinecap="round" />
      <Person p={p} x={30} s={1.25} bag />
      <Person p={p} x={72} s={1.05} shirt={MARIGOLD} />
      <g fill={p.treeLight}>
        <ellipse cx={-70} cy={1} rx={30} ry={9} />
        <ellipse cx={118} cy={2} rx={20} ry={8} />
      </g>
    </>
  );
}

/** A home, and a parent walking a child along the path to school. */
function Parent({ p }: P) {
  return (
    <>
      <path d="M-78 8Q0 26 190 10" stroke={p.path} strokeOpacity={0.9} strokeWidth={6} strokeDasharray="13 9" strokeLinecap="round" fill="none" />
      <rect x={-124} y={-50} width={76} height={50} fill={p.wall} />
      <rect x={-58} y={-50} width={10} height={50} fill={p.wallShade} />
      <path d="M-104 -78h10v20h-10z" fill={p.wallShade} />
      <path d="M-134 -48L-86 -88L-38 -48z" fill={p.roof} />
      <path d="M-94 0v-26a8 8 0 0 1 16 0v26z" fill={p.door} />
      <rect x={-116} y={-36} width={14} height={14} rx={2} fill={p.lit ?? p.glass} />
      <rect x={-70} y={-36} width={10} height={14} rx={2} fill={p.lit ?? p.glass} />
      <ellipse cx={-140} cy={1} rx={22} ry={9} fill={p.treeLight} />
      <path d="M36 -30L52 -24" stroke={p.trim} strokeWidth={4} strokeLinecap="round" />
      <Person p={p} x={26} s={1.3} shirt={p.trim} />
      <Person p={p} x={60} s={0.92} shirt={CORAL} bag />
    </>
  );
}

/** The school van on the road, a child waiting at the stop. */
function Driver({ p }: P) {
  const glass = p.lit ?? p.glass;
  return (
    <>
      <path d="M-112 6V-62" stroke={p.pole} strokeWidth={3} strokeLinecap="round" />
      <circle cx={-112} cy={-68} r={11} fill={MARIGOLD} />
      <rect x={-118} y={-72} width={12} height={8} rx={2} fill={p.roof} />
      <g transform="translate(-140 6)">
        <Person p={p} x={0} s={1.05} shirt={CORAL} bag />
      </g>
      <g transform="translate(22 10)">
        <path d="M-74 -8V-52q0 -12 12 -12h82q10 0 17 9l18 23q19 4 19 16v16z" fill={MARIGOLD} />
        <path d="M-74 -22h148v5h-148z" fill={p.trim} opacity={0.9} />
        <path d="M-62 -54h30v20h-30zM-25 -54h30v20h-30zM12 -54h16q5 0 8 4l12 16h-36z" fill={glass} />
        <circle cx={70} cy={-13} r={4} fill={p.lit ?? p.trim} />
        <circle cx={-42} cy={-5} r={11} fill={p.trunk} />
        <circle cx={-42} cy={-5} r={4} fill={p.trim} />
        <circle cx={40} cy={-5} r={11} fill={p.trunk} />
        <circle cx={40} cy={-5} r={4} fill={p.trim} />
      </g>
    </>
  );
}

/** Graduation day: a gate with bunting, two graduates and their caps in the air. */
function Alumni({ p }: P) {
  const cap = (x: number, y: number, r: number) => (
    <g transform={`translate(${x} ${y}) rotate(${r})`}>
      <path d="M-7 1h14v7h-14z" fill={p.trunk} />
      <path d="M0 -7L16 0L0 7L-16 0z" fill={p.roof} />
      <path d="M0 0L13 2V11" stroke={MARIGOLD} strokeWidth={2} strokeLinecap="round" fill="none" />
    </g>
  );
  return (
    <>
      <path d="M-92 0V-96M92 0V-96" stroke={p.pole} strokeWidth={3.4} strokeLinecap="round" />
      <circle cx={-92} cy={-99} r={4} fill={MARIGOLD} />
      <circle cx={92} cy={-99} r={4} fill={MARIGOLD} />
      <path d="M-92 -92Q0 -58 92 -92" stroke={p.pole} strokeWidth={1.6} fill="none" />
      <path d="M-72 -85l14 5l-10 13zM-14 -75l14 0l-7 15zM44 -80l14 -5l-4 18z" fill={MARIGOLD} />
      <path d="M-44 -79l14 3l-9 14zM16 -75l14 -3l-5 16z" fill={CORAL} />
      <path d="M-28 -34L-40 -52M36 -34L48 -52" stroke={p.roof} strokeWidth={5} strokeLinecap="round" />
      <Person p={p} x={-20} s={1.25} gown />
      <Person p={p} x={28} s={1.25} gown />
      {cap(-52, -118, -18)}
      {cap(6, -132, 8)}
      {cap(60, -114, 22)}
      <path d="M-50 0h100l12 24h-124z" fill={p.path} opacity={0.55} />
    </>
  );
}

const SCENES: Record<SkyScene, (props: P) => React.ReactElement> = {
  super: Super,
  principal: Principal,
  office: Office,
  teacher: Teacher,
  student: Student,
  parent: Parent,
  driver: Driver,
  alumni: Alumni,
};

export function RoleScene({ scene, p }: P & { scene: SkyScene }) {
  const Scene = SCENES[scene];
  return <Scene p={p} />;
}
