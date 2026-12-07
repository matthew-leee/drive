export interface LexiconEntry {
  readonly term: string;
  readonly preferred: string;
}

/** Mainland Mandarin wording that must not appear in zh-HK copy. */
export const MAINLAND_MANDARINISMS: readonly LexiconEntry[] = [
  { term: '方向盤', preferred: '軚盤' },
  { term: '倒車入庫', preferred: '泊L位／泊S位' },
  { term: '側方停車', preferred: '泊S位／泊L位' },
  { term: '後視鏡', preferred: '倒後鏡／駕駛鏡／側鏡' },
  { term: '剎車踏板', preferred: '腳掣' },
  { term: '離合器', preferred: '極力子／吊極力子' },
  { term: '熄火', preferred: '死火' },
  { term: '壓線', preferred: '踩線／壓白線／越線' },
  { term: '三點掉頭', preferred: '窄路掉頭／三手軚' },
  { term: '汽車', preferred: '私家車／車輛' },
  { term: '駕照', preferred: '駕駛執照' },
  { term: '駕校', preferred: '駕駛學校' },
  { term: '路考', preferred: '丙部試／路試' },
  { term: '科目二', preferred: '乙部試' },
  { term: '科目三', preferred: '丙部試' },
  { term: '停車位', preferred: '泊位／車位' },
  { term: '人行道', preferred: '行人路' },
  { term: '人行橫道', preferred: '斑馬線' },
  { term: '變道', preferred: '轉線／切線' },
  { term: '超車', preferred: '扒頭' },
  { term: '方向燈', preferred: '信號燈／打燈' },
  { term: '轉向燈', preferred: '信號燈／打燈' },
  { term: '手剎', preferred: '手掣' },
  { term: '腳剎', preferred: '腳掣' },
  { term: '變速箱', preferred: '波箱' },
  { term: '檔位', preferred: '波檔' },
  { term: '車道', preferred: '行車線' },
  { term: '路肩', preferred: '石壆／路邊' },
  { term: '停止線', preferred: '停車白線' },
  { term: '違章', preferred: '違例' },
  { term: '違規', preferred: '違例' },
  { term: '交警', preferred: '交通警察' },
  { term: '軟體', preferred: '軟件' },
  { term: '不合格', preferred: '不及格' },
  { term: '合格', preferred: '及格' },
];

/** Mandarin-only colloquial wording that must not appear in zhHK colloquialHint text. */
export const MANDARIN_COLLOQUIALISMS: readonly LexiconEntry[] = [
  { term: '的', preferred: '嘅' },
  { term: '了', preferred: '咗' },
  { term: '是', preferred: '係' },
  { term: '不', preferred: '唔' },
  { term: '這', preferred: '呢' },
  { term: '那', preferred: '嗰' },
  { term: '我們', preferred: '我哋' },
  { term: '你們', preferred: '你哋' },
  { term: '他們', preferred: '佢哋' },
  { term: '們', preferred: '哋' },
  { term: '什麼', preferred: '乜嘢' },
  { term: '怎麼', preferred: '點' },
  { term: '為什麼', preferred: '點解' },
  { term: '現在', preferred: '而家' },
  { term: '哪裡', preferred: '邊度' },
  { term: '一會兒', preferred: '陣間' },
  { term: '沒有', preferred: '冇' },
  { term: '沒', preferred: '冇' },
  { term: '不要', preferred: '唔好' },
  { term: '但是', preferred: '但係' },
  { term: '就是', preferred: '就係' },
  { term: '很', preferred: '好' },
  { term: '嗎', preferred: '呀' },
  { term: '吗', preferred: '呀' },
  { term: '給', preferred: '俾' },
  { term: '這樣', preferred: '咁樣' },
];

/** Cantonese-only particles and words; at least one must appear in colloquialHint text. */
export const CANTONESE_MARKERS: readonly string[] = [
  '唔', '係', '嘅', '咗', '冇', '佢', '哋', '咁', '嚟', '啲', '㗎', '喇', '啦', '咩', '嘢', '揸',
  '嗰', '俾', '咪', '喺', '噉', '乜', '郁', '嘞', '而家', '邊度', '點解', '淨係', '先至',
];

/** Simplified-only characters (no Traditional form in common use) that must not appear in zhHK text. */
const SIMPLIFIED_ONLY_CHARACTERS: ReadonlySet<string> = new Set(
  [
    ...'车驶驾轮盘线灯边说这个们为对时听会样体国场规护坏离脚险红绿黄阔转点来请认连录设处证术试将尽张务节门问题长发开关进过还后没应无实显则产价业习从优视据报调与当并卖买钱辆仅数图专类须队备声总启压觉讲谁东乐亲颗让么严拧迟纸两写读难宽选现岁万',
  ],
);

export function findMainlandMandarinisms(text: string): readonly LexiconEntry[] {
  return MAINLAND_MANDARINISMS.filter((entry) => text.includes(entry.term));
}

export function findMandarinColloquialisms(text: string): readonly LexiconEntry[] {
  return MANDARIN_COLLOQUIALISMS.filter((entry) => text.includes(entry.term));
}

export function findSimplifiedCharacters(text: string): readonly string[] {
  const found = new Set<string>();
  for (const character of text) {
    if (SIMPLIFIED_ONLY_CHARACTERS.has(character)) {
      found.add(character);
    }
  }
  return [...found];
}

export function hasCantoneseMarker(text: string): boolean {
  return CANTONESE_MARKERS.some((marker) => text.includes(marker));
}
