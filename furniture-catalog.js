// Furniture groups follow home_style_model/build_scene.py.
// Pivots use plan metres [x, planY]; glTF world coordinates are [x, height, planY].
// obstacleIds refer to walkthrough_navigation.json's navigation obstacles.
export const FURNITURE = [
  { id: 'sofa', label: '沙發', pivot: [0.675, 3.0], sizeLabel: '220 × 95 cm', obstacleIds: ['sofa'] },
  { id: 'coffee_table', label: '茶几與書本', pivot: [2.1, 3.0], sizeLabel: '直徑 86 cm', obstacleIds: ['coffee_table'] },
  { id: 'desk', label: '書桌與電腦', pivot: [1.5, 0.475], sizeLabel: '160 × 65 cm', obstacleIds: ['desk'] },
  { id: 'desk_chair', label: '書桌椅', pivot: [1.45, 1.12], sizeLabel: '約 44 × 48 cm（含椅腳）', obstacleIds: ['desk_chair'] },
  { id: 'low_storage', label: '收納矮櫃', pivot: [3.1, 0.35], sizeLabel: '120 × 45 cm', obstacleIds: ['low_storage'] },
  { id: 'fridge', label: '冰箱', pivot: [4.025, 0.475], sizeLabel: '65 × 65 cm（未含把手）', obstacleIds: ['fridge'] },
  { id: 'dining_table', label: '圓餐桌', pivot: [4.75, 3.4], sizeLabel: '直徑 100 cm', obstacleIds: ['dining_table'] },
  { id: 'dining_chair_south', label: '餐椅 A（圖面下側）', pivot: [4.75, 4.23], sizeLabel: '約 44 × 48 cm（含椅腳）', obstacleIds: ['dining_chair_south'] },
  { id: 'dining_chair_north', label: '餐椅 B（圖面上側）', pivot: [4.75, 2.57], sizeLabel: '約 44 × 48 cm（含椅腳）', obstacleIds: ['dining_chair_north'] },
  { id: 'bed', label: '低床與寢具', pivot: [7.275, 5.525], sizeLabel: '床架 205 × 165 cm；床墊 200 × 160 cm', obstacleIds: ['bed_frame', 'bed_duvet_overhang'] },
  { id: 'wardrobe', label: '衣櫃', pivot: [8.0, 3.45], sizeLabel: '130 × 60 cm', obstacleIds: ['wardrobe'] },
  { id: 'bedside_stool', label: '床頭凳與閱讀燈', pivot: [7.8, 4.38], sizeLabel: '直徑 44 cm', obstacleIds: ['bedside_stool'] },
  { id: 'living_plant', label: '客廳盆栽', pivot: [0.45, 4.42], sizeLabel: '盆器直徑 32 cm', obstacleIds: ['living_plant_pot'] },
  { id: 'window_plant', label: '窗側盆栽', pivot: [5.9, 6.76], sizeLabel: '盆器直徑 32 cm', obstacleIds: ['window_plant_pot'] },
  { id: 'rug', label: '客廳地毯', pivot: [2.13, 3.0], sizeLabel: '210 × 230 cm', obstacleIds: [], soft: true },
];

function normalizeName(name) {
  return String(name ?? '')
    .toLowerCase()
    .replace(/(?:[._]\d{3,})+$/g, '')
    // GLTFLoader's node-name sanitiser also removes dots: Pillow.001 -> Pillow001.
    .replace(/([a-z])\d{3,}$/g, '$1')
    .replace(/[_\s]+/g, ' ')
    .trim();
}

/**
 * Classify original meshes once, before regrouping/moving them.
 * Plant components share mesh names, so use each mesh's original world centre.
 * Return null for fixed architecture, kitchen equipment, services and decor.
 */
export function furnitureIdForMesh(meshName, worldCenterArray) {
  const name = normalizeName(meshName);
  if (!name || isOverheadMesh(name)) return null;

  // More specific names precede broad furniture prefixes.
  if (/^desk chair\b/.test(name)) return 'desk_chair';
  if (/^dining chair a\b/.test(name)) return 'dining_chair_south';
  if (/^dining chair b\b/.test(name)) return 'dining_chair_north';
  if (/^(?:bedside low stool|small reading lamp)\b/.test(name)) return 'bedside_stool';

  if (/^sofa\b/.test(name)) return 'sofa';
  if (/\bcoffee table\b/.test(name) || /^books on coffee\b/.test(name)) return 'coffee_table';
  if (/^(?:desk\b|monitor\b|keyboard\b)/.test(name)) return 'desk';
  if (/^(?:low modular steel storage|storage (?:upright|top tube|knob))\b/.test(name)) return 'low_storage';
  if (/^(?:compact refrigerator|fridge (?:lower division|handle))\b/.test(name)) return 'fridge';
  if (/^(?:dining 100cm round top|dining pedestal)\b/.test(name)) return 'dining_table';
  if (/^(?:bed\b|mattress\b|soft ivory duvet\b|pillow\b|folded dusty blue bed throw\b)/.test(name)) return 'bed';
  if (/^wardrobe\b/.test(name)) return 'wardrobe';
  if (/^living rug\b/.test(name)) return 'rug';

  if (/^(?:terracotta plant pot|plant (?:stem|leaf))\b/.test(name)) {
    const x = worldCenterArray?.[0];
    const planY = worldCenterArray?.[2];
    if (!Number.isFinite(x) || !Number.isFinite(planY)) return null;
    const livingDistance = Math.hypot(x - 0.45, planY - 4.42);
    const windowDistance = Math.hypot(x - 5.9, planY - 6.76);
    return livingDistance <= windowDistance ? 'living_plant' : 'window_plant';
  }

  return null;
}

/** Hide only upper architecture/services/ceiling lights in the overhead editor. */
export function isOverheadMesh(meshName) {
  const name = normalizeName(meshName);
  // These are intentionally not ceiling services or a dining pendant.
  if (/^(?:small reading lamp|sleeping curtain track)\b/.test(name)) return false;
  return /\b(?:slab|beam|erv|dehumidifier|dh|hvac|grille)\b/.test(name)
    || /^ceiling (?:electrical )?conduit\b/.test(name)
    || /^(?:living track|track spotlight|track\s*light)\b/.test(name)
    || /\b(?:rice paper pendant|pendant cord|paper pendant fill)\b/.test(name)
    || /\bkitchen hood\b/.test(name);
}
