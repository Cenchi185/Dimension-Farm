type Login = { nickname: string; sessionId: string; accessToken: string };
let current: Login | null = null;
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('farm-account') : null;
if (channel) channel.onmessage = () => window.location.reload();

function exclusive<T>(operation: () => Promise<T>) {
  return navigator.locks ? navigator.locks.request('farm-account', operation) : operation();
}

async function post(path: string, data?: object, session?: string) {
  return fetch('/api/auth/' + path, {
    method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'X-Farm-Request': 'farm', 'Content-Type': 'application/json',
      ...(session ? { 'X-Farm-Session': session } : {}) },
    body: JSON.stringify(data ?? {}),
  });
}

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

export async function signOut() {
  await exclusive(async () => {
    const result = await post('logout');
    if (!result.ok) throw new Error();
    current = null;
    channel?.postMessage('changed');
    window.location.replace('/');
  });
}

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

export async function restore() { return (await renew(null))?.nickname ?? null; }

export async function apiFetch(path: string, init: RequestInit = {}) {
  const login = current;
  if (!login || !path.startsWith('/api/')) throw new Error('로그인이 필요해요.');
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
