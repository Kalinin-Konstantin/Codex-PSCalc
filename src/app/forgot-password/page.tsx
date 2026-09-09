import Link from "next/link";
import { requestPasswordResetAction } from "../auth/actions";

type ForgotPasswordPageProps = {
  searchParams?: Promise<{ status?: string }>;
};

const statusMessages: Record<string, string> = {
  invalid_email: "Введите корректный email.",
  request_error: "Не удалось отправить письмо. Попробуйте ещё раз через несколько минут.",
  sent: "Если аккаунт с таким email существует, письмо со ссылкой для восстановления уже отправлено.",
  supabase_not_configured: "Сервис авторизации временно недоступен. Попробуйте позже."
};

export default async function ForgotPasswordPage({ searchParams }: ForgotPasswordPageProps) {
  const params = searchParams ? await searchParams : {};
  const status = params.status;

  return (
    <main className="auth-shell">
      <section className="auth-card compact-auth-card">
        <img className="auth-logo" src="/pim-seller-logo.png" alt="PIM.Seller" />
        <p className="eyebrow">Восстановление доступа</p>
        <h1>Восстановить пароль</h1>
        <p className="auth-copy">Введите email, указанный при регистрации. Мы отправим одноразовую ссылку для создания нового пароля.</p>

        {status ? (
          <p className={`auth-notice ${status === "sent" ? "" : "error-notice"}`}>
            {statusMessages[status] ?? "Проверьте данные и попробуйте ещё раз."}
          </p>
        ) : null}

        <form className="auth-form auth-single-form" action={requestPasswordResetAction}>
          <label>
            <span>Email</span>
            <input name="email" type="email" autoComplete="email" required autoFocus />
          </label>
          <button type="submit">Отправить ссылку</button>
        </form>

        <Link className="auth-back-link" href="/">
          Вернуться ко входу
        </Link>
      </section>
    </main>
  );
}
