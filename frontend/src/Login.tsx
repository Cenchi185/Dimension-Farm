import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { restore, signIn } from './auth';

// 로그인 상태를 복구하고 인증된 사용자에게 농장 화면을 보여 준다.
export function Login({ children }: { children: (name: string) => ReactNode }) {
  const [name, setName] = useState<string | null>(null);
  const [checking, setChecking] = useState(true);
  const [register, setRegister] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  // 이전에 로그인한 세션을 복구할 수 있는지 확인한다.
  useEffect(() => {
    restore().then(setName).catch(() => setMessage('서버에 연결하지 못했어요. 잠시 후 새로고침해 주세요.'))
      .finally(() => setChecking(false));
  }, []);

  // 폼 제출 시 가입 또는 로그인 요청을 보내고 결과를 화면에 반영한다.
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const nickname = String(form.get('nickname')).trim();
    const password = String(form.get('password'));
    if (register && password !== form.get('repeat')) return setMessage('비밀번호가 일치하지 않아요.');
    if (new TextEncoder().encode(password).length > 72 || [...password].length < 8 || !password.trim())
      return setMessage('비밀번호는 8자 이상, UTF-8 기준 72바이트 이하로 입력해 주세요.');
    setBusy(true);
    setMessage('');
    try { setName(await signIn(register, nickname, password)); }
    catch (e) { setMessage(e instanceof Error && !(e instanceof TypeError) ? e.message : '서버 연결을 확인해 주세요.'); }
    finally { setBusy(false); }
  }

  if (name) return children(name);
  return <main className="login-sky">
    <section className="login-card">
      <div className="login-garden" aria-hidden="true">
        <img src="/farm/tree.png" alt="" /><img src="/farm/house.png" alt="" /><img src="/farm/bush.png" alt="" />
      </div>
      <h1><img src="/farm/wheat.png" alt="" />차원 농장</h1>
      {checking ? <p role="status">로그인 확인 중…</p> : <>
        <nav aria-label="계정 메뉴">{[false, true].map(mode =>
          <button key={String(mode)} disabled={busy} aria-pressed={register === mode}
            onClick={() => { setRegister(mode); setMessage(''); }}>{mode ? '회원가입' : '로그인'}</button>)}</nav>
        <form key={String(register)} onSubmit={submit}>
          <label>닉네임<input name="nickname" autoComplete="username" required minLength={2} maxLength={20}
            pattern="[가-힣A-Za-z0-9][가-힣A-Za-z0-9_]{1,19}" title="한글, 영문, 숫자로 시작하는 2~20자" /></label>
          {register && <small>한글, 영문, 숫자, 밑줄 2~20자 · 첫 글자 밑줄 제외</small>}
          <label>비밀번호<input name="password" type="password" required minLength={8}
            autoComplete={register ? 'new-password' : 'current-password'} /></label>
          {register && <><small>8자 이상 · 최대 72바이트</small>
            <label>비밀번호 확인<input name="repeat" type="password" required autoComplete="new-password" /></label></>}
          {message && <p role="alert">{message}</p>}
          <button type="submit" disabled={busy}>{busy ? '확인 중…' : register ? '가입하고 농장 만들기' : '내 농장으로'}</button>
        </form>
        <small>{register ? '새 농장은 4×4 밭과 100 G로 시작해요.' : '이 브라우저에서 최대 7일 동안 로그인을 유지해요.'}</small>
      </>}
    </section>
  </main>;
}
