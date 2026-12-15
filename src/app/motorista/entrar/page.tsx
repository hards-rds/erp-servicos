import { LogIn } from "lucide-react";

export default async function DriverLogin({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return <section className="form-panel page-form-panel">
    <h1>Acesso do motorista</h1>
    {error ? <p className="form-error" role="alert">{error === "invalid" ? "E-mail ou senha incorretos." : "Nao foi possivel entrar. Confira seus dados."}</p> : null}
    <form className="form-stack" action="/api/auth/login" method="post">
      <input type="hidden" name="portal" value="motorista" />
      <label>E-mail<input type="email" name="email" autoComplete="username" required /></label>
      <label>Senha<input type="password" name="password" autoComplete="current-password" required /></label>
      <button className="primary-button" type="submit"><LogIn size={18} /> Entrar</button>
    </form>
  </section>;
}
