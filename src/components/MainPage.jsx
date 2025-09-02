import React, { useMemo, useState, useEffect, useRef } from "react";

const API_BASE = (
  import.meta.env.VITE_API_BASE || "http://localhost:3000"
).replace(/\/+$/, "");
const NAVER_ID = import.meta.env.VITE_NAVER_MAP_CLIENT_ID;
const LOGO_URL = `${API_BASE}/logo.jpeg`;

// 좌표
const validCoord = (lat, lon) =>
  typeof lat === "number" &&
  typeof lon === "number" &&
  lat >= -90 &&
  lat <= 90 &&
  lon >= -180 &&
  lon <= 180;

// 거리(km) 계산
const distKm = (aLat, aLon, bLat, bLon) => {
  const toRad = (d) => (d * Math.PI) / 180;
  const R = 6371; // km
  const dLat = toRad(bLat - aLat);
  const dLon = toRad(bLon - aLon);
  const s1 =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(s1), Math.sqrt(1 - s1));
  return R * c;
};

// 공통 fetch (에러/JSON 처리)
async function apiFetch(url, init = {}) {
  const method = (init.method || "GET").toUpperCase();
  const headers = new Headers(init.headers || {});
  // body가 있거나, GET/HEAD가 아닐 때만 Content-Type 설정
  if (
    (init.body || (method !== "GET" && method !== "HEAD")) &&
    !headers.has("Content-Type")
  ) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(url, {
    ...init,
    headers,
  });

  if (res.status === 401) throw new Error("인증이 필요합니다. (401)");
  if (res.status === 404)
    throw new Error("요청하신 데이터를 찾을 수 없습니다. (404)");
  if (!res.ok) throw new Error(`요청 실패: ${res.status}`);

  if (res.status === 204) return null;
  const ct = res.headers.get("content-type") || "";
  return ct.includes("application/json") ? res.json() : null;
}

function requestCurrentPosition(onSuccess, onError) {
  if (!("geolocation" in navigator)) {
    onError?.("이 브라우저는 위치 정보를 지원하지 않습니다.");
    return;
  }
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      onSuccess?.({ lat: pos.coords.latitude, lon: pos.coords.longitude });
    },
    (e) => onError?.(e?.message || "위치 권한이 거부되었습니다."),
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
  );
}

export default function MainPage() {
  const [items, setItems] = useState([]); // 전체 맛집
  const [savedItems, setSavedItems] = useState([]); // 찜 목록
  const [savedIds, setSavedIds] = useState(() => new Set());
  const [q, setQ] = useState(""); // 검색어
  const [mode, setMode] = useState("id");
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);

  // 현재 위치 (거리순용)
  const [geo, setGeo] = useState(null);
  const [geoErr, setGeoErr] = useState(null);

  // 상세 모달
  const [activeId, setActiveId] = useState(null);

  // 해제 확인 모달(daisyUI)
  const [confirmTarget, setConfirmTarget] = useState(null); // place 객체
  const [deleting, setDeleting] = useState(false);
  const confirmRef = useRef(null);

  useEffect(() => {
    const dlg = confirmRef.current;
    if (!dlg) return;
    if (confirmTarget && !dlg.open) dlg.showModal();
    if (!confirmTarget && dlg.open) dlg.close();
  }, [confirmTarget]);

  const askUnsave = (place) => setConfirmTarget(place);
  const cancelUnsave = () => setConfirmTarget(null);
  const confirmUnsave = async () => {
    if (!confirmTarget) return;
    try {
      setDeleting(true);
      await toggleSave(confirmTarget.id); // DELETE + 상태 업데이트
    } catch (e) {
      setErr(e?.message || "삭제 중 오류가 발생했습니다.");
    } finally {
      setDeleting(false);
      setConfirmTarget(null);
    }
  };

  // 초기 로딩
  useEffect(() => {
    async function load() {
      try {
        const [a, b] = await Promise.all([
          apiFetch(`${API_BASE}/places`),
          apiFetch(`${API_BASE}/users/places`),
        ]);
        const list = a?.places ?? [];
        const saved = b?.places ?? [];
        setItems(list);
        setSavedItems(saved);
        setSavedIds(new Set(saved.map((p) => p.id)));
      } catch (e) {
        setErr(e?.message || "load error");
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  // 거리순 모드 전환 시 위치 요청
  useEffect(() => {
    if (mode !== "distance" || geo) return;
    requestCurrentPosition(
      (pos) => {
        setGeo(pos);
        setGeoErr(null);
      },
      (message) => setGeoErr(message)
    );
  }, [mode, geo]);

  // 검색 + 팀 필터 + 정렬
  const displayed = useMemo(() => {
    const query = q.trim().toLowerCase();

    // 팀 필터
    let base = items;
    if (mode === "white") base = base.filter((r) => r.team === "white");
    if (mode === "black") base = base.filter((r) => r.team === "black");

    // 검색
    const searched = !query
      ? base
      : base.filter((r) => {
          const title = (r.title || "").toLowerCase();
          const desc = (r.description || "").toLowerCase();
          const alt = (r.image?.alt || "").toLowerCase();
          const category = (r.category || "").toLowerCase();
          return (
            title.includes(query) ||
            desc.includes(query) ||
            alt.includes(query) ||
            category.includes(query)
          );
        });

    // 정렬
    const arr = [...searched];
    if (mode === "distance" && geo) {
      arr.sort((a, b) => {
        const da = validCoord(a.lat, a.lon)
          ? distKm(geo.lat, geo.lon, a.lat, a.lon)
          : Infinity;
        const db = validCoord(b.lat, b.lon)
          ? distKm(geo.lat, geo.lon, b.lat, b.lon)
          : Infinity;
        return da - db;
      });
    } else {
      // 기본: id 내 숫자 기준 정렬
      arr.sort((a, b) => {
        const na = Number(String(a.id).replace(/\D/g, "")) || 0;
        const nb = Number(String(b.id).replace(/\D/g, "")) || 0;
        return na - nb;
      });
    }
    return arr;
  }, [items, q, mode, geo]);

  // 찜 토글
  const toggleSave = async (id) => {
    const isSaved = savedIds.has(id);
    if (!isSaved) {
      const place = items.find((p) => p.id === id);
      if (!place) return;
      await apiFetch(`${API_BASE}/users/places`, {
        method: "POST",
        body: JSON.stringify({ place }),
      });
      setSavedItems((prev) => [...prev, place]);
      setSavedIds((prev) => new Set(prev).add(id));
    } else {
      await apiFetch(`${API_BASE}/users/places/${id}`, { method: "DELETE" });
      setSavedItems((prev) => prev.filter((p) => p.id !== id));
      setSavedIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  // 팀 테마
  const teamSkin = (team) => {
    const isWhite = team === "white";
    return {
      card:
        "rounded-xl border p-3 transition " +
        (isWhite
          ? "bg-zinc-900/80 border-white/20 hover:border-white/30"
          : "bg-zinc-900/80 border-zinc-700 hover:border-zinc-500"),
      title: isWhite ? "text-white" : "text-zinc-200",
      teamChip:
        "px-2 py-0.5 text-[11px] rounded-full border " +
        (isWhite
          ? "bg-white text-black border-white/80"
          : "bg-black text-white border-white/20"),
      catChip:
        "px-2 py-0.5 text-[11px] rounded-full border " +
        (isWhite
          ? "border-white/40 text-white"
          : "border-zinc-500 text-zinc-300"),
      thumbRing: isWhite ? "ring-1 ring-white/30" : "ring-1 ring-zinc-700",
    };
  };

  const active = items.find((it) => it.id === activeId);

  if (loading) return <div className="p-6 text-slate-500">로딩 중…</div>;
  if (err) return <div className="p-6 text-red-600">에러: {String(err)}</div>;
  console.log("[DEBUG] API_BASE =", JSON.stringify(API_BASE));
  const MODE_BTNS = [
    { label: "기본순", value: "id" },
    { label: "거리순", value: "distance" },
    { label: "백수저", value: "white" },
    { label: "흑수저", value: "black" },
  ];

  return (
    <div className="min-h-screen bg-black text-zinc-200">
      {/* 헤더 */}
      <header className="sticky top-0 z-20 bg-black/70 backdrop-blur border-b border-zinc-800">
        <div className="max-w-6xl mx-auto px-4 py-1 grid grid-cols-3 items-center">
          {/* 좌측 여백/아이콘 영역 */}
          <div className="flex items-center gap-2" />
          {/* 가운데 로고 */}
          <div className="justify-self-center">
            <a href="/" aria-label="홈으로">
              <img
                src={LOGO_URL}
                alt="앱 로고"
                className="h-[120px] w-auto object-contain select-none"
                draggable="false"
              />
            </a>
          </div>
          {/* 우측 더미 (정중앙 정렬 유지) */}
          <div className="justify-self-end" />
        </div>

        {/* 검색 + 모드바 */}
        <div className="max-w-6xl mx-auto px-4 pb-4">
          <div className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2">
            <div className="h-5 w-5 bg-zinc-700 rounded" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="가게명, 쉐프 이름으로 검색하세요"
              className="flex-1 outline-none bg-transparent text-sm placeholder:text-zinc-500"
            />
            {!!q && (
              <button
                onClick={() => setQ("")}
                className="text-zinc-400 text-xs px-2 py-1 rounded hover:bg-zinc-800 border border-zinc-700"
              >
                Clear
              </button>
            )}
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            {MODE_BTNS.map((b) => (
              <button
                key={b.value}
                onClick={() => setMode(b.value)}
                className={
                  "px-3 py-1.5 rounded-full text-sm border transition " +
                  (mode === b.value
                    ? "bg-white text-black border-white"
                    : "bg-zinc-900 text-zinc-300 border-zinc-700 hover:border-zinc-500")
                }
              >
                {b.label}
              </button>
            ))}
          </div>
          {mode === "distance" && !geo && geoErr && (
            <p className="mt-2 text-xs text-amber-400">※ {geoErr}</p>
          )}
        </div>
      </header>

      {/* 본문: 좌 목록 / 우 찜목록 */}
      <main className="max-w-6xl mx-auto px-4 py-6 grid grid-cols-12 gap-6">
        {/* 좌측: 음식점 목록 */}
        <section className="col-span-12 lg:col-span-8" aria-label="음식점목록">
          <SectionTitle title="음식점 목록" count={displayed.length} />
          <ul className="space-y-3">
            {displayed.map((r) => {
              const skin = teamSkin(r.team);
              const saved = savedIds.has(r.id);
              const bad = !validCoord(r.lat, r.lon);
              const distance =
                mode === "distance" && geo && validCoord(r.lat, r.lon)
                  ? distKm(geo.lat, geo.lon, r.lat, r.lon)
                  : null;

              return (
                <li
                  key={r.id}
                  className={skin.card + " cursor-pointer"}
                  onClick={() => setActiveId(r.id)}
                >
                  <div className="flex gap-3">
                    {r.image?.src ? (
                      <img
                        src={`${API_BASE}/${r.image.src}`}
                        alt={r.image.alt || r.title}
                        className={`h-20 w-20 object-cover rounded-md shrink-0 ${skin.thumbRing}`}
                      />
                    ) : (
                      <div
                        className={`h-20 w-20 rounded-md shrink-0 bg-zinc-800 ${skin.thumbRing}`}
                      />
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className={`font-semibold truncate ${skin.title}`}>
                          {r.title}
                        </h3>
                        <div className="flex items-center gap-2">
                          {r.team && (
                            <span className={skin.teamChip}>
                              {r.team === "white" ? "백수저" : "흑수저"}
                            </span>
                          )}
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleSave(r.id);
                            }}
                            className={
                              "px-2 py-1 rounded text-xs border transition " +
                              (saved
                                ? "bg-white text-black border-white"
                                : "bg-zinc-900 text-zinc-300 border-zinc-700 hover:border-zinc-500")
                            }
                          >
                            {saved ? "찜됨" : "찜하기"}
                          </button>
                        </div>
                      </div>

                      <div className="mt-1 flex items-center gap-2 text-xs">
                        {r.category && (
                          <span className={skin.catChip}>{r.category}</span>
                        )}
                        {bad && (
                          <span className="px-2 py-0.5 text-[11px] rounded-full bg-amber-500/20 text-amber-300 border border-amber-400/30">
                            좌표 확인 필요
                          </span>
                        )}
                        {distance != null && isFinite(distance) && (
                          <span className="px-2 py-0.5 text-[11px] rounded-full border border-zinc-700 text-zinc-300">
                            현재위치로부터 약 {distance.toFixed(1)}km
                          </span>
                        )}
                      </div>

                      <p className="mt-1 text-sm text-zinc-400 line-clamp-2">
                        {r.description}
                      </p>
                    </div>
                  </div>
                </li>
              );
            })}
            {displayed.length === 0 && (
              <EmptyCard text="조건에 맞는 맛집이 없어요." />
            )}
          </ul>
        </section>

        {/* 우측: 찜 목록 */}
        <aside className="col-span-12 lg:col-span-4" aria-label="찜한 맛집">
          <SectionTitle title="찜한 맛집" count={savedItems.length} />
          <div className="space-y-3">
            {savedItems.map((r) => {
              const skin = teamSkin(r.team);
              return (
                <div key={r.id} className={skin.card}>
                  <div className="flex gap-3">
                    {r.image?.src ? (
                      <img
                        src={`${API_BASE}/${r.image.src}`}
                        alt={r.image.alt || r.title}
                        className={`h-14 w-14 object-cover rounded-md shrink-0 ${skin.thumbRing}`}
                      />
                    ) : (
                      <div
                        className={`h-14 w-14 rounded-md shrink-0 bg-zinc-800 ${skin.thumbRing}`}
                      />
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <p className={`font-medium truncate ${skin.title}`}>
                          {r.title}
                        </p>
                        <button
                          onClick={() => askUnsave(r)}
                          className="px-2 py-1 rounded text-xs border bg-zinc-900 text-zinc-300 border-zinc-700 hover:border-zinc-500"
                        >
                          해제
                        </button>
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-xs">
                        {r.team && (
                          <span className={skin.teamChip}>
                            {r.team === "white" ? "백수저" : "흑수저"}
                          </span>
                        )}
                        {r.category && (
                          <span className={skin.catChip}>{r.category}</span>
                        )}
                      </div>
                      <p className="text-xs text-zinc-400 mt-0.5 line-clamp-2">
                        {r.description}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })}
            {savedItems.length === 0 && (
              <EmptyCard text="아직 찜한 맛집이 없어요." />
            )}
          </div>
        </aside>
      </main>

      {/* 상세 모달 */}
      {active && (
        <MapModal
          place={active}
          onClose={() => setActiveId(null)}
          apiBase={API_BASE}
          teamSkin={teamSkin}
          naverId={NAVER_ID}
        />
      )}

      {/* DaisyUI 확인 모달 */}
      <dialog ref={confirmRef} className="modal" onClose={cancelUnsave}>
        <div className="modal-box bg-zinc-900 text-zinc-100 border border-zinc-700 shadow-2xl rounded-2xl">
          <h3 className="font-bold text-lg">찜 목록 해제</h3>
          <p className="py-3 text-sm">
            {confirmTarget?.title ?? "이 항목"} 을(를) 찜 목록에서 삭제할까요?
          </p>
          <div className="modal-action">
            <button
              className="btn btn-ghost text-zinc-200"
              onClick={cancelUnsave}
              disabled={deleting}
            >
              취소
            </button>
            <button
              className="btn btn-error text-white"
              onClick={confirmUnsave}
              disabled={deleting}
            >
              {deleting ? "삭제 중..." : "삭제"}
            </button>
          </div>
        </div>
        {/* 덮개를 더 어둡게 */}
        <form method="dialog" className="modal-backdrop bg-black/80">
          <button onClick={cancelUnsave}>close</button>
        </form>
      </dialog>
    </div>
  );
}

/* 모달 컴포넌트: 상세 + 네이버 지도 */
function MapModal({ place, onClose, apiBase, teamSkin, naverId }) {
  const skin = teamSkin(place.team);
  const bad = !validCoord(place.lat, place.lon);
  const mapDivRef = useRef(null);
  const mapRef = useRef(null);
  const [mapErr, setMapErr] = useState(null);

  // SDK + 지도 초기화 (모달 열릴 때만)
  useEffect(() => {
    const SDK_ID = "naver-map-sdk";
    const init = () => {
      const maps = window.naver?.maps;
      const el = mapDivRef.current;
      if (!maps || !el || mapRef.current) return;

      const center = validCoord(place.lat, place.lon)
        ? new maps.LatLng(place.lat, place.lon)
        : new maps.LatLng(37.5665, 126.978); // fallback: 서울시청

      const map = new maps.Map(el, {
        center,
        zoom: 16,
        zoomControl: true,
        scrollWheel: false,
      });
      mapRef.current = map;

      if (validCoord(place.lat, place.lon)) {
        const marker = new maps.Marker({
          position: center,
          map,
          title: place.title,
        });
        const iw = new maps.InfoWindow({
          content: `<div style="padding:6px 10px;font-size:12px;">${place.title}</div>`,
        });
        maps.Event.addListener(marker, "mouseover", () => iw.open(map, marker));
        maps.Event.addListener(marker, "mouseout", () => iw.close());
      }
    };

    if (!naverId) {
      setMapErr("NAVER MAP Key가 비어 있습니다.");
      return;
    }
    if (window.naver?.maps) {
      init();
      return;
    }

    let s = document.getElementById(SDK_ID);
    const onLoad = () => init();

    if (!s) {
      s = document.createElement("script");
      s.id = SDK_ID;
      s.src = `https://oapi.map.naver.com/openapi/v3/maps.js?ncpClientId=${naverId}`;
      s.async = true;
      document.head.appendChild(s);
    }
    s.addEventListener("load", onLoad, { once: true });
    s.addEventListener(
      "error",
      () => {
        console.error("네이버 지도 SDK 로드 실패:", s.src);
      },
      { once: true }
    );
    return () => s.removeEventListener("load", onLoad);
  }, [place, naverId]);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl rounded-2xl border border-zinc-800 bg-zinc-900 shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 flex items-start gap-3">
          {place.image?.src ? (
            <img
              src={`${apiBase}/${place.image.src}`}
              alt={place.image.alt || place.title}
              className={`h-16 w-16 object-cover rounded-md shrink-0 ${skin.thumbRing}`}
            />
          ) : (
            <div
              className={`h-16 w-16 rounded-md shrink-0 bg-zinc-800 ${skin.thumbRing}`}
            />
          )}
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <h3 className={`font-semibold ${skin.title}`}>{place.title}</h3>
              <button
                onClick={onClose}
                className="text-xs px-2 py-1 rounded border border-zinc-700 hover:border-zinc-500"
              >
                닫기
              </button>
            </div>
            <div className="mt-1 flex items-center gap-2 text-xs">
              {place.team && (
                <span className={skin.teamChip}>
                  {place.team === "white" ? "백수저" : "흑수저"}
                </span>
              )}
              {place.category && (
                <span className={skin.catChip}>{place.category}</span>
              )}
              {bad && (
                <span className="px-2 py-0.5 text-[11px] rounded-full bg-amber-500/20 text-amber-300 border border-amber-400/30">
                  좌표 확인 필요
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-zinc-400">{place.description}</p>
          </div>
        </div>

        {/* 지도 띄우기 */}
        <div
          ref={mapDivRef}
          style={{ height: 360 }}
          className="border-t border-zinc-800"
        />
      </div>
      <div className="p-4 flex items-start gap-3">
        {mapErr && (
          <div className="mb-2 w-full text-xs">지도 로딩 오류 : {mapErr}</div>
        )}
      </div>
    </div>
  );
}

/* 보조 컴포넌트 */
function SectionTitle({ title, count }) {
  return (
    <div className="mb-3 flex items-center justify-between">
      <h2 className="text-base font-semibold text-white">{title}</h2>
      <span className="text-xs text-zinc-400">총 {count}곳</span>
    </div>
  );
}

function EmptyCard({ text }) {
  return (
    <div className="rounded-xl border border-dashed border-zinc-700 bg-zinc-900 p-6 text-center text-zinc-400">
      {text}
    </div>
  );
}
