# Kaito pier ↔ timetable matching log

This log records how InstantAboard attaches kaito (street ferry) departure times to a pier, what was checked in January 2026, and what a future new route should look like before anyone adds another alias.

The matcher lives in `src/lib/kaitoMatch.ts`. Aliases are **stop-id scoped**. A short shared label is never treated as a global synonym. Fortune Ferry, Sun Ferry, and HKKF do **not** use this name comparison: Fortune uses `route.freq`; Sun Ferry and HKKF use live ETA APIs.

Official wording was checked against the Transport Department kaito page and against `public/data/kaito.json` (TD HTML + GeoJSON names, generated 2026-10-21). No timetable clocks were invented. Intermediate stops whose timetable never lists a departure from that stop stay without times.

Re-check after a data refresh:

```
npx tsx scripts/smoke-kaito-match.ts
```

## How matching works

For each schedule row that is not a `note`:

1. Skip the row if it is not a departure: `from` is 抵達 / 到达, `raw` is an 約 arrival clock with no 開, or `raw` is a 臨時取消 footnote.
2. Collect place texts: `from`, the words before 開 in `raw`, and a parenthetical after 開出 (S 1 uses this to name the Aberdeen landing).
3. Fold punctuation, strip `開…`, strip `@…`, strip a leading 由.
4. Score that text against the pinned stop’s Chinese name, English name, and **that stop’s** aliases. A match is exact, “place contains stop token”, or “stop token contains place”, with a two-character Chinese / three-letter English minimum. There is **no** first-two-character heuristic.
5. The row is used only if this stop’s score is **strictly higher** than every other stop on the same service. A tie (the same short label hitting two nearby piers) attaches to neither — **except** when the tied stops share the same stop-id alias and the row’s place text is that alias. SKW 6’s two 東龍島 landings use this so both island piers show the island departures. A higher-scoring name still wins alone.

Leftover `from` values copied from another route (often 馬料水 / 東平洲) still sit in `kaito.json`. The matcher also reads the `raw` label before 開, so those leftovers do not attach times unless they uniquely name a stop on **this** service. They currently do not.

## Aliases added

| Stop id | Stop name | Alias | Services | Evidence |
| --- | --- | --- | --- | --- |
| `101351` | 筲箕灣避風塘十號梯台 / Shau Kei Wan Typhoon Shelter Landing No. 10 | 西灣河, Sai Wan Ho | SKW 9, SKW 6 | User-confirmed. TD boarding for both services is this landing. Route titles and 開出 columns say 西灣河 / Sai Wan Ho. One boat, two ends. This is **not** 太康街西灣河渡輪碼頭 (`101321`). |
| `80000011` | 沙田七十七區梯台 / Shatin Area 77 Landing | 大水坑, Tai Shui Hang | TP 19 | TD boarding: 沙田77區梯台. Title, fare (“由大水坑登船”), and 開出 column: 大水坑 / Tai Shui Hang. Only Sha Tin-side stop on the service. This is **not** 大水坑碼頭（近聖母神樂院） (`101340`, Discovery Bay). |
| `101352` | 東龍洲公眾碼頭 / Tung Lung Chau Public Pier | 東龍島, Tung Lung Island | SKW 7, SKW 6 | TD 開出 says 東龍島; stop GeoJSON says 東龍洲 (島 / 洲). SKW 7 has only this island pier, so the same wording is the public pier. SKW 6 also lists 東龍洲北碼頭; that stop now shares this alias (see `101327`). |
| `101327` | 東龍洲北碼頭 / Tung Lung Chau (North) Pier | 東龍島, Tung Lung Island | SKW 6 | Same 東龍島 開出 column as the public pier. PR 51 left this unmatched because the timetable never says 北. After a phone test on 2 Jan 2027 (16:20 HKT) showed three dashes here while the public pier showed 25 / 70, the user asked for the north pier to show the 東龍島 times. Shared-alias tie with `101352`; 西灣河 still stays on `101351`. |

No other aliases were added.

## Tightening (not aliases)

These were too loose before and are now refused:

- **Two-character head** (`筲箕`, `香港`, `東龍`, `東平`, …) could attach a label to a different nearby pier.
- **S 1** short label 香港仔 hit both Aberdeen landings. The timetable already names the landing in parentheses after 開出 / in `from`. Each headway now stays on its own pier.
- **TP 1** header rows (`星期六 由馬料水 由東平洲 …` and `from: 星期六`) no longer attach 馬料水 clocks to 東平洲.
- **TP 20** 抵達沙頭角 is an arrival column, not a Sha Tau Kok departure.
- **約** clocks with no 開 (TP 19 抵達大水坑 約下午5時; TP 20 leftover 約下午5時20分) are arrivals, not departures.
- **ABDN 15** footnote row that contains 臨時取消 is not a 10:30 departure.

## Per-service log

Each service lists every GeoJSON stop, the timetable departure labels, whether they matched **before** this change, and what was done.

### S 1 香港仔—鴨脷洲 / Aberdeen — Ap Lei Chau

Boarding: 香港仔海濱公眾登岸梯級 / 香港仔魚類批發市場街渡碼頭 / 鴨脷洲悅海華庭旁浮動碼頭.

| Stop | Timetable labels | Before | After |
| --- | --- | --- | --- |
| `101332` 香港仔海濱公眾登岸梯級 | 香港仔開出 （香港仔海濱公眾登岸梯級） 07:10–22:45 | Hit **both** 香港仔 labels (short 香港仔 + two-character 香港) | Only the 海濱 headway |
| `101333` 香港仔魚類批發市場街渡碼頭 | 香港仔開出 （香港仔魚類批發市場街渡碼頭） 06:10–23:50 | Same cross-hit | Only the 魚類批發市場 headway |
| `101331` 鴨脷洲 (悅海華庭旁的浮動碼頭) | 鴨脷洲開出 (two tables) | Matched | Unchanged. Both 鴨脷洲 tables belong to this one pontoon |

No alias. Parenthetical landing names in the official 開出 line are the evidence. A future row that only says 香港仔, with no landing in `from` or after 開出, would tie both Aberdeen stops and attach to neither — that is deliberate.

### ABDN 15 香港仔／赤柱—蒲台島 / Aberdeen / Stanley — Po Toi Island

Boarding: 香港仔翠華船務渡輪碼頭, 赤柱卜公碼頭, 蒲台島蒲台公眾碼頭.

| Stop | Timetable labels | Before | After |
| --- | --- | --- | --- |
| `101125` 香港仔 | 香港仔開 | Matched | Unchanged. Different stop id from S 1’s two landings |
| `101336` 赤柱(卜公碼頭) | 赤柱開（卜公碼頭） | Matched | Unchanged |
| `101326` 蒲台島蒲台公眾碼頭 | 蒲台島開 | Matched | Unchanged |

Unmatched on purpose: the Sunday footnote row (`raw` starts with @ 往蒲台島 … 臨時取消). That 10:30 is a cancelled 赤柱 sailing mentioned in a note, not a 香港仔 departure.

### TP 16 馬料水—荔枝窩 / Ma Liu Shui — Lai Chi Wo

| Stop | Timetable labels | Before | After |
| --- | --- | --- | --- |
| `80000023` 馬料水新渡輪碼頭 | 由馬料水開出 | Matched | Unchanged |
| `101354` 荔枝窩登岸梯級 | 由荔枝窩開出 | Matched | Unchanged |

Weekday rows are on-demand (預約), not invented clocks.

### TP 17 馬料水—吉澳／鴨洲 / Ma Liu Shui — Kat O / Ap Chau

| Stop | Timetable labels | Before | After |
| --- | --- | --- | --- |
| `80000023` 馬料水新渡輪碼頭 | 由馬料水開出 | Matched | Unchanged |
| `101342` 吉澳洲碼頭 | 由吉澳開 | Matched (吉澳 ⊂ 吉澳洲) | Unchanged |
| `80000008` 鴨洲公眾碼頭 | 由鴨洲開 | Matched | Unchanged |

Raw also says 抵達馬料水 for the return; that text sits after 開 and is not used as a departure place.

### TP 3 馬料水—深涌／荔枝莊／塔門／高流灣／赤徑／黃石

TD prints a column for every landing, including intermediates.

| Stop | Timetable labels | Before | After |
| --- | --- | --- | --- |
| `101133` 馬料水 | 由馬料水開 | Matched | Unchanged |
| `101136` 深涌 | 由深涌開 | Matched | Unchanged |
| `101137` 荔枝莊 | 由荔枝莊開 | Matched | Unchanged |
| `101134` 塔門碼頭 | 由塔門開 | Matched (塔門 ⊂ 塔門碼頭) | Unchanged |
| `80000013` 高流灣 | 由高流灣開 | Matched | Unchanged — this corridor **does** list 高流灣 |
| `101131` 赤徑 | 由赤徑開 | Matched | Unchanged |
| `101130` 黃石碼頭 | 由黃石碼頭開 | Matched | Unchanged |

No alias.

### TP 1 馬料水—東平洲 / Ma Liu Shui — Tung Ping Chau

Boarding: 科學園路馬料水渡輪碼頭 / 東平洲公眾碼頭. Official clocks: 由馬料水開出 9.00 a.m. and 3.30 p.m.; 由東平洲開出 5.15 p.m.

| Stop | Timetable labels | Before | After |
| --- | --- | --- | --- |
| `101133` 科學園路馬料水渡輪碼頭 | 馬料水 | Matched via 馬料水 ⊂ stop name | Unchanged for the real 馬料水 rows |
| `101132` 東平洲公眾碼頭 | 東平洲 | Matched, **plus** header rows that named both piers (two-character 東平) so 09:00 / 15:30 appeared at 東平洲 | Header / `from: 星期六` rows unmatched. 東平洲 keeps 17:15 only |

`from` leftover 馬料水 / 東平洲 on other services is a different bug; here the junk rows are parsed headers. Correct 馬料水 / 東平洲 rows already exist, so no clocks were invented.

### SKW 6 西灣河—東龍島 / Sai Wan Ho — Tung Lung Chau

Boarding: 筲箕灣避風塘十號梯台, 東龍洲公眾碼頭, 東龍洲北碼頭. Two 開出 columns only: 西灣河 / 東龍島. `from` in JSON is leftover 馬料水 / 東平洲; `raw` has the real labels.

| Stop | Timetable labels | Before | After |
| --- | --- | --- | --- |
| `101351` 筲箕灣避風塘十號梯台 | 西灣河開出 | **No match** (西灣河 vs 筲箕灣) | Alias. Same landing as SKW 9. Unchanged in the north-pier follow-up: still 西灣河 only, not 東龍島 |
| `101352` 東龍洲公眾碼頭 | 東龍島開出 | Matched via two-character 東龍 | Alias 東龍島 (島/洲). Same label as SKW 7’s only island pier. Still shows 東龍島 times after the north-pier follow-up |
| `101327` 東龍洲北碼頭 | 東龍島開出 (shared column) | Also received 東龍島 times (too loose two-character 東龍) | **PR 51 left unmatched.** Timetable never says 北. GeoJSON lists it as a third stop; a generic 東龍島 clock was not copied onto a second island pier besides the public pier already evidenced by SKW 7. **Follow-up (2 Jan 2027):** a rider at this pier on SKW 6, direction 往筲箕灣避風塘十號, saw three dashes at 16:20 HKT while `101352` showed 25 and 70 (東龍島 16:45 / 17:30) and `101351` showed 25 (西灣河 16:45). The user asked for the north pier to show the 東龍島 departure times. Same alias as `101352`; shared-alias tie attaches to both island piers. 西灣河 is not attached here |

Phone-test evidence is Saturday 2 January 2027, SKW 6 Saturday / Sunday / public-holiday clocks. No clocks were invented; the north pier now reads the same 東龍島 開出 row the public pier already used.

### SKW 7 三家村—東龍島 / Sam Ka Tsuen — Tung Lung Chau

Boarding: 三家村渡輪碼頭, 東龍洲公眾碼頭.

| Stop | Timetable labels | Before | After |
| --- | --- | --- | --- |
| `101322` 三家村渡輪碼頭 | 三家村開出 | Matched via `raw` (leftover `from` 馬料水 ignored) | Unchanged |
| `101352` 東龍洲公眾碼頭 | 東龍島開出 | Matched via 東龍 | Alias 東龍島, still this pier only (SKW 7 has no north pier) |

### SK 154 西貢—伙頭墳洲（晨曦會碼頭） / Sai Kung — Hap Mun Bay

| Stop | Timetable labels | Before | After |
| --- | --- | --- | --- |
| `80000006` 西貢公眾碼頭 | 西貢開出 | Matched via `raw` | Unchanged |
| `80000007` 伙頭墳洲(晨曦會碼頭) | 伙頭墳洲 （ 晨曦會碼頭 ） 開出 | Matched | Unchanged |

Leftover `from` 馬料水 / 東平洲 does not name either stop.

### SKW 8 西貢—滘西村／糧船灣 / Sai Kung — Kau Sai / Leung Shuen Wan

TD has a column per landing.

| Stop | Timetable labels | Before | After |
| --- | --- | --- | --- |
| `80000006` 西貢公眾碼頭 | 由西貢開出 | Matched | Unchanged |
| `80000016` 滘西村碼頭 | 由滘西村開出 | Matched | Unchanged |
| `80000017` 糧船灣碼頭 | 由糧船灣開出 | Matched | Unchanged |

No alias. Westbound ← clocks at 西貢 are stored as 西貢 rows in JSON; left as published.

### TP 20 沙頭角—荔枝窩／鴨洲／吉澳 / Sha Tau Kok — Lai Chi Wo / Ap Chau / Kat O

| Stop | Timetable labels | Before | After |
| --- | --- | --- | --- |
| `101343` 沙頭角公眾碼頭 | 由沙頭角開出 | Matched, **plus** 抵達沙頭角 ~09:45 / 11:55 / 13:45 / 16:40 shown as departures | 抵達 rows dropped. Real 開出 clocks kept |
| `101354` 荔枝窩公眾碼頭 | 由荔枝窩開出 | Matched | Unchanged |
| `101342` 吉澳洲碼頭 | 由吉澳開出 | Matched | Unchanged |
| `80000008` 鴨洲公眾碼頭 | 由鴨洲開出 | Matched, **plus** a leftover `from: 鴨洲` / `raw: 約下午5時20分` that TD labels 抵達吉澳 | 約 arrival leftover dropped. Real 鴨洲 開出 clocks kept |

### TP 2 塔門—高流灣／赤徑／黃石 / Tap Mun — Ko Lau Wan / Chek Keng / Wong Shek

Boarding lists 塔門, 高流灣, 赤徑（僅部分班次）, 黃石碼頭. Timetable columns are only 塔門開出 and 黃石碼頭開出. Footnote: starred trips are the 馬料水–塔門 kaito, calling 高流灣 / 赤徑 en route.

| Stop | Timetable labels | Before | After |
| --- | --- | --- | --- |
| `101134` 塔門 | 塔門開出 | Matched via `raw` (leftover `from` 馬料水) | Unchanged |
| `101130` 黃石碼頭 | 黃石碼頭開出 | Matched via `raw` (leftover `from` 東平洲) | Unchanged |
| `80000013` 高流灣 | none | Unmatched | **Still unmatched.** Intermediate. Do not copy 塔門 or 黃石 clocks here |
| 赤徑 | none | Not a GeoJSON stop on this service | Still absent. Partial calls only; no 赤徑 開出 column |

Leftover `from` 馬料水 / 東平洲 does not match 塔門 or 黃石 by name; `raw` does.

### SKW 9 將軍澳（南）—西灣河 / Tseung Kwan O (South) — Sai Wan Ho

Boarding: 將軍澳南梯台, 筲箕灣避風塘十號梯台. One boat, two ends. `from` leftover 馬料水 / 東平洲; `raw` has 西灣河開出 / 將軍澳（南）開出.

| Stop | Timetable labels | Before | After |
| --- | --- | --- | --- |
| `80000020` 將軍澳南梯台 | 將軍澳（南）開出 | Matched (將軍澳南 ⊂ 將軍澳南梯台) | Unchanged |
| `101351` 筲箕灣避風塘十號梯台 | 西灣河開出 | **No match** — three time boxes blank | Alias 西灣河 / Sai Wan Ho. User-confirmed same landing as 筲箕灣 for this stop |

### TP 19 大水坑—荔枝窩／吉澳／鴨洲 / Tai Shui Hang — Lai Chi Wo / Kat O / Ap Chau

Boarding: 沙田77區梯台, 荔枝窩登岸梯級, 吉澳洲碼頭, 鴨洲公眾碼頭.

| Stop | Timetable labels | Before | After |
| --- | --- | --- | --- |
| `80000011` 沙田七十七區梯台 | 由大水坑開出 09:00 | **No match** | Alias 大水坑 / Tai Shui Hang. 約下午5時 抵達大水坑 is **not** a departure |
| `101354` 荔枝窩公眾碼頭 | 由荔枝窩開出 | Matched | Unchanged |
| `101342` 吉澳洲碼頭 | 由吉澳開出 | Matched | Unchanged |
| `80000008` 鴨洲公眾碼頭 | 由鴨洲開出 | Matched | Unchanged |

JSON column assignment for some mid-loop clocks (13:10, 15:10) may not follow the TD table perfectly. Those rows already have a `from` pier name; this change does not re-parse that table or invent replacements.

## Other ferry operators

| Operator | Time source | Name comparison? |
| --- | --- | --- |
| kaito | `public/data/kaito.json` schedule | Yes — this file |
| fortuneferry | `route.freq` → `scheduledArrivals` | No |
| sunferry | live `sunferry.com.hk/eta` | No pier-label matcher |
| hkkf | live `hkkfeta.com` | Route id from orig/dest needles in `hkkf.ts`, not kaito pier clocks |

## Leftover `from` fields (do not “fix” by guessing clocks)

These JSON `from` values are TP 1 leftovers. `raw` still has the real 開出 label, and the matcher uses that label.

| Service | JSON `from` | Real `raw` label |
| --- | --- | --- |
| SKW 6, SKW 7, SKW 9, SK 154, TP 2 | 馬料水 / 東平洲 | 西灣河, 東龍島, 三家村, 將軍澳（南）, 西貢, 伙頭墳洲, 塔門, 黃石碼頭 |

A new parse of TD HTML should fill `from` from the 開出 header, not from a previous service. Until then, do not match leftover `from` on its own when `raw` already names the pier.

## What to do for a future new route

1. List every GeoJSON stop id and both language names.
2. List every TD 開出 / 由…開 column (and 抵達 columns, separately).
3. Run `npx tsx scripts/smoke-kaito-match.ts` and read the matrix.
4. Add a **stop-id** alias only when boarding text, title, fare wording, or the official 開出 line shows the two names are the same landing. Put the evidence in this log.
5. Do not alias a short district name (香港仔, 西灣河, 大水坑, 東龍島) onto two nearby piers — unless the user has asked for that shared clock. SKW 6 東龍島 on both island piers is that exception.
6. Do not copy terminal clocks onto an intermediate stop (TP 2 高流灣 is the example). SKW 6 東龍洲北碼頭 is a listed boarding pier sharing the island 開出 column, not this case.
7. Do not treat 抵達 / 約 arrival cells as departures.
8. If a label still ties two stops that do **not** share that alias, leave both unmatched and record why — do not invent a winner. A shared stop-id alias (SKW 6 東龍島) attaches to both landings.
