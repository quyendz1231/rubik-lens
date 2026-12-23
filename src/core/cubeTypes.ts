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
    scanHintVi: 'Từ mặt Xanh lá, cúi mặt TRẮNG về phía camera (Xanh lá ở mép dưới).',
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
    scanHintVi: 'Từ mặt Xanh lá, xoay khối sang trái 90° để thấy mặt ĐỎ (Trắng vẫn ở trên).',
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
    scanHintVi: 'Cầm mặt tâm XANH LÁ hướng thẳng vào camera, tâm TRẮNG hướng lên trên.',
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
    scanHintVi: 'Từ mặt Xanh lá, ngửa đáy VÀNG lên hướng camera (Xanh lá ở mép trên).',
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
    scanHintVi: 'Xoay tiếp sang trái 90° để thấy mặt CAM (Trắng vẫn ở trên).',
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
    scanHintVi: 'Xoay tiếp sang trái 90° để thấy mặt XANH DƯƠNG (Trắng vẫn ở trên).',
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
    label: 'Tầng Trên (Trắng)',
    cw: 'Xoay tầng TRÊN sang TRÁI 90° (theo chiều kim đồng hồ nhìn từ trên)',
    ccw: 'Xoay tầng TRÊN sang PHẢI 90° (ngược chiều kim đồng hồ)',
    dbl: 'Xoay tầng TRÊN 180° (2 nấc)',
  },
  D: {
    label: 'Tầng Dưới (Vàng)',
    cw: 'Xoay tầng DƯỚI sang PHẢI 90° (theo chiều kim đồng hồ nhìn từ dưới)',
    ccw: 'Xoay tầng DƯỚI sang TRÁI 90° (ngược chiều kim đồng hồ)',
    dbl: 'Xoay tầng DƯỚI 180° (2 nấc)',
  },
  R: {
    label: 'Mặt Phải (Đỏ)',
    cw: 'Xoay mặt PHẢI đẩy LÊN 90°',
    ccw: 'Xoay mặt PHẢI kéo XUỐNG 90°',
    dbl: 'Xoay mặt PHẢI 180° (2 nấc)',
  },
  L: {
    label: 'Mặt Trái (Cam)',
    cw: 'Xoay mặt TRÁI kéo XUỐNG 90°',
    ccw: 'Xoay mặt TRÁI đẩy LÊN 90°',
    dbl: 'Xoay mặt TRÁI 180° (2 nấc)',
  },
  F: {
    label: 'Mặt Trước (Xanh lá)',
    cw: 'Xoay mặt TRƯỚC sang PHẢI 90° (theo chiều kim đồng hồ)',
    ccw: 'Xoay mặt TRƯỚC sang TRÁI 90° (ngược chiều kim đồng hồ)',
    dbl: 'Xoay mặt TRƯỚC 180° (2 nấc)',
  },
  B: {
    label: 'Mặt Sau (Xanh dương)',
    cw: 'Xoay mặt SAU sang TRÁI 90° (theo chiều kim đồng hồ nhìn từ sau)',
    ccw: 'Xoay mặt SAU sang PHẢI 90° (ngược chiều kim đồng hồ nhìn từ sau)',
    dbl: 'Xoay mặt SAU 180° (2 nấc)',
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
