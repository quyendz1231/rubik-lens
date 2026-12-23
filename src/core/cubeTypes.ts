export type Face = 'U' | 'R' | 'F' | 'D' | 'L' | 'B';

export type Move =
  | 'U' | "U'" | 'U2'
  | 'R' | "R'" | 'R2'
  | 'F' | "F'" | 'F2'
  | 'D' | "D'" | 'D2'
  | 'L' | "L'" | 'L2'
  | 'B' | "B'" | 'B2';

export interface RGB {
  r: number;
  g: number;
  b: number;
}

export interface FaceMeta {
  face: Face;
  nameVi: string;
  colorNameVi: string;
  hex: string;
  textHex: string;
  rgb: RGB;
  /** Which adjacent face should be at the TOP of the camera when scanning this face */
  topRefVi: string;
  topRefFace: Face;
  /** Which adjacent face should be at the BOTTOM of the camera when scanning this face */
  bottomRefFace: Face;
  scanHintVi: string;
}

export const FACE_ORDER: Face[] = ['U', 'R', 'F', 'D', 'L', 'B'];

/** Intuitive human scanning sequence when holding a cube */
export const SCAN_ORDER: Face[] = ['F', 'R', 'B', 'L', 'U', 'D'];

export const FACE_META: Record<Face, FaceMeta> = {
  U: {
    face: 'U',
    nameVi: 'Mặt Trên (U)',
    colorNameVi: 'Trắng',
    hex: '#F8FAFC',
    textHex: '#0F172A',
    rgb: { r: 238, g: 242, b: 246 },
    topRefVi: 'Xanh dương ở mép trên',
    topRefFace: 'B',
    bottomRefFace: 'F',
    scanHintVi: 'Cúi mặt TRẮNG vào camera — Xanh dương ở TRÊN, Xanh lá ở DƯỚI.',
  },
  R: {
    face: 'R',
    nameVi: 'Mặt Phải (R)',
    colorNameVi: 'Đỏ',
    hex: '#EF4444',
    textHex: '#FFFFFF',
    rgb: { r: 205, g: 38, b: 38 },
    topRefVi: 'Trắng ở mép trên',
    topRefFace: 'U',
    bottomRefFace: 'D',
    scanHintVi: 'Từ Xanh lá xoay ngang sang trái 90° sang mặt ĐỎ — Trắng ở TRÊN, Vàng ở DƯỚI.',
  },
  F: {
    face: 'F',
    nameVi: 'Mặt Trước (F)',
    colorNameVi: 'Xanh lá',
    hex: '#22C55E',
    textHex: '#052E16',
    rgb: { r: 28, g: 168, b: 76 },
    topRefVi: 'Trắng ở mép trên',
    topRefFace: 'U',
    bottomRefFace: 'D',
    scanHintVi: 'Đưa mặt tâm XANH LÁ vào camera — Trắng hướng lên TRÊN, Vàng hướng xuống DƯỚI.',
  },
  D: {
    face: 'D',
    nameVi: 'Mặt Dưới (D)',
    colorNameVi: 'Vàng',
    hex: '#FACC15',
    textHex: '#422006',
    rgb: { r: 238, g: 205, b: 25 },
    topRefVi: 'Xanh lá ở mép trên',
    topRefFace: 'F',
    bottomRefFace: 'B',
    scanHintVi: 'Từ Xanh lá ngửa đáy VÀNG lên — Xanh lá ở TRÊN, Xanh dương ở DƯỚI.',
  },
  L: {
    face: 'L',
    nameVi: 'Mặt Trái (L)',
    colorNameVi: 'Cam',
    hex: '#F97316',
    textHex: '#FFFFFF',
    rgb: { r: 236, g: 112, b: 24 },
    topRefVi: 'Trắng ở mép trên',
    topRefFace: 'U',
    bottomRefFace: 'D',
    scanHintVi: 'Xoay tiếp sang mặt CAM — Trắng vẫn ở TRÊN, Vàng vẫn ở DƯỚI.',
  },
  B: {
    face: 'B',
    nameVi: 'Mặt Sau (B)',
    colorNameVi: 'Xanh dương',
    hex: '#3B82F6',
    textHex: '#FFFFFF',
    rgb: { r: 30, g: 92, b: 215 },
    topRefVi: 'Trắng ở mép trên',
    topRefFace: 'U',
    bottomRefFace: 'D',
    scanHintVi: 'Xoay tiếp sang mặt XANH DƯƠNG — Trắng vẫn ở TRÊN, Vàng vẫn ở DƯỚI.',
  },
};

export interface MoveGuide {
  move: Move;
  face: Face;
  turns: 1 | -1 | 2;
  titleVi: string;
  detailVi: string;
}

const FACE_ACTION_VI: Record<Face, { label: string; cw: string; ccw: string; dbl: string }> = {
  U: {
    label: 'Hàng TRÊN (Trắng)',
    cw: 'Gạt hàng TRÊN sang TRÁI 1 nấc (←)',
    ccw: 'Gạt hàng TRÊN sang PHẢI 1 nấc (→)',
    dbl: 'Gạt hàng TRÊN 2 nấc (180°)',
  },
  D: {
    label: 'Hàng DƯỚI (Vàng)',
    cw: 'Gạt hàng DƯỚI sang PHẢI 1 nấc (→)',
    ccw: 'Gạt hàng DƯỚI sang TRÁI 1 nấc (←)',
    dbl: 'Gạt hàng DƯỚI 2 nấc (180°)',
  },
  R: {
    label: 'Cột PHẢI (Đỏ)',
    cw: 'Đẩy cột PHẢI LÊN 1 nấc (↑)',
    ccw: 'Kéo cột PHẢI XUỐNG 1 nấc (↓)',
    dbl: 'Xoay cột PHẢI 2 nấc (180°)',
  },
  L: {
    label: 'Cột TRÁI (Cam)',
    cw: 'Kéo cột TRÁI XUỐNG 1 nấc (↓)',
    ccw: 'Đẩy cột TRÁI LÊN 1 nấc (↑)',
    dbl: 'Xoay cột TRÁI 2 nấc (180°)',
  },
  F: {
    label: 'Mặt TRƯỚC (Xanh lá)',
    cw: 'Xoay mặt TRƯỚC sang PHẢI 1 nấc (↻)',
    ccw: 'Xoay mặt TRƯỚC sang TRÁI 1 nấc (↺)',
    dbl: 'Xoay mặt TRƯỚC nửa vòng (180°)',
  },
  B: {
    label: 'Lớp SAU CÙNG (Xanh dương)',
    cw: 'Giữ nguyên khối · Gạt mép trên lớp SAU sang TRÁI 1 nấc (←)',
    ccw: 'Giữ nguyên khối · Gạt mép trên lớp SAU sang PHẢI 1 nấc (→)',
    dbl: 'Giữ nguyên khối · Xoay lớp SAU nửa vòng (180°)',
  },
};

export function describeMove(move: Move): MoveGuide {
  const face = move[0] as Face;
  const suffix = move.slice(1);
  const turns: 1 | -1 | 2 = suffix === "'" ? -1 : suffix === '2' ? 2 : 1;
  const info = FACE_ACTION_VI[face];
  return {
    move,
    face,
    turns,
    titleVi: info.label,
    detailVi: turns === 1 ? info.cw : turns === -1 ? info.ccw : info.dbl,
  };
}

export function invertMove(move: Move): Move {
  const face = move[0] as Face;
  const suffix = move.slice(1);
  if (suffix === '2') return move;
  if (suffix === "'") return face;
  return `${face}'` as Move;
}
