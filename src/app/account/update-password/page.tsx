import Link from "next/link";
import { updatePasswordAction } from "../../auth/actions";
import { createClient } from "../../../lib/supabase/server";

type UpdatePasswordPageProps = {
  searchParams?: Promise<{ status?: string }>;
};

const statusMessages: Record<string, string> = {
  link_invalid: "Ссылка недействительна или уже использована. Запросите новую.",
  missing_session: "Сессия восстановления истекла. Запросите новую ссылку.",
  password_mismatch: "Пароли не совпадают.",
  password_too_short: "Пароль должен содержать не менее 8 символов.",
  update_error: "Не удалось изменить пароль. Запросите новую ссылку и попробуйте ещё раз.",
  supabase_not_configured: "Сервис авторизации временно недоступен. Попробуйте позже."
};

export default async function UpdatePasswordPage({ searchParams }: UpdatePasswordPageProps) {
  const params = searchParams ? await searchParams : {};
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  const canUpdatePassword = Boolean(data.user);
  const status = params.status || (canUpdatePassword ? undefined : "missing_session");

  return (
    <main className="auth-shell">
      <section className="auth-card compact-auth-card">
        <img className="auth-logo" src="/pim-seller-logo.png" alt="PIM.Seller" />
        <p className="eyebrow">Восстановление доступа</p>
        <h1>Создайте новый пароль</h1>
        <p className="auth-copy">Используйте не менее 8 символов. После сохранения войдите в калькулятор с новым паролем.</p>

        {status ? <p className="auth-notice error-notice">{statusMessages[status] ?? "Не удалось продолжить восстановление."}</p> : null}

        {canUpdatePassword ? (
          <form className="auth-form auth-single-form" action={updatePasswordAction}>
            <label>
              <span>Новый пароль</span>
              <input name="password" type="password" autoComplete="new-password" minLength={8} required autoFocus />
            </label>
            <label>
              <span>Повторите новый пароль</span>
              <input name="passwordConfirmation" type="password" autoComplete="new-password" minLength={8} required />
            </label>
            <button type="submit">Сохранить новый пароль</button>
          </form>
        ) : (
          <Link className="secondary-link auth-retry-link" href="/forgot-password">
            Запросить новую ссылку
          </Link>
        )}

        <Link className="auth-back-link" href="/">
          Вернуться ко входу
        </Link>
      </section>
    </main>
  );
}
