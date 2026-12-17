/* eslint-disable @typescript-eslint/no-explicit-any */
// 카카오맵 JavaScript SDK 로더 (브라우저 전용)
// 카카오 개발자 콘솔에서 사이트 도메인(http://localhost:3000 등)을 등록하고, 카카오맵 사용 설정을 켜야 동작한다.

export const KAKAO_JS_KEY = process.env.NEXT_PUBLIC_KAKAO_JS_KEY ?? '';

declare global {
  interface Window {
    kakao?: any;
  }
}

let loading: Promise<any> | null = null;

export function loadKakao(): Promise<any> {
  if (typeof window === 'undefined') return Promise.reject(new Error('브라우저에서만 쓸 수 있어요'));
  if (!KAKAO_JS_KEY) return Promise.reject(new Error('NEXT_PUBLIC_KAKAO_JS_KEY가 비어 있어요'));
  if (window.kakao?.maps?.Roadview) return Promise.resolve(window.kakao);
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${KAKAO_JS_KEY}&autoload=false`;
    script.async = true;
    script.onload = () => window.kakao.maps.load(() => resolve(window.kakao));
    script.onerror = () => {
      loading = null;
      reject(
        new Error(
          process.env.NODE_ENV === 'production'
            ? '로드뷰를 불러오지 못했어요. 잠시 뒤 새로고침해 보세요.'
            : '카카오 SDK를 불러오지 못했어요. 앱 키와 사이트 도메인 등록을 확인해 주세요.',
        ),
      );
    };
    document.head.appendChild(script);
  });
  return loading;
}

/** pos 근처(radiusM 안)에 로드뷰 사진이 있는지. 키가 없거나 SDK를 못 불러오면 true(확인 안 함) */
export async function hasRoadviewNear(pos: { lat: number; lng: number }, radiusM = 30): Promise<boolean> {
  let kakao: any;
  try {
    kakao = await loadKakao();
  } catch {
    return true;
  }
  const client = new kakao.maps.RoadviewClient();
  return new Promise((resolve) =>
    client.getNearestPanoId(new kakao.maps.LatLng(pos.lat, pos.lng), radiusM, (panoId: number | null) => resolve(Boolean(panoId))),
  );
}
