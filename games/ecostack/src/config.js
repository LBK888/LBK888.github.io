// 全域常數與可調參數
export const H = 0.8;            // 每層高度
export const BASE = 3;           // 底座邊長
export const BASE_LAYERS = 3;    // 開場就存在的底座水槽層數（不計分）
export const CORNER = 0.2;       // 水族箱圓角半徑
export const MAX_LAYERS = 1024;  // 圖層資料貼圖寬度

// 正交相機方向（等角視角）
const L = Math.hypot(1, 0.9, 1);
export const CAM_DIR = [1 / L, 0.9 / L, 1 / L];
export const SIN_E = 0.9 / L;
export const COS_E = Math.SQRT2 / L;

// 生態分區（以「海拔」計，無盡模式中 1 層 = 1 海拔）
export const ZONES = [
  { id: 'deep',  from: 0,   name: '深海區',   note: '方塊等速漂移' },
  { id: 'coral', from: 42,  name: '珊瑚區',   note: '海流柔和，兩端放慢、中央加速' },
  { id: 'sun',   from: 95,  name: '淺海',     note: '有洋流，順流快、逆流慢' },
  { id: 'tide',  from: 150, name: '潮間帶',   note: '潮汐起伏，速度忽快忽慢' },
  { id: 'sky',   from: 200, name: '天空',     note: '陣風會推著方塊跑' },
  { id: 'space', from: 300, name: '外太空',   note: '低重力，擺幅更大' },
];
export function zoneAt(alt) {
  let z = ZONES[0];
  for (const q of ZONES) if (alt >= q.from) z = q;
  return z;
}

export const MODES = {
  endless: { id: 'endless', altScale: 1, speed0: 2.15, speedGain: 2.25, speedTau: 58 },
  sprint:  { id: 'sprint',  altScale: 5, speed0: 2.7,  speedGain: 1.7,  speedTau: 26, time: 60 },
  hero:    { id: 'hero',    altScale: 20 },
};

export const RULES = {
  perfect: 0.16,          // 完美判定容差
  amp: 2.6, ampMin: 1.6,
  anchorAt: 3, slowAt: 5, bonusAt: 8,
  maxAnchor: 2,
  slowScale: 0.56, slowDrops: 3,
  narrow: 0.95,           // 小於此寬度視為「危險」
  repairKeep: 0.65,       // 修復時保留的懸空比例
  drop: 0.055, hover: 0.15,
};
