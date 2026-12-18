import Link from "next/link";
import "@fontsource/do-hyeon/400.css";
import "@fontsource/gothic-a1/400.css";
import "@fontsource/gothic-a1/700.css";
import "galmuri/dist/galmuri.css";
import { GANGNAM_DATA as data } from "@/game/data/gangnam";
import { distanceMeters } from "@/game/geo";
import { generateProblem } from "@/game/problem";
import s from "./home.module.css";
import NameSign from "./NameSign";

// 전광판에 띄울 문제 (실제 데이터로 서버에서 만든다. 게임 데이터는 이 페이지의 브라우저 코드에 실리지 않는다)
const FEATURED_SEEDS = [1218, 3094, 2026];
const featured = FEATURED_SEEDS.map((seed) => {
  const p = generateProblem(data, data.region, seed, data.area);
  const km = distanceMeters(p.start, p.destination) / 1000;
  const from = p.title.split(" → ")[0];
  return {
    seed,
    from,
    to: p.destinationName,
    km,
    minutes: Math.round(p.timeLimitSec / 60),
  };
});
const signProblem = featured[0];

// 이 지역을 지나는 노선 색 (역 이름판 아래 띠)
const BAND = [
  "var(--l2)",
  "var(--l3)",
  "#747f00",
  "var(--l9)",
  "var(--lsb)",
  "var(--lbd)",
];

export default function Home() {
  return (
    <main className={s.page}>
      <div className={s.inner}>
        <header className={s.topbar}>
          <strong>대중교통 레이스</strong>
          <span className={s.service}>강남구 운행 중</span>
        </header>

        <section className={s.sign} aria-label="대중교통 레이스">
          <div className={s.signRow}>
            <div className={`${s.side} ${s.sideLeft}`}>
              ◀ {signProblem.from}
              <small>출발</small>
            </div>
            <div className={s.station}>
              {/* 역 이름 자리에 내 닉네임 (더블클릭해서 바꾼다) */}
              <NameSign className={s.stationName} />
              <div className={s.stationRoman}>Transit Race</div>
            </div>
            <div className={`${s.side} ${s.sideRight}`}>
              {signProblem.to} ▶<small>도착</small>
            </div>
          </div>
          <div className={s.band} aria-hidden>
            {BAND.map((c) => (
              <span key={c} style={{ background: c }} />
            ))}
          </div>
        </section>

        <div className={s.intro}>
          <p className={s.lede}>
            실제 강남 거리를 걷고, 진짜 노선의 버스와 지하철을 갈아타서, 정해진
            곳에 먼저 닿는 사람이 이겨요.
          </p>
          <div className={s.actions}>
            <Link href="/play?match=1" className={s.cta}>
              멀티플레이
            </Link>
            <Link href="/play" className={s.ctaFriend}>
              연습하기
            </Link>
            <Link href="/play?room=new" className={s.ctaCustom} title="방을 만들고 링크로 친구를 불러요">
              커스텀
            </Link>
          </div>
          <p className={s.pcOnly}>
            컴퓨터 브라우저에서 할 수 있어요. 마우스로 걷고 키보드로 지도를
            열어요.
          </p>
        </div>

        <section className={s.board} aria-label="골라서 출발할 수 있는 문제">
          <div className={s.boardScreen}>
            <div className={s.boardHead}>
              <span>곧 출발하는 문제</span>
              <span>강남구</span>
            </div>
            {featured.map((f) => (
              <div key={f.seed} className={s.boardRow}>
                <span className={s.route}>
                  {f.from} → {f.to}
                </span>
                <span className={s.num}>{f.km.toFixed(1)}km</span>
                <span className={s.num}>제한 {f.minutes}분</span>
                <Link
                  href={`/play?seed=${f.seed}`}
                  className={s.boardGo}
                  aria-label={`${f.from}에서 ${f.to}까지 출발`}
                >
                  출발
                </Link>
              </div>
            ))}
          </div>
        </section>

        <div className={s.lineWrap}>
          <span className={s.train} aria-hidden />
          <ol className={s.line} aria-label="한 판의 흐름">
            <li className={s.stop}>
              <span className={s.dot} />
              <h3>출발</h3>
              <p>모두 같은 출발지에서 같은 도착지를 향해요.</p>
            </li>
            <li className={s.stop}>
              <span className={s.dot} />
              <h3>걷기</h3>
              <p>카카오 로드뷰로 실제 거리를 걸어요.</p>
            </li>
            <li className={s.stop}>
              <span className={`${s.dot} ${s.transfer}`} />
              <h3>타기</h3>
              <p>
                버스와 지하철은 바로 이동해요. 걸렸을 시간만큼 기록에 더해져요.
              </p>
            </li>
            <li className={s.stop}>
              <span className={s.dot} />
              <h3>도착</h3>
              <p>도착지에 다가가 바라보면 끝. 기록이 짧은 사람이 이겨요.</p>
            </li>
          </ol>
        </div>

        <footer className={s.foot}>
          로드뷰 © Kakao · 버스 정류장·노선: 서울특별시(공공데이터포털) ·
          지하철역·출구·노선 ©{" "}
          <a href="https://www.openstreetmap.org/copyright">
            OpenStreetMap contributors
          </a>{" "}
          · 지도 <a href="https://openfreemap.org">OpenFreeMap</a> ©{" "}
          <a href="https://www.openmaptiles.org/">OpenMapTiles</a>
          <br />
          소요 시간은 거리로 추정한 값이라 실제와 다를 수 있어요 ·{" "}
          <a href="https://github.com/heejae0889/transit-race">GitHub</a>
        </footer>
      </div>
    </main>
  );
}
