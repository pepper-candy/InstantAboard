/**
 * Smoke checks for kaito per-direction search rows and opposite-bound flip.
 *
 * Run: npx tsx scripts/smoke-kaito-dirs.ts
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { kaitoDestAt, kaitoServiceOf, mergeKaito, type KaitoPack, type KaitoService } from "../src/lib/extras";
import { oppositeBound } from "../src/lib/opposite";
import type { EtaDb, Pin } from "../src/lib/types";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pack = JSON.parse(readFileSync(join(root, "public/data/kaito.json"), "utf8")) as KaitoPack;

const emptyDb = (): EtaDb => ({
  holidays: [],
  routeList: {},
  stopList: {},
  stopMap: {},
  serviceDayMap: {},
});

let failed = 0;
function assert(label: string, cond: boolean, detail = ""): void {
  console.log(`${cond ? "ok  " : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!cond) failed++;
}

function pinOf(routeId: string, stopId: string, stopSeq: number): Pin {
  return { id: "t", routeId, company: "kaito", stopId, stopSeq };
}

const fake: KaitoPack = {
  services: [
    {
      code: "X 1",
      title: { zh: "甲—乙", en: "A — B" },
      timetableUrl: { zh: "", en: "" },
      geoRoutes: [
        {
          id: "kaito+x+1",
          orig: { zh: "甲", en: "A" },
          dest: { zh: "乙單程成人收費$9", en: "B Single trip fare: $9" },
          stopIds: ["s1", "s2"],
          routeSeq: 1,
        },
        {
          id: "kaito+x+2",
          orig: { zh: "甲", en: "A" },
          dest: { zh: "乙單程成人收費$9", en: "B Single trip fare: $9" },
          stopIds: ["s2", "s1"],
          routeSeq: 2,
        },
        {
          id: "kaito+x+3",
          orig: { zh: "甲", en: "A" },
          dest: { zh: "乙單程成人收費$9", en: "B Single trip fare: $9" },
          stopIds: ["s1", "s2"],
          routeSeq: 1,
        },
        {
          id: "kaito+x+4",
          orig: { zh: "甲", en: "A" },
          dest: { zh: "乙單程成人收費$9", en: "B Single trip fare: $9" },
          stopIds: ["s1"],
          routeSeq: 2,
        },
      ],
      stops: [
        { id: "s1", name: { zh: "甲碼頭", en: "Pier A" }, lat: 22.3, lng: 114.1 },
        { id: "s2", name: { zh: "乙碼頭", en: "Pier B" }, lat: 22.4, lng: 114.2 },
      ],
      schedule: [],
    } satisfies KaitoService,
  ],
};

const fakeDb = mergeKaito(emptyDb(), fake);
assert("keeps first geo id", Boolean(fakeDb.routeList["kaito+x+1"]));
assert("registers reverse geo id", Boolean(fakeDb.routeList["kaito+x+2"]));
assert("skips duplicate stop sequence", fakeDb.routeList["kaito+x+3"] == null);
assert("skips geo with fewer than 2 stops", fakeDb.routeList["kaito+x+4"] == null);
assert("orig is first stop", fakeDb.routeList["kaito+x+1"]?.orig.zh === "甲碼頭");
assert("dest is last stop, not corridor title", fakeDb.routeList["kaito+x+1"]?.dest.zh === "乙碼頭");
assert("reverse dest is first stop", fakeDb.routeList["kaito+x+2"]?.dest.zh === "甲碼頭");
assert("outbound bound O", fakeDb.routeList["kaito+x+1"]?.bound.kaito === "O");
assert("inbound bound I", fakeDb.routeList["kaito+x+2"]?.bound.kaito === "I");
assert("same route code", fakeDb.routeList["kaito+x+1"]?.route === "X 1" && fakeDb.routeList["kaito+x+2"]?.route === "X 1");
assert("indexes reverse for timetable", Boolean(kaitoServiceOf("kaito+x+2")));
assert("destAt reverse last stop", kaitoDestAt("kaito+x+2", "s2")?.zh === "甲碼頭");

const fakeFlip = oppositeBound(fakeDb, pinOf("kaito+x+1", "s1", 0));
assert(
  "fake reverse flip",
  fakeFlip?.routeId === "kaito+x+2" && fakeFlip.stopId == null,
  JSON.stringify(fakeFlip && { id: fakeFlip.routeId, dest: fakeFlip.route.dest.zh }),
);

const db = mergeKaito(emptyDb(), pack);
const skw9Out = db.routeList["kaito+7000027+1"];
const skw9In = db.routeList["kaito+7000027+2"];
assert("SKW 9 outbound exists", skw9Out?.route === "SKW 9");
assert("SKW 9 inbound exists", skw9In?.route === "SKW 9");
assert("SKW 9 dest is last stop", skw9Out?.dest.zh === "筲箕灣避風塘十號梯台");
assert("SKW 9 orig is first stop", skw9Out?.orig.zh === "將軍澳南梯台");
assert("SKW 9 dest is not corridor title", skw9Out?.dest.zh !== "將軍澳（南）—西灣河");
assert("SKW 9 reverse dest", skw9In?.dest.zh === "將軍澳南梯台");
assert("SKW 9 reverse orig", skw9In?.orig.zh === "筲箕灣避風塘十號梯台");
assert("SKW 9 bounds O/I", skw9Out?.bound.kaito === "O" && skw9In?.bound.kaito === "I");
assert("SKW 9 reverse stop order", (skw9In?.stops.kaito ?? []).join(">") === "101351>80000020");
assert("SKW 9 reverse indexed", Boolean(kaitoServiceOf("kaito+7000027+2")));

const skw9Flip = oppositeBound(db, pinOf("kaito+7000027+1", "80000020", 0));
assert(
  "SKW 9 chip can switch direction",
  skw9Flip?.routeId === "kaito+7000027+2" && skw9Flip.stopId == null,
  JSON.stringify(skw9Flip && { id: skw9Flip.routeId, dest: skw9Flip.route.dest.zh }),
);
const skw9Back = oppositeBound(db, pinOf("kaito+7000027+2", "101351", 0));
assert("SKW 9 reverse switches back", skw9Back?.routeId === "kaito+7000027+1");

const tp1 = db.routeList["kaito+7016+1"];
assert("TP 1 dest has no fare note", Boolean(tp1?.dest.zh) && !/收費|fare|\$/i.test(`${tp1?.dest.zh} ${tp1?.dest.en}`));
assert("TP 1 dest is last stop", tp1?.dest.zh === "東平洲公眾碼頭");

assert("TP 20 skips 1-stop +2", db.routeList["kaito+7000025+2"] == null && db.routeList["kaito+7000030+2"] == null);
assert("TP 20 keeps 4-stop geos", Boolean(db.routeList["kaito+7000025+1"] && db.routeList["kaito+7000030+1"]));
assert("TP 20 4-stop has no opposite", oppositeBound(db, pinOf("kaito+7000025+1", "101343", 0)) == null);

assert("SKW 8 skip-Kau-Sai geo kept", Boolean(db.routeList["kaito+7000020+1"]));
assert("SKW 8 both 3-stop dirs", Boolean(db.routeList["kaito+7000028+1"] && db.routeList["kaito+7000028+2"]));
const skw8Flip = oppositeBound(db, pinOf("kaito+7000028+1", "80000006", 0));
assert("SKW 8 3-stop switches to reverse", skw8Flip?.routeId === "kaito+7000028+2");

const kaitoIds = Object.keys(db.routeList).filter((id) => db.routeList[id]?.co.includes("kaito"));
const bySeq = new Map<string, string[]>();
for (const id of kaitoIds) {
  const key = `${db.routeList[id]!.route}|${(db.routeList[id]!.stops.kaito ?? []).join(">")}`;
  const list = bySeq.get(key) ?? [];
  list.push(id);
  bySeq.set(key, list);
}
assert(
  "no duplicate stop sequences",
  [...bySeq.values()].every((ids) => ids.length === 1),
  JSON.stringify([...bySeq.entries()].filter(([, ids]) => ids.length > 1)),
);

for (const svc of pack.services) {
  const first = svc.geoRoutes.find((geo) => (geo.stopIds?.length ?? 0) >= 2);
  if (!first) continue;
  assert(`${svc.code} first geo still resolves`, Boolean(db.routeList[first.id]), first.id);
}

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall ok");
