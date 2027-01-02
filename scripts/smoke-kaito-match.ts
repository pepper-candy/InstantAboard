/**
 * Smoke checks for kaito timetable-to-pier matching.
 *
 * Run: npx tsx scripts/smoke-kaito-match.ts
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { KaitoPack, KaitoService } from "../src/lib/extras";
import { kaitoPlaceTexts, kaitoRowHitsStop, type KaitoMatchStop, type KaitoSailRow } from "../src/lib/kaitoMatch";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pack = JSON.parse(readFileSync(join(root, "public/data/kaito.json"), "utf8")) as KaitoPack;

let failed = 0;
function assert(label: string, cond: boolean, detail = ""): void {
  console.log(`${cond ? "ok  " : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!cond) failed++;
}

function sailRowsOf(svc: KaitoService): KaitoSailRow[] {
  return svc.schedule.filter((row): row is KaitoSailRow => row.type !== "note");
}

function hits(svc: KaitoService, stopId: string): KaitoSailRow[] {
  const stop = svc.stops.find((s) => s.id === stopId);
  if (!stop) return [];
  const peers: KaitoMatchStop[] = svc.stops.map((s) => ({ id: s.id, name: s.name }));
  return sailRowsOf(svc).filter((row) => kaitoRowHitsStop(row, { id: stop.id, name: stop.name }, peers));
}

function clocksOf(rows: KaitoSailRow[]): string[] {
  return [
    ...new Set(
      rows.flatMap((row) => {
        if (row.type !== "clocks") return [];
        return row.times;
      }),
    ),
  ];
}

function svc(code: string): KaitoService {
  const found = pack.services.find((s) => s.code === code);
  if (!found) throw new Error(`missing ${code}`);
  return found;
}

const skw9 = svc("SKW 9");
assert("SKW 9 西灣河 → 101351", clocksOf(hits(skw9, "101351")).includes("09:30"));
assert("SKW 9 101351 does not get 將軍澳 10:00", !clocksOf(hits(skw9, "101351")).includes("10:00"));
assert("SKW 9 將軍澳 → 80000020", clocksOf(hits(skw9, "80000020")).includes("10:00"));
assert("SKW 9 80000020 does not get 西灣河 09:30", !clocksOf(hits(skw9, "80000020")).includes("09:30"));

const skw6 = svc("SKW 6");
const skw6SaiWan = clocksOf(hits(skw6, "101351"));
const skw6Public = clocksOf(hits(skw6, "101352"));
const skw6North = clocksOf(hits(skw6, "101327"));
assert("SKW 6 西灣河 → 101351", skw6SaiWan.includes("09:00") && skw6SaiWan.includes("13:30") && skw6SaiWan.includes("16:45"));
assert("SKW 6 東龍島 → 101352", skw6Public.includes("09:45") && skw6Public.includes("16:00") && skw6Public.includes("17:30"));
assert("SKW 6 東龍島 → 101327 北碼頭", skw6North.includes("09:45") && skw6North.includes("16:00") && skw6North.includes("17:30"));
assert("SKW 6 北碼頭 does not get 西灣河-only 09:00 / 13:30 / 15:15", !skw6North.includes("09:00") && !skw6North.includes("13:30") && !skw6North.includes("15:15"));
assert("SKW 6 公眾碼頭 does not get 西灣河-only 09:00 / 13:30 / 15:15", !skw6Public.includes("09:00") && !skw6Public.includes("13:30") && !skw6Public.includes("15:15"));
assert("SKW 6 筲箕灣 does not get 東龍島-only 14:30 / 16:00 / 17:30", !skw6SaiWan.includes("14:30") && !skw6SaiWan.includes("16:00") && !skw6SaiWan.includes("17:30"));
assert(
  "SKW 6 leftover 馬料水/東平洲 from does not steal TKO/SKW 9 piers",
  hits(skw6, "101351").every((row) => kaitoPlaceTexts(row).some((t) => t.includes("西灣河"))),
);
assert(
  "SKW 6 東龍島 rows hit both island piers only",
  hits(skw6, "101327").every((row) => kaitoPlaceTexts(row).some((t) => t.includes("東龍島"))) &&
    hits(skw6, "101352").every((row) => kaitoPlaceTexts(row).some((t) => t.includes("東龍島"))),
);

const aberdeenStops: KaitoMatchStop[] = [
  { id: "101332", name: { zh: "香港仔海濱公眾登岸梯級", en: "Aberdeen Promenade Public Landing" } },
  { id: "101333", name: { zh: "香港仔魚類批發市場街渡碼頭", en: "Aberdeen Fish Market Pier" } },
];
const genericAberdeen: KaitoSailRow = {
  type: "clocks",
  day: { raw: "", days: [0], holiday: false, excludeHoliday: false, onDemand: false },
  from: "香港仔",
  times: ["07:00"],
  raw: "香港仔開出",
};
assert(
  "generic 香港仔 still ties neither Aberdeen landing",
  !kaitoRowHitsStop(genericAberdeen, aberdeenStops[0], aberdeenStops) &&
    !kaitoRowHitsStop(genericAberdeen, aberdeenStops[1], aberdeenStops),
);

const s1 = svc("S 1");
const promenade = hits(s1, "101332");
const fish = hits(s1, "101333");
const apLei = hits(s1, "101331");
assert(
  "S 1 promenade only 海濱 headway",
  promenade.length === 1 && promenade[0]?.type === "headway" && promenade[0].serviceStart === "07:10",
);
assert(
  "S 1 fish market only 批發市場 headway",
  fish.length === 1 && fish[0]?.type === "headway" && fish[0].serviceStart === "06:10",
);
assert(
  "S 1 鴨脷洲 both pontoon tables",
  apLei.length === 2 && apLei.every((row) => row.type === "headway" && row.from.includes("鴨脷洲")),
);

const tp19 = svc("TP 19");
assert("TP 19 大水坑 → 80000011 09:00", clocksOf(hits(tp19, "80000011")).includes("09:00"));
assert("TP 19 大水坑 does not get 約 17:00 arrival", !clocksOf(hits(tp19, "80000011")).includes("17:00"));
assert("TP 19 荔枝窩 still matches", clocksOf(hits(tp19, "101354")).includes("10:40"));

const tp2 = svc("TP 2");
assert("TP 2 塔門 matches 塔門開出", clocksOf(hits(tp2, "101134")).includes("07:45"));
assert("TP 2 黃石 matches 黃石碼頭開出", clocksOf(hits(tp2, "101130")).includes("08:30"));
assert("TP 2 高流灣 stays unmatched", clocksOf(hits(tp2, "80000013")).length === 0);

const tp1 = svc("TP 1");
const mls = clocksOf(hits(tp1, "101133"));
const tpc = clocksOf(hits(tp1, "101132"));
assert("TP 1 馬料水 09:00 and 15:30", mls.includes("09:00") && mls.includes("15:30") && !mls.includes("17:15"));
assert("TP 1 東平洲 17:15 only", tpc.includes("17:15") && !tpc.includes("09:00") && !tpc.includes("15:30"));

const tp20 = svc("TP 20");
assert("TP 20 沙頭角 keeps 08:30 depart", clocksOf(hits(tp20, "101343")).includes("08:30"));
assert("TP 20 沙頭角 drops 抵達 09:45", !clocksOf(hits(tp20, "101343")).includes("09:45"));
assert("TP 20 鴨洲 drops 約 17:20 arrival leftover", !clocksOf(hits(tp20, "80000008")).includes("17:20"));

const skw7 = svc("SKW 7");
assert("SKW 7 三家村 matches", clocksOf(hits(skw7, "101322")).includes("08:20"));
assert("SKW 7 東龍島 → 公眾碼頭", clocksOf(hits(skw7, "101352")).includes("08:50"));

const abdn = svc("ABDN 15");
assert("ABDN 15 香港仔 matches", clocksOf(hits(abdn, "101125")).includes("10:00"));
assert("ABDN 15 footnote 10:30 not on 香港仔", !clocksOf(hits(abdn, "101125")).includes("10:30") || hits(abdn, "101125").every((row) => !/臨時取消/.test(Array.isArray(row.raw) ? row.raw.join(" ") : (row.raw ?? ""))));
assert("ABDN 15 footnote row dropped", sailRowsOf(abdn).filter((row) => /臨時取消/.test(Array.isArray(row.raw) ? row.raw.join(" ") : (row.raw ?? ""))).every((row) => !kaitoRowHitsStop(row, { id: "101125", name: abdn.stops[2]!.name }, abdn.stops)));

console.log("\n--- matrix ---");
for (const service of pack.services) {
  const peers: KaitoMatchStop[] = service.stops.map((s) => ({ id: s.id, name: s.name }));
  const rows = sailRowsOf(service);
  console.log(`\n${service.code} ${service.title.zh}`);
  for (const stop of service.stops) {
    const matched = rows.filter((row) => kaitoRowHitsStop(row, { id: stop.id, name: stop.name }, peers));
    const places = [...new Set(matched.flatMap((row) => kaitoPlaceTexts(row)))];
    console.log(`  ${stop.id} ${stop.name.zh}: ${matched.length ? places.join(" | ") : "(none)"}`);
  }
  for (const row of rows) {
    const hitIds = service.stops.filter((stop) => kaitoRowHitsStop(row, { id: stop.id, name: stop.name }, peers)).map((s) => s.id);
    if (hitIds.length === 0) {
      console.log(`  unmatched row from=${JSON.stringify(row.from)} places=${JSON.stringify(kaitoPlaceTexts(row))}`);
    }
  }
}

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall ok");
