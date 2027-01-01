"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { t } from "@/lib/i18n";
import { navClipTop } from "@/lib/sheetScroll";
import type { Lang } from "@/lib/types";

function Ext({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

const ITEMS: { en: ReactNode; zh: ReactNode }[] = [
  {
    en: (
      <>
        <strong>Real-time ETA</strong>: KMB/LWB, Citybus, NLB, MTR, Light Rail, MTR Bus (via{" "}
        <Ext href="https://data.gov.hk">DATA.GOV.HK</Ext> /{" "}
        <Ext href="https://rt.data.gov.hk">rt.data.gov.hk</Ext>); GMB (
        <Ext href="https://data.etagmb.gov.hk">data.etagmb.gov.hk</Ext>)
      </>
    ),
    zh: (
      <>
        <strong>實時到站</strong>：九巴／龍運、城巴、嶼巴、港鐵、輕鐵、港鐵巴士（經{" "}
        <Ext href="https://data.gov.hk">DATA.GOV.HK</Ext> /{" "}
        <Ext href="https://rt.data.gov.hk">rt.data.gov.hk</Ext>）；專線小巴（
        <Ext href="https://data.etagmb.gov.hk">data.etagmb.gov.hk</Ext>）
      </>
    ),
  },
  {
    en: (
      <>
        <strong>Sun Ferry live ETA</strong>: Sun Ferry Services Company Limited
      </>
    ),
    zh: (
      <>
        <strong>新渡輪實時班次</strong>：新世界第一渡輪服務有限公司
      </>
    ),
  },
  {
    en: (
      <>
        <strong>HKKF live ETA</strong>: Hong Kong and Kowloon Ferry (
        <Ext href="https://www.hkkfeta.com/opendata/eta/1/outbound">hkkfeta.com</Ext> /{" "}
        <Ext href="https://data.gov.hk/en-data/dataset/hkkf-hkkfdata-hkkf-eta-data">DATA.GOV.HK</Ext>
        ). Fortune Ferry and kaito use published timetables.
      </>
    ),
    zh: (
      <>
        <strong>港九小輪實時班次</strong>：港九小輪（
        <Ext href="https://www.hkkfeta.com/opendata/eta/1/outbound">hkkfeta.com</Ext>／
        <Ext href="https://data.gov.hk/en-data/dataset/hkkf-hkkfdata-hkkf-eta-data">DATA.GOV.HK</Ext>
        ）。富裕小輪與街渡使用時間表。
      </>
    ),
  },
  {
    en: (
      <>
        <strong>Special traffic news</strong>: Transport Department{" "}
        <Ext href="https://www.td.gov.hk/en/special_news/trafficnews.xml">trafficnews.xml</Ext>
      </>
    ),
    zh: (
      <>
        <strong>特別交通消息</strong>：運輸署{" "}
        <Ext href="https://www.td.gov.hk/en/special_news/trafficnews.xml">trafficnews.xml</Ext>
      </>
    ),
  },
  {
    en: (
      <>
        <strong>Tram</strong>: Transport Department open route/stop data. No live tram ETA
        (permission pending). Detail shows stop service hours, not simulated cars.
      </>
    ),
    zh: (
      <>
        <strong>電車</strong>：運輸署公開路線／站點數據。暫無實時到站（申請許可中）。詳情頁顯示車站服務時間，不模擬電車。
      </>
    ),
  },
  {
    en: (
      <>
        <strong>Taxi stands</strong>: Transport Department (
        <Ext href="https://portal.csdi.gov.hk">CSDI Portal</Ext>)
      </>
    ),
    zh: (
      <>
        <strong>的士站</strong>：運輸署（
        <Ext href="https://portal.csdi.gov.hk">CSDI 空間數據共享平台</Ext>）
      </>
    ),
  },
  {
    en: (
      <>
        <strong>Ferry piers</strong>: Transport Department ferry GeoJSON
      </>
    ),
    zh: (
      <>
        <strong>碼頭設施</strong>：運輸署渡輪 GeoJSON
      </>
    ),
  },
  {
    en: (
      <>
        <strong>Route & stop index</strong>: HK Bus Crawling@2021 (
        <Ext href="https://github.com/hkbus/hk-bus-crawling">hkbus</Ext>)
      </>
    ),
    zh: (
      <>
        <strong>公車／小巴路線與站點索引</strong>：HK Bus Crawling@2021（
        <Ext href="https://github.com/hkbus/hk-bus-crawling">hkbus</Ext>）
      </>
    ),
  },
  {
    en: (
      <>
        <strong>Franchised bus route lines</strong>: Transport Department{" "}
        <Ext href="https://portal.csdi.gov.hk">CSDI</Ext> bus route layer
      </>
    ),
    zh: (
      <>
        <strong>專營巴士路線軌跡</strong>：運輸署{" "}
        <Ext href="https://portal.csdi.gov.hk">CSDI</Ext> 巴士路線圖層
      </>
    ),
  },
  {
    en: (
      <>
        <strong>MTR / Light Rail / tram track geometry</strong>: ©{" "}
        <Ext href="https://www.openstreetmap.org/copyright">OpenStreetMap</Ext> contributors
      </>
    ),
    zh: (
      <>
        <strong>港鐵／輕鐵／電車軌道路線</strong>：©{" "}
        <Ext href="https://www.openstreetmap.org/copyright">OpenStreetMap</Ext> 貢獻者
      </>
    ),
  },
  {
    en: (
      <>
        <strong>Base map (online)</strong>:{" "}
        <Ext href="https://openfreemap.org/">OpenFreeMap</Ext> Bright /{" "}
        <Ext href="https://www.openmaptiles.org/">OpenMapTiles</Ext>; data ©{" "}
        <Ext href="https://www.openstreetmap.org/copyright">OpenStreetMap</Ext> contributors (ODbL)
      </>
    ),
    zh: (
      <>
        <strong>地圖底圖（線上）</strong>：
        <Ext href="https://openfreemap.org/">OpenFreeMap</Ext> Bright／
        <Ext href="https://www.openmaptiles.org/">OpenMapTiles</Ext>；資料 ©{" "}
        <Ext href="https://www.openstreetmap.org/copyright">OpenStreetMap</Ext> 貢獻者（ODbL）
      </>
    ),
  },
  {
    en: (
      <>
        <strong>Base map (HK offline pack)</strong>: Geofabrik Hong Kong OSM extract via Planetiler
        PMTiles; © <Ext href="https://www.openstreetmap.org/copyright">OpenStreetMap</Ext> contributors
        (ODbL)
      </>
    ),
    zh: (
      <>
        <strong>地圖底圖（香港離線包）</strong>：Geofabrik 香港 OSM 經 Planetiler PMTiles；©{" "}
        <Ext href="https://www.openstreetmap.org/copyright">OpenStreetMap</Ext> 貢獻者（ODbL）
      </>
    ),
  },
  {
    en: (
      <>
        <strong>Routing fallback</strong>: <Ext href="https://project-osrm.org">OSRM Project</Ext>
      </>
    ),
    zh: (
      <>
        <strong>路線規劃輔助（無軌跡時）</strong>：<Ext href="https://project-osrm.org">OSRM Project</Ext>
      </>
    ),
  },
];

function revealSources(root: HTMLElement) {
  const scroller = root.closest(".sheet-body");
  if (!(scroller instanceof HTMLElement)) return;
  const clip = Math.min(scroller.getBoundingClientRect().bottom, navClipTop() ?? scroller.getBoundingClientRect().bottom);
  const extra = root.getBoundingClientRect().bottom + 12 - clip;
  if (extra > 1) scroller.scrollTop += extra;
}

export function DataSources({ lang }: { lang: Lang }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const node = root.current;
    if (!node) return;
    const fold = node.querySelector(".mtr-hours-fold");
    let frame = 0;
    const tick = () => {
      revealSources(node);
      frame = requestAnimationFrame(tick);
    };
    revealSources(node);
    frame = requestAnimationFrame(tick);
    const stop = () => cancelAnimationFrame(frame);
    fold?.addEventListener("transitionend", stop, { once: true });
    const wait = window.setTimeout(stop, 360);
    return () => {
      stop();
      window.clearTimeout(wait);
    };
  }, [open]);

  return (
    <div className={`sources${open ? " is-open" : ""}`} ref={root}>
      <button
        type="button"
        className="sources-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span>
          {t(lang, "ETA data from operator open APIs and DATA.GOV.HK", "預計抵達數據經由「DATA.GOV.HK」及各開放接口提供")}
          <span className="sources-details" aria-hidden={open}>
            <span className="sources-details-inner">
              {t(lang, " (", "（")}
              <span className="sources-hint">{t(lang, "Details", "查看來源")}</span>
              {t(lang, ")", "）")}
            </span>
          </span>
        </span>
      </button>
      <div className={`mtr-hours-fold${open ? " is-open" : ""}`}>
        <div className="mtr-hours-fold-inner">
          <div className="mtr-hours-panel sources-panel">
            <p className="mtr-hours-title">{t(lang, "Detailed Data Sources", "詳細資料來源")}</p>
            <ul>
              {ITEMS.map((item, i) => (
                <li key={i}>{lang === "zh" ? item.zh : item.en}</li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
