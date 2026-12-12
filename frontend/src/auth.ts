type Login = { nickname: string; sessionId: string; accessToken: string };
let current: Login | null = null;
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('farm-account') : null;
if (channel) channel.onmessage = () => window.location.reload();

// 브라우저가 잠금을 지원하면 같은 출처의 탭들이 인증 작업을 한 번에 하나씩 처리하게 한다.
function exclusive<T>(operation: () => Promise<T>) {
  return navigator.locks ? navigator.locks.request('farm-account', operation) : operation();
}

// 인증 API에 쿠키와 요청 정보를 함께 보낸다.
async function post(path: string, data?: object, session?: string) {
  return fetch('/api/auth/' + path, {
    method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'X-Farm-Request': 'farm', 'Content-Type': 'application/json',
      ...(session ? { 'X-Farm-Session': session } : {}) },
    body: JSON.stringify(data ?? {}),
  });
}

// 가입 또는 로그인 요청이 성공하면 인증 정보를 보관하고 닉네임을 반환한다.
export async function signIn(register: boolean, nickname: string, password: string) {
  return exclusive(async () => {
    const result = await post(register ? 'register' : 'login', { nickname, password });
    if (result.status === 409) throw new Error('이미 사용 중인 닉네임이에요.');
    if (result.status === 401) throw new Error('닉네임이나 비밀번호가 맞지 않아요.');
    if (result.status === 400) throw new Error('닉네임과 비밀번호 입력 조건을 확인해 주세요.');
    if (!result.ok) throw new Error('로그인 서버에 연결하지 못했어요.');
    current = await result.json() as Login;
    channel?.postMessage('changed');
    return current.nickname;
  });
}

// 로그아웃을 요청한 뒤 브라우저의 로그인 상태를 비우고 첫 화면으로 돌아간다.
export async function signOut() {
  await exclusive(async () => {
    const result = await post('logout');
    if (!result.ok) throw new Error();
    current = null;
    channel?.postMessage('changed');
    window.location.replace('/');
  });
}

// 갱신 쿠키로 새 접근 토큰을 받아 현재 로그인 상태를 갱신한다.
async function renew(previous: Login | null) {
  return exclusive(async () => {
    // 갱신을 기다리던 사이 다른 요청이 세션을 바꿨다면 이전 토큰으로 다시 갱신하지 않는다.
    if (current !== previous) return current;
    const result = await post('refresh', undefined, previous?.sessionId);
    if (result.status === 401) {
      current = null;
      if (previous) window.location.replace('/');
      return null;
    }
    if (!result.ok) throw new Error();
    current = await result.json() as Login;
    return current;
  });
}

// 페이지를 다시 열 때 로그인 복구를 시도하고 닉네임 또는 null을 반환한다.
export async function restore() { return (await renew(null))?.nickname ?? null; }

// 게임 API 요청에 접근 토큰을 붙인다. 인증이 만료되면 같은 세션을 갱신해 한 번 다시 요청한다.
export async function apiFetch(path: string, init: RequestInit = {}) {
  const login = current;
  if (!login || !path.startsWith('/api/')) throw new Error('로그인이 필요해요.');
  // 전달받은 접근 토큰을 인증 헤더에 붙여 실제 HTTP 요청을 보낸다.
  const send = (token: string) => {
    const headers = new Headers(init.headers);
    headers.set('Authorization', 'Bearer ' + token);
    return fetch(path, { ...init, headers });
  };
  const result = await send(login.accessToken);
  if (result.status !== 401 || init.signal?.aborted) return result;
  const refreshed = await renew(login);
  if (!refreshed || refreshed.sessionId !== login.sessionId) return result;
  return send(refreshed.accessToken);
}
